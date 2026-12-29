"use client";
/**
 * A tiny store between "Hey Coach" (components/v2/learn/clarify/hey-coach.tsx, which owns the mic, the board and the
 * notes) and the places that show its controls: the tutor's pill and dock (mic, Ask, the mic prompt) and the journey
 * bar (Notes). Hey Coach publishes its state and registers its actions; the others read and call them. When no lesson
 * with Hey Coach is on screen, `available` is false and nothing shows.
 */
import { useSyncExternalStore } from "react";
import type { ListenerState, RecordEnd, RecordOptions } from "./listener";

export type ClarifyBusState = {
  available: boolean;
  signedIn: boolean;
  mic: ListenerState;
  /** The wake-word model loaded: "Hey Coach" works, not only Ask. */
  wakeReady: boolean;
  micError: string | null;
  notes: number;
  /** Voice setup for the loaded wake model (listener.ts `voice`); "n/a" until the mic has started. */
  voice: "tuned" | "untuned" | "n/a";
};

/** One "Your turn" answer from Hey Coach's mic: the recording (null when nobody spoke or it was cancelled) and why it ended. */
export type RecordedAnswer = { blob: Blob | null; end: RecordEnd };
export type AnswerOptions = RecordOptions & {
  /** The mic is off: turn it on first (call from a tap; the browser may ask for permission). */
  start?: boolean;
};

type Actions = {
  toggleMic: () => void;
  /** Opens Hey Coach; `prefill` opens it typed, with this question in the box (not sent). */
  ask: (prefill?: string) => void;
  openNotes: () => void;
  setupVoice: () => void;
  /** Records one answer for the tutor's "Your turn" check, holding the wake word meanwhile. Null when the mic is off. */
  recordAnswer: (opts?: AnswerOptions) => Promise<RecordedAnswer | null>;
  /** Ends that recording now: `keep` sends what was said, else it is thrown away. */
  finishAnswer: (keep: boolean) => void;
};

const INITIAL: ClarifyBusState = { available: false, signedIn: false, mic: "off", wakeReady: false, micError: null, notes: 0, voice: "n/a" };
let state = INITIAL;
let actions: Actions | null = null;
const listeners = new Set<() => void>();

export function setClarify(patch: Partial<ClarifyBusState>) {
  const next = { ...state, ...patch };
  if ((Object.keys(next) as (keyof ClarifyBusState)[]).every((k) => next[k] === state[k])) return;
  state = next;
  listeners.forEach((l) => l());
}

export function registerClarify(a: Actions) {
  actions = a;
  return () => {
    if (actions === a) actions = null;
    setClarify(INITIAL);
  };
}

export const clarify = {
  toggleMic: () => actions?.toggleMic(),
  ask: (prefill?: string) => actions?.ask(prefill),
  openNotes: () => actions?.openNotes(),
  setupVoice: () => actions?.setupVoice(),
  recordAnswer: (opts?: AnswerOptions): Promise<RecordedAnswer | null> => actions?.recordAnswer(opts) ?? Promise.resolve(null),
  finishAnswer: (keep: boolean) => actions?.finishAnswer(keep),
};

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useClarify = () => useSyncExternalStore(subscribe, () => state, () => INITIAL);
export const micOn = (m: ListenerState) => m === "listening" || m === "held" || m === "recording";
