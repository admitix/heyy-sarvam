/**
 * Sarvam AI over REST (https://api.sarvam.ai). Every model call in heyy.coach goes through this file:
 *   - Sarvam 105B (Token Factory, POST /v2/chat/completions): intake, course plans, lessons, reviews, tutor plans,
 *     practice, grading and Hey Coach answers. Structured answers use strict JSON Schema.
 *   - EmbeddingGemma 2 (Token Factory, POST /v2/embeddings): matching a request or a question to existing ones.
 *   - Saaras v4 (POST /speech-to-text): the learner's spoken question, in any of the supported Indian languages.
 *   - Bulbul (POST /text-to-speech): the tutor's and Hey Coach's voice. Clips are made on demand, never in advance.
 *   - Sarvam Translate (POST /translate): lesson text and Hey Coach answers.
 *   - Spoken lines (spokenLine, on Sarvam 105B): tutor lines put into the learner's language as a teacher says them.
 *   - Sarvam Prism (Decisions API, POST /v2/systemone): calibrated yes/no decisions (same course? answer or decline?).
 *   - Dictate (POST /v2/dictate): a spoken practice answer as clean text.
 *   - Document AI Parse (POST /doc-ai/v1/job/parse): a syllabus or notes as text, to start a course from.
 *   - Dubbing (Content Studio, /dubbing/jobs): a product video in other languages; in dubbing.ts, on send() here.
 *
 * Every call names the feature it is for and goes through the rupee ledger (budget.ts): it is refused before it is
 * sent when the day's cap or the feature's share is used up, and its cost is recorded after it succeeds.
 *
 * Every public function here goes through the AI router (services/ai/router.ts): with AI_ROUTE=fallback the
 * registered fallback provider answers instead, and with AI_ROUTE=sarvam it answers when Sarvam fails.
 *
 * The key is read from SARVAM_API_KEY (never logged). Requests retry on network errors, 429 and 5xx with backoff;
 * 402 (no credits) and other 4xx fail at once.
 */
import {
    type Feature,
    chatInr,
    dictateInr,
    embedInr,
    ledger,
    parseInr,
    prismInr,
    sttInr,
    translateInr,
    ttsInr,
} from './budget';
import { createContextLogger } from '../../logger/winston.logger';
import { type AiFallback, fallbackProvider, primaryProvider, routed, scriptFor, type Script, type Tier } from '../ai/router';
import { prompts } from '../../prompts';

const log = createContextLogger('Sarvam');
/** Requests sent to api.sarvam.ai by this process (each logged at debug level as "sarvam request"). */
export let sarvamRequests = 0;

export const SARVAM_BASE = 'https://api.sarvam.ai';

export class SarvamError extends Error {
    constructor(
        message: string,
        readonly status?: number,
    ) {
        super(message);
        this.name = 'SarvamError';
    }
}

export const sarvamConfigured = (env: NodeJS.ProcessEnv = process.env) => Boolean((env.SARVAM_API_KEY || '').trim());

function key(): string {
    const k = (process.env.SARVAM_API_KEY || '').trim();
    if (!k) throw new SarvamError('SARVAM_API_KEY is not set', 503);
    return k;
}

type PostOpts = {
    signal?: AbortSignal;
    attemptMs?: number;
    attempts?: number;
    what: string;
    /** The ledger feature this call is billed to. */
    feature: Feature;
    /** ₹ the call is expected to cost; checked against the budget before it is sent (0 for token-priced calls). */
    estimateInr?: number;
    /** ₹ the call cost, from its answer (defaults to the estimate). */
    cost?: (answer: any) => number;
};

/**
 * POST JSON or multipart with retries on network errors, 429 and 5xx (exponential backoff, honours Retry-After).
 * The ledger is asked first (BudgetError when the budget is used up) and told the cost after a success.
 */
async function post(path: string, body: unknown, o: PostOpts): Promise<any> {
    await ledger.ensure(o.feature, o.estimateInr ?? 0, 'sarvam');
    const j = await send('POST', path, body, o);
    const inr = o.cost ? o.cost(j) : (o.estimateInr ?? 0);
    // The call already succeeded: a ledger write that fails must not lose its answer.
    await ledger.record(o.feature, Number.isFinite(inr) ? inr : 0).catch(() => undefined);
    return j;
}

/** A GET that costs nothing (job status and results). */
const getJson = (path: string, o: Pick<PostOpts, 'signal' | 'attemptMs' | 'attempts' | 'what'>) => send('GET', path, undefined, o);

/**
 * One request to api.sarvam.ai with the key, retries and timeouts above, and no ledger (callers that are billed go
 * through post, or ask the ledger themselves, as dubbing.ts does).
 */
export async function send(method: 'GET' | 'POST', path: string, body: unknown, o: Pick<PostOpts, 'signal' | 'attemptMs' | 'attempts' | 'what'>): Promise<any> {
    sarvamRequests++;
    log.debug('sarvam request', { method, path, what: o.what });
    const attempts = Math.max(1, Math.min(6, o.attempts ?? 3));
    const attemptMs = o.attemptMs ?? 60_000;
    const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
    let last: unknown;
    for (let attempt = 0; attempt < attempts; attempt++) {
        if (o.signal?.aborted) throw new SarvamError('aborted');
        let res: Response | null = null;
        try {
            res = await fetch(`${SARVAM_BASE}${path}`, {
                method,
                headers: { 'api-subscription-key': key(), ...(multipart || method === 'GET' ? {} : { 'Content-Type': 'application/json' }) },
                body: method === 'GET' ? undefined : multipart ? (body as FormData) : JSON.stringify(body),
                signal: o.signal
                    ? AbortSignal.any([o.signal, AbortSignal.timeout(attemptMs)])
                    : AbortSignal.timeout(attemptMs),
            });
        } catch (e) {
            last = e;
        }
        if (res?.ok) {
            try {
                return await res.json();
            } catch (e) {
                last = e;
            }
        } else if (res) {
            const text = (await res.text().catch(() => '')).slice(0, 300);
            if (res.status !== 429 && res.status < 500) throw new SarvamError(`${o.what} ${res.status}: ${text}`, res.status);
            last = new SarvamError(`${o.what} ${res.status}: ${text}`, res.status);
        }
        if (o.signal?.aborted) throw new SarvamError('aborted');
        if (attempt === attempts - 1) break;
        const hinted = res?.status === 429 ? Number(res.headers.get('retry-after')) * 1000 || 0 : 0;
        await new Promise((r) => setTimeout(r, Math.min(10_000, Math.max(hinted, 700 * 2 ** attempt))));
    }
    throw last instanceof Error ? last : new SarvamError(`${o.what} failed`);
}

