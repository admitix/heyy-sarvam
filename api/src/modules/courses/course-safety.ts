import { chatUsd, llmGenerate } from '../../services/sarvam/sarvam';
import { BudgetError } from '../../services/sarvam/budget';
import { prompts } from '../../prompts';

/**
 * A second, independent safety check with Gemma 4 (31B) on Sarvam Token Factory, next to Sarvam 105B's own: a
 * different model family catches what one model misses. Used on every course request (before anything is written)
 * and on every lesson (before it is published). The policy text is the prompt pack's `safety` prompt.
 *
 * Fails open: if Gemma is unreachable the Sarvam 105B checks still stand, and the failure is logged. A clear
 * "unsafe" from Gemma blocks, whatever the first model said.
 */
export const GEMMA_MODEL = () => process.env.COURSES_GEMMA_MODEL || 'gemma4';
export type SafetyVerdict = { safe: boolean; category: string; reason: string; model: string; usd: number; error?: string };


export function parseVerdict(text: string): { safe: boolean; category: string; reason: string } | null {
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
        const j = JSON.parse(m[0]);
        if (typeof j.safe !== 'boolean') return null;
        return { safe: j.safe, category: String(j.category ?? 'none').slice(0, 40), reason: String(j.reason ?? '').slice(0, 200) };
    } catch {
        return null;
    }
}

export async function gemmaSafety(kind: 'course request' | 'lesson', content: string, signal?: AbortSignal): Promise<SafetyVerdict> {
    const model = GEMMA_MODEL();
    try {
        const r = await llmGenerate({
            feature: 'courses',
            model,
            system: prompts.safety,
            user: `Content type: ${kind}\n<content>\n${content.slice(0, 24_000).replace(/<\/?content>/g, '')}\n</content>`,
            maxTokens: 200,
            json: true,
            attempts: 2,
            attemptMs: 30_000,
            signal,
        });
        const v = parseVerdict(r.text);
        const usd = chatUsd(r.usage, model);
        if (!v) return { safe: true, category: 'none', reason: 'unparseable verdict', model, usd, error: 'unparseable' };
        return { ...v, model, usd };
    } catch (err: any) {
        // Out of budget is not "unavailable": the step waits instead of publishing without the second check.
        if (err instanceof BudgetError) throw err;
        return { safe: true, category: 'none', reason: 'check unavailable', model, usd: 0, error: String(err?.message ?? err).slice(0, 200) };
    }
}
