import { createContextLogger } from '../../logger/winston.logger';
import type { Feature } from '../sarvam/budget';
import type { GenerateOpts, HeardWord, PrismAnswer, PrismQuestion } from '../sarvam/sarvam';

/**
 * Which provider answers a model call. Sarvam AI is the primary provider; a fallback provider (registered at startup by
 * the private core, src/core/providers) can take every call or only the calls Sarvam fails.
 *
 * AI_ROUTE (default 'sarvam'):
 *   - 'sarvam':   Sarvam first. A provider error (network, timeout, 5xx, 402 no credits, 429 after retries, key not
 *                 set) sends the call to the fallback. A BudgetError (our own ledger refusing the call), an abort or
 *                 another 4xx does not. Embeddings never fall back here: stored vectors come from one model, and a
 *                 vector from another model cannot be compared with them.
 *   - 'fallback': every call goes to the fallback.
 * AI_FALLBACK_FEATURES (e.g. 'courses'): on the sarvam route, calls billed to a listed feature go to the fallback.
 * AI_EMBED_ROUTE ('sarvam' | 'fallback', default AI_ROUTE): the route of every embedding (routeFor).
 * With no fallback registered, every call goes to Sarvam as before, whatever AI_ROUTE says.
 *
 * Every call names a tier, so the fallback can pick a model of the right size:
 *   - 'strong': course plan and week outlines, lesson review, evaluators (Hey Coach reviewer)
 *   - 'fast':   lesson writing, tutor plans, practice, translation, the Hey Coach teacher (the default)
 *   - 'lite':   intake, guard, judge, matcher, grading, safety, decisions
 */
export type Tier = 'strong' | 'fast' | 'lite';
export type Route = 'sarvam' | 'fallback';
export const TIERS: readonly Tier[] = ['strong', 'fast', 'lite'];
export const isTier = (v: unknown): v is Tier => typeof v === 'string' && (TIERS as readonly string[]).includes(v);

export const routeOf = (env: NodeJS.ProcessEnv = process.env): Route =>
    (env.AI_ROUTE || '').trim().toLowerCase() === 'fallback' ? 'fallback' : 'sarvam';
/**
 * AI_FALLBACK_FEATURES (comma list of ledger features, e.g. 'courses'): with AI_ROUTE=sarvam, calls billed to a listed
 * feature go to the fallback (Google, then Azure) instead of Sarvam. Empty by default.
 */