/* ── Sarvam 105B (chat) ─────────────────────────────────────────────── */

export const CHAT_MODEL = () => process.env.SARVAM_CHAT_MODEL || 'sarvam-105b';

export type Effort = 'low' | 'medium' | 'high';
export type LlmUsage = { input: number; output: number; cached: number; thoughts: number };

/** Maps the effort names callers use (none/minimal/low/medium/high/xhigh) to Sarvam's reasoning_effort. */
export function effortOf(effort?: string): Effort | undefined {
    switch ((effort || '').toLowerCase()) {
        case 'none':
        case 'minimal':
        case 'low':
            return 'low';
        case 'medium':
            return 'medium';
        case 'high':
        case 'xhigh':
            return 'high';
        default:
            return undefined;
    }
}

export type GenerateOpts = {
    /** The ledger feature this call is billed to. */
    feature: Feature;
    /** The model size a fallback provider uses for this call (default 'fast'); Sarvam uses `model`. */
    tier?: Tier;
    model?: string;
    system?: string;
    /** Either one user turn, or a conversation. */
    user?: string;
    messages?: { role: 'user' | 'assistant'; content: string }[];
    maxTokens?: number;
    temperature?: number;
    effort?: Effort;
    /** JSON Schema; when set, the answer must follow it (response_format json_schema, strict). */
    schema?: Record<string, unknown>;
    schemaName?: string;
    /** JSON mode without a schema. */
    json?: boolean;
    signal?: AbortSignal;
    attemptMs?: number;
    attempts?: number;
};

/** Strict mode wants every object closed and every property required; the callers' schemas already are. */
function strictSchema(s: any): any {
    if (!s || typeof s !== 'object') return s;
    if (Array.isArray(s)) return s.map(strictSchema);
    const out: any = { ...s };
    if (out.type === 'object' && out.properties) {
        out.additionalProperties = false;
        out.required = Object.keys(out.properties);
        out.properties = Object.fromEntries(Object.entries(out.properties).map(([k, v]) => [k, strictSchema(v)]));
    }
    if (out.items) out.items = strictSchema(out.items);
    if (out.anyOf) out.anyOf = out.anyOf.map(strictSchema);
    return out;
}

const usageOf = (j: any): LlmUsage => ({
    input: Number(j?.usage?.prompt_tokens ?? 0),
    output: Number(j?.usage?.completion_tokens ?? 0),
    cached: Number(j?.usage?.prompt_tokens_details?.cached_tokens ?? 0),
    thoughts: Number(j?.usage?.completion_tokens_details?.reasoning_tokens ?? 0),
});

export async function llmGenerate(
    o: GenerateOpts,
): Promise<{ text: string; usage: LlmUsage; model: string; finishReason: string }> {
    return routed(
        'chat',
        () => sarvamGenerate(o),
        (f) => {
            const { model: _model, ...rest } = o;
            return f.chat({ ...rest, tier: o.tier ?? 'fast' });
        },
        o.feature,
    );
}

async function sarvamGenerate(
    o: GenerateOpts,
): Promise<{ text: string; usage: LlmUsage; model: string; finishReason: string }> {
    const model = o.model || CHAT_MODEL();
    const turns = o.messages ?? [{ role: 'user' as const, content: o.user ?? '' }];
    const body: Record<string, unknown> = {
        model,
        messages: [...(o.system ? [{ role: 'system', content: o.system }] : []), ...turns],
        max_tokens: o.maxTokens ?? 2048,
    };
    if (o.temperature !== undefined) body.temperature = o.temperature;
    if (o.effort) body.reasoning_effort = o.effort;
    if (o.schema) {
        body.response_format = {
            type: 'json_schema',
            json_schema: { name: o.schemaName || 'answer', schema: strictSchema(o.schema), strict: true },
        };
    } else if (o.json) {
        body.response_format = { type: 'json_object' };
    }
    const j = await post('/v2/chat/completions', body, {
        signal: o.signal,
        attemptMs: o.attemptMs,
        attempts: o.attempts,
        what: `Sarvam ${model}`,
        feature: o.feature,
        cost: (a) => chatInr(model, usageOf(a)),
    });
    const choice = j?.choices?.[0];
    const finishReason = String(choice?.finish_reason ?? '');
    if (finishReason === 'content_filter') throw new SarvamError('generation stopped (content_filter)');
    return { text: String(choice?.message?.content ?? '').trim(), usage: usageOf(j), model: String(j?.model ?? model), finishReason };
}

/** A JSON value whose text was cut off after complete content: closes open strings, arrays and objects. */
export function closeJson(raw: string): unknown | null {
    const s = raw.trim();
    if (!s.startsWith('{')) return null;
    const stack: string[] = [];
    let inStr = false;
    let esc = false;
    for (const ch of s) {
        if (inStr) {
            if (esc) esc = false;
            else if (ch === '\\') esc = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === '{' || ch === '[') stack.push(ch === '{' ? '}' : ']');
        else if (ch === '}' || ch === ']') stack.pop();
    }
    let tail = inStr ? '"' : '';
    let body = s;
    if (!inStr) body = body.replace(/,\s*$/, '');
    tail += stack.reverse().join('');
    try {
        return JSON.parse(body + tail);
    } catch {
        return null;
    }
}
export async function llmJson<T>(o: GenerateOpts): Promise<{ data: T; usage: LlmUsage; model: string }> {
    const r = await llmGenerate(o.schema ? o : { ...o, json: true });
    const raw = r.text;
    if (!raw) throw new SarvamError(`empty answer (finish_reason=${r.finishReason || 'unknown'})`);
    try {
        return { data: JSON.parse(raw) as T, usage: r.usage, model: r.model };
    } catch {
        const m = raw.match(/\{[\s\S]*\}/);
        if (m) {
            try {
                return { data: JSON.parse(m[0]) as T, usage: r.usage, model: r.model };
            } catch {
                /* fall through */
            }
        }
        // Strict decoding sometimes stops before the closing brackets and pads with whitespace to the token limit:
        // the content is complete, so close it.
        const closed = closeJson(raw);
        if (closed !== null) return { data: closed as T, usage: r.usage, model: r.model };
        throw new SarvamError(`answer was not JSON (finish_reason=${r.finishReason || 'unknown'})`);
    }
}

