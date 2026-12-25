"use client";
/**
 * A tiny store between "Hey Coach" (components/v2/learn/clarify/hey-coach.tsx, which owns the mic, the board and the
 * notes) and the places that show its controls: the tutor's pill and dock (mic, Ask, the mic prompt) and the journey
 * bar (Notes). Hey Coach publishes its state and registers its actions; the others read and call them. When no lesson
 * with Hey Coach is on screen, `available` is false and nothing shows.
 */
import { useSyncExternalStore } from "react";
import type { ListenerState } from "./listener";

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

type Actions = { toggleMic: () => void; ask: () => void; openNotes: () => void; setupVoice: () => void };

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
  ask: () => actions?.ask(),
  openNotes: () => actions?.openNotes(),
  setupVoice: () => actions?.setupVoice(),
};

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useClarify = () => useSyncExternalStore(subscribe, () => state, () => INITIAL);
export const micOn = (m: ListenerState) => m === "listening" || m === "held" || m === "recording";
