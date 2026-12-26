import { closeJson } from './sarvam';

describe('closeJson', () => {
    it('closes an object cut off after complete fields', () => {
        expect(closeJson('{\n  "decision": "answer",\n  "question": "What?"\n\n   ')).toEqual({ decision: 'answer', question: 'What?' });
    });
    it('closes open strings, arrays and objects', () => {
        expect(closeJson('{"a":[{"b":"x')).toEqual({ a: [{ b: 'x' }] });
    });
    it('drops a trailing comma', () => {
        expect(closeJson('{"a":1,')).toEqual({ a: 1 });
    });
    it('keeps escaped quotes inside strings', () => {
        expect(closeJson('{"a":"say \\"hi\\""')).toEqual({ a: 'say "hi"' });
    });
    it('returns null for text that is not a JSON object', () => {
        expect(closeJson('no json here')).toBeNull();
        expect(closeJson('{"a": tru')).toBeNull();
    });
});

import {
    BudgetError,
    MemoryLedgerStore,
    SarvamLedger,
    chatInr,
    crossed,
    dictateInr,
    embedInr,
    parseInr,
    prismInr,
    readBudgetConfig,
    refusal,
    sttInr,
    translateInr,
    ttsInr,
} from './budget';

describe('ledger prices (₹, list price + 18% GST)', () => {
    it('prices sarvam-105b tokens with cached input and reasoning billed as output', () => {
        // 1M fresh input ₹10, 1M cached ₹0.25, 1M output (reasoning included) ₹25, all + GST.
        expect(chatInr('sarvam-105b', { input: 2e6, cached: 1e6, output: 1e6 })).toBeCloseTo((10 + 0.25 + 25) * 1.18, 6);
    });
    it('prices gemma4 at its own rates', () => {
        expect(chatInr('gemma4', { input: 1e6, output: 1e6 })).toBeCloseTo((35 + 90) * 1.18, 6);
    });
    it('prices embeddings, Prism, speech, translation, Dictate and Document AI', () => {
        expect(embedInr(1e6)).toBeCloseTo(2 * 1.18, 6);
        expect(prismInr(1e6)).toBeCloseTo(4 * 1.18, 6);
        expect(ttsInr('bulbul:v4-flash', 1000)).toBeCloseTo(2 * 1.18, 6);
        expect(ttsInr('bulbul:v3', 1000)).toBeCloseTo(3 * 1.18, 6);
        expect(translateInr(1000)).toBeCloseTo(2 * 1.18, 6);
        expect(sttInr(60)).toBeCloseTo(0.49 * 1.18, 6);
        expect(dictateInr(30)).toBeCloseTo(0.25 * 1.18, 6);
        expect(parseInr(3)).toBeCloseTo(1.5 * 1.18, 6);
    });
});

describe('budget decision', () => {
    const cfg = readBudgetConfig({ SARVAM_DAILY_CAP_INR: '60' });
    it('reads defaults and env overrides', () => {
        expect(cfg.capInr).toBe(60);
        expect(cfg.shares).toEqual({ voice: 20, coach: 15, courses: 12, translation: 5, practice: 3, extras: 5 });
        expect(readBudgetConfig({ SARVAM_SHARE_COACH_INR: '2', SARVAM_PAUSED: 'true' })).toMatchObject({ paused: true, shares: { coach: 2 } });
    });
    it('allows a call under the cap and the share', () => {
        expect(refusal(cfg, { total: 10, byFeature: { coach: 5 } }, 'coach')).toBeNull();
    });
    it('refuses when paused, at the daily cap, or when the share is used', () => {
        expect(refusal({ ...cfg, paused: true }, { total: 0, byFeature: {} }, 'voice')).toBe('paused');
        expect(refusal(cfg, { total: 60, byFeature: {} }, 'voice')).toBe('daily_cap');
        expect(refusal(cfg, { total: 20, byFeature: { coach: 15 } }, 'coach')).toBe('share');
        expect(refusal(cfg, { total: 20, byFeature: { coach: 15 } }, 'voice')).toBeNull();
    });
    it('refuses a length-priced call whose estimate would cross the line', () => {
        expect(refusal(cfg, { total: 59.9, byFeature: {} }, 'voice', 0.2)).toBe('daily_cap');
        expect(refusal(cfg, { total: 10, byFeature: { translation: 4.9 } }, 'translation', 0.2)).toBe('share');
        expect(refusal(cfg, { total: 10, byFeature: { translation: 4.7 } }, 'translation', 0.2)).toBeNull();
    });
    it('finds the 50% and 80% alert levels crossed', () => {
        expect(crossed(60, 29, 31)).toEqual([50]);
        expect(crossed(60, 29, 49)).toEqual([50, 80]);
        expect(crossed(60, 31, 40)).toEqual([]);
    });
});

