/**
 * Sarvam AI over REST (https://api.sarvam.ai). Every model call in heyy.coach goes through this file:
 *   - Sarvam 105B (Token Factory, POST /v2/chat/completions): intake, course plans, lessons, reviews, tutor plans,
 *     practice, grading and Hey Coach answers. Structured answers use strict JSON Schema.
 *   - EmbeddingGemma 2 (Token Factory, POST /v2/embeddings): matching a request or a question to existing ones.
 *   - Saaras v4 (POST /speech-to-text): the learner's spoken question, in any of the supported Indian languages.
 *   - Bulbul (POST /text-to-speech): the tutor's and Hey Coach's voice. Clips are made on demand, never in advance.
 *   - Sarvam Translate (POST /translate): lessons and answers in the learner's language.
 *
 * The key is read from SARVAM_API_KEY (never logged). Requests retry on network errors, 429 and 5xx with backoff;
 * 402 (no credits) and other 4xx fail at once.
 */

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

type PostOpts = { signal?: AbortSignal; attemptMs?: number; attempts?: number; what: string };

/** POST JSON or multipart with retries on network errors, 429 and 5xx (exponential backoff, honours Retry-After). */
async function post(path: string, body: unknown, o: PostOpts): Promise<any> {
    const attempts = Math.max(1, Math.min(6, o.attempts ?? 3));
    const attemptMs = o.attemptMs ?? 60_000;
    const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
    let last: unknown;
    for (let attempt = 0; attempt < attempts; attempt++) {
        if (o.signal?.aborted) throw new SarvamError('aborted');
        let res: Response | null = null;
        try {
            res = await fetch(`${SARVAM_BASE}${path}`, {
                method: 'POST',
                headers: { 'api-subscription-key': key(), ...(multipart ? {} : { 'Content-Type': 'application/json' }) },
                body: multipart ? (body as FormData) : JSON.stringify(body),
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
export async function embedText(text: string, signal?: AbortSignal): Promise<{ vector: number[]; tokens: number }> {
    const j = await post(
        '/v2/embeddings',
        { model: EMBED_MODEL(), input: [`task: sentence similarity | query: ${text.slice(0, 6000)}`] },
        { signal, attemptMs: 30_000, what: 'Sarvam embeddings' },
    );
    const vector = j?.data?.[0]?.embedding;
    if (!Array.isArray(vector) || vector.length !== EMBED_DIMS) throw new SarvamError('embeddings returned no vector');
    return { vector, tokens: Number(j?.usage?.prompt_tokens ?? j?.usage?.total_tokens ?? 0) };
}

/* ── Languages and voices ───────────────────────────────────────────── */

/**
 * The languages heyy.coach teaches in. Each has a Bulbul voice: v4 Flash voices made for the language where one
 * exists, otherwise Bulbul v3. Every code here works on Saaras v4, Sarvam Translate and Sarvam 105B.
 */
export const LANGUAGES = [
    { code: 'en-IN', name: 'English', native: 'English', tts: 'bulbul:v4-flash', voice: 'ritu_en_edtech' },
    { code: 'hi-IN', name: 'Hindi', native: 'हिन्दी', tts: 'bulbul:v4-flash', voice: 'ritu_hi_edtech' },
    { code: 'bn-IN', name: 'Bengali', native: 'বাংলা', tts: 'bulbul:v4-flash', voice: 'roopa_bn_conversational' },
    { code: 'ta-IN', name: 'Tamil', native: 'தமிழ்', tts: 'bulbul:v4-flash', voice: 'gokul_ta_narration' },
    { code: 'te-IN', name: 'Telugu', native: 'తెలుగు', tts: 'bulbul:v4-flash', voice: 'kavitha_te_narration' },
    { code: 'kn-IN', name: 'Kannada', native: 'ಕನ್ನಡ', tts: 'bulbul:v4-flash', voice: 'chaitra_kn_narration' },
    { code: 'ml-IN', name: 'Malayalam', native: 'മലയാളം', tts: 'bulbul:v3', voice: 'priya' },
    { code: 'mr-IN', name: 'Marathi', native: 'मराठी', tts: 'bulbul:v4-flash', voice: 'ritu_mr_narration' },
    { code: 'gu-IN', name: 'Gujarati', native: 'ગુજરાતી', tts: 'bulbul:v4-flash', voice: 'pooja_gu_conversational' },
    { code: 'pa-IN', name: 'Punjabi', native: 'ਪੰਜਾਬੀ', tts: 'bulbul:v4-flash', voice: 'harpreet_pa_narration' },
    { code: 'od-IN', name: 'Odia', native: 'ଓଡ଼ିଆ', tts: 'bulbul:v3', voice: 'priya' },
] as const;
export type LanguageCode = (typeof LANGUAGES)[number]['code'];
export const isLanguage = (v: unknown): v is LanguageCode => typeof v === 'string' && LANGUAGES.some((l) => l.code === v);
export const languageOf = (code: string | null | undefined) => LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];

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

/** Speech in the language's voice, as one MP3 per chunk (concatenated MP3 frames play back as one clip). */
export async function speak(
    text: string,
    language: string,
    signal?: AbortSignal,
): Promise<{ mp3: Buffer; chars: number }> {
    const lang = languageOf(language);
    const parts: Buffer[] = [];
    let chars = 0;
    for (const piece of speechChunks(text)) {
        const j = await post(
            '/text-to-speech',
            { text: piece, language_code: lang.code, model: lang.tts, speaker: lang.voice, output_audio_codec: 'mp3' },
            { signal, attemptMs: 45_000, what: `Bulbul ${lang.tts}` },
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

/** A spoken question. `language` 'unknown' lets Saaras detect it; the detected code comes back with the text. */
export async function transcribe(
    audio: Buffer,
    o: { mimeType?: string; language?: string; signal?: AbortSignal },
): Promise<{ text: string; language: string | null; confidence: number }> {
    const j = await post(
        '/speech-to-text',
        audioForm(audio, o.mimeType || 'audio/webm', {
            model: STT_MODEL(),
            mode: 'transcribe',
            language_code: o.language && isLanguage(o.language) ? o.language : 'unknown',
        }),
        { signal: o.signal, attemptMs: 45_000, what: 'Saaras' },
    );
    const text = String(j?.transcript ?? '').replace(/\s+/g, ' ').trim();
    return {
        text,
        language: typeof j?.language_code === 'string' ? j.language_code : null,
        confidence: text ? Number(j?.language_probability ?? 0.9) || 0.9 : 0,
    };
}

/** Words heard in a generated clip, with start/end seconds, for timing the board to the voice. */
export async function wordsOf(mp3: Buffer, language: string, signal?: AbortSignal): Promise<HeardWord[]> {
    const j = await post(
        '/speech-to-text',
        audioForm(mp3, 'audio/mpeg', {
            model: STT_MODEL(),
            mode: 'transcribe',
            language_code: isLanguage(language) ? language : 'unknown',
            timestamp_granularity: 'word',
        }),
        { signal, attemptMs: 45_000, what: 'Saaras timestamps' },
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

export const TRANSLATE_MODEL = () => process.env.SARVAM_TRANSLATE_MODEL || 'sarvam-translate:v1';
const TRANSLATE_CHUNK = 1800;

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

/** Text in another language. English to English (or an empty text) is returned unchanged. */
export async function translate(
    text: string,
    target: string,
    o: { source?: string; signal?: AbortSignal } = {},
): Promise<string> {
    const source = o.source || 'en-IN';
    if (!text.trim() || target === source || !isLanguage(target)) return text;
    const out: string[] = [];
    for (const piece of translateChunks(text)) {
        if (!piece.trim()) {
            out.push(piece);
            continue;
        }
        const j = await post(
            '/translate',
            { input: piece, source_language_code: source, target_language_code: target, model: TRANSLATE_MODEL() },
            { signal: o.signal, attemptMs: 45_000, what: 'Sarvam Translate' },
        );
        out.push(String(j?.translated_text ?? piece));
    }
    return out.join('');
}

/* ── Prices (₹, Sarvam list prices, Dec 2026) converted to USD for the spend counters ── */

const INR_PER_USD = Number(process.env.INR_PER_USD || 85);
/** ₹ per 1M tokens: input, cached input, output. */
const CHAT_INR = { input: 10, cached: 0.25, output: 25 };
const EMBED_INR_PER_M = 2;
/** ₹ per 10,000 characters of speech, and per hour of transcribed audio. */
const TTS_INR_PER_10K = 15;
const STT_INR_PER_HOUR = 30;
const TRANSLATE_INR_PER_10K = 20;

export const chatUsd = (u: { input: number; output: number; cached?: number }) =>
    ((Math.max(0, u.input - (u.cached ?? 0)) * CHAT_INR.input + (u.cached ?? 0) * CHAT_INR.cached + u.output * CHAT_INR.output) / 1e6) /
    INR_PER_USD;
export const embedUsd = (tokens: number) => (tokens * EMBED_INR_PER_M) / 1e6 / INR_PER_USD;
export const ttsUsd = (chars: number) => (chars * TTS_INR_PER_10K) / 10_000 / INR_PER_USD;
export const sttUsd = (seconds: number) => (seconds * STT_INR_PER_HOUR) / 3600 / INR_PER_USD;
export const translateUsd = (chars: number) => (chars * TRANSLATE_INR_PER_10K) / 10_000 / INR_PER_USD;
