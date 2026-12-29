import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * Per-account limits on actions that spend Sarvam credits, counted in Postgres (account_usage) so they hold across
 * instances and restarts. One row per action; an action is counted before its paid call and given back when the
 * call fails. Hours are rolling; days are IST calendar days.
 *
 * Each limit can be changed with USAGE_<KIND>_PER_HOUR, USAGE_<KIND>_PER_DAY and USAGE_<KIND>_SITE_PER_DAY.
 */
export const LIMIT_KINDS = ['course_ask', 'course_new', 'coach_ask', 'translation', 'clip', 'grade', 'dictate', 'document', 'voice_call', 'goal', 'check'] as const;
export type LimitKind = (typeof LIMIT_KINDS)[number];
export type Limit = { perHour?: number; perDay?: number; sitePerDay?: number };
export type UsageCounts = { hour: number; day: number; siteDay: number };

export const DEFAULT_LIMITS: Record<LimitKind, Limit> = {
    /** Course requests (each costs an intake call), new or matched. */
    course_ask: { perHour: 3 },
    /** New courses written for this account. */
    course_new: { perDay: 1 },
    /** Hey Coach questions (new answers are capped separately, per day, in coach_clarify_usage). */
    coach_ask: { perHour: 10 },
    /** Lessons translated on request. */
    translation: { perDay: 2 },
    /** New tutor narration clips. */
    clip: { perDay: 60 },
    /** AI reviews of practice answers. */
    grade: { perDay: 10 },
    /** Spoken practice answers turned into text (Dictate). */
    dictate: { perDay: 3 },
    /** Courses started from an uploaded document (Document AI). */
    document: { perDay: 1, sitePerDay: 3 },
    /** "Explain it back" voice calls (Sarvam Voice Agents, up to 3 minutes each). */
    voice_call: { perDay: 2, sitePerDay: 40 },
    /** Goal interview structuring and plan writing (one small call each). */
    goal: { perDay: 6 },
    /** "Your turn" answers in a lesson (scoring, reply and its voice). */
    check: { perDay: 40, sitePerDay: 3000 },
};

export const LIMIT_MESSAGES: Record<LimitKind, string> = {
    course_ask: 'That is a lot of course requests for one hour. Try again a little later.',
    course_new: 'You have started a new course today. You can start another tomorrow; matching existing courses still works.',
    coach_ask: 'You have asked Hey Coach a lot this hour. Try again a little later.',
    translation: 'You have translated two lessons today. Translations other learners asked for still open.',
    clip: 'You have reached today\u2019s limit for new tutor voice lines. The tutor uses your browser\u2019s voice until tomorrow.',
    grade: 'That is a lot of reviews for one day. Try again tomorrow.',
    dictate: 'You have used today\u2019s spoken answers. You can still type your answer.',
    document: 'Starting a course from a document is limited today. Try again tomorrow, or type the topic instead.',
    voice_call: 'You have had today\u2019s two Explain it back calls. Try again tomorrow.',
    goal: 'You have changed your goal a lot today. Your current plan still works; try again tomorrow.',
    check: 'You have answered a lot of questions today. The lesson goes on; questions are back tomorrow.',
};

const num = (raw: string | undefined) => {
    const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
};

export function readLimit(kind: LimitKind, env: NodeJS.ProcessEnv = process.env): Limit {
    const d = DEFAULT_LIMITS[kind];
    const k = kind.toUpperCase();
    return {
        perHour: num(env[`USAGE_${k}_PER_HOUR`]) ?? d.perHour,
        perDay: num(env[`USAGE_${k}_PER_DAY`]) ?? d.perDay,
        sitePerDay: num(env[`USAGE_${k}_SITE_PER_DAY`]) ?? d.sitePerDay,
    };
}

/** Which limit the next action would break ('hour', 'day' or 'site'), or null when it is allowed. */
export function overLimit(limit: Limit, c: UsageCounts): 'hour' | 'day' | 'site' | null {
    if (limit.perHour !== undefined && c.hour >= limit.perHour) return 'hour';
    if (limit.perDay !== undefined && c.day >= limit.perDay) return 'day';
    if (limit.sitePerDay !== undefined && c.siteDay >= limit.sitePerDay) return 'site';
    return null;
}

/** 429 with the limit's plain message. */
export class LimitError extends HttpException {
    constructor(readonly kind: LimitKind) {
        super(LIMIT_MESSAGES[kind], HttpStatus.TOO_MANY_REQUESTS);
        this.name = 'LimitError';
    }
}

const IST_DAY_START = `(date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`;

@Injectable()
export class UsageLimits {
    constructor(@InjectDataSource() private readonly db: DataSource) {}

    async counts(kind: LimitKind, accountId: string, q: { query: (sql: string, params?: unknown[]) => Promise<any> } = this.db): Promise<UsageCounts> {
        const [r] = await q.query(
            `SELECT count(*) FILTER (WHERE account_id = $2 AND at > now() - interval '1 hour')::int AS hour,
                    count(*) FILTER (WHERE account_id = $2 AND at >= ${IST_DAY_START})::int AS day,
                    count(*) FILTER (WHERE at >= ${IST_DAY_START})::int AS site
             FROM account_usage WHERE kind = $1 AND at >= LEAST(now() - interval '1 hour', ${IST_DAY_START})`,
            [kind, accountId],
        );
        return { hour: Number(r?.hour ?? 0), day: Number(r?.day ?? 0), siteDay: Number(r?.site ?? 0) };
    }

    /** True when the account may do one more `kind` now (nothing is counted). */
    async allows(kind: LimitKind, accountId: string): Promise<boolean> {
        return overLimit(readLimit(kind), await this.counts(kind, accountId)) === null;
    }

    /**
     * Counts one `kind` for the account, or throws LimitError (429). Returns the row id, for release() when the paid
     * call fails. A per-account (and, for site-wide limits, per-kind) advisory lock makes check-and-count atomic.
     */
    async take(kind: LimitKind, accountId: string): Promise<string> {
        const limit = readLimit(kind);
        return this.db.transaction(async (m) => {
            await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [limit.sitePerDay !== undefined ? `usage:${kind}` : `usage:${kind}:${accountId}`]);
            if (overLimit(limit, await this.counts(kind, accountId, m))) throw new LimitError(kind);
            const [row] = await m.query(`INSERT INTO account_usage (account_id, kind) VALUES ($1, $2) RETURNING id::text AS id`, [accountId, kind]);
            return row.id as string;
        });
    }

    /** Gives back an action whose paid call failed. */
    async release(id: string | null | undefined): Promise<void> {
        if (!id) return;
        await this.db.query(`DELETE FROM account_usage WHERE id = $1`, [id]).catch(() => undefined);
    }
}
