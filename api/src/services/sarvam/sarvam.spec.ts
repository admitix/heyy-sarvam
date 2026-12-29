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

/* ── Voices and spoken lines ────────────────────────────────────────── */
import { type GenerateOpts, LANGUAGES, checkSpoken, speak, spokenLine, spokenProblems, voiceId } from './sarvam';

describe('voices', () => {
    const saved = process.env.AI_ROUTE;
    afterEach(() => {
        registerFallback(null);
        if (saved === undefined) delete process.env.AI_ROUTE;
        else process.env.AI_ROUTE = saved;
    });
    const google = {
        name: 'google',
        voice: (l: string) => `${l}-Chirp3-HD-Kore`,
        speak: async (text: string) => ({ mp3: Buffer.from('mp3'), chars: text.length }),
    } as unknown as AiFallback;

    it('names the voice of the route: Bulbul on sarvam, the fallback voice on fallback', () => {
        registerFallback(google);
        process.env.AI_ROUTE = 'sarvam';
        expect(voiceId('mr-IN')).toBe('sarvam:bulbul:v4-flash:ritu_mr_narration');
        process.env.AI_ROUTE = 'fallback';
        expect(voiceId('mr-IN')).toBe('google:mr-IN-Chirp3-HD-Kore');
        expect(voiceId('xx')).toBe('google:en-IN-Chirp3-HD-Kore');
        registerFallback({ name: 'other' } as AiFallback);
        expect(voiceId('mr-IN')).toBe('other:default');
        registerFallback(null);
        expect(voiceId('mr-IN')).toBe('sarvam:bulbul:v4-flash:ritu_mr_narration');
    });

    it('reports the voice that actually spoke', async () => {
        registerFallback(google);
        process.env.AI_ROUTE = 'fallback';
        await expect(speak('नमस्कार', 'mr-IN', 'voice')).resolves.toMatchObject({ voice: 'google:mr-IN-Chirp3-HD-Kore', chars: 7 });
    });

    it('gives every language a persona of its own language tag (Odia personas are _or_)', () => {
        const tag: Record<string, string> = { 'od-IN': 'or' };
        for (const l of LANGUAGES) {
            if (!l.voice.includes('_')) continue;
            expect(l.voice.split('_')[1]).toBe(tag[l.code] ?? l.code.slice(0, 2));
        }
        expect(LANGUAGES.map((l) => l.voice)).not.toEqual(expect.arrayContaining(['gokul_ta_narration']));
        expect(LANGUAGES.map((l) => l.voice)).not.toEqual(expect.arrayContaining(['harpreet_pa_narration']));
    });
});

