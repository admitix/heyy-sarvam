import type { Usage } from './providers/sarvam';
import { chatUsd, embedUsd, prismUsd, sttUsd, ttsUsd } from '../../services/sarvam/sarvam';
/**
 * Cost estimates in USD for logs and the daily spend counter, from Sarvam's ₹ list prices (services/sarvam/sarvam.ts).
 * Billing itself is whatever Sarvam charges against the account's credits.
 */
export type CallCost = Usage & { role: string; model: string };

/** USD for one model call; null when the model has no known price. */
export function callUsd(c: CallCost): number | null {
    if (/^embeddinggemma/.test(c.model)) return embedUsd(c.input);
    if (/^sarvam-prism/.test(c.model)) return prismUsd(c.input);
    if (/^(sarvam-105b|gemma4)/.test(c.model)) return chatUsd({ input: c.input, output: c.output, cached: c.cached }, c.model);
    return null;
}

export function estimateUsd(calls: CallCost[], ttsChars = 0, sttSeconds = 0): number {
    const models = calls.reduce((s, c) => s + (callUsd(c) ?? 0), 0);
    return models + ttsUsd(ttsChars) + sttUsd(sttSeconds);
}
