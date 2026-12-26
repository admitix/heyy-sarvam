import {
    CHAT_MODEL,
    EMBED_DIMS,
    SarvamError,
    decide,
    embedText,
    llmJson,
    sarvamConfigured,
    speak,
    transcribe,
    wordsOf as sarvamWordsOf,
    type HeardWord,
    type PrismAnswer,
    type PrismQuestion,
} from '../../../services/sarvam/sarvam';
import { fallbackProvider, type Tier } from '../../../services/ai/router';

/**
 * Hey Coach on Sarvam AI: Sarvam Prism for the guard's answer-or-decline decision, Sarvam 105B for the guard's
 * rewrite (and as the guard when Prism fails), matcher, teacher and reviewer (strict JSON Schema), EmbeddingGemma 2
 * for the reuse search, Saaras v4 for the question and the word timings, and Bulbul for the voice.
 * The service calls only this surface, so it never sees HTTP or keys. Every call is billed to the 'coach' feature.
 * The calls go through the AI router (services/ai/router.ts), so a fallback provider can answer them; its errors are
 * ProviderErrors too.
 */
export type Usage = { input: number; output: number; cached?: number; written?: number };
export type JsonResult<T> = { data: T; usage: Usage; model: string };
export type { HeardWord };
export { EMBED_DIMS };

export class ProviderError extends Error {
    constructor(
        message: string,
        readonly status?: number,
    ) {
        super(message);
        this.name = 'ProviderError';
    }
}

const wrap = (e: unknown): never => {
    if (e instanceof SarvamError || (e instanceof Error && e.name === 'AiProviderError'))
        throw new ProviderError(e.message, (e as SarvamError).status);
    throw e;
};

export class SarvamClarify {
    /** Sarvam has a key, or a fallback provider is registered to answer instead. */
    get configured() {
        return sarvamConfigured() || Boolean(fallbackProvider());
    }

    async json<T>(opts: {
        model: string;
        system: string;
        user: string;
        schemaName: string;
        schema: Record<string, unknown>;
        /** The model size a fallback provider uses (default 'fast'). */
        tier?: Tier;
        effort?: 'none' | 'low' | 'medium' | 'high';
        maxTokens?: number;
        signal?: AbortSignal;
        attemptMs?: number;
        /**
         * false: JSON mode with the schema in the prompt instead of strict decoding. Strict decoding of long string
         * fields can come back empty or run to the token limit, so long answers use this.
         */
        strict?: boolean;
    }): Promise<JsonResult<T>> {
        const strict = opts.strict !== false;
        try {
            const r = await llmJson<T>({
                feature: 'coach',
                tier: opts.tier ?? 'fast',
                model: opts.model || CHAT_MODEL(),
                system: strict
                    ? opts.system
                    : `${opts.system}\n\nOUTPUT FORMAT\nYour answer is one JSON object holding your content, shaped by the JSON Schema below. The schema only describes the shape: never repeat or quote it, never output "type", "properties" or "description" keys. Start your answer with {"title":\n<schema>\n${JSON.stringify(opts.schema)}\n</schema>`,
                user: opts.user,
                ...(strict ? { schema: opts.schema, schemaName: opts.schemaName } : { json: true }),
                effort: opts.effort === 'none' ? 'low' : opts.effort,
                // Reasoning shares this budget; only the tokens used are billed.
                maxTokens: Math.max(4096, (opts.maxTokens ?? 2000) * 2),
                signal: opts.signal,
                attemptMs: opts.attemptMs ?? 60_000,
                attempts: 3,
            });
            return { data: r.data, usage: { input: r.usage.input, output: r.usage.output, cached: r.usage.cached, written: 0 }, model: r.model };
        } catch (e) {
            return wrap(e);
        }
    }

    async embed(text: string, signal?: AbortSignal): Promise<{ vector: number[]; tokens: number }> {
        try {
            return await embedText(text, 'coach', signal);
        } catch (e) {
            return wrap(e);
        }
    }

    /** Typed questions answered by Sarvam Prism with a probability for every option. */
    async decide(
        state: string | Record<string, unknown>,
        questions: Record<string, PrismQuestion>,
        signal?: AbortSignal,
    ): Promise<{ answers: Record<string, PrismAnswer>; tokens: number; model: string }> {
        try {
            return await decide(state, questions, 'coach', signal);
        } catch (e) {
            return wrap(e);
        }
    }
}

/** The learner's question. `language` 'auto' lets Saaras detect it; the detected code comes back. */
export async function transcribeQuestion(
    audio: Buffer,
    mimeType: string,
    language: string,
    signal?: AbortSignal,
): Promise<{ text: string; language: string | null; confidence: number; seconds: number }> {
    try {
        // Opus at the browser's default bitrate is about 4 KB a second; good enough for the cost estimate.
        const seconds = Math.round(audio.length / 4000);
        const r = await transcribe(audio, { mimeType, language: language === 'auto' ? undefined : language, signal, feature: 'coach', seconds });
        return { ...r, seconds };
    } catch (e) {
        return wrap(e);
    }
}

export async function synthesise(text: string, language: string, signal?: AbortSignal): Promise<Buffer> {
    try {
        return (await speak(text, language, 'coach', signal)).mp3;
    } catch (e) {
        return wrap(e);
    }
}

export async function wordsOf(mp3: Buffer, language: string, signal?: AbortSignal, seconds?: number): Promise<HeardWord[]> {
    try {
        return await sarvamWordsOf(mp3, language, 'coach', signal, seconds);
    } catch (e) {
        return wrap(e);
    }
}
