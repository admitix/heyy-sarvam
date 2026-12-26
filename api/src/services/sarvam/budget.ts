import { HttpException, HttpStatus, Injectable, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { createContextLogger } from 'src/logger/winston.logger';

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
 * Today's totals are cached for a few seconds (SARVAM_BUDGET_CACHE_MS, default 5000) so a burst of calls does not
 * read the table every time; this process's own spend is added to the cache at once.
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

/** A Sarvam call refused by the ledger. Answers HTTP 503 with a plain message. */
export class BudgetError extends HttpException {
    constructor(
        readonly reason: 'paused' | 'daily_cap' | 'share',
        readonly feature: Feature,
    ) {
        super(
            reason === 'paused'
                ? 'This is paused for now. Everything already made still works.'
                : 'This is paused for today. Everything already made still works; try again tomorrow.',
            HttpStatus.SERVICE_UNAVAILABLE,
        );
        this.name = 'BudgetError';
    }
}

export type BudgetConfig = { paused: boolean; capInr: number; shares: Record<Feature, number> };

const positive = (raw: string | undefined, fallback: number) => {
    const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
};

export function readBudgetConfig(env: NodeJS.ProcessEnv = process.env): BudgetConfig {
    const shares = {} as Record<Feature, number>;
    for (const f of FEATURES) shares[f] = positive(env[`SARVAM_SHARE_${f.toUpperCase()}_INR`], DEFAULT_SHARES[f]);
    return { paused: env.SARVAM_PAUSED === 'true', capInr: positive(env.SARVAM_DAILY_CAP_INR, DEFAULT_CAP_INR), shares };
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
    today(): Promise<{ feature: string; inr: number }[]>;
    add(feature: Feature, inr: number): Promise<void>;
    /** True the first time this level is claimed today (across processes). */
    claimAlert(level: number): Promise<boolean>;
}

/** In-memory store, used until the database store is registered (scripts, tests). */
export class MemoryLedgerStore implements LedgerStore {
    private day = '';
    private rows = new Map<string, number>();
    private alerts = new Set<number>();
    private roll() {
        const d = istDay();
        if (d !== this.day) {
            this.day = d;
            this.rows.clear();
            this.alerts.clear();
        }
    }
    async today() {
        this.roll();
        return [...this.rows].map(([feature, inr]) => ({ feature, inr }));
    }
    async add(feature: Feature, inr: number) {
        this.roll();
        this.rows.set(feature, (this.rows.get(feature) ?? 0) + inr);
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

/** Postgres store: sarvam_spend (day, feature, inr, calls) and sarvam_spend_alerts (day, level). */
export class PgLedgerStore implements LedgerStore {
    constructor(private readonly db: DataSource) {}
    async today() {
        const rows = await this.db.query(`SELECT feature, inr::float AS inr FROM sarvam_spend WHERE day = ${IST_TODAY}`);
        return rows.map((r: any) => ({ feature: String(r.feature), inr: Number(r.inr) }));
    }
    async add(feature: Feature, inr: number) {
        await this.db.query(
            `INSERT INTO sarvam_spend (day, feature, inr, calls) VALUES (${IST_TODAY}, $1, $2, 1)
             ON CONFLICT (day, feature) DO UPDATE SET inr = sarvam_spend.inr + EXCLUDED.inr, calls = sarvam_spend.calls + 1`,
            [feature, inr],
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
    private cache: { at: number; day: string; t: Totals } | null = null;

    constructor(
        private store: LedgerStore = new MemoryLedgerStore(),
        private readonly env: () => NodeJS.ProcessEnv = () => process.env,
        private readonly now: () => number = Date.now,
    ) {}

    use(store: LedgerStore) {
        this.store = store;
        this.cache = null;
    }

    private get cacheMs() {
        return positive(this.env().SARVAM_BUDGET_CACHE_MS, 5000);
    }

    /** Today's spend (₹), at most a few seconds old. */
    async totals(): Promise<Totals> {
        const day = istDay(this.now());
        if (this.cache && this.cache.day === day && this.now() - this.cache.at < this.cacheMs) return this.cache.t;
        const rows = await this.store.today();
        const t: Totals = { total: 0, byFeature: {} };
        for (const r of rows) {
            if (!(FEATURES as readonly string[]).includes(r.feature)) continue;
            t.byFeature[r.feature as Feature] = (t.byFeature[r.feature as Feature] ?? 0) + r.inr;
            t.total += r.inr;
        }
        this.cache = { at: this.now(), day, t };
        return t;
    }

    /** Throws BudgetError when a call of `feature` costing about `estimateInr` may not run now. */
    async ensure(feature: Feature, estimateInr = 0): Promise<void> {
        const cfg = readBudgetConfig(this.env());
        // The pause switch needs no totals.
        if (cfg.paused) throw new BudgetError('paused', feature);
        const reason = refusal(cfg, await this.totals(), feature, estimateInr);
        if (reason) {
            log.warn('sarvam call refused', { feature, reason, estimateInr: round(estimateInr) });
            throw new BudgetError(reason, feature);
        }
    }

    /** True when a call of `feature` may run now (no throw). */
    async allows(feature: Feature, estimateInr = 0): Promise<boolean> {
        try {
            await this.ensure(feature, estimateInr);
            return true;
        } catch (e) {
            if (e instanceof BudgetError) return false;
            throw e;
        }
    }

    /** Records the cost of a call that succeeded, and logs the 50% and 80% warnings once a day. */
    async record(feature: Feature, inr: number): Promise<void> {
        if (!(inr > 0)) return;
        const cfg = readBudgetConfig(this.env());
        const before = (await this.totals()).total;
        await this.store.add(feature, inr);
        if (this.cache) {
            this.cache.t.total += inr;
            this.cache.t.byFeature[feature] = (this.cache.t.byFeature[feature] ?? 0) + inr;
        }
        for (const pct of crossed(cfg.capInr, before, before + inr)) {
            if (!(await this.store.claimAlert(pct).catch(() => false))) continue;
            // A log-based alert matches these exact messages.
            log.warn(`sarvam spend ${pct}% of daily cap`, { inr: round(before + inr), capInr: cfg.capInr });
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