export const fallbackFeatures = (env: NodeJS.ProcessEnv = process.env): string[] =>
    (env.AI_FALLBACK_FEATURES || '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
/**
 * AI_EMBED_ROUTE ('sarvam' | 'fallback', default AI_ROUTE): where embeddings go, whatever their feature. Stored
 * vectors come from one model, so every embedding follows this one setting.
 */
export function embedRouteOf(env: NodeJS.ProcessEnv = process.env): Route {
    const v = (env.AI_EMBED_ROUTE || '').trim().toLowerCase();
    return v === 'fallback' ? 'fallback' : v === 'sarvam' ? 'sarvam' : routeOf(env);
}
/**
 * The route of one call of `kind` billed to `feature`: embeddings follow AI_EMBED_ROUTE; everything else follows
 * AI_ROUTE, except that on the sarvam route a feature listed in AI_FALLBACK_FEATURES goes to the fallback.
 */
export function routeFor(kind: string, feature: Feature | string | undefined, env: NodeJS.ProcessEnv = process.env): Route {
    if (kind === 'embed') return embedRouteOf(env);
    if (routeOf(env) === 'fallback') return 'fallback';
    return feature && fallbackFeatures(env).includes(String(feature).toLowerCase()) ? 'fallback' : 'sarvam';
}

/* ── Code-mixed language and script ─────────────────────────────────── */

/**
 * The script a learner reads a non-English language in: 'native' (Devanagari, Tamil, ...) or 'latin' (romanised, as in
 * "Hinglish"). Default 'latin' for Hindi, Marathi, Punjabi and Gujarati, where romanised chat is everyday writing;
 * 'native' for Bengali, Tamil, Telugu, Kannada, Malayalam and Odia, where learners read their own script more easily.
 */
export type Script = 'native' | 'latin';
export const SCRIPTS: readonly Script[] = ['native', 'latin'];
const LATIN_DEFAULT = new Set(['hi-IN', 'mr-IN', 'pa-IN', 'gu-IN']);
export const isScript = (v: unknown): v is Script => v === 'native' || v === 'latin';
export const defaultScript = (lang: string): Script => (LATIN_DEFAULT.has(lang) ? 'latin' : 'native');
export const scriptFor = (lang: string, script?: string | null): Script => (isScript(script) ? script : defaultScript(lang));

/** True when most letters of `text` are Latin (a romanised Indian language, or English). */
export function mostlyLatin(text: string): boolean {
    const latin = (text.match(/[A-Za-z]/g) ?? []).length;
    const other = (text.match(/[\u0900-\u0DFF]/g) ?? []).length;
    return latin > 0 && latin >= other * 2;
}

/* ── The fallback provider's surface ────────────────────────────────── */

export type ChatOpts = Omit<GenerateOpts, 'model'> & { tier: Tier };
export type ChatResult = {
    text: string;
    usage: { input: number; output: number; cached: number; thoughts: number };
    model: string;
    finishReason: string;
};
export type Verdict = { safe: boolean; category: string; reason: string; model: string; usd: number };

export interface AiFallback {
    /** The provider's name, written to the ledger with every cost ('google', 'azure'). */
    readonly name: string;
    /** The voice this provider speaks a language in (e.g. 'mr-IN-Chirp3-HD-Kore'), so clips are named by the voice. */
    voice?(language: string): string;
    /**
     * When the fallback is itself a chain of providers (Google, then Azure), their names in the order they are tried.
     * Omitted for a single provider.
     */
    readonly chain?: readonly string[];
    /** The embedding model, so stored vectors can be checked against it. */
    readonly embedModel: string;
    /** Text, or JSON when `schema` (strict) or `json` is set; the caller parses and repairs JSON. */
    chat(o: ChatOpts): Promise<ChatResult>;
    /** 768 numbers, unit length (the dot product is the cosine similarity). */
    embed(text: string, o: { feature: Feature; signal?: AbortSignal }): Promise<{ vector: number[]; tokens: number }>;
    /** MP3 in the language's voice; word timings when the provider gives them. */
    speak(text: string, language: string, o: { feature: Feature; signal?: AbortSignal }): Promise<{ mp3: Buffer; chars: number; words?: HeardWord[] }>;
    /** `language` undefined: detect it among the supported languages. Words with times when `words` is set. */
    transcribe(
        audio: Buffer,
        o: { mimeType: string; language?: string; feature: Feature; signal?: AbortSignal; seconds?: number; words?: boolean },
    ): Promise<{ text: string; language: string | null; confidence: number; words: HeardWord[] }>;
    /** Code-mixed: everyday words in the target language, technical words in English, in the chosen script. */
    translate(text: string, target: string, o: { source: string; script: Script; feature: Feature; signal?: AbortSignal }): Promise<string>;
    /** A probability for every option of every question (the Sarvam Prism shape). */
    decide(
        state: string | Record<string, unknown>,
        questions: Record<string, PrismQuestion>,
        o: { feature: Feature; signal?: AbortSignal },
    ): Promise<{ answers: Record<string, PrismAnswer>; tokens: number; model: string }>;
    /** A short recording as clean text (punctuation, no fillers). */
    dictate(
        audio: Buffer,
        o: { mimeType: string; language?: string; context?: string; feature: Feature; signal?: AbortSignal },
    ): Promise<{ text: string; language: string | null; seconds: number }>;
    /** A PDF or page image as plain text in reading order. */
    parseDocument(file: Buffer, o: { mimeType: string; pages: number; feature: Feature; signal?: AbortSignal }): Promise<{ text: string; pages: number }>;
    /** The content checked against `policy` (the prompt pack's safety prompt). */
    safety(kind: string, content: string, o: { policy: string; feature: Feature; signal?: AbortSignal }): Promise<Verdict>;
}

/* ── Registry ───────────────────────────────────────────────────────── */

const log = createContextLogger('AiRouter');
const PRIVATE_PROVIDERS = '../../core/providers';
let registered: AiFallback | null = null;
let loaded = false;

/** Called by the private core when it loads (src/core/providers/index.ts). */
export function registerFallback(f: AiFallback | null): void {
    registered = f;
    loaded = true;
}

/**
 * The registered fallback, loading the private providers on first use. Only a missing src/core falls back to none;
 * an error inside a present provider still fails.
 */
export function fallbackProvider(): AiFallback | null {
    if (!loaded) {
        loaded = true;
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            require(PRIVATE_PROVIDERS);
        } catch (err: any) {
            if (!(err?.code === 'MODULE_NOT_FOUND' && String(err.message).includes(`'${PRIVATE_PROVIDERS}'`))) throw err;
        }
    }
    return registered;
}