describe('spoken lines', () => {
    const usage = { input: 10, output: 5, cached: 0, thoughts: 0 };
    const answer = (data: unknown) => ({ data, usage, model: 'test-model' });
    const english = 'When analyzing a combined expression like three n squared, the n squared term dictates behavior at scale.';
    const good = {
        keep: ['analyze', 'combined expression', 'three n squared', 'n squared term', 'behavior', 'scale'],
        line: 'three n squared सारखं combined expression analyze करताना, scale वर behavior पूर्णपणे n squared termच ठरवतो.',
    };

    it('finds kept terms case-insensitively at a word start, with endings joined', () => {
        const a = checkSpoken({ keep: ['Term', 'Scale', 'graph', 'scale', ''], line: 'हा termचा scale वेगळा आहे, Graphs बघा.' });
        expect(a.keep).toEqual(['Term', 'Scale', 'graph']);
        expect(a.missing).toEqual([]);
        expect(a.native).toBeGreaterThan(0);
        expect(checkSpoken({ keep: ['combined expression', 'exponent'], line: 'combined expression चा घातांक' }).missing).toEqual(['exponent']);
        // A kept term inside another word does not count.
        expect(checkSpoken({ keep: ['term'], line: 'determine करा' }).missing).toEqual(['term']);
    });

    it('names the problems of a failing attempt', () => {
        expect(spokenProblems(checkSpoken({ keep: [], line: '' }), 'Marathi')).toEqual(['The line was empty.']);
        expect(spokenProblems(checkSpoken({ keep: ['coefficient'], line: 'गुणांक महत्त्वाचा नाही' }), 'Marathi')[0]).toContain('"coefficient"');
        expect(spokenProblems(checkSpoken({ keep: [], line: 'yacha coefficient mahatvacha nahi' }), 'Marathi')[0]).toContain('no Marathi words');
        expect(spokenProblems(checkSpoken(good), 'Marathi')).toEqual([]);
        expect(spokenProblems(checkSpoken({ keep: 'x', line: 42 }), 'Marathi')).toEqual(['The line was empty.']);
    });

    it('returns a passing line after one call', async () => {
        const ask = jest.fn(async (_o: GenerateOpts) => answer(good));
        const r = await spokenLine(english, 'mr-IN', { feature: 'voice', ask });
        expect(ask).toHaveBeenCalledTimes(1);
        expect(r).toMatchObject({ line: good.line, missing: [], retried: false, model: 'test-model' });
        expect(ask.mock.calls[0][0]).toMatchObject({ tier: 'fast', feature: 'voice' });
    });

    it('asks once more naming the missing terms, and keeps the better attempt', async () => {
        const bad = { keep: good.keep, line: 'तीन n वर्ग सारख्या संयुक्त अभिव्यक्तीचे विश्लेषण करताना scale वर behavior ठरते.' };
        const ask = jest.fn().mockResolvedValueOnce(answer(bad)).mockResolvedValueOnce(answer(good));
        const r = await spokenLine(english, 'mr-IN', { feature: 'voice', ask });
        expect(ask).toHaveBeenCalledTimes(2);
        const retry = ask.mock.calls[1][0].messages;
        expect(retry).toHaveLength(3);
        expect(retry[2].content).toContain('"combined expression"');
        expect(retry[2].content).toContain('"n squared term"');
        expect(r).toMatchObject({ line: good.line, missing: [], retried: true });
        expect(r.usage.input).toBe(20);
    });

    it('keeps the first attempt when the retry is worse or fails', async () => {
        const one = { keep: ['coefficient', 'exponent'], line: 'coefficient पेक्षा घातांक महत्त्वाचा.' };
        const worse = { keep: ['coefficient', 'exponent'], line: 'गुणांक पेक्षा घातांक महत्त्वाचा.' };
        let ask = jest.fn().mockResolvedValueOnce(answer(one)).mockResolvedValueOnce(answer(worse));
        await expect(spokenLine('The exponent matters more than the coefficient.', 'mr-IN', { feature: 'voice', ask })).resolves.toMatchObject({
            line: one.line,
            missing: ['exponent'],
            retried: true,
        });
        ask = jest.fn().mockResolvedValueOnce(answer(one)).mockRejectedValueOnce(new Error('down'));
        await expect(spokenLine('The exponent matters more than the coefficient.', 'mr-IN', { feature: 'voice', ask })).resolves.toMatchObject({ line: one.line });
    });

    it('fails when no attempt has a line, and leaves English alone', async () => {
        const ask = jest.fn(async () => answer({ keep: [], line: '' }));
        await expect(spokenLine(english, 'hi-IN', { feature: 'voice', ask })).rejects.toThrow('empty');
        expect(ask).toHaveBeenCalledTimes(2);
        const none = jest.fn();
        await expect(spokenLine(english, 'en-IN', { feature: 'voice', ask: none })).resolves.toMatchObject({ line: english, retried: false });
        expect(none).not.toHaveBeenCalled();
    });
});

