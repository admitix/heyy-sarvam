"use client";
/**
 * The always-on "Hey Coach" microphone. One getUserMedia stream feeds two things:
 *   - an AudioWorklet (public/hey-coach/capture-worklet.js) that downsamples to 16 kHz and posts 100 ms chunks to the
 *     wake-word model (./wake/detector.ts) and to a small end-of-speech detector;
 *   - a MediaRecorder, started when the wake word fires, that records the question until the learner stops talking.
 *
 * Everything runs in the browser. No audio leaves the device until a question is recorded and sent.
 * Works in Chrome, Edge, Firefox and Safari (desktop and iOS 14.5+): AudioWorklet, MediaRecorder and WASM only.
 */
import { WakeWordDetector } from "./wake/detector";

export type ListenerState =
  | "off"
  | "loading"
  | "listening"
  | "recording"
  | "held"
  | "error";
/** A recording sent by hand before speech was detected is kept from this length (shorter is silence). */
const KEEP_MIN_MS = 600;
export type RecordEnd = "done" | "silence" | "cancelled" | "max";

const BASE = "/hey-coach";
const CHUNK_MS = 100;
/** End of the question: this much quiet after speech. */
const END_SILENCE_MS = 1300;
/** Give up when nobody speaks this long after the chime. */
const NO_SPEECH_MS = 6000;
const MAX_QUESTION_MS = 20000;

const MIME_TYPES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/ogg",
];

export function micSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    typeof window.AudioWorkletNode !== "undefined" &&
    typeof window.MediaRecorder !== "undefined" &&
    typeof WebAssembly !== "undefined"
  );
}

function rmsDb(chunk: Float32Array) {
  let s = 0;
  for (let i = 0; i < chunk.length; i++) s += chunk[i] * chunk[i];
  const r = Math.sqrt(s / chunk.length);
  return r < 1e-9 ? -120 : 20 * Math.log10(r);
}

/** Overrides for one recording (a "Your turn" answer listens longer than a question). */
export type RecordOptions = {
  /** Quiet after speech that ends the recording. Default END_SILENCE_MS. */
  endSilenceMs?: number;
  /** Give up when nobody speaks this long. Default NO_SPEECH_MS. */
  noSpeechMs?: number;
  /** Hard stop. Default MAX_QUESTION_MS. */
  maxMs?: number;
  /** Mic loudness 0..1 for this recording, instead of the listener's own `level` callback. */
  onLevel?: (v: number) => void;
  /** The learner started talking (fires once). */
  onSpeech?: () => void;
};

type Recording = {
  opts: RecordOptions;
  recorder: MediaRecorder;
  parts: Blob[];
  started: number;
  spoke: boolean;
  loud: number;
  quietMs: number;
  resolve: (r: { blob: Blob | null; end: RecordEnd }) => void;
  end?: RecordEnd;
};

/** Ducking (HeyCoachListener.trackDuck): speech this far above the noise floor, and at least this loud, lowers the tutor. */
const DUCK_ABOVE_FLOOR_DB = 18;
const DUCK_MIN_DB = -45;
/** Full volume again this long after the learner's last loud chunk. */
const DUCK_HOLD_MS = 1800;

export class HeyCoachListener {
  state: ListenerState = "off";
  error: string | null = null;
  /** False when the wake-word model could not load: the mic works for "Ask" only. */
  wakeReady = false;
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private detector: WakeWordDetector | null = null;
  private rec: Recording | null = null;
  /** Running noise floor (dBFS) for the end-of-speech detector. */
  private floor = -60;

  constructor(
    private readonly on: {
      state: (s: ListenerState) => void;
      wake: () => void;
      /** Mic loudness 0..1 while recording, for the UI. */
      level?: (v: number) => void;
      /**
       * The learner started (true) or stopped (false) talking while the tutor plays: lower its voice so the mic hears
       * them. Only called in strict mode (the tutor is playing).
       */
      duck?: (on: boolean) => void;
    },
  ) {}

  private set(s: ListenerState) {
    this.state = s;
    this.on.state(s);
  }

