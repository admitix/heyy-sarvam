/**
 * Sarvam Dubbing (Content Studio API, https://api.sarvam.ai/dubbing): one video or audio file re-voiced into several
 * Indian languages in one asynchronous job. heyy.coach uses it for its product video ("See it in your language").
 *
 * The flow (docs.sarvam.ai/creative/api/dubbing/job-lifecycle):
 *   1. POST /dubbing/jobs with the languages and options: a job_id and a short-lived signed upload_url.
 *   2. PUT the raw bytes to upload_url with x-ms-blob-type: BlockBlob (Azure storage; never send the key there).
 *   3. POST /dubbing/jobs/{id}/start.
 *   4. GET /dubbing/jobs/{id}/live-status until completed, partial_failure, failed or deleted.
 *   5. GET /dubbing/jobs/{id}/export-status?limit=... until every (language, format) export settles; each completed
 *      entry carries a signed download_url (about 24 hours).
 *
 * Choices made here:
 *   - register 'modern-colloquial': contemporary urban speech, which keeps everyday English terms the way a tutor in
 *     India code-mixes them. 'common-indic' is the neutral pan-India vocabulary and tends to translate those terms.
 *   - A preset voice, 'ritu' by default, with voice_cloning false: the source narrator is heyy.coach's tutor, Bulbul's
 *     Ritu (ritu_en_edtech), so the preset Ritu keeps the same tutor in every language. Cloning is for human speakers.
 *   - editor_flow stays false (true doubles the price and turns off auto-export); the watermark is off.
 *   - Odia is or-IN here (od-IN elsewhere): codes go through dictateLanguage.
 *
 * Cost: ₹40 per minute of source per target language, billed per whole second, plus GST (as every price in
 * budget.ts). The whole job is checked against the ledger (feature 'extras', provider 'sarvam') before it is created,
 * and recorded once it is started.
 */
import { GST, type Feature, ledger } from './budget';
import { SarvamError, dictateLanguage, send } from './sarvam';
import { createContextLogger } from '../../logger/winston.logger';

const log = createContextLogger('SarvamDubbing');

/** ₹ per minute of source media per target language, before GST (editor_flow false). */
export const DUB_PER_MIN = 40;
/** ₹ for dubbing `seconds` of media into `languages` languages (whole seconds, GST included). */
export const dubInr = (seconds: number, languages: number) =>
    (Math.ceil(Math.max(0, seconds)) / 60) * DUB_PER_MIN * Math.max(0, languages) * (1 + GST);

export type DubRegister = 'formal' | 'common-indic' | 'classic-colloquial' | 'modern-colloquial' | 'academic' | 'auto';
export type DubExport = 'video' | 'audio' | 'audio_vocals' | 'srt' | 'vtt';
export type DubStatus = 'not_started' | 'queued' | 'in_progress' | 'completed' | 'partial_failure' | 'failed' | 'deleted';
const DONE = new Set<string>(['completed', 'partial_failure', 'failed', 'deleted']);

export type DubOptions = {
    /** Source language ('en-IN', or 'auto'). */
    source: string;
    /** Target languages, our codes ('od-IN' is sent as 'or-IN'); the source may not be one of them. */
    targets: string[];
    /** Length of the media in seconds, for the price. */
    seconds: number;
    jobName: string;
    register?: DubRegister;
    /** A preset voice (one of Sarvam's 15 dubbing voices, e.g. 'ritu'); null clones the original speaker instead. */
    voice?: string | null;
    pace?: 'slow' | 'moderate' | 'normal' | 'fast';
    exports?: DubExport[];
    feature?: Feature;
    signal?: AbortSignal;
};

export type DubExportEntry = { language: string; type: string; status: string; url: string | null; stale: boolean };
export type DubLive = { status: DubStatus; progress: number; step: string; error: string | null };

const OPTS = { attemptMs: 30_000, attempts: 3 };

/** The JSON body of POST /dubbing/jobs (exported for tests). */
export function dubJobBody(o: DubOptions): Record<string, unknown> {
    const voice = o.voice === undefined ? 'ritu' : o.voice;
    return {
        job_name: o.jobName.slice(0, 120),
        src_lang: o.source === 'auto' ? 'auto' : dictateLanguage(o.source),
        target_langs: o.targets.map((t) => dictateLanguage(t)),
        num_speakers: 1,
        voice_cloning: !voice,
        ...(voice ? { voice_id: voice, pace_preset: o.pace ?? 'normal' } : {}),
        register: o.register ?? 'modern-colloquial',
        export_options: o.exports ?? ['video'],
        disable_watermark: true,
        editor_flow: false,
    };
}

/** Creates a job (not started, not billed yet): its id and the signed URL to PUT the media to. */
export async function createDub(o: DubOptions): Promise<{ jobId: string; uploadUrl: string; expiresInHours: number }> {
    const j = await send('POST', '/dubbing/jobs', dubJobBody(o), { ...OPTS, attempts: 1, signal: o.signal, what: 'Dubbing create' });
    const jobId = String(j?.data?.job_id ?? '');
    const uploadUrl = String(j?.data?.upload_url ?? '');
    if (!jobId || !/^https:\/\//.test(uploadUrl)) throw new SarvamError('Dubbing returned no job id or upload URL');
    return { jobId, uploadUrl, expiresInHours: Number(j?.data?.expires_in_hours ?? 0) };
}

/** PUTs the raw media bytes to a job's signed upload URL (no API key: the URL carries its own signature). */
export async function uploadDubMedia(uploadUrl: string, media: Buffer, mimeType: string, signal?: AbortSignal): Promise<void> {
    const res = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': mimeType, 'x-ms-blob-type': 'BlockBlob' },
        body: new Uint8Array(media),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(300_000)]) : AbortSignal.timeout(300_000),
    });
    if (!res.ok) throw new SarvamError(`Dubbing upload ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`, res.status);
}

