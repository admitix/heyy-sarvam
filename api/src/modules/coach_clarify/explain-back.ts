import {
    Body,
    Controller,
    Get,
    HttpException,
    HttpStatus,
    Inject,
    Injectable,
    Param,
    Post,
    Query,
    Req,
    UseGuards,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { randomBytes } from 'crypto';
import { createContextLogger } from 'src/logger/winston.logger';
import { BudgetError, GST, PersonCapError, asPerson, ledger as defaultLedger } from '../../services/sarvam/budget';
import { isLanguage, languageOf } from '../../services/sarvam/sarvam';
import { AccountGuard, LearnerGuard, LearnerThrottlerGuard, SignInMessage } from '../access/access.guard';
import { ACCESS_POLICY, type AccessPolicy } from '../access/access-policy';
import { LimitError, UsageLimits, readLimit } from '../access/usage-limits';
import { CoachClarifyService } from './coach-clarify.service';
import type { LessonContext } from './context/lesson-context';
/**
 * "Explain it back": a short live voice call (browser, no phone) with a Sarvam Voice Agent (Samvaad) that asks the
 * learner to explain this lesson's key idea in their language, asks two follow-ups and gives a verdict. The agent,
 * its prompt and its 3-minute limit live in the Sarvam dashboard (setup: src/core/ops/voice-agent.ts).
 *
 * The browser runs the Web SDK with `baseUrl` pointed at this controller and an empty API key, so the key never leaves
 * the server:
 *   POST /coach/voice/start   checks the switch, the lesson, Pro, the ₹ ledger and the 2-calls-a-day limit, and
 *                             returns a one-use session plus the SDK config; agent variables (lesson title, key ideas,
 *                             language, learner name) are built here from the stored lesson, never from client text.
 *   GET  /coach/voice/s/:session/orgs/:org/workspaces/:ws/apps/:app/url
 *                             the one call the SDK makes over HTTP: the signed WebSocket URL, fetched with our key.
 *   POST /coach/voice/end     the call ended: its cost is recorded under feature 'voice' (₹3.50 a started minute plus
 *                             GST), from the server's own clock, and corrected later from Sarvam's call log.
 *
 * Off unless VOICE_AGENT_ENABLED=true; VOICE_AGENT_ALLOW (account ids or emails, comma-separated) lets named accounts
 * use it while it is off for everyone else. Sarvam only: when it is off or not configured the button is hidden.
 */
const log = createContextLogger('ExplainBack');
export const VA_RUNTIME = 'https://apps.sarvam.ai/api/app-runtime/';
export const VA_ANALYTICS = 'https://apps.sarvam.ai/api/analytics/';
/** ₹ per started minute (pay as you go, before GST): docs.sarvam.ai/voice-agents/pricing. */
export const VOICE_PER_MIN_INR = 3.5;
export type VoiceConfig = {
    enabled: boolean;
    allow: string[];
    orgId: string;
    workspaceId: string;
    appId: string;
    version?: number;
    maxSeconds: number;
    apiKey: string;
};
const ID = /^[A-Za-z0-9_-]{1,80}$/;
export function readVoiceConfig(env: NodeJS.ProcessEnv = process.env): VoiceConfig {
    const max = Number(env.VOICE_AGENT_MAX_SECONDS);
    const version = Number(env.SARVAM_VA_VERSION);
    return {
        enabled: env.VOICE_AGENT_ENABLED === 'true',
        allow: (env.VOICE_AGENT_ALLOW ?? '')
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean),
        orgId: (env.SARVAM_VA_ORG_ID ?? '').trim(),
        workspaceId: (env.SARVAM_VA_WORKSPACE_ID ?? '').trim(),
        appId: (env.SARVAM_VA_APP_ID ?? '').trim(),
        version: Number.isInteger(version) && version > 0 ? version : undefined,
        maxSeconds: Number.isFinite(max) && max >= 30 && max <= 180 ? Math.floor(max) : 180,
        apiKey: (env.SARVAM_VA_API_KEY || env.SARVAM_API_KEY || '').trim(),
    };
}
export const voiceConfigured = (c: VoiceConfig) => !!c.apiKey && ID.test(c.orgId) && ID.test(c.workspaceId) && ID.test(c.appId);
/** Whether this account may call: switched on for everyone, or named in VOICE_AGENT_ALLOW. Needs an account. */
export function voiceAllowed(c: VoiceConfig, who: { id: string; account: boolean; email?: string } | null | undefined): boolean {
    if (!who?.account || !voiceConfigured(c)) return false;
    if (c.enabled) return true;
    return c.allow.includes(who.id.toLowerCase()) || (!!who.email && c.allow.includes(who.email.toLowerCase()));
}
/** ₹ for a call of `seconds`: billed in 60-second pulses, plus GST. */
export const voiceInr = (seconds: number) => Math.ceil(Math.max(1, seconds) / 60) * VOICE_PER_MIN_INR * (1 + GST);
const clip = (s: string, n: number) => {
    const v = s.replace(/\s+/g, ' ').trim();
    return v.length > n ? v.slice(0, n - 1).trimEnd() + '…' : v;
};
/** Chapter titles that name a part of every lesson, not an idea ("What you will be able to do", "The short version"). */
const GENERIC = /^(what you('ll| will)|the short version|recap|summary|intro(duction)?|wrap|key takeaways|quiz|practice|myths?\b|next)/i;
/** 3 to 5 key ideas: the lesson's objectives, topped up with its chapter titles, then its bold terms. */
export function keyIdeas(lesson: Pick<LessonContext, 'objectives' | 'chapters'> & { keyterms?: string[] }): string[] {
    const out: string[] = [];
    const chapters = (lesson.chapters ?? []).map((c) => c.title).filter((t) => !GENERIC.test(String(t ?? '').trim()));
    for (const t of [...(lesson.objectives ?? []), ...chapters, ...(lesson.keyterms ?? []).slice(1)]) {
        const v = clip(String(t ?? ''), 160);
        if (v && !out.some((o) => o.toLowerCase() === v.toLowerCase())) out.push(v);
        if (out.length === 5) break;
    }
    return out;
}
export function agentVariables(lesson: LessonContext, lang: string, learnerName: string): Record<string, string> {
    return {
        lesson_title: clip(lesson.title, 120),
        key_ideas: keyIdeas(lesson)
            .map((k, i) => `${i + 1}. ${k}`)
            .join('\n'),
        language_name: languageOf(lang).name,
        learner_name: clip(learnerName.replace(/[^\p{L}\p{M} .'-]/gu, ''), 40) || 'friend',
    };
}
type Session = {
    token: string;
    userId: string;
    usageId: string;
    lessonKey: string;
    createdAt: number;
    /** When the signed URL was handed out: the call can start from here. */
    urlAt?: number;
    endedAt?: number;
    chargedInr: number;
    timer?: NodeJS.Timeout;
};
type Refuse = { status: number; code: string; message: string };
const refuse = (status: number, code: string, message: string): Refuse => ({ status, code, message });
const SESSION_TTL_MS = 120_000;
export type VoiceDeps = {
    /** `counts`, when given, lets status() say how many calls are left today. */
    limits: Pick<UsageLimits, 'take' | 'release'> & Partial<Pick<UsageLimits, 'counts'>>;
    ledger: Pick<typeof defaultLedger, 'ensure' | 'record'>;
    lessonFor: (key: string) => Promise<LessonContext | null>;
    access: Pick<AccessPolicy, 'lessonKeyWeek' | 'needsPro' | 'isPro'>;
    learnerName: (userId: string) => Promise<string>;
    fetch: typeof fetch;
    env: () => NodeJS.ProcessEnv;
    now: () => number;
};
/** The call rules, separate from Nest so they can be tested with fakes. */
export class ExplainBack {
    private sessions = new Map<string, Session>();
    constructor(private readonly d: VoiceDeps) {}
    get cfg() {
        return readVoiceConfig(this.d.env());
    }
    /**
     * Whether the call is on for this learner, and the allowance shown before a call starts: calls a day, calls left
     * today and the plan. The same allowance applies to every plan for now; `pro` lets the dialog name it.
     */
    async status(who: { id: string; account: boolean; email?: string }) {
        const c = this.cfg;
        const enabled = voiceAllowed(c, who);
        const perDay = readLimit('voice_call', this.d.env()).perDay ?? null;
        let callsLeft: number | null = null;
        let pro = false;
        if (enabled) {
            const used = this.d.limits.counts ? await this.d.limits.counts('voice_call', who.id).catch(() => null) : null;
            if (used && perDay !== null) callsLeft = Math.max(0, perDay - used.day);
            pro = await this.d.access.isPro(who.id).catch(() => false);
        }
        return { enabled, signedIn: who.account, maxSeconds: c.maxSeconds, callsPerDay: perDay, callsLeft, pro };
    }
    private sweep() {
        const now = this.d.now();
        for (const [k, s] of this.sessions)
            if (!s.urlAt && now - s.createdAt > SESSION_TTL_MS) {
                this.sessions.delete(k);
                void this.d.limits.release(s.usageId);
            } else if (s.endedAt && now - s.endedAt > 10 * 60_000) this.sessions.delete(k);
    }
    async start(who: { id: string; account: boolean; email?: string }, input: { lessonKey?: unknown; lang?: unknown }) {
        const c = this.cfg;
        if (!voiceAllowed(c, who)) return refuse(HttpStatus.FORBIDDEN, 'disabled', 'Explain it back is not switched on.');
        const lessonKey = typeof input.lessonKey === 'string' ? input.lessonKey : '';
        const lesson = lessonKey.length <= 200 ? await this.d.lessonFor(lessonKey) : null;
        if (!lesson) return refuse(HttpStatus.BAD_REQUEST, 'lesson', 'Explain it back is not available on this lesson.');
        const week = this.d.access.lessonKeyWeek(lessonKey);
        if (week && this.d.access.needsPro(week) && !(await this.d.access.isPro(who.id)))
            return refuse(HttpStatus.PAYMENT_REQUIRED, 'pro', 'Explain it back on this lesson comes with Pro.');
        this.sweep();
        for (const s of this.sessions.values())
            if (s.userId === who.id && !s.endedAt && (s.urlAt || this.d.now() - s.createdAt < SESSION_TTL_MS))
                return refuse(HttpStatus.CONFLICT, 'busy', 'You already have a call open. End it first.');
        try {
            // Counts toward the caller's PERSON_SARVAM_CAP_INR (named here, not left to the request context).
            await asPerson(who.id, () => this.d.ledger.ensure('voice', voiceInr(c.maxSeconds), 'sarvam'));
        } catch (err) {
            if (err instanceof PersonCapError) return refuse(HttpStatus.TOO_MANY_REQUESTS, 'person_cap', err.message);
            if (err instanceof BudgetError) return refuse(HttpStatus.SERVICE_UNAVAILABLE, 'budget', 'Explain it back is paused for today. Try again tomorrow.');
            throw err;
        }
        let usageId: string;
        try {
            usageId = await this.d.limits.take('voice_call', who.id);
        } catch (err) {
            if (err instanceof LimitError) return refuse(HttpStatus.TOO_MANY_REQUESTS, 'limit', err.message);
            throw err;
        }
        const lang = typeof input.lang === 'string' && isLanguage(input.lang) ? input.lang : 'en-IN';
        const token = randomBytes(18).toString('base64url');
        this.sessions.set(token, { token, userId: who.id, usageId, lessonKey, createdAt: this.d.now(), chargedInr: 0 });
        return {
            session: token,
            maxSeconds: c.maxSeconds,
            config: {
                org_id: c.orgId,
                workspace_id: c.workspaceId,
                app_id: c.appId,
                ...(c.version ? { version: c.version } : {}),
                user_identifier: who.id,
                user_identifier_type: 'custom',
                initial_language_name: languageOf(lang).name,
                agent_variables: agentVariables(lesson, lang, await this.d.learnerName(who.id).catch(() => '')),
            },
        };
    }
    /** The signed WebSocket URL for a session the caller owns; one use. Only the configured agent can be reached. */
    async signedUrl(userId: string, token: string, ids: { org: string; ws: string; app: string }, interactionType: unknown) {
        const c = this.cfg;
        const s = this.sessions.get(token);
        if (!s || s.userId !== userId || s.urlAt || s.endedAt || this.d.now() - s.createdAt > SESSION_TTL_MS)
            return refuse(HttpStatus.FORBIDDEN, 'session', 'This call has expired. Start a new one.');
        if (ids.org !== c.orgId || ids.ws !== c.workspaceId || ids.app !== c.appId)
            return refuse(HttpStatus.NOT_FOUND, 'agent', 'Unknown agent.');
        const q = new URLSearchParams({ interaction_type: interactionType === 'chat' ? 'chat' : 'call' });
        if (c.version) q.set('version', String(c.version));
        const url = `${VA_RUNTIME}orgs/${c.orgId}/workspaces/${c.workspaceId}/apps/${c.appId}/url?${q}`;
        let res: Response;
        try {
            res = await this.d.fetch(url, { headers: { 'X-API-Key': c.apiKey }, signal: AbortSignal.timeout(10_000) });
        } catch {
            return this.failed(s, 'network');
        }
        const body = (await res.json().catch(() => null)) as { url?: unknown; reference_id?: unknown } | null;
        if (!res.ok || typeof body?.url !== 'string' || typeof body?.reference_id !== 'string') return this.failed(s, `http ${res.status}`);
        s.urlAt = this.d.now();
        // A call nobody ends is charged in full once it must be over, then corrected from the call log.
        s.timer = setTimeout(() => void this.end(userId, token), (c.maxSeconds + 45) * 1000);
        s.timer.unref?.();
        return { url: body.url, reference_id: body.reference_id };
    }
    private failed(s: Session, why: string) {
        log.warn('voice agent signed url failed', { why });
        this.sessions.delete(s.token);
        void this.d.limits.release(s.usageId);
        return refuse(HttpStatus.BAD_GATEWAY, 'provider', 'The voice call could not start. Try again in a minute.');
    }
    /** Ends a session and records its cost (server clock, capped at the agent's limit). Idempotent. */
    async end(userId: string, token: string) {
        const s = typeof token === 'string' ? this.sessions.get(token) : undefined;
        if (!s || s.userId !== userId) return { ended: false, seconds: 0 };
        if (s.endedAt) return { ended: true, seconds: Math.round(((s.endedAt - (s.urlAt ?? s.endedAt)) / 1000)) };
        clearTimeout(s.timer);
        s.endedAt = this.d.now();
        if (!s.urlAt) {
            // Never connected: nothing was billed, give the call back.
            void this.d.limits.release(s.usageId);
            return { ended: true, seconds: 0 };
        }
        const seconds = Math.min(this.cfg.maxSeconds + 15, Math.max(1, (s.endedAt - s.urlAt) / 1000));
        await this.charge(s, voiceInr(seconds));
        const reconcile = setTimeout(() => void this.reconcile(s), 120_000);
        reconcile.unref?.();
        return { ended: true, seconds: Math.round(seconds) };
    }
    private async charge(s: Session, totalInr: number) {
        const add = Math.round((totalInr - s.chargedInr) * 100) / 100;
        if (add <= 0) return;
        s.chargedInr += add;
        // end() may run from a timer and reconcile() always does: the person is named, not read from a request.
        await asPerson(s.userId, () => this.d.ledger.record('voice', add, 'sarvam')).catch((err) => log.warn('voice cost not recorded', { error: err?.name }));
    }
    /** Sarvam's call log (duration_in_seconds) for this learner's calls since the URL was issued; charges any shortfall. */
    async reconcile(s: Session) {
        const c = this.cfg;
        if (!s.urlAt) return;
        const q = new URLSearchParams({
            start_datetime: new Date(s.urlAt - 60_000).toISOString(),
            limit: '10',
            sort_by: 'start_datetime',
            sort_order: 'asc',
        });
        try {
            const res = await this.d.fetch(`${VA_ANALYTICS}v1/${c.orgId}/${c.workspaceId}/${c.appId}/interactions?${q}`, {
                headers: { 'X-API-Key': c.apiKey },
                signal: AbortSignal.timeout(10_000),
            });
            if (!res.ok) return;
            const page = (await res.json().catch(() => null)) as { items?: { user_identifier?: string; duration_in_seconds?: number }[] } | null;
            const mine = (page?.items ?? []).find((i) => i.user_identifier === s.userId && Number(i.duration_in_seconds) > 0);
            if (mine) await this.charge(s, voiceInr(Number(mine.duration_in_seconds)));
        } catch {
            // The server-clock charge stands.
        }
    }
}
@Injectable()
export class ExplainBackService extends ExplainBack {
    constructor(
        clarify: CoachClarifyService,
        limits: UsageLimits,
        @Inject(ACCESS_POLICY) access: AccessPolicy,
        @InjectDataSource() db: DataSource,
    ) {
        super({
            limits,
            ledger: defaultLedger,
            lessonFor: (k) => clarify.lessonFor(k),
            access,
            // coach_users exists only with the private account module; no name is fine.
            learnerName: async (id) => {
                const [row] = await db.query('SELECT name FROM coach_users WHERE id = $1', [id]).catch(() => []);
                return String(row?.name ?? '').split(' ')[0];
            },
            fetch: (input, init) => fetch(input, init),
            env: () => process.env,
            now: Date.now,
        });
    }
}
// 5xx bodies lose their message in the global filter, except BudgetError's; the UI goes by status.
const reply = (r: Refuse) =>
    r.code === 'budget' ? new BudgetError('daily_cap', 'voice') : new HttpException({ statusCode: r.status, code: r.code, message: r.message }, r.status);
const isRefuse = (r: unknown): r is Refuse => !!r && typeof r === 'object' && 'code' in r && 'status' in r;
@Controller('coach/voice')
@SignInMessage('Sign in to explain it back.')
export class ExplainBackController {
    constructor(private readonly svc: ExplainBackService) {}
    @Get('status')
    @UseGuards(LearnerGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 30 } })
    async status(@Req() req: { coachUser: { id: string; account: boolean; email?: string } }) {
        return { message: 'Explain it back status.', statusCode: HttpStatus.OK, data: await this.svc.status(req.coachUser) };
    }
    @Post('start')
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 6 } })
    async start(@Req() req: { coachUser: { id: string; account: boolean; email?: string } }, @Body() body: { lessonKey?: unknown; lang?: unknown }) {
        const r = await this.svc.start(req.coachUser, body ?? {});
        if (isRefuse(r)) throw reply(r);
        return { message: 'Call ready.', statusCode: HttpStatus.OK, data: r };
    }
    /** The Web SDK's signed-URL request (it expects the bare { url, reference_id }). */
    @Get('s/:session/orgs/:org/workspaces/:ws/apps/:app/url')
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 6 } })
    async url(
        @Req() req: { coachUser: { id: string } },
        @Param('session') session: string,
        @Param('org') org: string,
        @Param('ws') ws: string,
        @Param('app') app: string,
        @Query('interaction_type') type: string,
    ) {
        const r = await this.svc.signedUrl(req.coachUser.id, session, { org, ws, app }, type);
        if (isRefuse(r)) throw reply(r);
        return r;
    }
    @Post('end')
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 12 } })
    async end(@Req() req: { coachUser: { id: string } }, @Body() body: { session?: unknown }) {
        const data = await this.svc.end(req.coachUser.id, typeof body?.session === 'string' ? body.session : '');
        return { message: 'Call ended.', statusCode: HttpStatus.OK, data };
    }
}
