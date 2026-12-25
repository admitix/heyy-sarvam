import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * Daily caps for "Hey Coach" in Postgres (coach_clarify_usage), per account and per India day, so they hold across
 * API instances. An ask is counted before any provider call; a generation (the expensive path) is counted separately
 * and only when no stored clarification can be reused. Same pattern as the lab assistant's UsageService.
 */
const IST_DAY = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;

export type ClarifyUsageDelta = Partial<{
    reuses: number;
    declines: number;
    input_tokens: number;
    output_tokens: number;
    tts_chars: number;
    stt_seconds: number;
    errors: number;
}>;

@Injectable()
export class ClarifyUsageService {
    constructor(@InjectDataSource() private readonly db: DataSource) {}

    async today(userId: string): Promise<{ asks: number; generations: number }> {
        const rows = await this.db.query(
            `SELECT asks, generations FROM coach_clarify_usage WHERE coach_user_id = $1 AND day = ${IST_DAY}`,
            [userId],
        );
        return { asks: Number(rows?.[0]?.asks ?? 0), generations: Number(rows?.[0]?.generations ?? 0) };
    }

    /** Counts one ask if the account is under its daily cap. Returns the day, or null when the cap is reached. */
    async reserveAsk(userId: string, cap: number): Promise<string | null> {
        const rows = await this.db.query(
            `INSERT INTO coach_clarify_usage (coach_user_id, day, asks) VALUES ($1, ${IST_DAY}, 1)
             ON CONFLICT (coach_user_id, day) DO UPDATE
               SET asks = coach_clarify_usage.asks + 1, updated_at = now()
               WHERE coach_clarify_usage.asks < $2
             RETURNING day::text AS day`,
            [userId, cap],
        );
        return rows?.[0]?.day ?? null;
    }

    /** Counts one Hey Coach Live session if the account is under its daily cap. Returns the day, or null at the cap. */
    async reserveLive(userId: string, cap: number): Promise<string | null> {
        const rows = await this.db.query(
            `INSERT INTO coach_clarify_usage (coach_user_id, day, live_sessions) VALUES ($1, ${IST_DAY}, 1)
             ON CONFLICT (coach_user_id, day) DO UPDATE
               SET live_sessions = coach_clarify_usage.live_sessions + 1, updated_at = now()
               WHERE coach_clarify_usage.live_sessions < $2
             RETURNING day::text AS day`,
            [userId, cap],
        );
        return rows?.[0]?.day ?? null;
    }

    async addLive(
        userId: string,
        day: string,
        seconds: number,
        tokens: { input: number; output: number },
    ): Promise<void> {
        await this.db.query(
            `UPDATE coach_clarify_usage SET live_seconds = live_seconds + $3, input_tokens = input_tokens + $4, output_tokens = output_tokens + $5, updated_at = now()
             WHERE coach_user_id = $1 AND day = $2::date`,
            [userId, day, Math.round(seconds), tokens.input, tokens.output],
        );
    }

    /** Counts one generation if both the account's and everyone's daily generation caps allow it. */
    async reserveGeneration(userId: string, day: string, cap: number, globalCap: number): Promise<boolean> {
        const rows = await this.db.query(
            `UPDATE coach_clarify_usage SET generations = generations + 1, updated_at = now()
              WHERE coach_user_id = $1 AND day = $2::date AND generations < $3
                AND (SELECT COALESCE(SUM(generations), 0) FROM coach_clarify_usage WHERE day = $2::date) < $4
              RETURNING generations`,
            [userId, day, cap, globalCap],
        );
        // TypeORM's Postgres runner returns [records, affected] for UPDATE ... RETURNING.
        const records = Array.isArray(rows?.[0]) ? rows[0] : rows;
        return Array.isArray(records) && records.length > 0 && records[0]?.generations !== undefined;
    }

    async add(userId: string, day: string, d: ClarifyUsageDelta) {
        await this.db.query(
            `UPDATE coach_clarify_usage SET
                reuses = reuses + $3, declines = declines + $4, input_tokens = input_tokens + $5,
                output_tokens = output_tokens + $6, tts_chars = tts_chars + $7, stt_seconds = stt_seconds + $8,
                errors = errors + $9, updated_at = now()
              WHERE coach_user_id = $1 AND day = $2::date`,
            [
                userId,
                day,
                d.reuses ?? 0,
                d.declines ?? 0,
                Math.round(d.input_tokens ?? 0),
                Math.round(d.output_tokens ?? 0),
                Math.round(d.tts_chars ?? 0),
                d.stt_seconds ?? 0,
                d.errors ?? 0,
            ],
        );
    }

    /** Gives an ask back when a provider failed before the learner got anything. */
    async refundAsk(userId: string, day: string) {
        await this.db.query(
            `UPDATE coach_clarify_usage SET asks = GREATEST(asks - 1, 0), errors = errors + 1, updated_at = now()
              WHERE coach_user_id = $1 AND day = $2::date`,
            [userId, day],
        );
    }
}