/* ── EmbeddingGemma 2 (Token Factory embeddings) ────────────────────── */

export const EMBED_MODEL = () => process.env.SARVAM_EMBED_MODEL || 'embeddinggemma-2';
export const EMBED_DIMS = 768;

/** One vector for comparing texts by meaning (unit length, so the dot product is the cosine similarity). */
export async function embedText(text: string, feature: Feature, signal?: AbortSignal): Promise<{ vector: number[]; tokens: number }> {
    return routed('embed', () => sarvamEmbed(text, feature, signal), (f) => f.embed(text, { feature, signal }), feature);
}

async function sarvamEmbed(text: string, feature: Feature, signal?: AbortSignal): Promise<{ vector: number[]; tokens: number }> {
    const j = await post(
        '/v2/embeddings',
        { model: EMBED_MODEL(), input: [`task: sentence similarity | query: ${text.slice(0, 6000)}`] },
        { signal, attemptMs: 30_000, what: 'Sarvam embeddings', feature, cost: (a) => embedInr(tokensOf(a)) },
    );
    const vector = j?.data?.[0]?.embedding;
    if (!Array.isArray(vector) || vector.length !== EMBED_DIMS) throw new SarvamError('embeddings returned no vector');
    return { vector, tokens: tokensOf(j) };
}
const tokensOf = (j: any) => Number(j?.usage?.prompt_tokens ?? j?.usage?.total_tokens ?? 0);

/* ── Languages and voices ───────────────────────────────────────────── */

/**
 * The languages heyy.coach teaches in. Each has one female Bulbul voice, the same persona for every line of a lesson:
 * Ritu for English, Hindi and Marathi, and a v4 Flash persona made for the language elsewhere. Punjabi has no female
 * v4 persona (all three measure as male voices), so it uses the Bulbul v3 speaker Sarvam recommends for Punjabi.
 * Genders: docs.sarvam.ai text-to-speech voices and change-the-speaker-voice (v3 names; v4 personas re-record them);
 * personas the docs do not label (Meenakshi, Chaitra, Anagha, Jyotirmayee) were checked by the pitch of their
 * published samples (200-270 Hz, female; the male Gokul and Harpreet samples are 120-130 Hz).
 * Every code here works on Saaras v4, Sarvam Translate and Sarvam 105B; Odia is od-IN with *_or_* personas.
 */
export const LANGUAGES = [
    { code: 'en-IN', name: 'English', native: 'English', tts: 'bulbul:v4-flash', voice: 'ritu_en_edtech' },
    { code: 'hi-IN', name: 'Hindi', native: 'हिन्दी', tts: 'bulbul:v4-flash', voice: 'ritu_hi_edtech' },
    { code: 'bn-IN', name: 'Bengali', native: 'বাংলা', tts: 'bulbul:v4-flash', voice: 'roopa_bn_conversational' },
    { code: 'ta-IN', name: 'Tamil', native: 'தமிழ்', tts: 'bulbul:v4-flash', voice: 'meenakshi_ta_narration' },
    { code: 'te-IN', name: 'Telugu', native: 'తెలుగు', tts: 'bulbul:v4-flash', voice: 'kavitha_te_narration' },
    { code: 'kn-IN', name: 'Kannada', native: 'ಕನ್ನಡ', tts: 'bulbul:v4-flash', voice: 'chaitra_kn_narration' },
    { code: 'ml-IN', name: 'Malayalam', native: 'മലയാളം', tts: 'bulbul:v4-flash', voice: 'anagha_ml_companion' },
    { code: 'mr-IN', name: 'Marathi', native: 'मराठी', tts: 'bulbul:v4-flash', voice: 'ritu_mr_narration' },
    { code: 'gu-IN', name: 'Gujarati', native: 'ગુજરાતી', tts: 'bulbul:v4-flash', voice: 'pooja_gu_conversational' },
    { code: 'pa-IN', name: 'Punjabi', native: 'ਪੰਜਾਬੀ', tts: 'bulbul:v3', voice: 'roopa' },
    { code: 'od-IN', name: 'Odia', native: 'ଓଡ଼ିଆ', tts: 'bulbul:v4-flash', voice: 'jyotirmayee_or_edtech' },
] as const;
export type LanguageCode = (typeof LANGUAGES)[number]['code'];
export const isLanguage = (v: unknown): v is LanguageCode => typeof v === 'string' && LANGUAGES.some((l) => l.code === v);
export const languageOf = (code: string | null | undefined) => LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];

/** A fallback provider that names its voice per language (Google: 'mr-IN-Chirp3-HD-Kore'). */
type VoicedFallback = AiFallback & { voice?: (language: string) => string };

/** The voice a provider speaks `language` in: 'sarvam:bulbul:v4-flash:ritu_mr_narration', 'google:mr-IN-Chirp3-HD-Kore'. */
function voiceOf(language: string, f: VoicedFallback | null): string {
    if (!f) {
        const l = languageOf(language);
        return `sarvam:${l.tts}:${l.voice}`;
    }
    return `${f.name}:${f.voice?.(isLanguage(language) ? language : 'en-IN') ?? 'default'}`;
}

