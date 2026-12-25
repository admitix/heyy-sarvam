"use client";
/**
 * "Hey Coach" voice setup: tunes the wake model's last layer to one learner's voice, in the browser.
 *
 * The model (wake.onnx) outputs a 64-number embedding per second of audio and a logit = embedding · w + b. Setup
 * records a few "Hey Coach" clips and one ordinary sentence, then retrains only w and b (65 numbers) by logistic
 * regression against a bundled bank of embeddings (voice-bank.bin): the lesson tutor's voice and near-miss phrases as
 * negatives, synthetic "Hey Coach" voices as positives so other voices keep working. Training is anchored to the
 * shipped head, and a held-out set of tutor embeddings guards it: the strongest setting that wakes on the tutor no
 * more than 1.5x as often as the shipped head is kept (measured offline).
 *
 * The result is a profile of 65 numbers, kept in this browser only (an lv2ui- key, never synced). No audio is kept.
 * A profile is tied to the model it was made for (model_id); a retrained model needs a new setup.
 */
import { useSyncExternalStore } from "react";

export const VOICE_KEY = "lv2ui-hc-voice";
const EVENT = "lv2ui-hc-voice";

export type WakeHead = { weight: number[]; bias: number };
export type VoiceBankMeta = { file: string; dim: number; neg_train: number; neg_check: number; pos: number };
export type VoiceProfile = WakeHead & { modelId: string; clips: number; at: string };

/** Training settings, from the offline sweep (sweep3.py: l2 0.01, synthetic weight 0.1, guard 1.5x). */
const L2 = 0.01;
const SYNTH_WEIGHT = 0.1;
const STEPS = 400;
const LR = 0.1;
const POS_WEIGHTS = [1.0, 0.6, 0.3, 0.15];
const GUARD = 1.5;
const CHECK_AT = 0.75;

const sig = (z: number) => 1 / (1 + Math.exp(-z));
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

export type VoiceBank = { negTrain: Float32Array[]; negCheck: Float32Array[]; pos: Float32Array[] };

export async function loadVoiceBank(base: string, meta: VoiceBankMeta): Promise<VoiceBank> {
  const res = await fetch(`${base}/${meta.file}`);
  if (!res.ok) throw new Error("voice bank did not load");
  const all = new Float32Array(await res.arrayBuffer());
  const rows = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => all.subarray((from + i) * meta.dim, (from + i + 1) * meta.dim));
  if (all.length !== (meta.neg_train + meta.neg_check + meta.pos) * meta.dim) throw new Error("voice bank size mismatch");
  return {
    negTrain: rows(0, meta.neg_train),
    negCheck: rows(meta.neg_train, meta.neg_check),
    pos: rows(meta.neg_train + meta.neg_check, meta.pos),
  };
}

/** The frames of a clip most like the wake word under the shipped head: where "Hey Coach" sits in the recording. */
export function peakFrames(frames: Float32Array[], head: WakeHead, n = 3): Float32Array[] {
  return [...frames].sort((a, b) => dot(b, head.weight) - dot(a, head.weight)).slice(0, n);
}

function fit(pos: Float32Array[], own: Float32Array[], bank: VoiceBank, base: WakeHead, pw: number): WakeHead {
  const X = [...pos, ...bank.pos, ...bank.negTrain, ...own];
  const nNeg = bank.negTrain.length + own.length;
  const y = X.map((_, i) => (i < pos.length + bank.pos.length ? 1 : 0));
  const sw = X.map((_, i) =>
    i < pos.length ? (pw * nNeg) / pos.length : i < pos.length + bank.pos.length ? (SYNTH_WEIGHT * nNeg) / bank.pos.length : 1,
  );
  const mean = sw.reduce((s, v) => s + v, 0) / sw.length;
  for (let i = 0; i < sw.length; i++) sw[i] /= mean;
  const d = base.weight.length;
  const w = Float64Array.from(base.weight);
  let b = base.bias;
  const grad = new Float64Array(d);
  for (let step = 0; step < STEPS; step++) {
    grad.fill(0);
    let gb = 0;
    for (let i = 0; i < X.length; i++) {
      const x = X[i];
      const g = (sig(dot(x, w) + b) - y[i]) * sw[i];
      for (let k = 0; k < d; k++) grad[k] += g * x[k];
      gb += g;
    }
    for (let k = 0; k < d; k++) w[k] -= LR * (grad[k] / X.length + L2 * (w[k] - base.weight[k]));
    b -= LR * (gb / X.length + L2 * (b - base.bias));
  }
  return { weight: Array.from(w), bias: b };
}

const wakes = (rows: Float32Array[], h: WakeHead) => rows.filter((x) => sig(dot(x, h.weight) + h.bias) > CHECK_AT).length;

/**
 * Tunes the head. `wake`: embeddings of each "Hey Coach" clip (all gated frames); `other`: embeddings of the learner
 * speaking without the phrase. Returns null when no setting passes the guard (the shipped head stays).
 */
export function trainVoice(wake: Float32Array[][], other: Float32Array[], bank: VoiceBank, base: WakeHead) {
  const pos = wake.flatMap((f) => peakFrames(f, base));
  if (pos.length === 0) return null;
  const limit = Math.max(1, wakes(bank.negCheck, base)) * GUARD;
  for (const pw of POS_WEIGHTS) {
    const head = fit(pos, other, bank, base, pw);
    if (wakes(bank.negCheck, head) <= limit) {
      const own = pos.map((x) => sig(dot(x, head.weight) + head.bias));
      return { head, posWeight: pw, ownScore: own.reduce((s, v) => s + v, 0) / own.length };
    }
  }
  return null;
}

/* ── Storage: this browser only ──────────────────────────────────────── */

let cacheRaw: string | null = null;
let cache: VoiceProfile | null = null;
function read(): VoiceProfile | null {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(VOICE_KEY);
  } catch {}
  if (raw === cacheRaw) return cache;
  cacheRaw = raw;
  try {
    const v = raw ? (JSON.parse(raw) as VoiceProfile) : null;
    cache = v && Array.isArray(v.weight) && typeof v.bias === "number" && typeof v.modelId === "string" ? v : null;
  } catch {
    cache = null;
  }
  return cache;
}

export const readVoiceProfile = read;

export function saveVoiceProfile(p: VoiceProfile | null) {
  try {
    if (p) localStorage.setItem(VOICE_KEY, JSON.stringify(p));
    else localStorage.removeItem(VOICE_KEY);
  } catch {}
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  const onStorage = (e: StorageEvent) => e.key === VOICE_KEY && cb();
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", onStorage);
  };
}

/** The saved profile, or null (also on the server and the first render). */
export const useVoiceProfile = () => useSyncExternalStore(subscribe, read, () => null);