describe('SarvamLedger', () => {
    it('blocks after the first call under a tiny cap, and logs each alert once', async () => {
        const store = new MemoryLedgerStore();
        const claim = jest.spyOn(store, 'claimAlert');
        const l = new SarvamLedger(store, () => ({ SARVAM_DAILY_CAP_INR: '0.01' }));
        await expect(l.ensure('courses')).resolves.toBeUndefined();
        await l.record('courses', 0.02);
        await expect(l.ensure('courses')).rejects.toBeInstanceOf(BudgetError);
        await expect(l.ensure('voice')).rejects.toMatchObject({ reason: 'daily_cap' });
        expect(claim.mock.calls.map((c) => c[0])).toEqual([50, 80]);
        await l.record('courses', 0.02);
        expect(claim).toHaveBeenCalledTimes(2);
    });
    it('refuses everything while paused and answers HTTP 503', async () => {
        const l = new SarvamLedger(new MemoryLedgerStore(), () => ({ SARVAM_PAUSED: 'true' }));
        const err = await l.ensure('coach').catch((e) => e);
        expect(err).toBeInstanceOf(BudgetError);
        expect(err.getStatus()).toBe(503);
        expect(await l.allows('coach')).toBe(false);
    });
    it('keeps totals for a few seconds and re-reads the store after that', async () => {
        let now = 1_800_000_000_000;
        const store = new MemoryLedgerStore();
        const today = jest.spyOn(store, 'today');
        const l = new SarvamLedger(store, () => ({ SARVAM_BUDGET_CACHE_MS: '5000' }), () => now);
        await l.totals();
        await l.totals();
        expect(today).toHaveBeenCalledTimes(1);
        // Another process spent ₹14 on coach: seen once the cache expires.
        await store.add('coach', 14);
        now += 6000;
        expect((await l.totals()).byFeature.coach).toBe(14);
        await expect(l.ensure('coach', 2)).rejects.toMatchObject({ reason: 'share' });
    });
});

/* ── AI router (services/ai/router.ts) ──────────────────────────────── */

import { SarvamError } from './sarvam';
import { BudgetError as RouterBudgetError, MemoryLedgerStore as RouterStore, SarvamLedger as RouterLedger, budgetFor } from './budget';
import { type AiFallback, decision, defaultScript, mostlyLatin, registerFallback, routeOf, routed, scriptFor, shouldFallBack } from '../ai/router';