import { dictateLanguage, fromDictateLanguage, parseResultText } from './sarvam';
describe('Dictate language codes', () => {
    it('sends Odia as or-IN (od-IN returns 400) and anything unknown as auto', () => {
        expect(dictateLanguage('od-IN')).toBe('or-IN');
        expect(dictateLanguage('mr-IN')).toBe('mr-IN');
        expect(dictateLanguage(undefined)).toBe('auto');
        expect(dictateLanguage('xx-IN')).toBe('auto');
    });
    it('reads or-IN back as od-IN', () => {
        expect(fromDictateLanguage('or-IN')).toBe('od-IN');
        expect(fromDictateLanguage('hi-IN')).toBe('hi-IN');
        expect(fromDictateLanguage(null)).toBeNull();
    });
});
describe('parseResultText (Document AI Parse results)', () => {
    it('orders pages by page_num and blocks by reading_order (shape of a real digitise result)', () => {
        const res = {
            job_id: 'j',
            type: 'digitise',
            status: 'completed',
            documents: [
                {
                    filename: 'syl.pdf',
                    pages: [
                        { page_num: 2, blocks: [{ block_id: 'p2-b1', text: 'Unit 2', layout_tag: 'section-title', reading_order: 1 }] },
                        {
                            page_num: 1,
                            blocks: [
                                { block_id: 'p1-b2', text: '1. Reflection of  light', layout_tag: 'paragraph', reading_order: 2 },
                                { block_id: 'p1-b1', text: 'Class 10 <b>Science</b>', layout_tag: 'headline', reading_order: 1 },
                                { block_id: 'p1-b3', text: '  ', layout_tag: 'paragraph', reading_order: 3 },
                            ],
                        },
                    ],
                },
            ],
        };
        expect(parseResultText(res)).toEqual({ text: 'Class 10 Science\n1. Reflection of light\n\nUnit 2', pages: 2 });
    });
    it('returns empty text for results without documents', () => {
        expect(parseResultText({})).toEqual({ text: '', pages: 0 });
    });
});

