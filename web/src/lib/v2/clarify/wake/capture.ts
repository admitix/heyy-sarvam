"use client";
/**
 * Microphone capture for voice setup: the same constraints and 16 kHz worklet as the live listener (../listener.ts),
 * so setup clips sound like what the detector hears later. Takes are cut by loudness: a take starts when the learner
 * speaks and ends after a short silence, with a little audio kept either side.
 */
const BASE = "/hey-coach";
const CHUNK_MS = 100;
const PRE_CHUNKS = 5;
const END_QUIET_MS = 700;

const rmsDb = (c: Float32Array) => {
  let s = 0;
  for (let i = 0; i < c.length; i++) s += c[i] * c[i];
  const r = Math.sqrt(s / c.length);
  return r < 1e-9 ? -120 : 20 * Math.log10(r);
};

export type Take = { chunks: Float32Array[]; spokeMs: number };

export class SetupMic {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private floor = -60;
  private ring: Float32Array[] = [];
  private take: {
    chunks: Float32Array[];
    loud: number;
    spoke: boolean;
    quietMs: number;
    spokeMs: number;
    started: number;
    maxMs: number;
    resolve: (t: Take | null) => void;
  } | null = null;
  /** Mic loudness 0..1, for the meter. */
  onLevel: (v: number) => void = () => {};

  /** Must be called from a click. Throws the getUserMedia error (NotAllowedError, NotFoundError, ...). */
  async open() {
    this.ctx = new AudioContext();
    const [stream] = await Promise.all([
      navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      }),
      this.ctx.audioWorklet.addModule(`${BASE}/capture-worklet.js`),
    ]);
    this.stream = stream;
    const src = this.ctx.createMediaStreamSource(stream);
    this.node = new AudioWorkletNode(this.ctx, "hey-coach-capture");
    this.node.port.onmessage = (e: MessageEvent<Float32Array>) =>
      this.onChunk(e.data);
    src.connect(this.node);
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.node.connect(mute).connect(this.ctx.destination);
    if (this.ctx.state === "suspended") await this.ctx.resume();
  }

  /** The next thing the learner says, or null when they say nothing within `waitMs`. */
  /** `ignoreMs`: sound in the first moments after the prompt (the end of the last take, a breath) never starts it. */
  next(waitMs = 8000, maxMs = 6000, ignoreMs = 300): Promise<Take | null> {
    this.take?.resolve(null);
    this.ring = [];
    return new Promise((resolve) => {
      this.take = {
        chunks: [],
        loud: 0,
        spoke: false,
        quietMs: 0,
        spokeMs: 0,
        started: performance.now() + ignoreMs,
        maxMs,
        resolve,
      };
      setTimeout(() => {
        if (this.take?.resolve === resolve && !this.take.spoke) {
          this.take = null;
          resolve(null);
        }
      }, waitMs);
    });
  }

  cancel() {
    this.take?.resolve(null);
    this.take = null;
  }

  private onChunk(chunk: Float32Array) {
    const db = rmsDb(chunk);
    this.onLevel(Math.max(0, Math.min(1, (db - this.floor) / 35)));
    const t = this.take;
    if (!t || !t.spoke) {
      if (db < this.floor + 6) this.floor = this.floor * 0.95 + db * 0.05;
      this.ring.push(chunk);
      if (this.ring.length > PRE_CHUNKS) this.ring.shift();
    }
    if (!t) return;
    const speech = Math.max(this.floor + 12, -52);
    const quiet = Math.max(this.floor + 7, -58);
    if (!t.spoke) {
      if (performance.now() < t.started) return;
      t.loud = db > speech ? t.loud + 1 : 0;
      if (t.loud >= 2) {
        t.spoke = true;
        t.chunks = [...this.ring];
      }
      return;
    }
    t.chunks.push(chunk);
    if (db > quiet) {
      t.quietMs = 0;
      t.spokeMs += CHUNK_MS;
    } else t.quietMs += CHUNK_MS;
    // The quiet chunks at the end are the take's tail, so the last word is never clipped.
    if (t.quietMs >= END_QUIET_MS || t.chunks.length * CHUNK_MS > t.maxMs) {
      this.take = null;
      t.resolve({ chunks: t.chunks, spokeMs: t.spokeMs });
    }
  }

  close() {
    this.cancel();
    this.node?.disconnect();
    this.stream?.getTracks().forEach((tr) => tr.stop());
    void this.ctx?.close().catch(() => undefined);
    this.ctx = this.stream = this.node = null;
  }
}

/** A take as a 16 kHz mono 16-bit WAV, for an optional upload. */
export function toWav(chunks: Float32Array[]): Blob {
  const n = chunks.reduce((s, c) => s + c.length, 0);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) =>
    [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + n * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true);
  v.setUint32(28, 32000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, n * 2, true);
  let o = 44;
  for (const c of chunks)
    for (let i = 0; i < c.length; i++, o += 2)
      v.setInt16(o, Math.max(-1, Math.min(1, c[i])) * 0x7fff, true);
  return new Blob([buf], { type: "audio/wav" });
}