  /** Must be called from a click: it asks for the microphone and starts the audio context. */
  async start(): Promise<boolean> {
    if (this.state !== "off" && this.state !== "error") return true;
    this.set("loading");
    try {
      // The context is created first, inside the click, so Safari lets it run.
      this.ctx = new AudioContext();
      const [stream, detector] = await Promise.all([
        navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        }),
        // Without the wake model the mic still works for "Ask" (push to talk); only "Hey Coach" is off.
        WakeWordDetector.load(BASE).catch(() => null),
        this.ctx.audioWorklet.addModule(`${BASE}/capture-worklet.js`),
      ]);
      this.stream = stream;
      this.detector = detector;
      this.wakeReady = detector !== null;
      detector?.setStrict(this.strict);
      const src = this.ctx.createMediaStreamSource(stream);
      this.node = new AudioWorkletNode(this.ctx, "hey-coach-capture");
      this.node.port.onmessage = (e: MessageEvent<Float32Array>) =>
        void this.onChunk(e.data);
      src.connect(this.node);
      // Some browsers only pull audio through a node that reaches the destination; this one outputs silence.
      const mute = this.ctx.createGain();
      mute.gain.value = 0;
      this.node.connect(mute).connect(this.ctx.destination);
      if (this.ctx.state === "suspended") await this.ctx.resume();
      stream
        .getAudioTracks()[0]
        ?.addEventListener("ended", () =>
          this.fail("The microphone was disconnected."),
        );
      this.set("listening");
      return true;
    } catch (e) {
      const name = (e as { name?: string })?.name;
      this.fail(
        name === "NotAllowedError" || name === "SecurityError"
          ? "Microphone access is blocked. Allow it in the browser's address bar to use Hey Coach."
          : name === "NotFoundError"
            ? "No microphone found."
            : "Hey Coach could not start the microphone.",
      );
      return false;
    }
  }

  private fail(message: string) {
    this.error = message;
    this.teardown();
    this.set("error");
  }

  private teardown() {
    this.unduck();
    if (this.rec?.recorder.state === "recording") {
      this.rec.end = "cancelled";
      this.rec.recorder.stop();
    }
    this.rec = null;
    this.node?.disconnect();
    this.node = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.detector = null;
  }

  stop() {
    this.teardown();
    this.error = null;
    this.set("off");
  }

  /**
   * The wake model's voice setup: "tuned" (this browser has a profile for this model), "untuned" (it could have one),
   * or "n/a" (no model, or one that can't be tuned).
   */
  get voice(): "tuned" | "untuned" | "n/a" {
    if (!this.detector?.canPersonalise) return "n/a";
    return this.detector.personalised ? "tuned" : "untuned";
  }

  /** Picks up a voice profile saved after the mic started (voice setup, or another tab). */
  reloadVoice() {
    this.detector?.loadVoice();
  }

  /** Stricter wake threshold while the recorded tutor is speaking. */
  setStrict(strict: boolean) {
    this.strict = strict;
    if (!strict) this.unduck();
    this.applyStrict();
  }
  private strict = false;

  /*
   * Ducking. While the tutor plays, speech well above the noise floor (two loud chunks in a row) lowers the tutor's
   * voice: the echo canceller then stops eating the learner's words, and with the tutor quiet the normal wake bar is
   * safe. Back to full volume DUCK_HOLD_MS after the last loud chunk, or at once on a wake (the board pauses the tutor).
   */
  private ducked = false;
  private loudRun = 0;
  private lastLoud = 0;
  private applyStrict() {
    this.detector?.setStrict(this.strict && !this.ducked);
  }
  private unduck() {
    this.loudRun = 0;
    if (!this.ducked) return;
    this.ducked = false;
    this.applyStrict();
    this.on.duck?.(false);
  }
  private trackDuck(db: number) {
    if (!this.strict || this.state !== "listening") return this.unduck();
    const now = performance.now();
    if (db > Math.max(this.floor + DUCK_ABOVE_FLOOR_DB, DUCK_MIN_DB)) {
      this.lastLoud = now;
      if (++this.loudRun >= 2 && !this.ducked) {
        this.ducked = true;
        this.applyStrict();
        this.on.duck?.(true);
      }
    } else {
      this.loudRun = 0;
      if (this.ducked && now - this.lastLoud > DUCK_HOLD_MS) this.unduck();
    }
  }

  /** Stops reacting to the wake word (while the board is open). The mic stays on, so no new permission prompt. */
  hold() {
    if (this.state === "listening") this.set("held");
  }

  release() {
    if (this.state === "held") {
      this.detector?.reset();
      this.set("listening");
    }
  }

  /** A short rising chime: "I'm listening". */
  chime() {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    for (const [f, d] of [
      [660, 0],
      [990, 0.09],
    ] as const) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(0.18, t + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start(t + d);
      o.stop(t + d + 0.18);
    }
  }

  /**
   * Records one question: from now until the learner has spoken and then been quiet for END_SILENCE_MS.
   * Resolves with null when nobody spoke, or when cancelled.
   */
  record(opts: RecordOptions = {}): Promise<{ blob: Blob | null; end: RecordEnd }> {
    if (!this.stream || this.rec)
      return Promise.resolve({ blob: null, end: "cancelled" });
    const mimeType = MIME_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(
      this.stream,
      mimeType ? { mimeType, audioBitsPerSecond: 32000 } : undefined,
    );
    return new Promise((resolve) => {
      const rec: Recording = {
        opts,
        recorder,
        parts: [],
        started: performance.now(),
        spoke: false,
        loud: 0,
        quietMs: 0,
        resolve,
      };
      this.rec = rec;
      recorder.ondataavailable = (e) => e.data.size && rec.parts.push(e.data);
      recorder.onstop = () => {
        const end = rec.end ?? "done";
        const blob =
          end === "done" || end === "max"
            ? new Blob(rec.parts, {
                type: recorder.mimeType || mimeType || "audio/webm",
              })
            : null;
        if (this.rec === rec) this.rec = null;
        (rec.opts.onLevel ?? this.on.level)?.(0);
        if (this.state === "recording") this.set("held");
        const ok = !!blob && blob.size > 2000;
        resolve({
          blob: ok ? blob : null,
          end: ok ? end : end === "cancelled" ? "cancelled" : "silence",
        });
      };
      recorder.start(250);
      this.set("recording");
    });
  }

  /**
   * Ends the current recording now: "send" keeps it, anything else throws it away. A send before the detector heard
   * speech (a quiet speaker) still keeps the recording when it is at least KEEP_MIN_MS long; a shorter one ends as
   * silence (the caller nudges), never as a cancel.
   */
  finish(keep: boolean) {
    const rec = this.rec;
    if (!rec || rec.recorder.state !== "recording") return;
    const long = performance.now() - rec.started >= KEEP_MIN_MS;
    rec.end = !keep ? "cancelled" : rec.spoke || long ? "done" : "silence";
    rec.recorder.stop();
  }


  private async onChunk(chunk: Float32Array) {
    const db = rmsDb(chunk);
    const rec = this.rec;
    if (rec) {
      this.trackSpeech(rec, db);
      return;
    }
    // Quiet chunks keep the noise floor current.
    if (db < this.floor + 6) this.floor = this.floor * 0.95 + db * 0.05;
    this.trackDuck(db);
    if (this.state !== "listening" || !this.detector) return;
    const r = await this.detector.step(chunk);
    if (r?.triggered && this.state === "listening") {
      this.unduck();
      this.set("held");
      this.on.wake();
    }
  }

  private trackSpeech(rec: Recording, db: number) {
    const speech = Math.max(this.floor + 12, -52);
    const quiet = Math.max(this.floor + 7, -58);
    (rec.opts.onLevel ?? this.on.level)?.(Math.max(0, Math.min(1, (db - this.floor) / 35)));
    const age = performance.now() - rec.started;
    if (db > speech) {
      rec.loud++;
      if (rec.loud >= 2 && !rec.spoke) {
        rec.spoke = true;
        rec.opts.onSpeech?.();
      }
      rec.quietMs = 0;
    } else {
      rec.loud = 0;
      if (db < quiet) rec.quietMs += CHUNK_MS;
    }
    const stop = (end: RecordEnd) => {
      if (rec.recorder.state !== "recording") return;
      rec.end = end;
      rec.recorder.stop();
    };
    const o = rec.opts;
    if (rec.spoke && rec.quietMs >= (o.endSilenceMs ?? END_SILENCE_MS)) stop("done");
    else if (!rec.spoke && age > (o.noSpeechMs ?? NO_SPEECH_MS)) stop("silence");
    else if (age > (o.maxMs ?? MAX_QUESTION_MS)) stop(rec.spoke ? "max" : "silence");
  }
}
