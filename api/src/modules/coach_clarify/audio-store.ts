import { mkdir, readFile, writeFile } from 'fs/promises';
import * as path from 'path';
import { gcsExists, gcsPut } from '../../services/storage/gcs';
import { ClarifyConfig } from './clarify.config';

/**
 * Where clarification clips live. Clip names are immutable (a clarification never changes its audio).
 *   local - files under CLARIFY_AUDIO_DIR, served by GET /coach/clarify/audio/:id/:file (local development)
 *   gcs   - CLARIFY_AUDIO_BUCKET under coach-clarify/, served by the load balancer + Cloud CDN at
 *           CLARIFY_AUDIO_PUBLIC_BASE (the site's origin, whose load balancer routes /coach-clarify/* to the bucket)
 */
const SAFE_ID = /^[a-z0-9-]{1,64}$/;
const SAFE_FILE = /^[a-z0-9-]{1,40}\.mp3$/;

export class AudioStore {
    constructor(private readonly cfg: Pick<ClarifyConfig, 'audioStore' | 'audioDir' | 'publicApiBase'>) {}

    private root() {
        return path.resolve(this.cfg.audioDir);
    }

    async put(id: string, file: string, mp3: Buffer): Promise<void> {
        if (!SAFE_ID.test(id) || !SAFE_FILE.test(file)) throw new Error('bad clip name');
        if (this.cfg.audioStore === 'gcs') {
            await gcsPut(gcsBucket(), `coach-clarify/${id}/${file}`, mp3, {
                contentType: 'audio/mpeg',
                cacheControl: 'public, max-age=31536000, immutable',
            });
            return;
        }
        const dir = path.join(this.root(), id);
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, file), mp3);
    }

    url(id: string, file: string): string {
        if (this.cfg.audioStore === 'gcs') return `${gcsPublicBase()}/coach-clarify/${id}/${file}`;
        return `${this.cfg.publicApiBase}/coach/clarify/audio/${id}/${file}`;
    }

    /** Local mode only: the clip's bytes, or null. Names are validated so no path can leave the audio dir. */
    async read(id: string, file: string): Promise<Buffer | null> {
        if (this.cfg.audioStore !== 'local' || !SAFE_ID.test(id) || !SAFE_FILE.test(file)) return null;
        return readFile(path.join(this.root(), id, file)).catch(() => null);
    }

    async has(id: string, file: string): Promise<boolean> {
        if (this.cfg.audioStore === 'gcs') {
            if (!SAFE_ID.test(id) || !SAFE_FILE.test(file)) return false;
            return gcsExists(gcsBucket(), `coach-clarify/${id}/${file}`).catch(() => false);
        }
        return (await this.read(id, file)) !== null;
    }
}

const gcsBucket = () => {
    const b = (process.env.CLARIFY_AUDIO_BUCKET ?? '').trim();
    if (!b) throw new Error('CLARIFY_AUDIO_BUCKET is not set');
    return b;
};
const gcsPublicBase = () => (process.env.CLARIFY_AUDIO_PUBLIC_BASE ?? '').trim().replace(/\/+$/, '');