import { dubInr, dubJobBody, readExports } from './dubbing';
describe('Sarvam Dubbing', () => {
    it('prices ₹40 a minute per target language, whole seconds, plus GST', () => {
        expect(dubInr(15, 3)).toBeCloseTo(0.25 * 40 * 3 * 1.18, 6);
        expect(dubInr(14.2, 1)).toBeCloseTo((15 / 60) * 40 * 1.18, 6);
    });
    it('asks for a preset voice by default, sends Odia as or-IN and keeps editor_flow off', () => {
        const b = dubJobBody({ source: 'en-IN', targets: ['hi-IN', 'od-IN'], seconds: 15, jobName: 'demo' });
        expect(b).toMatchObject({ src_lang: 'en-IN', target_langs: ['hi-IN', 'or-IN'], voice_cloning: false, voice_id: 'ritu', register: 'modern-colloquial', editor_flow: false });
        expect(dubJobBody({ source: 'en-IN', targets: ['ta-IN'], seconds: 15, jobName: 'x', voice: null })).toMatchObject({ voice_cloning: true });
        expect(dubJobBody({ source: 'en-IN', targets: ['ta-IN'], seconds: 15, jobName: 'x', voice: null })).not.toHaveProperty('voice_id');
    });
    it('reads export-status entries; download_url is absent until an export completes', () => {
        const r = readExports({
            data: {
                exports: [
                    { target_language: 'hi-IN', export_type: 'video', status: 'completed', is_stale: false, download_url: 'https://x/hi.mp4' },
                    { target_language: 'or-IN', export_type: 'srt', status: 'in_progress', is_stale: false },
                ],
            },
        });
        expect(r).toEqual([
            { language: 'hi-IN', type: 'video', status: 'completed', url: 'https://x/hi.mp4', stale: false },
            { language: 'od-IN', type: 'srt', status: 'in_progress', url: null, stale: false },
        ]);
        expect(readExports({ data: { exports: null } })).toEqual([]);
    });
});
/* ── Per-feature routes, per-person cap, 105B translation ───────────── */
import { routeFor, primaryChain as routerChain } from '../ai/router';
import { PERSON_CAP_MESSAGE, PersonCapError, asPerson } from './budget';
import { translate as sarvamTranslateText } from './sarvam';
import { prompts } from '../../prompts';
describe('per-feature routes', () => {
    const sarvamEnv = { AI_ROUTE: 'sarvam', AI_FALLBACK_FEATURES: ' courses, Extras ' } as NodeJS.ProcessEnv;
    it('sends listed features to the fallback on the sarvam route only', () => {
        expect(routeFor('chat', 'courses', sarvamEnv)).toBe('fallback');
        expect(routeFor('decide', 'extras', sarvamEnv)).toBe('fallback');
        expect(routeFor('chat', 'coach', sarvamEnv)).toBe('sarvam');
        expect(routeFor('translate', 'translation', sarvamEnv)).toBe('sarvam');
        expect(routeFor('chat', undefined, sarvamEnv)).toBe('sarvam');
        expect(routeFor('chat', 'courses', { AI_ROUTE: 'sarvam' })).toBe('sarvam');
        const fb = { AI_ROUTE: 'fallback', AI_FALLBACK_FEATURES: 'courses' } as NodeJS.ProcessEnv;
        expect(routeFor('chat', 'courses', fb)).toBe('fallback');
        expect(routeFor('speak', 'voice', fb)).toBe('fallback');
    });
    it('routes embeddings by AI_EMBED_ROUTE alone, defaulting to AI_ROUTE', () => {
        expect(routeFor('embed', 'courses', { AI_ROUTE: 'sarvam', AI_FALLBACK_FEATURES: 'courses' })).toBe('sarvam');
        expect(routeFor('embed', 'coach', { AI_ROUTE: 'sarvam', AI_EMBED_ROUTE: 'fallback' })).toBe('fallback');
        expect(routeFor('embed', 'courses', { AI_ROUTE: 'fallback' })).toBe('fallback');
        expect(routeFor('embed', 'courses', { AI_ROUTE: 'fallback', AI_EMBED_ROUTE: 'sarvam' })).toBe('sarvam');
        expect(routeFor('embed', 'coach', { AI_ROUTE: 'sarvam', AI_EMBED_ROUTE: 'bogus' })).toBe('sarvam');
    });
    it('routes calls and ledger pre-checks by feature', async () => {
        const saved = { ...process.env };
        registerFallback({ name: 'fake', chain: ['google', 'azure'] } as unknown as AiFallback);
        process.env.AI_ROUTE = 'sarvam';
        process.env.AI_FALLBACK_FEATURES = 'courses';
        try {
            await expect(routed('chat', async () => 'sarvam', async (f) => f.name, 'courses')).resolves.toBe('fake');
            await expect(routed('chat', async () => 'sarvam', async (f) => f.name, 'coach')).resolves.toBe('sarvam');
            expect(routerChain(process.env, 'courses')).toEqual(['google', 'azure']);
            expect(routerChain(process.env, 'voice')).toEqual(['sarvam']);
            // Sarvam's courses share is used up, but courses are answered by Google: the pre-check passes.
            const env = { ...process.env, SARVAM_SHARE_COURSES_INR: '0' } as NodeJS.ProcessEnv;
            const l = new RouterLedger(new RouterStore(), () => env);
            await expect(l.ensure('courses')).resolves.toBeUndefined();
            await expect(l.ensure('courses', 0, 'sarvam')).rejects.toBeInstanceOf(RouterBudgetError);
        } finally {
            registerFallback(null);
            process.env = saved;
        }
    });
});
describe('per-person Sarvam cap', () => {
    const env = { PERSON_SARVAM_CAP_INR: '10' } as NodeJS.ProcessEnv;
    it('passes under the cap and refuses over it with HTTP 429', async () => {
        const l = new RouterLedger(new RouterStore(), () => env);
        await asPerson('acct-1', async () => {
            await expect(l.ensure('coach', 1, 'sarvam')).resolves.toBeUndefined();
            await l.record('coach', 9.5, 'sarvam');
            await expect(l.ensure('coach', 0.4, 'sarvam')).resolves.toBeUndefined();
            const err = await l.ensure('coach', 1, 'sarvam').catch((e) => e);
            expect(err).toBeInstanceOf(PersonCapError);
            expect(err).toBeInstanceOf(RouterBudgetError);
            expect(err.getStatus()).toBe(429);
            expect(err.message).toBe(PERSON_CAP_MESSAGE);
            expect(shouldFallBack(err)).toBe(false);
            await l.record('coach', 0.5, 'sarvam');
            await expect(l.ensure('coach', 0, 'sarvam')).rejects.toBeInstanceOf(PersonCapError);
        });
        // Another person, or no person (worker jobs), is not held back.
        await asPerson('acct-2', () => expect(l.ensure('coach', 1, 'sarvam')).resolves.toBeUndefined());
        await expect(l.ensure('coach', 1, 'sarvam')).resolves.toBeUndefined();
    });
    it('ignores other providers, no person and an unset cap', async () => {
        const store = new RouterStore();
        const l = new RouterLedger(store, () => env);
        await asPerson('acct-1', async () => {
            await l.record('courses', 50, 'google');
            await expect(l.ensure('courses', 5, 'google')).resolves.toBeUndefined();
            await expect(l.ensure('coach', 5, 'sarvam')).resolves.toBeUndefined();
        });
        expect(await store.personToday('acct-1')).toBe(0);
        await l.record('coach', 50, 'sarvam');
        expect(await store.personToday('acct-1')).toBe(0);
        // PERSON_SARVAM_CAP_INR unset: spend is still kept per person, nothing is refused for it.
        const store2 = new RouterStore();
        const off = new RouterLedger(store2, () => ({}));
        await asPerson('acct-1', async () => {
            await off.record('coach', 12, 'sarvam');
            await expect(off.ensure('coach', 1, 'sarvam')).resolves.toBeUndefined();
        });
        expect(await store2.personToday('acct-1')).toBe(12);
    });
});
describe('translation on Sarvam 105B', () => {
    const saved = { ...process.env };
    afterEach(() => {
        process.env = { ...saved };
        jest.restoreAllMocks();
        registerFallback(null);
    });
    it('sends the provider translate prompt to /v2/chat/completions, chunk by chunk', async () => {
        registerFallback(null);
        process.env.SARVAM_API_KEY = 'test-key';
        process.env.SARVAM_TRANSLATE_MODEL = 'sarvam-105b';
        const bodies: { url: string; body: any }[] = [];
        jest.spyOn(global, 'fetch').mockImplementation((async (url: string, init: any) => {
            const body = JSON.parse(init.body);
            bodies.push({ url, body });
            return new Response(JSON.stringify({ model: 'sarvam-105b', choices: [{ message: { content: `HI:${body.messages[1].content.trim()}` }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 50 } }), { status: 200 });
        }) as any);
        const text = `${'a'.repeat(4000)}\n\n${'b'.repeat(4000)}`;
        const out = await sarvamTranslateText(text, 'hi-IN', { feature: 'translation', script: 'latin' });
        expect(bodies).toHaveLength(2);
        for (const { url, body } of bodies) {
            expect(url).toBe('https://api.sarvam.ai/v2/chat/completions');
            expect(body.model).toBe('sarvam-105b');
            expect(body.messages[0]).toEqual({ role: 'system', content: prompts.language.translate('Hindi', 'latin') });
            expect(body.messages[1].role).toBe('user');
            expect(body.reasoning_effort).toBe('low');
        }
        expect(out.startsWith('HI:a')).toBe(true);
        expect(out).toContain('\n\nHI:b');
    });
    it('keeps Mayura on /translate', async () => {
        registerFallback(null);
        process.env.SARVAM_API_KEY = 'test-key';
        process.env.SARVAM_TRANSLATE_MODEL = 'mayura:v1';
        const urls: string[] = [];
        jest.spyOn(global, 'fetch').mockImplementation((async (url: string, init: any) => {
            urls.push(url);
            expect(JSON.parse(init.body)).toMatchObject({ model: 'mayura:v1', mode: 'code-mixed', output_script: 'roman' });
            return new Response(JSON.stringify({ translated_text: 'namaste' }), { status: 200 });
        }) as any);
        await expect(sarvamTranslateText('hello', 'hi-IN', { feature: 'translation', script: 'latin' })).resolves.toBe('namaste');
        expect(urls).toEqual(['https://api.sarvam.ai/translate']);
    });
});

import { sttFields, sttKeyterms } from './sarvam';
describe('Saaras options', () => {
    it('codemix mode and keyterms as one JSON field; unknown languages detect', () => {
        expect(sttFields({ language: 'hi-IN', mode: 'codemix', keyterms: ['queue', 'Queue', ' New  Delhi ', 'x'.repeat(65), ''] })).toEqual({
            model: 'saaras:v4',
            mode: 'codemix',
            language_code: 'hi-IN',
            keyterms: '["queue","New Delhi"]',
        });
        expect(sttFields({ language: 'auto' })).toEqual({ model: 'saaras:v4', mode: 'transcribe', language_code: 'unknown' });
    });
    it('at most 50 keyterms', () => {
        expect(sttKeyterms(Array.from({ length: 60 }, (_, i) => `t${i}`))).toHaveLength(50);
    });
});
