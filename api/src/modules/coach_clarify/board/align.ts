/**
 * Word timings and MP3 duration, so spoken clips stay in sync with the board.
 */
import type { HeardWord } from '../providers/sarvam';

const BITRATES = {
    1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
    2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

export function mp3DurationMs(buf: Buffer): number {
    let i = 0;
    if (buf.subarray(0, 3).toString('latin1') === 'ID3') {
        const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
        i = 10 + size;
    }
    let seconds = 0;
    while (i + 4 <= buf.length) {
        if (buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) {
            i++;
            continue;
        }
        const ver = (buf[i + 1] >> 3) & 3;
        const layer = (buf[i + 1] >> 1) & 3;
        const br = BITRATES[ver === 3 ? 1 : 2][(buf[i + 2] >> 4) & 15];
        const sr = RATES[ver]?.[(buf[i + 2] >> 2) & 3];
        if (ver === 1 || layer !== 1 || !br || !sr) {
            i++;
            continue;
        }
        const pad = (buf[i + 2] >> 1) & 1;
        const len = Math.floor(((ver === 3 ? 144 : 72) * br * 1000) / sr) + pad;
        seconds += (ver === 3 ? 1152 : 576) / sr;
        i += Math.max(len, 1);
    }
    return Math.round(seconds * 1000);
}

const norm = (w: string) =>
    w
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]/g, '');

function lev(a: string, b: string): number {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++)
        for (let j = 1; j <= b.length; j++)
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
}

/** Start time (ms) of every whitespace-separated word of `say`, aligned to the words STT heard. */
export function alignWords(
    say: string,
    heard: HeardWord[],
    durationMs: number,
): { w: number[]; matched: number } | null {
    const script = say.trim().split(/\s+/);
    const toks: { t: string; i: number }[] = [];
    script.forEach((w, i) =>
        w
            .split(/[-–—/]/)
            .map(norm)
            .filter(Boolean)
            .forEach((t) => toks.push({ t, i })),
    );
    const rec = heard
        .map((h) => ({ t: norm(String(h.word ?? '')), s: Math.round((h.start ?? 0) * 1000) }))
        .filter((h) => h.t);
    const n = toks.length;
    const m = rec.length;
    const sub = (a: string, b: string) => (a === b ? 0 : Math.max(a.length, b.length) >= 5 && lev(a, b) <= 1 ? 0.3 : 1);
    const D = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
    for (let i = 1; i <= n; i++) D[i][0] = i;
    for (let j = 1; j <= m; j++) D[0][j] = j;
    for (let i = 1; i <= n; i++)
        for (let j = 1; j <= m; j++)
            D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + sub(toks[i - 1].t, rec[j - 1].t));

    const known: (number | null)[] = new Array(script.length).fill(null);
    let i = n;
    let j = m;
    while (i > 0 && j > 0) {
        const c = sub(toks[i - 1].t, rec[j - 1].t);
        if (D[i][j] === D[i - 1][j - 1] + c) {
            if (c < 1) {
                const w = toks[i - 1].i;
                known[w] = known[w] === null ? rec[j - 1].s : Math.min(known[w] as number, rec[j - 1].s);
            }
            i--;
            j--;
        } else if (D[i][j] === D[i - 1][j] + 1) i--;
        else j--;
    }

    const out = new Array<number>(script.length);
    const anchors = known.map((t, k) => (t === null ? null : ([k, t] as [number, number]))).filter(Boolean) as [
        number,
        number,
    ][];
    if (!anchors.length) return null;
    const end = Math.max(durationMs, anchors[anchors.length - 1][1]);
    for (let k = 0; k < script.length; k++) {
        if (known[k] !== null) {
            out[k] = known[k] as number;
            continue;
        }
        const prev = [...anchors].reverse().find(([a]) => a < k) ?? [-1, 0];
        const next = anchors.find(([a]) => a > k) ?? [script.length, end];
        out[k] = Math.round(prev[1] + ((next[1] - prev[1]) * (k - prev[0])) / (next[0] - prev[0]));
    }
    for (let k = 1; k < out.length; k++) if (out[k] < out[k - 1]) out[k] = out[k - 1];
    return { w: out, matched: anchors.length / script.length };
}

/** Even spread by characters, when STT alignment fails. */
export function estimateTimes(say: string, durationMs: number): number[] {
    const parts = say.trim().split(/\s+/);
    const weights = parts.map((p) => p.length + 2 + (/[.,;:!?]$/.test(p) ? 6 : 0));
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    let acc = 0;
    return parts.map((_, k) => {
        const t = Math.round((acc / total) * durationMs);
        acc += weights[k];
        return t;
    });
}

/**
 * Index of the first word of `at` inside `say`, case-insensitive, on word boundaries; -1 when absent.
 * Same rule as wordIndexOf() in the web app's tutor plan player.
 */
export function wordIndexOf(say: string, at: string): number {
    const s = say.toLowerCase();
    const a = at.toLowerCase().trim();
    const word = /[\p{L}\p{N}]/u;
    for (let i = s.indexOf(a); i >= 0 && a; i = s.indexOf(a, i + 1)) {
        if (word.test(i === 0 ? ' ' : s[i - 1]) || word.test(s[i + a.length] ?? ' ')) continue;
        const before = say.slice(0, i).trim();
        return before ? before.split(/\s+/).length : 0;
    }
    return -1;
}
