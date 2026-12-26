/**
 * "Hey Coach" wake-word detector, adapted from Heed's browser reference (examples/inference_browser/wakeword.js,
 * Apache-2.0, see LICENSE-heed). Changes: TypeScript, and the ONNX Runtime module is passed in instead of read from a
 * global. The preprocessing (preprocessing.js, filter-coeffs.js) is Heed's, unmodified: it must stay bit-identical to
 * the trainer's, or the model is fed features it never saw.
 *
 * The model (wake.onnx, its wake.json contract and voice-bank.bin) is served from the media bucket under
 * MODEL_BASE, on this origin; ONNX Runtime and the capture worklet stay under /hey-coach.
 */
import {
  N_FFT,
  N_FRAMES,
  N_MELS,
  StreamingPreprocessor,
} from "./preprocessing.js";
import { readVoiceProfile, type VoiceBankMeta, type WakeHead } from "./voice-profile";
/** The wake model's files in the media bucket (same origin in production; next.config rewrites it in development). */
export const MODEL_BASE = "/course-media/hey-coach";

export type WakeMeta = {
  phrase: string;
  threshold: number;
  n_fft?: number;
  trigger?: {
    ema_alpha?: number;
    consecutive_frames?: number;
    refractory_seconds?: number;
  };
  energy_gate?: {
    rms_threshold_dbfs?: number;
    voice_band_min_fraction?: number;
  };
  /** Identifies the weights: a voice profile made for another model is ignored. */
  model_id?: string;
  /** The shipped last layer (logit = embedding · weight + bias), the starting point for voice setup. */
  head?: WakeHead;
  voice_bank?: VoiceBankMeta;
};

type OrtLike = {
  Tensor: new (type: "float32", data: Float32Array, dims: number[]) => unknown;
  InferenceSession: {
    create(url: string | ArrayBuffer, opts?: unknown): Promise<OrtSession>;
  };
  env: { wasm: { wasmPaths?: string; numThreads?: number; proxy?: boolean } };
};
type OrtSession = {
  run(
    feeds: Record<string, unknown>,
  ): Promise<Record<string, { data: Float32Array }>>;
  outputNames?: readonly string[];
};

export type StepResult = {
  prob: number;
  triggered: boolean;
  gated: boolean;
  rmsDbfs: number;
  /** The model's 64-number summary of the last second (when the model ran and exports it). */
  embedding?: Float32Array;
};

function energyGate(filtered: Float32Array, meta: WakeMeta) {
  const rmsThreshDbfs = meta.energy_gate?.rms_threshold_dbfs ?? -55.0;
  const voiceFracMin = meta.energy_gate?.voice_band_min_fraction ?? 0.15;
  let sumSq = 0;
  for (let i = 0; i < filtered.length; i++) sumSq += filtered[i] * filtered[i];
  const rms = Math.sqrt(sumSq / filtered.length);
  const rmsDbfs = rms < 1e-9 ? -Infinity : 20 * Math.log10(rms);
  if (rmsDbfs < rmsThreshDbfs) return { pass: false, rmsDbfs };
  const aLp = 0.936; // one-pole low-pass at ~7000 Hz
  let yLp = 0;
  let bandSumSq = 0;
  for (let i = 0; i < filtered.length; i++) {
    yLp = yLp + aLp * (filtered[i] - yLp);
    bandSumSq += yLp * yLp;
  }
  return { pass: bandSumSq / (sumSq + 1e-12) >= voiceFracMin, rmsDbfs };
}

export class WakeWordDetector {
  private pre = new StreamingPreprocessor();
  private above = 0;
  private lastTrigger = -Infinity;
  private busy = false;
  /**
   * Trigger threshold. Two levels. Model v2 (10 Nov 2026, retrained with real voice and voice-over-tutor clips) was
   * measured on 134 min of held-out tutor lessons and held-out tries:
   * wake.json's 0.78 is the lowest bar where the learner's own ordinary speech doesn't wake it; 0.85 ("strict", while
   * the tutor is speaking and not ducked) still catches 43/60 tries spoken over the tutor, with no tutor false wakes.
   */
  threshold: number;
  private readonly normal: number;
  private readonly strictLevel = 0.85;
  private readonly frames: number;
  private readonly refractory: number;
  /** The learner's tuned last layer (voice setup), or null for the shipped one. */
  private personal: WakeHead | null = null;

  constructor(
    private readonly ort: OrtLike,
    private readonly session: OrtSession,
    private readonly meta: WakeMeta,
  ) {
    if (meta.n_fft != null && meta.n_fft !== N_FFT)
      throw new Error(`wake.json n_fft=${meta.n_fft}, preprocessor ${N_FFT}`);
    this.normal = Math.max(meta.threshold, 0.75);
    this.threshold = this.normal;
    this.frames = meta.trigger?.consecutive_frames ?? 2;
    this.refractory = meta.trigger?.refractory_seconds ?? 0.7;
    this.loadVoice();
  }

