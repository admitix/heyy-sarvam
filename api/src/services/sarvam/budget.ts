import { AsyncLocalStorage } from 'async_hooks';
import { HttpException, HttpStatus, Injectable, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { createContextLogger } from 'src/logger/winston.logger';
import { primaryChain } from '../ai/router';

/**
 * One rupee ledger for every Sarvam call (sarvam.ts asks it before a call and tells it the cost after).
 *
 *  - Prices are Sarvam's pay-as-you-go list prices in ₹ plus 18% GST (PRICES below).
 *  - Spend is kept per IST day and feature in sarvam_spend, shared by the API and the worker.
 *  - A call is refused with BudgetError (HTTP 503) when SARVAM_PAUSED=true, when today's total has reached
 *    SARVAM_DAILY_CAP_INR (default ₹60), or when the feature has used its share (SARVAM_SHARE_<FEATURE>_INR).
 *    Calls priced by length (speech, translation) are refused when their estimated cost would cross the line.
 *  - One warning per day at 50% and at 80% of the cap: "sarvam spend 50% of daily cap" / "... 80% ...".
 *
 * Every row names its provider ('sarvam', or the fallback provider's name, e.g. 'google', 'azure'). The Sarvam cap and
 * shares count Sarvam rows only. Any other provider has one daily cap of its own, <PROVIDER>_DAILY_CAP_INR (Google
 * GOOGLE_DAILY_CAP_INR, default ₹400; Azure AZURE_DAILY_CAP_INR, default ₹300), and its own pause switch
 * <PROVIDER>_PAUSED=true; feature shares do not apply. Calls that do not name a provider are checked against the
 * provider that answers first under AI_ROUTE; when that is a chain (Google, then Azure), against each in turn, passing
 * when any of them has room.
 *
 * Today's totals are cached for a few seconds (SARVAM_BUDGET_CACHE_MS, default 5000) so a burst of calls does not
 * read the table every time; this process's own spend is added to the cache at once.
 *
 * Per person (temporary, for testing): with PERSON_SARVAM_CAP_INR set above 0, the person a request is for (the
 * signed-in account, else the learner cookie: personContext, set per request by PersonContextInterceptor) has a
 * daily Sarvam cap of their own, kept in person_spend (day, person). A Sarvam call over it is refused with
 * PersonCapError (HTTP 429). Calls with no person (worker jobs, scripts) are not capped per person.
 */
const log = createContextLogger('SarvamBudget');

export const FEATURES = ['voice', 'coach', 'courses', 'translation', 'practice', 'extras'] as const;
export type Feature = (typeof FEATURES)[number];

/** Default ₹ share of the daily cap per feature. */
export const DEFAULT_SHARES: Record<Feature, number> = { voice: 20, coach: 15, courses: 12, translation: 5, practice: 3, extras: 5 };
export const DEFAULT_CAP_INR = 60;
export const GST = 0.18;

/** ₹ list prices (pay as you go, before GST): https://docs.sarvam.ai/api/getting-started/pricing */
export const PRICES = {
    /** ₹ per 1M tokens. Reasoning tokens are part of the completion tokens and billed as output. */
    chat: {
        'sarvam-105b': { input: 10, cached: 0.25, output: 25 },
        gemma4: { input: 35, cached: 10, output: 90 },
    } as Record<string, { input: number; cached: number; output: number }>,
    embedPerM: 2,
    /** Sarvam Prism: input tokens only, output is free. */
    prismPerM: 4,
    /** ₹ per 1,000 characters. */
    ttsPer1k: { 'bulbul:v4-flash': 2, 'bulbul:v3': 3 } as Record<string, number>,
    translatePer1k: 2,
    /** Saaras speech to text, ₹ per minute (billed per second). */
    sttPerMin: 0.49,
    /** Dictate, ₹ per minute of audio, silence included. */
    dictatePerMin: 0.5,
    /** Document AI Parse, ₹ per page. */
    parsePerPage: 0.5,
};

const withGst = (inr: number) => inr * (1 + GST);

/** ₹ for one chat call; unknown models are priced as sarvam-105b. */
export function chatInr(model: string, u: { input: number; output: number; cached?: number }): number {
    const key = Object.keys(PRICES.chat).find((k) => model.startsWith(k)) ?? 'sarvam-105b';
    const p = PRICES.chat[key];
    const cached = Math.max(0, u.cached ?? 0);
    const fresh = Math.max(0, u.input - cached);
    return withGst((fresh * p.input + cached * p.cached + Math.max(0, u.output) * p.output) / 1e6);
}
export const embedInr = (tokens: number) => withGst((Math.max(0, tokens) * PRICES.embedPerM) / 1e6);
export const prismInr = (tokens: number) => withGst((Math.max(0, tokens) * PRICES.prismPerM) / 1e6);
export const ttsInr = (model: string, chars: number) =>
    withGst((Math.max(0, chars) * (PRICES.ttsPer1k[model] ?? PRICES.ttsPer1k['bulbul:v3'])) / 1000);
export const translateInr = (chars: number) => withGst((Math.max(0, chars) * PRICES.translatePer1k) / 1000);
export const sttInr = (seconds: number) => withGst((Math.max(0, seconds) / 60) * PRICES.sttPerMin);
export const dictateInr = (seconds: number) => withGst((Math.max(0, seconds) / 60) * PRICES.dictatePerMin);
export const parseInr = (pages: number) => withGst(Math.max(0, pages) * PRICES.parsePerPage);

/** A Sarvam call refused by the ledger. Answers HTTP 503 with a plain message (PersonCapError: 429). */
export class BudgetError extends HttpException {
    constructor(
        readonly reason: 'paused' | 'daily_cap' | 'share' | 'person_cap',
        readonly feature: Feature,
        message?: string,
        status: number = HttpStatus.SERVICE_UNAVAILABLE,
    ) {
        super(
            message ??
                (reason === 'paused'
                    ? 'This is paused for now. Everything already made still works.'
                    : 'This is paused for today. Everything already made still works; try again tomorrow.'),
            status,
        );
        this.name = 'BudgetError';
    }
}
export const PERSON_CAP_MESSAGE = "You've used today's test allowance. Thanks for testing! Lessons you've already heard still play.";
/**
 * One person's Sarvam spend today reached PERSON_SARVAM_CAP_INR: HTTP 429. A BudgetError (name 'BudgetError'), so the
 * router does not send the call to the fallback instead.
 */
export class PersonCapError extends BudgetError {
    constructor(feature: Feature) {
        super('person_cap', feature, PERSON_CAP_MESSAGE, HttpStatus.TOO_MANY_REQUESTS);
    }
}
/* ── Who a call is for (per request) ────────────────────────────────── */
export type PersonCtx = { person: string | null };
/** The person the current request is for; set by PersonContextInterceptor (access.guard.ts). */
export const personContext = new AsyncLocalStorage<PersonCtx>();
/** The person in the current async context, or null. */
export const currentPerson = (): string | null => personContext.getStore()?.person ?? null;
/** Runs `fn` with `person` as the current person (the voice agent's end and cost corrections run outside a request). */
export const asPerson = <T>(person: string | null, fn: () => T): T => personContext.run({ person: person ? String(person).slice(0, 64) : null }, fn);
/** PERSON_SARVAM_CAP_INR: ₹ a person may spend on Sarvam per IST day; 0 or unset is off. */
export const personCapInr = (env: NodeJS.ProcessEnv = process.env) => positive(env.PERSON_SARVAM_CAP_INR, 0);

export type BudgetConfig = { paused: boolean; capInr: number; shares: Record<Feature, number> };
export const SARVAM = 'sarvam';
/** Default daily cap (₹) of a provider other than Sarvam. */
export const DEFAULT_OTHER_CAP_INR = 400;
/** Providers whose default daily cap (₹) differs from DEFAULT_OTHER_CAP_INR. */
export const DEFAULT_CAPS_INR: Record<string, number> = { azure: 300 };

const positive = (raw: string | undefined, fallback: number) => {
    const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
};

export function readBudgetConfig(env: NodeJS.ProcessEnv = process.env): BudgetConfig {
    const shares = {} as Record<Feature, number>;
    for (const f of FEATURES) shares[f] = positive(env[`SARVAM_SHARE_${f.toUpperCase()}_INR`], DEFAULT_SHARES[f]);
    return { paused: env.SARVAM_PAUSED === 'true', capInr: positive(env.SARVAM_DAILY_CAP_INR, DEFAULT_CAP_INR), shares };
}

/** The budget of `provider`: Sarvam's (cap and shares), or another provider's single daily cap. */
export function budgetFor(provider: string, env: NodeJS.ProcessEnv = process.env): BudgetConfig {
    if (provider === SARVAM) return readBudgetConfig(env);
    const p = provider.toUpperCase();
    const capInr = positive(env[`${p}_DAILY_CAP_INR`], DEFAULT_CAPS_INR[provider] ?? DEFAULT_OTHER_CAP_INR);
    const shares = {} as Record<Feature, number>;
    for (const f of FEATURES) shares[f] = capInr;
    return { paused: env[`${p}_PAUSED`] === 'true', capInr, shares };
}

export type Totals = { total: number; byFeature: Partial<Record<Feature, number>> };

/** Why a call of `feature` costing about `estimateInr` may not run now, or null when it may. */
export function refusal(cfg: BudgetConfig, t: Totals, feature: Feature, estimateInr = 0): BudgetError['reason'] | null {
    if (cfg.paused) return 'paused';
    const est = Math.max(0, estimateInr);
    if (t.total >= cfg.capInr || (est > 0 && t.total + est > cfg.capInr)) return 'daily_cap';
    const used = t.byFeature[feature] ?? 0;
    const share = cfg.shares[feature];
    if (used >= share || (est > 0 && used + est > share)) return 'share';
    return null;
}

/** The alert levels (fractions of the cap) crossed by going from `before` to `after`. */
export function crossed(capInr: number, before: number, after: number): number[] {
    return [50, 80].filter((pct) => capInr > 0 && before < (capInr * pct) / 100 && after >= (capInr * pct) / 100);
}

/** Where the ledger keeps today's spend. */
export interface LedgerStore {
    today(): Promise<{ feature: string; inr: number; provider?: string }[]>;
    add(feature: Feature, inr: number, provider?: string): Promise<void>;
    /** True the first time this level is claimed today (across processes). */
    claimAlert(level: number): Promise<boolean>;
    /** Today's Sarvam spend (₹) of one person. A store without it has no per-person cap. */
    personToday?(person: string): Promise<number>;
    addPerson?(person: string, inr: number): Promise<void>;
}

/** In-memory store, used until the database store is registered (scripts, tests). */
export class MemoryLedgerStore implements LedgerStore {
    private day = '';
    private rows = new Map<string, number>();
    private alerts = new Set<number>();
    private people = new Map<string, number>();
    private roll() {
        const d = istDay();
        if (d !== this.day) {
            this.day = d;
            this.rows.clear();
            this.alerts.clear();
            this.people.clear();
        }
    }
    async personToday(person: string) {
        this.roll();
        return this.people.get(person) ?? 0;
    }
    async addPerson(person: string, inr: number) {
        this.roll();
        this.people.set(person, (this.people.get(person) ?? 0) + inr);
    }
    async today() {
        this.roll();
        return [...this.rows].map(([k, inr]) => {
            const [provider, feature] = k.split('/');
            return { feature, inr, provider };
        });
    }
    async add(feature: Feature, inr: number, provider = SARVAM) {
        this.roll();
        const k = `${provider}/${feature}`;
        this.rows.set(k, (this.rows.get(k) ?? 0) + inr);
    }
    async claimAlert(level: number) {
        this.roll();
        if (this.alerts.has(level)) return false;
        this.alerts.add(level);
        return true;
    }
}

/** The IST calendar day, YYYY-MM-DD. */
export const istDay = (at = Date.now()) => new Date(at + 5.5 * 3600_000).toISOString().slice(0, 10);

const IST_TODAY = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;

/**
 * Postgres store: sarvam_spend (day, feature, provider, inr, calls) and sarvam_spend_alerts (day, level). Alert levels
 * of other providers are stored as 1000 + percent.
 */
export class PgLedgerStore implements LedgerStore {
    constructor(private readonly db: DataSource) {}
    async today() {
        const rows = await this.db.query(`SELECT feature, provider, inr::float AS inr FROM sarvam_spend WHERE day = ${IST_TODAY}`);
        return rows.map((r: any) => ({ feature: String(r.feature), inr: Number(r.inr), provider: String(r.provider) }));
    }
    async add(feature: Feature, inr: number, provider = SARVAM) {
        await this.db.query(
            `INSERT INTO sarvam_spend (day, feature, provider, inr, calls) VALUES (${IST_TODAY}, $1, $3, $2, 1)
             ON CONFLICT (day, feature, provider) DO UPDATE SET inr = sarvam_spend.inr + EXCLUDED.inr, calls = sarvam_spend.calls + 1`,
            [feature, inr, provider],
        );
    }
    async personToday(person: string) {
        const rows = await this.db.query(`SELECT inr::float AS inr FROM person_spend WHERE day = ${IST_TODAY} AND person = $1`, [person]);
        return Number(rows[0]?.inr ?? 0);
    }
    async addPerson(person: string, inr: number) {
        await this.db.query(
            `INSERT INTO person_spend (day, person, inr) VALUES (${IST_TODAY}, $1, $2)
             ON CONFLICT (day, person) DO UPDATE SET inr = person_spend.inr + EXCLUDED.inr`,
            [person, inr],
        );
    }
    async claimAlert(level: number) {
        const rows = await this.db.query(
            `INSERT INTO sarvam_spend_alerts (day, level) VALUES (${IST_TODAY}, $1) ON CONFLICT DO NOTHING RETURNING level`,
            [level],
        );
        return rows.length > 0;
    }
}

export class SarvamLedger {
    private cache: { at: number; day: string; t: Record<string, Totals> } | null = null;
    private people = new Map<string, { at: number; day: string; inr: number }>();

    constructor(
        private store: LedgerStore = new MemoryLedgerStore(),
        private readonly env: () => NodeJS.ProcessEnv = () => process.env,
        private readonly now: () => number = Date.now,
    ) {}

    use(store: LedgerStore) {
        this.store = store;
        this.cache = null;
        this.people.clear();
    }

    private get cacheMs() {
        return positive(this.env().SARVAM_BUDGET_CACHE_MS, 5000);
    }

    /** Today's spend (₹) of one provider, at most a few seconds old. */
    async totals(provider = SARVAM): Promise<Totals> {
        const day = istDay(this.now());
        const empty = (): Totals => ({ total: 0, byFeature: {} });
        if (this.cache && this.cache.day === day && this.now() - this.cache.at < this.cacheMs) return (this.cache.t[provider] ??= empty());
        const rows = await this.store.today();
        const all: Record<string, Totals> = {};
        for (const r of rows) {
            if (!(FEATURES as readonly string[]).includes(r.feature)) continue;
            const t = (all[r.provider || SARVAM] ??= empty());
            t.byFeature[r.feature as Feature] = (t.byFeature[r.feature as Feature] ?? 0) + r.inr;
            t.total += r.inr;
        }
        this.cache = { at: this.now(), day, t: all };
        return (all[provider] ??= empty());
    }

    /** Today's Sarvam spend (₹) of `person`, at most a few seconds old. A store that cannot tell counts as 0. */
    async personTotal(person: string): Promise<number> {
        const day = istDay(this.now());
        const hit = this.people.get(person);
        if (hit && hit.day === day && this.now() - hit.at < this.cacheMs) return hit.inr;
        let inr = 0;
        try {
            inr = (await this.store.personToday?.(person)) ?? 0;
        } catch (err) {
            // The per-person cap is a test aid: a missing table must not stop calls.
            log.warn('person spend not read', { error: (err as Error)?.name ?? 'Error' });
        }
        if (this.people.size > 5000) this.people.clear();
        this.people.set(person, { at: this.now(), day, inr });
        return inr;
    }
    /** PersonCapError when the current person's Sarvam spend today plus `estimateInr` is over PERSON_SARVAM_CAP_INR. */
    private async ensurePerson(feature: Feature, estimateInr: number): Promise<void> {
        const cap = personCapInr(this.env());
        const person = currentPerson();
        if (!(cap > 0) || !person) return;
        const used = await this.personTotal(person);
        const est = Math.max(0, estimateInr);
        if (used + est > cap || (est === 0 && used >= cap)) {
            log.warn('sarvam call refused: person cap', { feature, used: round(used), capInr: cap, estimateInr: round(est) });
            throw new PersonCapError(feature);
        }
    }
    /**
     * Throws BudgetError when a call of `feature` costing about `estimateInr` may not run now. A call that names no
     * provider is checked against the providers answering `feature` first (AI_ROUTE and AI_FALLBACK_FEATURES): it may
     * run when any of them may (the first refusal is thrown when none may). A Sarvam call is also checked against the
     * current person's cap (PersonCapError).
     */
    async ensure(feature: Feature, estimateInr = 0, provider?: string): Promise<void> {
        if (provider) return this.ensureOne(feature, estimateInr, provider);
        let first: unknown = null;
        for (const p of primaryChain(this.env(), feature)) {
            try {
                return await this.ensureOne(feature, estimateInr, p);
            } catch (e) {
                if (!(e instanceof BudgetError)) throw e;
                first ??= e;
            }
        }
        throw first;
    }

    private async ensureOne(feature: Feature, estimateInr: number, p: string): Promise<void> {
        const cfg = budgetFor(p, this.env());
        // The pause switch needs no totals.
        if (cfg.paused) throw new BudgetError('paused', feature);
        const reason = refusal(cfg, await this.totals(p), feature, estimateInr);
        if (reason) {
            log.warn(`${p} call refused`, { feature, reason, estimateInr: round(estimateInr) });
            throw new BudgetError(reason, feature);
        }
        if (p === SARVAM) await this.ensurePerson(feature, estimateInr);
    }

    /** True when a call of `feature` may run now (no throw). */
    async allows(feature: Feature, estimateInr = 0, provider?: string): Promise<boolean> {
        try {
            await this.ensure(feature, estimateInr, provider);
            return true;
        } catch (e) {
            if (e instanceof BudgetError) return false;
            throw e;
        }
    }

    /**
     * Records the cost of a call that succeeded under its provider (default 'sarvam'), and logs the 50% and 80%
     * warnings once a day per provider.
     */
    async record(feature: Feature, inr: number, provider = SARVAM): Promise<void> {
        if (!(inr > 0)) return;
        const cfg = budgetFor(provider, this.env());
        const t = await this.totals(provider);
        const before = t.total;
        await this.store.add(feature, inr, provider);
        if (this.cache) {
            t.total += inr;
            t.byFeature[feature] = (t.byFeature[feature] ?? 0) + inr;
        }
        const person = provider === SARVAM ? currentPerson() : null;
        if (person && this.store.addPerson) {
            await this.store.addPerson(person, inr).catch((err) => log.warn('person spend not recorded', { error: (err as Error)?.name ?? 'Error' }));
            const hit = this.people.get(person);
            if (hit && hit.day === istDay(this.now())) hit.inr += inr;
        }
        for (const pct of crossed(cfg.capInr, before, before + inr)) {
            if (!(await this.store.claimAlert(provider === SARVAM ? pct : 1000 + pct).catch(() => false))) continue;
            // A log-based alert matches these exact messages.
            log.warn(`${provider} spend ${pct}% of daily cap`, { inr: round(before + inr), capInr: cfg.capInr });
        }
    }
}

const round = (x: number) => Math.round(x * 10_000) / 10_000;

/** The ledger every Sarvam call in this process goes through. */
export const ledger = new SarvamLedger();

/** Points the process's ledger at Postgres once the database is up (API and worker alike). */
@Injectable()
export class SarvamLedgerStore implements OnModuleInit {
    constructor(@InjectDataSource() private readonly db: DataSource) {}
    onModuleInit() {
        ledger.use(new PgLedgerStore(this.db));
    }
}