/**
 * The voice that speaks `language` first under the current route (AI_ROUTE), as voiceOf names it. Stored clips carry
 * it in their name, so a change of route or voice makes new clips instead of mixing two voices in one lesson.
 */
export const voiceId = (language: string, feature: Feature = 'voice'): string =>
    voiceOf(language, primaryProvider(process.env, feature, 'speak') === 'sarvam' ? null : (fallbackProvider() as VoicedFallback | null));

/* ── Bulbul (text to speech) ────────────────────────────────────────── */

/** Bulbul reads up to this many characters per request; longer text is split on sentence ends. */
const TTS_CHUNK = 450;

export function speechChunks(text: string, size = TTS_CHUNK): string[] {
    const sentences = text.match(/[^.!?।॥\n]+[.!?।॥\n]*/g) ?? [text];
    const out: string[] = [];
    let cur = '';
    for (const s of sentences) {
        if (cur && cur.length + s.length > size) {
            out.push(cur.trim());
            cur = '';
        }
        cur += s.length > size ? s.slice(0, size) : s;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
}

/**
 * Speech in the language's voice, as one MP3 per chunk (concatenated MP3 frames play back as one clip). `voice` names
 * the voice that actually spoke (voiceId's format): on the sarvam route it is the fallback's when Sarvam failed.
 */
export async function speak(
    text: string,
    language: string,
    feature: Feature,
    signal?: AbortSignal,
): Promise<{ mp3: Buffer; chars: number; voice: string }> {
    return routed(
        'speak',
        async () => ({ ...(await sarvamSpeak(text, language, feature, signal)), voice: voiceOf(language, null) }),
        async (f) => {
            const r = await f.speak(text, language, { feature, signal });
            return { mp3: r.mp3, chars: r.chars, voice: voiceOf(language, f) };
        },
        feature,
    );
}

async function sarvamSpeak(text: string, language: string, feature: Feature, signal?: AbortSignal): Promise<{ mp3: Buffer; chars: number }> {
    const lang = languageOf(language);
    const parts: Buffer[] = [];
    let chars = 0;
    const pieces = speechChunks(text);
    // Priced by length: the whole text is checked before the first piece is sent.
    await ledger.ensure(feature, ttsInr(lang.tts, pieces.reduce((n, x) => n + x.length, 0)), 'sarvam');
    for (const piece of pieces) {
        const j = await post(
            '/text-to-speech',
            { text: piece, language_code: lang.code, model: lang.tts, speaker: lang.voice, output_audio_codec: 'mp3' },
            { signal, attemptMs: 45_000, what: `Bulbul ${lang.tts}`, feature, estimateInr: ttsInr(lang.tts, piece.length) },
        );
        const b64 = Array.isArray(j?.audios) ? j.audios.join('') : '';
        if (!b64) throw new SarvamError('Bulbul returned no audio');
        parts.push(Buffer.from(b64, 'base64'));
        chars += piece.length;
    }
    if (!parts.length) throw new SarvamError('nothing to speak');
    return { mp3: Buffer.concat(parts), chars };
}

/* ── Saaras v4 (speech to text) ─────────────────────────────────────── */

export const STT_MODEL = () => process.env.SARVAM_STT_MODEL || 'saaras:v4';
export type HeardWord = { word: string; start: number; end: number };

function audioForm(audio: Buffer, mimeType: string, fields: Record<string, string>): FormData {
    const form = new FormData();
    const ext = /mp4|m4a/.test(mimeType) ? 'm4a' : /mpeg|mp3/.test(mimeType) ? 'mp3' : /wav/.test(mimeType) ? 'wav' : 'webm';
    form.set('file', new Blob([new Uint8Array(audio)], { type: mimeType || 'audio/webm' }), `audio.${ext}`);
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    return form;
}

/** Rough length of a recording from its size (about 4 KB a second for browser Opus and Bulbul MP3). */
export const audioSeconds = (audio: Buffer) => Math.max(1, Math.round(audio.length / 4000));

/**
 * How Saaras writes what it hears: 'transcribe' (default) writes everything in the language's script; 'codemix' keeps
 * English words in Latin letters ("photosynthesis में पौधे"), the way learners mix them.
 */
export type SttMode = 'transcribe' | 'codemix';
export type TranscribeOpts = {
    mimeType?: string;
    language?: string;
    signal?: AbortSignal;
    feature: Feature;
    seconds?: number;
    mode?: SttMode;
    /** Terms to bias recognition towards (Saaras v4 keyterms: at most 50, each at most 64 characters). */
    keyterms?: string[];
};

/** Keyterms as Saaras takes them: trimmed, distinct, at most 50 of at most 64 characters each. */
export function sttKeyterms(terms: readonly unknown[] | undefined): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const t of terms ?? []) {
        const v = typeof t === 'string' ? t.replace(/\s+/g, ' ').trim() : '';
        if (!v || v.length > 64 || seen.has(v.toLowerCase())) continue;
        seen.add(v.toLowerCase());
        out.push(v);
        if (out.length === 50) break;
    }
    return out;
}

/** The form fields of a Saaras request (the file aside). Any `language` that is not one of ours is 'unknown' (detect). */
export function sttFields(o: Pick<TranscribeOpts, 'language' | 'mode' | 'keyterms'>): Record<string, string> {
    const keyterms = sttKeyterms(o.keyterms);
    return {
        model: STT_MODEL(),
        mode: o.mode === 'codemix' ? 'codemix' : 'transcribe',
        language_code: o.language && isLanguage(o.language) ? o.language : 'unknown',
        ...(keyterms.length ? { keyterms: JSON.stringify(keyterms) } : {}),
    };
}

/**
 * A spoken question or answer. `language` 'unknown' (or 'auto') lets Saaras detect it; the detected code comes back
 * with the text. `mode` and `keyterms` are Saaras options; the fallback provider ignores them.
 */
