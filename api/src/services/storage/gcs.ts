import { GoogleAuth } from 'google-auth-library';

/**
 * Minimal Cloud Storage client (JSON API over fetch, Application Default Credentials). Covers what the audio
 * stores need: upload, exists, list with a delimiter, delete. Object names are URL-encoded; buckets are uniform-access
 * so no ACLs are ever set here (public reads, where wanted, come from the bucket's IAM and Cloud CDN).
 */
const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/devstorage.read_write'] });
const API = 'https://storage.googleapis.com/storage/v1';
const UPLOAD = 'https://storage.googleapis.com/upload/storage/v1';

async function headers(extra: Record<string, string> = {}) {
    const t = await auth.getAccessToken();
    if (!t) throw new Error('no Google access token');
    return { Authorization: `Bearer ${t}`, ...extra };
}

async function ok(res: Response, what: string) {
    if (!res.ok) throw new Error(`GCS ${what} ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
    return res;
}

export async function gcsPut(
    bucket: string,
    name: string,
    body: Buffer,
    o: { contentType: string; cacheControl?: string },
): Promise<void> {
    // Multipart upload so Cache-Control is set in the same request as the bytes.
    const boundary = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    const meta = JSON.stringify({ name, contentType: o.contentType, ...(o.cacheControl ? { cacheControl: o.cacheControl } : {}) });
    const payload = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n`),
        Buffer.from(`--${boundary}\r\nContent-Type: ${o.contentType}\r\n\r\n`),
        body,
        Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    await ok(
        await fetch(`${UPLOAD}/b/${encodeURIComponent(bucket)}/o?uploadType=multipart`, {
            method: 'POST',
            headers: await headers({ 'Content-Type': `multipart/related; boundary=${boundary}` }),
            body: new Uint8Array(payload),
            signal: AbortSignal.timeout(30_000),
        }),
        'upload',
    );
}

export async function gcsExists(bucket: string, name: string): Promise<boolean> {
    const res = await fetch(`${API}/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(name)}?fields=name`, {
        headers: await headers(),
        signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) return false;
    await ok(res, 'stat');
    return true;
}

/** Object names (and, with a delimiter, the common prefixes) under `prefix`. Follows pagination. */
export async function gcsList(
    bucket: string,
    prefix: string,
    delimiter?: string,
): Promise<{ names: string[]; prefixes: string[] }> {
    const names: string[] = [];
    const prefixes: string[] = [];
    let pageToken = '';
    do {
        const q = new URLSearchParams({ prefix, fields: 'items(name),prefixes,nextPageToken' });
        if (delimiter) q.set('delimiter', delimiter);
        if (pageToken) q.set('pageToken', pageToken);
        const j: any = await (
            await ok(
                await fetch(`${API}/b/${encodeURIComponent(bucket)}/o?${q}`, { headers: await headers(), signal: AbortSignal.timeout(15_000) }),
                'list',
            )
        ).json();
        for (const i of j.items ?? []) names.push(i.name);
        for (const p of j.prefixes ?? []) prefixes.push(p);
        pageToken = j.nextPageToken ?? '';
    } while (pageToken);
    return { names, prefixes };
}

export async function gcsDelete(bucket: string, name: string): Promise<void> {
    const res = await fetch(`${API}/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(name)}`, {
        method: 'DELETE',
        headers: await headers(),
        signal: AbortSignal.timeout(10_000),
    });
    if (res.status !== 404) await ok(res, 'delete');
}