export const startDub = (jobId: string, signal?: AbortSignal) =>
    send('POST', `/dubbing/jobs/${encodeURIComponent(jobId)}/start`, {}, { ...OPTS, attempts: 1, signal, what: 'Dubbing start' });

/** The pipeline's progress (live-status): status, percent, the step's label and the error of a failed job. */
export async function dubLive(jobId: string, signal?: AbortSignal): Promise<DubLive> {
    const j = await send('GET', `/dubbing/jobs/${encodeURIComponent(jobId)}/live-status`, undefined, { ...OPTS, signal, what: 'Dubbing status' });
    const d = j?.data ?? {};
    return {
        status: String(d.status ?? '') as DubStatus,
        progress: Number(d.progress ?? 0),
        step: String(d.current_step_label ?? d.current_step ?? ''),
        error: d.error_message ? String(d.error_message) : null,
    };
}

/** Every (language, format) export of a job (export-status, the source of truth for downloads). */
export async function dubExports(jobId: string, limit = 100, signal?: AbortSignal): Promise<DubExportEntry[]> {
    const j = await send('GET', `/dubbing/jobs/${encodeURIComponent(jobId)}/export-status?limit=${Math.min(100, Math.max(1, limit))}`, undefined, {
        ...OPTS,
        signal,
        what: 'Dubbing exports',
    });
    return readExports(j);
}

/** export-status entries in our shape; download_url is absent until an export completes (exported for tests). */
export function readExports(j: any): DubExportEntry[] {
    const list: any[] = Array.isArray(j?.data?.exports) ? j.data.exports : [];
    return list.map((e) => ({
        language: String(e?.target_language ?? '') === 'or-IN' ? 'od-IN' : String(e?.target_language ?? ''),
        type: String(e?.export_type ?? ''),
        status: String(e?.status ?? ''),
        url: typeof e?.download_url === 'string' && e.download_url ? e.download_url : null,
        stale: Boolean(e?.is_stale),
    }));
}

const sleep = (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => (clearTimeout(t), reject(new SarvamError('aborted'))), { once: true });
    });

/**
 * The whole flow for one file: ledger check, create, upload, start, wait for the dub, wait for its exports. Returns
 * the job id, its final status and the completed, fresh exports (signed URLs). Waits up to `waitMs` (default 30 min)
 * per stage, polling every `pollMs` (default 10 s); `onProgress` hears each status poll.
 */
export async function dub(
    media: Buffer,
    mimeType: string,
    o: DubOptions & { waitMs?: number; pollMs?: number; onProgress?: (l: DubLive) => void },
): Promise<{ jobId: string; status: DubStatus; inr: number; exports: DubExportEntry[] }> {
    const feature = o.feature ?? 'extras';
    const inr = dubInr(o.seconds, o.targets.length);
    await ledger.ensure(feature, inr, 'sarvam');
    const job = await createDub(o);
    log.info('dubbing job created', { jobId: job.jobId, targets: o.targets, seconds: o.seconds });
    await uploadDubMedia(job.uploadUrl, media, mimeType, o.signal);
    await startDub(job.jobId, o.signal);
    // Billed once processing starts; a failed job may be refunded, but the ledger stays on the safe side.
    await ledger.record(feature, inr, 'sarvam').catch(() => undefined);
    const waitMs = o.waitMs ?? 30 * 60_000;
    const pollMs = o.pollMs ?? 10_000;
    let until = Date.now() + waitMs;
    let live: DubLive;
    for (;;) {
        live = await dubLive(job.jobId, o.signal);
        o.onProgress?.(live);
        if (DONE.has(live.status)) break;
        if (Date.now() > until) throw new SarvamError(`dubbing job ${job.jobId} did not finish in time`);
        await sleep(pollMs, o.signal);
    }
    if (live.status === 'failed' || live.status === 'deleted') throw new SarvamError(`dubbing job ${job.jobId} ${live.status}: ${live.error ?? ''}`);
    const wanted = o.targets.length * (o.exports ?? ['video']).length;
    until = Date.now() + waitMs;
    let outs: DubExportEntry[];
    for (;;) {
        outs = await dubExports(job.jobId, Math.max(10, wanted * 2), o.signal);
        const settled = outs.filter((e) => e.status === 'completed' || e.status === 'failed').length;
        if (settled >= wanted) break;
        if (Date.now() > until) throw new SarvamError(`dubbing job ${job.jobId} exports did not settle in time`);
        await sleep(pollMs, o.signal);
    }
    const ready = outs.filter((e) => e.status === 'completed' && e.url && !e.stale);
    log.info('dubbing job done', { jobId: job.jobId, status: live.status, ready: ready.length, wanted });
    return { jobId: job.jobId, status: live.status, inr, exports: ready };
}