export async function transcribe(audio: Buffer, o: TranscribeOpts): Promise<{ text: string; language: string | null; confidence: number }> {
    return routed(
        'transcribe',
        () => sarvamTranscribe(audio, o),
        async (f) => {
            const r = await f.transcribe(audio, {
                mimeType: o.mimeType || 'audio/webm',
                language: o.language && isLanguage(o.language) ? o.language : undefined,
                feature: o.feature,
                signal: o.signal,
                seconds: o.seconds,
            });
            return { text: r.text, language: r.language, confidence: r.confidence };
        },
        o.feature,
    );
}

async function sarvamTranscribe(audio: Buffer, o: TranscribeOpts): Promise<{ text: string; language: string | null; confidence: number }> {
    const j = await post(
        '/speech-to-text',
        audioForm(audio, o.mimeType || 'audio/webm', sttFields(o)),
        { signal: o.signal, attemptMs: 45_000, what: 'Saaras', feature: o.feature, estimateInr: sttInr(o.seconds ?? audioSeconds(audio)) },
    );
    const text = String(j?.transcript ?? '').replace(/\s+/g, ' ').trim();
    return {
        text,
        language: typeof j?.language_code === 'string' ? j.language_code : null,
        confidence: text ? Number(j?.language_probability ?? 0.9) || 0.9 : 0,
    };
}

/** Words heard in a generated clip, with start/end seconds, for timing the board to the voice. */
export async function wordsOf(
    mp3: Buffer,
    language: string,
    feature: Feature,
    signal?: AbortSignal,
    seconds?: number,
): Promise<HeardWord[]> {
    return routed(
        'words',
        () => sarvamWordsOf(mp3, language, feature, signal, seconds),
        async (f) =>
            (await f.transcribe(mp3, { mimeType: 'audio/mpeg', language: isLanguage(language) ? language : undefined, feature, signal, seconds, words: true }))
                .words,
        feature,
    );
}

async function sarvamWordsOf(mp3: Buffer, language: string, feature: Feature, signal?: AbortSignal, seconds?: number): Promise<HeardWord[]> {
    const j = await post(
        '/speech-to-text',
        audioForm(mp3, 'audio/mpeg', {
            model: STT_MODEL(),
            mode: 'transcribe',
            language_code: isLanguage(language) ? language : 'unknown',
            timestamp_granularity: 'word',
        }),
        { signal, attemptMs: 45_000, what: 'Saaras timestamps', feature, estimateInr: sttInr(seconds ?? audioSeconds(mp3)) },
    );
    const words: any[] = j?.words ?? [];
    return words
        .map((w) => ({
            word: String(w?.word ?? w?.text ?? '').toLowerCase(),
            start: Number(w?.start ?? w?.start_time_seconds ?? 0),
            end: Number(w?.end ?? w?.end_time_seconds ?? 0),
        }))
        .filter((w) => w.word);
}

/* ── Sarvam Translate ───────────────────────────────────────────────── */

/** Mayura is the Sarvam Translate model with the code-mixed mode and romanised output. */
export const TRANSLATE_MODEL = () => process.env.SARVAM_TRANSLATE_MODEL || 'mayura:v1';
const TRANSLATE_CHUNK = 1800;
/** Mayura takes up to 1,000 characters per request, sarvam-translate:v1 up to 2,000. */
const chunkFor = (model: string) => (model.startsWith('mayura') ? 900 : TRANSLATE_CHUNK);

/** Splits on blank lines, then lines, so Markdown structure survives translation piece by piece. */
export function translateChunks(text: string, size = TRANSLATE_CHUNK): string[] {
    const out: string[] = [];
    let cur = '';
    for (const block of text.split(/(\n\s*\n)/)) {
        if (cur && cur.length + block.length > size) {
            out.push(cur);
            cur = '';
        }
        if (block.length > size) {
            for (const line of block.split(/(\n)/)) {
                if (cur && cur.length + line.length > size) {
                    out.push(cur);
                    cur = '';
                }
                cur += line.slice(0, size);
            }
        } else cur += block;
    }
    if (cur) out.push(cur);
    return out;
}

/**
 * Text in another language, code-mixed: everyday words and sentence glue in the target language, technical and
 * uncommon words in English, in the learner's script (`script`, default by language: see router.ts scriptFor).
 * Sarvam: Mayura's 'code-mixed' mode, romanised output for 'latin'. English to English (or an empty text) is
 * returned unchanged.
 */
export async function translate(
    text: string,
    target: string,
    o: { source?: string; signal?: AbortSignal; feature: Feature; script?: Script },
): Promise<string> {
    const source = o.source || 'en-IN';
    if (!text.trim() || target === source || !isLanguage(target)) return text;
    const script = scriptFor(target, o.script);
    return routed(
        'translate',
        () => sarvamTranslate(text, target, source, script, o),
        (f) => f.translate(text, target, { source, script, feature: o.feature, signal: o.signal }),
        o.feature,
    );
}

async function sarvamTranslate(
    text: string,
    target: string,
    source: string,
    script: Script,
    o: { signal?: AbortSignal; feature: Feature },
): Promise<string> {
    const model = TRANSLATE_MODEL();
    if (isLlmTranslate(model)) return llmTranslate(text, target, script, model, o);
    const mayura = model.startsWith('mayura');
    // Priced by length: the whole text is checked before the first piece is sent.
    await ledger.ensure(o.feature, translateInr(text.length), 'sarvam');
    const out: string[] = [];
    for (const piece of translateChunks(text, chunkFor(model))) {
        if (!piece.trim()) {
            out.push(piece);
            continue;
        }
        const j = await post(
            '/translate',
            {
                input: piece,
                source_language_code: source,
                target_language_code: target,
                model,
                ...(mayura ? { mode: 'code-mixed', ...(script === 'latin' ? { output_script: 'roman' } : {}) } : {}),
            },
            { signal: o.signal, attemptMs: 45_000, what: 'Sarvam Translate', feature: o.feature, estimateInr: translateInr(piece.length) },
        );
        out.push(String(j?.translated_text ?? piece));
    }
    return out.join('');
}