/** The provider that answers a call of `kind` and `feature` first under the current routes: 'sarvam', or the fallback's name. */
export function primaryProvider(env: NodeJS.ProcessEnv = process.env, feature?: Feature, kind = 'chat'): string {
    const f = routeFor(kind, feature, env) === 'fallback' ? fallbackProvider() : null;
    return f ? f.name : 'sarvam';
}

/**
 * The providers that may answer first under the current route, in order: ['sarvam'], or the fallback's chain (e.g.
 * ['google', 'azure']). A ledger check that names no provider passes when any of them has budget left.
 */
export function primaryChain(env: NodeJS.ProcessEnv = process.env, feature?: Feature): string[] {
    const f = routeFor('chat', feature, env) === 'fallback' ? fallbackProvider() : null;
    return f ? [...(f.chain?.length ? f.chain : [f.name])] : ['sarvam'];
}

/** Logs the active route once, at startup. */
export function logRoute(env: NodeJS.ProcessEnv = process.env): void {
    const f = fallbackProvider();
    const route = routeOf(env);
    const names = f ? (f.chain?.length ? f.chain : [f.name]).join(', then ') : '';
    if (!f) {
        log.info(`AI route: sarvam only (AI_ROUTE=${route}, no fallback provider registered).`);
        return;
    }
    const listed = fallbackFeatures(env);
    const overrides =
        route === 'sarvam' && listed.length ? ` Features on the fallback (AI_FALLBACK_FEATURES): ${listed.join(', ')} -> ${names}.` : '';
    const embed = ` Embeddings (AI_EMBED_ROUTE=${(env.AI_EMBED_ROUTE || '').trim() || 'unset'}): ${embedRouteOf(env) === 'fallback' ? `${f.name} (${f.embedModel})` : 'sarvam'}.`;
    if (route === 'fallback') log.info(`AI route: fallback, every call goes to ${names}.${embed}`);
    else log.info(`AI route: sarvam first, ${names} on provider errors.${overrides}${embed}`);
}

/* ── Routing ────────────────────────────────────────────────────────── */

/**
 * True when a failed Sarvam call should go to the fallback: network errors and timeouts, 5xx, 402 and 429 (after
 * send()'s retries), and a missing key. Never our own budget refusal, an abort, or another 4xx.
 */
export function shouldFallBack(err: unknown): boolean {
    const e = err as { name?: string; status?: number; message?: string } | null;
    if (!e || e.name === 'BudgetError' || e.name === 'AbortError') return false;
    if (/^aborted$/.test(String(e.message ?? ''))) return false;
    const status = typeof e.status === 'number' ? e.status : undefined;
    if (status === undefined) return true;
    return status === 402 || status === 429 || status >= 500;
}

export type Decision = 'sarvam' | 'fallback' | 'sarvam-then-fallback';

/** Who answers a call of `kind`, from the route and whether a fallback is registered. */
export function decision(route: Route, hasFallback: boolean, kind = 'chat'): Decision {
    if (!hasFallback) return 'sarvam';
    if (route === 'fallback') return 'fallback';
    return kind === 'embed' ? 'sarvam' : 'sarvam-then-fallback';
}

/**
 * Runs one call through the route of its `kind` and `feature` (routeFor): `sarvam` and/or `fallback` (given the
 * registered provider).
 */
export async function routed<T>(
    kind: string,
    sarvam: () => Promise<T>,
    fallback: (f: AiFallback) => Promise<T>,
    feature?: Feature,
): Promise<T> {
    const f = fallbackProvider();
    const d = decision(routeFor(kind, feature), Boolean(f), kind);
    if (d === 'sarvam') return sarvam();
    if (d === 'fallback') return fallback(f!);
    try {
        return await sarvam();
    } catch (err) {
        if (!shouldFallBack(err)) throw err;
        log.warn('sarvam call failed, using fallback', {
            kind,
            provider: f!.name,
            status: (err as { status?: number })?.status,
            error: String((err as Error)?.message ?? err).slice(0, 160),
        });
        return fallback(f!);
    }
}
