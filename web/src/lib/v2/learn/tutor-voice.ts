"use client";
/**
 * Which recorded voice the tutor speaks in, chosen by the learner from the tutor's voice menu (voice-picker.tsx).
 *
 * Stored as `lv2-tutor-voice` = {"v":"us"|"in","at":ISO}. Like every lv2-* key it is the browser's working copy and
 * is synced to the learner's account (account-sync.ts -> coach_progress_items), so the choice follows them to every
 * lesson, lab, drill and residency week and to their other devices; the copy set most recently wins
 * (progress-sync.ts). Signed out it stays in this browser.
 *
 * Until the learner picks, the voice follows where they are (the plan's `defaultVoice`, from the visitor's country).
 */
import { useSyncExternalStore } from "react";

export type TutorVoice = "us" | "in";
export const TUTOR_VOICE_KEY = "lv2-tutor-voice";
export const TUTOR_VOICE_EVENT = "lv2-tutor-voice";

/** How each recording is introduced in the menu. */
export const TUTOR_VOICES: Record<TutorVoice, { name: string; country: string }> = {
  us: { name: "Ava", country: "United States" },
  in: { name: "Anaya", country: "India" },
};

export function readTutorVoice(): TutorVoice | null {
  try {
    const v = JSON.parse(localStorage.getItem(TUTOR_VOICE_KEY) ?? "null")?.v;
    return v === "us" || v === "in" ? v : null;
  } catch {
    return null;
  }
}

export function saveTutorVoice(v: TutorVoice) {
  try {
    localStorage.setItem(TUTOR_VOICE_KEY, JSON.stringify({ v, at: new Date().toISOString() }));
  } catch {
    // Storage unavailable: the choice lasts for this page only.
  }
  window.dispatchEvent(new Event(TUTOR_VOICE_EVENT));
}

// "lv2-progress" fires when a sync from the account writes new values (progress-sync.ts applyProgress).
const EVENTS = [TUTOR_VOICE_EVENT, "lv2-progress", "storage"];
const subscribe = (cb: () => void) => {
  for (const e of EVENTS) window.addEventListener(e, cb);
  return () => {
    for (const e of EVENTS) window.removeEventListener(e, cb);
  };
};

/** The learner's voice, or `fallback` until they choose one (and on the server). */
export function useTutorVoice(fallback: TutorVoice): TutorVoice {
  const saved = useSyncExternalStore(subscribe, readTutorVoice, () => null);
  return saved ?? fallback;
}

/*
 * Two more tutor preferences, kept in this browser only (not lv2-*, so not synced):
 *   heyy-tutor-style   how the tutor talks in live replies ("Your turn" checks): teacher | didi | dost
 *   heyy-checkpoints   how often the tutor asks "Your turn" checks: often (all) | sometimes (the first) | off
 */
export type TutorStyle = "teacher" | "didi" | "dost";
export type CheckFrequency = "often" | "sometimes" | "off";
export const TUTOR_STYLE_KEY = "heyy-tutor-style";
export const CHECKS_KEY = "heyy-checkpoints";
const PREF_EVENT = "heyy-tutor-pref";
const readPref = <T extends string>(key: string, ok: readonly T[]): T | null => {
  try {
    const v = localStorage.getItem(key);
    return v && (ok as readonly string[]).includes(v) ? (v as T) : null;
  } catch {
    return null;
  }
};
export const STYLES = ["teacher", "didi", "dost"] as const;
export const FREQUENCIES = ["often", "sometimes", "off"] as const;
export const readTutorStyle = (): TutorStyle => readPref(TUTOR_STYLE_KEY, STYLES) ?? "teacher";
export const readCheckFrequency = (): CheckFrequency => readPref(CHECKS_KEY, FREQUENCIES) ?? "often";
export function saveTutorPref(key: typeof TUTOR_STYLE_KEY | typeof CHECKS_KEY, v: string) {
  try {
    localStorage.setItem(key, v);
  } catch {
    // Storage unavailable: the choice lasts for this page only.
  }
  window.dispatchEvent(new Event(PREF_EVENT));
}
const subscribePref = (cb: () => void) => {
  window.addEventListener(PREF_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(PREF_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
};
export const useTutorStyle = () => useSyncExternalStore(subscribePref, readTutorStyle, () => "teacher" as TutorStyle);
export const useCheckFrequency = () => useSyncExternalStore(subscribePref, readCheckFrequency, () => "often" as CheckFrequency);