/** SARVAM_TRANSLATE_MODEL=sarvam-105b (or sarvam-105b-*): translation is a Sarvam 105B chat call, priced by tokens. */
export const isLlmTranslate = (model: string) => model.startsWith('sarvam-105b');
/** Chunk size of the 105B translation path: the Google provider's (google.ts translate). */
const LLM_TRANSLATE_CHUNK = 6000;

/**
 * Translation on Sarvam 105B with the prompt the fallback providers use (prompts.language.translate: code-mixed,
 * technical words in English, the learner's script), chunked on blank lines and lines. Sarvam only: on a provider
 * error the router's fallback translates the whole text instead.
 */
async function llmTranslate(text: string, target: string, script: Script, model: string, o: { signal?: AbortSignal; feature: Feature }): Promise<string> {
    const system = prompts.language.translate(languageOf(target).name, script);
    const out: string[] = [];
    for (const piece of translateChunks(text, LLM_TRANSLATE_CHUNK)) {
        if (!piece.trim()) {
            out.push(piece);
            continue;
        }
        const r = await sarvamGenerate({
            feature: o.feature,
            tier: 'fast',
            model,
            system,
            user: piece,
            effort: 'low',
            temperature: 0.2,
            maxTokens: Math.max(2048, piece.length * 4),
            attemptMs: 90_000,
            attempts: 2,
            signal: o.signal,
        });
        if (!r.text) throw new SarvamError(`translation came back empty (finish_reason=${r.finishReason || 'unknown'})`);
        // Keep the piece's own leading and trailing blank lines, which the model drops.
        const lead = piece.match(/^\s*/)?.[0] ?? '';
        const trail = piece.match(/\s*$/)?.[0] ?? '';
        out.push(lead + r.text + trail);
    }
    return out.join('');
}

/* ── Spoken lines (the tutor's words in the learner's language) ─────── */

export type SpokenAttempt = { keep: string[]; line: string; missing: string[]; native: number; latin: number };
export type SpokenLine = { line: string; keep: string[]; missing: string[]; retried: boolean; usage: LlmUsage; model: string };

const SPOKEN_SCHEMA = {
    type: 'object',
    properties: {
        keep: { type: 'array', items: { type: 'string' } },
        line: { type: 'string' },
    },
    required: ['keep', 'line'],
};

/** Latin letters and digits only, lower case, single spaces: what a kept term is matched on. */
const latinWords = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;

/**
 * One answer of the spoken-line model, checked: the kept terms (Latin, deduplicated), the ones missing from the line
 * (case-insensitive, at a word start, so "term" matches "terms" and "termचा"), and the line's words in Indian scripts
 * and in Latin letters.
 */
export function checkSpoken(answer: unknown): SpokenAttempt {
    const a = (answer ?? {}) as { keep?: unknown; line?: unknown };
    const line = typeof a.line === 'string' ? a.line.replace(/\s+/g, ' ').trim() : '';
    const seen = new Set<string>();
    const keep: string[] = [];
    for (const k of Array.isArray(a.keep) ? a.keep : []) {
        const term = typeof k === 'string' ? k.trim() : '';
        const norm = latinWords(term).trim();
        if (!norm || seen.has(norm)) continue;
        seen.add(norm);
        keep.push(term);
    }
    const hay = latinWords(line);
    const missing = keep.filter((k) => !hay.includes(` ${latinWords(k).trim()}`));
    const words = line.split(/\s+/).filter(Boolean);
    return {
        keep,
        line,
        missing,
        native: words.filter((w) => /[\u0900-\u0DFF]/.test(w)).length,
        latin: words.filter((w) => /[A-Za-z]/.test(w) && !/[\u0900-\u0DFF]/.test(w)).length,
    };
}

/**
 * What is wrong with an attempt, as feedback for the model (empty when it passes): an empty line, kept terms left out,
 * or no words of the language at all (an English or romanised line) once the line is three words or more.
 */
export function spokenProblems(a: SpokenAttempt, language: string): string[] {
    if (!a.line) return ['The line was empty.'];
    const out: string[] = [];
    if (a.missing.length)
        out.push(`These "keep" items are not in the line in Latin letters exactly as listed: ${a.missing.map((m) => `"${m}"`).join(', ')}.`);
    if (a.native === 0 && a.latin >= 3) out.push(`The line has no ${language} words in the ${language} script.`);
    return out;
}

/** Lower is better: an empty line is worst, then each problem. */
const spokenScore = (a: SpokenAttempt, language: string) => (a.line ? 0 : 100) + a.missing.length * 2 + (spokenProblems(a, language).length ? 1 : 0);

/**
 * One English tutor line as a teacher in India says it in `language`: everyday words and the sentence glue in the
 * language's own script, every technical or uncommon word, formula, number and name in English (Latin letters).
 * Provider-agnostic: one JSON call (tier 'fast') with prompts.language.spoken, which first lists the words to keep
 * in English ("keep"), then writes the line. The answer is checked here (checkSpoken, spokenProblems); a failing one
 * is asked again once with the problems named, and the better of the two is used. English is returned unchanged.
 */