describe('AI router', () => {
    const fake = { name: 'fake' } as AiFallback;
    const saved = process.env.AI_ROUTE;
    afterEach(() => {
        registerFallback(null);
        if (saved === undefined) delete process.env.AI_ROUTE;
        else process.env.AI_ROUTE = saved;
    });

    it('reads AI_ROUTE, defaulting to sarvam', () => {
        expect(routeOf({})).toBe('sarvam');
        expect(routeOf({ AI_ROUTE: 'sarvam' })).toBe('sarvam');
        expect(routeOf({ AI_ROUTE: 'fallback' })).toBe('fallback');
        expect(routeOf({ AI_ROUTE: ' Fallback ' })).toBe('fallback');
        expect(routeOf({ AI_ROUTE: 'other' })).toBe('sarvam');
    });

    it('decides who answers from the route and the registered fallback', () => {
        expect(decision('fallback', false)).toBe('sarvam');
        expect(decision('sarvam', false)).toBe('sarvam');
        expect(decision('fallback', true)).toBe('fallback');
        expect(decision('sarvam', true)).toBe('sarvam-then-fallback');
        expect(decision('fallback', true, 'embed')).toBe('fallback');
        // Stored vectors come from one model: no mixing on a Sarvam error.
        expect(decision('sarvam', true, 'embed')).toBe('sarvam');
    });

    it('falls back on provider errors only', () => {
        expect(shouldFallBack(new SarvamError('no credits', 402))).toBe(true);
        expect(shouldFallBack(new SarvamError('rate limited', 429))).toBe(true);
        expect(shouldFallBack(new SarvamError('down', 503))).toBe(true);
        expect(shouldFallBack(new SarvamError('bad gateway', 502))).toBe(true);
        expect(shouldFallBack(new TypeError('fetch failed'))).toBe(true);
        expect(shouldFallBack(new SarvamError('Sarvam 105B failed'))).toBe(true);
        expect(shouldFallBack(new SarvamError('bad request', 400))).toBe(false);
        expect(shouldFallBack(new SarvamError('aborted'))).toBe(false);
        expect(shouldFallBack(new RouterBudgetError('daily_cap', 'coach'))).toBe(false);
    });

    it('sends every call to the fallback on the fallback route', async () => {
        registerFallback(fake);
        process.env.AI_ROUTE = 'fallback';
        const sarvam = jest.fn(async () => 'sarvam');
        await expect(routed('chat', sarvam, async (f) => f.name)).resolves.toBe('fake');
        expect(sarvam).not.toHaveBeenCalled();
    });

    it('tries Sarvam first on the sarvam route and falls back on a provider error', async () => {
        registerFallback(fake);
        process.env.AI_ROUTE = 'sarvam';
        await expect(routed('chat', async () => 'sarvam', async () => 'fake')).resolves.toBe('sarvam');
        await expect(
            routed('chat', async () => { throw new SarvamError('no credits', 402); }, async (f) => f.name),
        ).resolves.toBe('fake');
        await expect(
            routed('chat', async () => { throw new RouterBudgetError('share', 'coach'); }, async (f) => f.name),
        ).rejects.toBeInstanceOf(RouterBudgetError);
        await expect(
            routed('embed', async () => { throw new SarvamError('down', 503); }, async (f) => f.name),
        ).rejects.toThrow('down');
    });

    it('uses Sarvam alone when no fallback is registered', async () => {
        registerFallback(null);
        process.env.AI_ROUTE = 'fallback';
        await expect(routed('chat', async () => 'sarvam', async () => 'fake')).resolves.toBe('sarvam');
    });

    it('picks a default script per language', () => {
        expect(defaultScript('hi-IN')).toBe('latin');
        expect(defaultScript('mr-IN')).toBe('latin');
        expect(defaultScript('ta-IN')).toBe('native');
        expect(scriptFor('ta-IN', 'latin')).toBe('latin');
        expect(scriptFor('hi-IN', 'bogus')).toBe('latin');
        expect(mostlyLatin('Container ek box hai')).toBe(true);
        expect(mostlyLatin('Container एक बॉक्स है जिसमें')).toBe(false);
    });
});

describe('ledger providers', () => {
    it('keeps each provider to its own cap', async () => {
        const env = { SARVAM_DAILY_CAP_INR: '10', GOOGLE_DAILY_CAP_INR: '400' } as NodeJS.ProcessEnv;
        const l = new RouterLedger(new RouterStore(), () => env);
        await l.record('coach', 10, 'sarvam');
        await expect(l.ensure('coach', 0, 'sarvam')).rejects.toBeInstanceOf(RouterBudgetError);
        await expect(l.ensure('coach', 0, 'google')).resolves.toBeUndefined();
        await l.record('coach', 400, 'google');
        await expect(l.ensure('coach', 0, 'google')).rejects.toBeInstanceOf(RouterBudgetError);
        expect((await l.totals('google')).total).toBe(400);
        expect((await l.totals('sarvam')).total).toBe(10);
    });

    it('gives other providers one cap and no feature shares', () => {
        expect(budgetFor('google', {}).capInr).toBe(400);
        expect(budgetFor('google', { GOOGLE_DAILY_CAP_INR: '50' }).shares.voice).toBe(50);
        expect(budgetFor('google', { GOOGLE_PAUSED: 'true' }).paused).toBe(true);
        expect(budgetFor('sarvam', {}).capInr).toBe(60);
    });
});
