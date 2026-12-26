import { createContextLogger } from '../logger/winston.logger';
import { starterPrompts } from './starter';
import type { PromptPack } from './types';

const PRIVATE_PACK = '../core/prompts';

/**
 * The prompt pack every model call uses: the private pack in src/core/prompts when that submodule is checked out,
 * otherwise the starter pack in this folder. Only the pack's name is logged, never its text.
 */
function load(): PromptPack {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return require(PRIVATE_PACK).prompts as PromptPack;
    } catch (err: any) {
        // Only a missing pack falls back; an error inside a present pack must still fail the start.
        if (err?.code === 'MODULE_NOT_FOUND' && String(err.message).includes(`'${PRIVATE_PACK}'`)) return starterPrompts;
        throw err;
    }
}

export const prompts: PromptPack = load();
createContextLogger('Prompts').info(`Using the ${prompts.name} prompt pack.`);