export async function spokenLine(
    text: string,
    language: string,
    o: { feature: Feature; signal?: AbortSignal; ask?: (o: GenerateOpts) => Promise<{ data: unknown; usage: LlmUsage; model: string }> },
): Promise<SpokenLine> {
    const usage: LlmUsage = { input: 0, output: 0, cached: 0, thoughts: 0 };
    const english = text.trim();
    if (!english || language === 'en-IN' || !isLanguage(language)) return { line: text, keep: [], missing: [], retried: false, usage, model: '' };
    const name = languageOf(language).name;
    const ask = o.ask ?? ((g: GenerateOpts) => llmJson<unknown>(g));
    const user = `The English line:\n<line>\n${english.replace(/<\/?line>/gi, '')}\n</line>`;
    const base: GenerateOpts = {
        feature: o.feature,
        tier: 'fast',
        system: prompts.language.spoken(name),
        schema: SPOKEN_SCHEMA,
        schemaName: 'spoken_line',
        maxTokens: Math.max(2048, english.length * 8),
        temperature: 0.3,
        effort: 'low',
        signal: o.signal,
        // A line takes a few seconds; a request stuck far longer is sent again rather than waited on.
        attemptMs: 25_000,
        attempts: 2,
    };
    let model = '';
    const run = async (messages: { role: 'user' | 'assistant'; content: string }[]) => {
        const r = await ask({ ...base, messages });
        usage.input += r.usage.input;
        usage.output += r.usage.output;
        usage.cached += r.usage.cached;
        usage.thoughts += r.usage.thoughts;
        model = r.model;
        return { raw: r.data, check: checkSpoken(r.data) };
    };
    const first = await run([{ role: 'user', content: user }]);
    let best = first.check;
    const problems = spokenProblems(first.check, name);
    let retried = false;
    if (problems.length) {
        retried = true;
        const again = await run([
            { role: 'user', content: user },
            { role: 'assistant', content: JSON.stringify(first.raw ?? {}) },
            {
                role: 'user',
                content: `${problems.join(' ')} Answer again with the same JSON shape: every "keep" item must appear in "line" in Latin letters exactly as listed, everything else in the ${name} script.`,
            },
        ]).catch((err) => {
            log.warn('spoken line retry failed', { language, error: String((err as Error)?.message ?? err).slice(0, 160) });
            return null;
        });
        if (again && spokenScore(again.check, name) < spokenScore(best, name)) best = again.check;
    }
    log.info('spoken line', { language, keep: best.keep.length, missing: best.missing.length, retried });
    if (!best.line) throw new SarvamError('spoken line came back empty');
    return { line: best.line, keep: best.keep, missing: best.missing, retried, usage, model };
}

/* ── Sarvam Prism (Decisions API) ───────────────────────────────────── */

export const PRISM_MODEL = () => process.env.SARVAM_PRISM_MODEL || 'sarvam-prism';

export type PrismQuestion =
    | { type: 'noul'; instructions?: string; criteria?: { true: string; false: string } }
    | { type: 'choice'; instructions?: string; criteria: Record<string, string> };
export type PrismAnswer =
    | { type: 'noul'; noul: number }
    | { type: 'choice'; choice: string; confidence: number; probabilities: Record<string, number> };

/**
 * Typed questions about a state, answered by Sarvam Prism with a calibrated probability for every option
 * (POST /v2/systemone). Nothing is generated: billed on input tokens only.
 */
export async function decide(
    state: string | Record<string, unknown>,
    questions: Record<string, PrismQuestion>,
    feature: Feature,
    signal?: AbortSignal,
): Promise<{ answers: Record<string, PrismAnswer>; tokens: number; model: string }> {
    return routed('decide', () => sarvamDecide(state, questions, feature, signal), (f) => f.decide(state, questions, { feature, signal }), feature);
}

async function sarvamDecide(
    state: string | Record<string, unknown>,
    questions: Record<string, PrismQuestion>,
    feature: Feature,
    signal?: AbortSignal,
): Promise<{ answers: Record<string, PrismAnswer>; tokens: number; model: string }> {
    const model = PRISM_MODEL();
    const j = await post(
        '/v2/systemone',
        { model, state, questions },
        { signal, attemptMs: 30_000, attempts: 2, what: 'Sarvam Prism', feature, cost: (a) => prismInr(Number(a?.usage?.input_tokens ?? 0)) },
    );
    const answers = j?.answers;
    if (!answers || typeof answers !== 'object') throw new SarvamError('Sarvam Prism returned no answers');
    for (const id of Object.keys(questions)) if (!answers[id]) throw new SarvamError(`Sarvam Prism did not answer ${id}`);
    return { answers, tokens: Number(j?.usage?.input_tokens ?? 0), model: String(j?.model ?? model) };
}

/** The probability of the top option of a Prism answer, and that option ('true'/'false' for yes/no). */
export function topOf(a: PrismAnswer): { option: string; p: number } {
    if (a.type === 'noul') return a.noul >= 0.5 ? { option: 'true', p: a.noul } : { option: 'false', p: 1 - a.noul };
    return { option: a.choice, p: Number(a.probabilities?.[a.choice] ?? 0) };
}

/* ── Dictate (clean text from speech) ───────────────────────────────── */

/** Dictate's clip route takes up to 30 seconds per recording. */
export const DICTATE_CLIP_SECONDS = 30;

/**
 * The code Dictate (and Dubbing) take for one of our languages: Odia is `or-IN` there, `od-IN` everywhere else
 * (an `od-IN` request returns 400). Anything that is not one of our languages is 'auto' (detect).
 */
export const dictateLanguage = (code?: string): string => (code === 'od-IN' ? 'or-IN' : code && isLanguage(code) ? code : 'auto');
/** One of our language codes from a code Dictate returns (`or-IN` is our `od-IN`); null when it is none of them. */
export const fromDictateLanguage = (code: unknown): string | null =>
    typeof code !== 'string' ? null : code === 'or-IN' ? 'od-IN' : code;

/**
 * A short recording as finished text: punctuation, no fillers or false starts (POST /v2/dictate, the clip route).
 * Mode 'codemix': the language in its own script and English words in Latin letters, the way learners mix them
 * ("photosynthesis में पौधे"); the default 'transcribe' writes English terms in Devanagari ("फोटोसिंथेसिस").
 * `context` is a line about the situation, which helps Dictate spell the subject's terms. A degraded clip (the
 * finishing step failed) returns the raw transcript and is not billed.
 */
export async function dictateClip(
    audio: Buffer,
    o: { mimeType: string; language?: string; context?: string; feature: Feature; signal?: AbortSignal },
): Promise<{ text: string; language: string | null; seconds: number; degraded: string | null }> {
    return routed(
        'dictate',
        () => sarvamDictate(audio, o),
        async (f) => ({ ...(await f.dictate(audio, o)), degraded: null }),
        o.feature,
    );
}