  get wakeMeta() {
    return this.meta;
  }

  /** Personalisation needs a model that exports its embedding and ships its head. */
  get canPersonalise() {
    return !!this.meta.head && !!this.meta.model_id && (this.session.outputNames?.includes("embedding") ?? true);
  }

  get personalised() {
    return this.personal !== null;
  }

  /** Use the voice profile saved in this browser, if it was made for this model. */
  loadVoice() {
    const p = readVoiceProfile();
    this.personal = p && this.canPersonalise && p.modelId === this.meta.model_id && p.weight.length === this.meta.head?.weight.length ? p : null;
  }

  private async infer(mel: Float32Array) {
    const out = await this.session.run({ mel: new this.ort.Tensor("float32", mel, [1, N_MELS, N_FRAMES]) });
    const embedding = out.embedding?.data ? Float32Array.from(out.embedding.data) : undefined;
    let logit = out.logit.data[0];
    if (this.personal && embedding) {
      logit = this.personal.bias;
      for (let i = 0; i < embedding.length; i++) logit += embedding[i] * this.personal.weight[i];
    }
    return { prob: 1 / (1 + Math.exp(-logit)), embedding };
  }

  /**
   * Embeddings of a recorded clip (16 kHz chunks of 1600), every 100 ms the energy gate passes, as the live detector
   * would see them. Uses its own preprocessor, so the live stream is untouched.
   */
  async embedClip(chunks: Float32Array[]): Promise<Float32Array[]> {
    const pre = new StreamingPreprocessor();
    const out: Float32Array[] = [];
    for (const c of chunks) {
      pre.ingest(c);
      if (!energyGate(pre.filteredBuffer, this.meta).pass) continue;
      const { embedding } = await this.infer(pre.computeMel());
      if (embedding) out.push(embedding);
    }
    return out;
  }

  static async load(base: string): Promise<WakeWordDetector> {
    const ort = await loadOrt(`${base}/ort/`);
    const [meta, session] = await Promise.all([
      fetch(`${MODEL_BASE}/wake.json`).then((r) => r.json() as Promise<WakeMeta>),
      ort.InferenceSession.create(`${MODEL_BASE}/wake.onnx`, {
        executionProviders: ["wasm"],
      }),
    ]);
    return new WakeWordDetector(ort, session, meta);
  }

  reset() {
    this.pre.reset();
    this.above = 0;
  }

  setStrict(strict: boolean) {
    this.threshold = strict
      ? Math.max(this.normal, this.strictLevel)
      : this.normal;
  }

  /** Feed ~100 ms of 16 kHz mono audio. Chunks that arrive while the model is still running are ingested only. */
  async step(chunk: Float32Array): Promise<StepResult | null> {
    this.pre.ingest(chunk);
    if (this.busy) return null;
    const g = energyGate(this.pre.filteredBuffer, this.meta);
    if (!g.pass) {
      this.above = 0;
      return { prob: 0, triggered: false, gated: true, rmsDbfs: g.rmsDbfs };
    }
    this.busy = true;
    try {
      const { prob, embedding } = await this.infer(this.pre.computeMel());
      this.above = prob > this.threshold ? this.above + 1 : 0;
      const now = performance.now() / 1000;
      let triggered = false;
      if (
        this.above >= this.frames &&
        now - this.lastTrigger > this.refractory
      ) {
        triggered = true;
        this.lastTrigger = now;
        this.above = 0;
      }
      return { prob, triggered, gated: false, rmsDbfs: g.rmsDbfs, embedding };
    } finally {
      this.busy = false;
    }
  }
}

/**
 * ONNX Runtime Web, WASM-only build, self-hosted under /hey-coach/ort/ (copied from node_modules by
 * scripts/clarify/copy-ort.mjs). Loaded as a classic script so the bundler never touches it. Single-threaded: the
 * model is ~100 KB and runs in a few ms, and threads would need cross-origin isolation on the whole site.
 */
let ortPromise: Promise<OrtLike> | null = null;
function loadOrt(wasmPaths: string): Promise<OrtLike> {
  const w = window as unknown as { ort?: OrtLike };
  if (w.ort) return Promise.resolve(w.ort);
  ortPromise ??= new Promise<OrtLike>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = `${wasmPaths}ort.wasm.min.js`;
    s.async = true;
    s.onload = () => {
      const ort = (window as unknown as { ort?: OrtLike }).ort;
      if (!ort) return reject(new Error("onnxruntime-web did not load"));
      ort.env.wasm.wasmPaths = wasmPaths;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      resolve(ort);
    };
    s.onerror = () => {
      ortPromise = null;
      reject(new Error("onnxruntime-web failed to load"));
    };
    document.head.appendChild(s);
  });
  return ortPromise;
}