async function sarvamDictate(
    audio: Buffer,
    o: { mimeType: string; language?: string; context?: string; feature: Feature; signal?: AbortSignal },
): Promise<{ text: string; language: string | null; seconds: number; degraded: string | null }> {
    const form = audioForm(audio, o.mimeType, {
        language_code: dictateLanguage(o.language),
        mode: 'codemix',
        style: JSON.stringify({ preset: 'clean' }),
        ...(o.context ? { context: JSON.stringify({ text: o.context.slice(0, 2000) }) } : {}),
        ...(process.env.SARVAM_DICTATE_MODEL ? { model: process.env.SARVAM_DICTATE_MODEL } : {}),
    });
    const j = await post('/v2/dictate', form, {
        signal: o.signal,
        attemptMs: 60_000,
        attempts: 2,
        what: 'Dictate',
        feature: o.feature,
        estimateInr: dictateInr(DICTATE_CLIP_SECONDS),
        cost: (a) => (a?.degraded ? 0 : dictateInr(Number(a?.usage?.audio_duration_s ?? DICTATE_CLIP_SECONDS))),
    });
    return {
        text: String(j?.text ?? j?.transcript ?? '').trim(),
        language: fromDictateLanguage(j?.language_code),
        seconds: Number(j?.usage?.audio_duration_s ?? 0),
        degraded: j?.degraded ? String(j.degraded) : null,
    };
}

/* ── Document AI (Parse) ────────────────────────────────────────────── */

const DOC_DONE = new Set(['completed', 'partially_completed', 'failed', 'rejected']);
const JOB_ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * A PDF or page image as plain text in reading order (Document AI Parse: POST /doc-ai/v1/job/parse, then
 * GET .../status until it finishes, then GET .../results). The file goes to Sarvam only; nothing is kept here.
 * Billed per page: the estimate for `pages` is checked and recorded when the job is submitted, and pages beyond it
 * (the job's usage.pages_total) are recorded when it finishes.
 */
export async function parseDocument(
    file: Buffer,
    o: { filename: string; mimeType: string; pages: number; language?: string; feature: Feature; signal?: AbortSignal; waitMs?: number },
): Promise<{ text: string; pages: number }> {
    return routed(
        'parse',
        () => sarvamParse(file, o),
        (f) => f.parseDocument(file, { mimeType: o.mimeType, pages: o.pages, feature: o.feature, signal: o.signal }),
        o.feature,
    );
}

async function sarvamParse(
    file: Buffer,
    o: { filename: string; mimeType: string; pages: number; language?: string; feature: Feature; signal?: AbortSignal; waitMs?: number },
): Promise<{ text: string; pages: number }> {
    const form = new FormData();
    form.set('file', new Blob([new Uint8Array(file)], { type: o.mimeType }), o.filename);
    form.set('language', o.language && isLanguage(o.language) ? o.language : 'en-IN');
    form.set('output_format', 'md');
    const job = await post('/doc-ai/v1/job/parse', form, {
        signal: o.signal,
        attemptMs: 60_000,
        attempts: 1,
        what: 'Document AI parse',
        feature: o.feature,
        estimateInr: parseInr(o.pages),
    });
    const id = String(job?.job_id ?? '');
    if (!JOB_ID.test(id)) throw new SarvamError('Document AI returned no job id');
    const until = Date.now() + (o.waitMs ?? 120_000);
    let status = String(job?.status ?? 'pending');
    let st: any = null;
    while (!DOC_DONE.has(status)) {
        if (Date.now() > until) throw new SarvamError('Document AI took too long');
        await new Promise((r) => setTimeout(r, 2000));
        if (o.signal?.aborted) throw new SarvamError('aborted');
        st = await getJson(`/doc-ai/v1/job/${id}/status`, { signal: o.signal, attemptMs: 20_000, what: 'Document AI status' });
        status = String(st?.status ?? '');
    }
    const billed = Number(st?.usage?.pages_total ?? 0);
    if (billed > o.pages) await ledger.record(o.feature, parseInr(billed - o.pages)).catch(() => undefined);
    if (status === 'failed' || status === 'rejected') {
        const why = st?.error?.code ?? st?.documents?.[0]?.error?.code;
        throw new SarvamError(`Document AI job ${status}${why ? ` (${String(why).slice(0, 40)})` : ''}`);
    }
    const res = await getJson(`/doc-ai/v1/job/${id}/results`, { signal: o.signal, attemptMs: 30_000, what: 'Document AI results' });
    return parseResultText(res);
}

/**
 * The text of a Parse job's results (GET /doc-ai/v1/job/{id}/results, type 'digitise'): every document's pages by
 * page_num, each page's blocks by reading_order, one block per line, pages separated by a blank line. Tags left in
 * a block's text are dropped.
 */
export function parseResultText(res: any): { text: string; pages: number } {
    const pages: any[] = (res?.documents ?? []).flatMap((d: any) => d?.pages ?? []);
    const text = [...pages]
        .sort((a, b) => Number(a?.page_num ?? 0) - Number(b?.page_num ?? 0))
        .map((pg) =>
            [...(pg?.blocks ?? [])]
                .sort((a: any, b: any) => Number(a?.reading_order ?? 0) - Number(b?.reading_order ?? 0))
                .map((b: any) => String(b?.text ?? '').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').trim())
                .filter(Boolean)
                .join('\n'),
        )
        .join('\n\n')
        .trim();
    return { text, pages: pages.length };
}

/* ── Prices in USD for the per-row cost columns (from the ₹ prices in budget.ts, GST included) ── */

export const INR_PER_USD = Number(process.env.INR_PER_USD || 85);

export const chatUsd = (u: { input: number; output: number; cached?: number }, model = CHAT_MODEL()) => chatInr(model, u) / INR_PER_USD;
export const embedUsd = (tokens: number) => embedInr(tokens) / INR_PER_USD;
export const ttsUsd = (chars: number, model = 'bulbul:v4-flash') => ttsInr(model, chars) / INR_PER_USD;
export const sttUsd = (seconds: number) => sttInr(seconds) / INR_PER_USD;
export const translateUsd = (chars: number) => translateInr(chars) / INR_PER_USD;
export const prismUsd = (tokens: number) => prismInr(tokens) / INR_PER_USD;
