"use client";

import { useSyncExternalStore } from "react";

/**
 * Reader progress, kept in localStorage until accounts carry it. Two pieces:
 * the set of lessons marked "understood", and the last lesson opened (for the
 * resume card). Exit-criteria ticks per track use the same store.
 *
 * Snapshots are cached strings so useSyncExternalStore sees a stable value
 * between changes.
 */

const KEYS = {
  understood: "lv2-understood",
  last: "lv2-last-lesson",
  exit: "lv2-exit-criteria",
  tutor: "lv2-tutor",
  lastCore: "lv2-last-core-lesson",
} as const;
const EVENT = "lv2-progress";

function read(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key && (Object.values(KEYS) as string[]).includes(e.key)) cb();
  };
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", onStorage);
  };
}

const parseList = (s: string): string[] => {
  try {
    const v = JSON.parse(s || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};

const EMPTY: string[] = [];
let cacheRaw = "";
let cacheList: string[] = EMPTY;
function listFor(key: string) {
  const raw = read(key);
  if (raw !== cacheRaw || key !== cacheKey) {
    cacheRaw = raw;
    cacheKey = key;
    cacheList = parseList(raw);
  }
  return cacheList;
}
let cacheKey = "";

/** Ids of lessons marked understood. Empty on the server. */
export function useUnderstood(): string[] {
  return useSyncExternalStore(
    subscribe,
    () => listFor(KEYS.understood),
    () => EMPTY,
  );
}

export function setUnderstood(id: string, on: boolean) {
  const cur = parseList(read(KEYS.understood));
  const next = on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
  write(KEYS.understood, JSON.stringify(next));
}

/** Last lesson id opened, or "" on the server / first visit. */
export function useLastLesson(): string {
  return useSyncExternalStore(
    subscribe,
    () => read(KEYS.last),
    () => "",
  );
}

export function recordVisit(id: string, core = false) {
  if (read(KEYS.last) !== id) write(KEYS.last, id);
  if (core && read(KEYS.lastCore) !== id) write(KEYS.lastCore, id);
}

/** Last core-path lesson opened: where "Back to the path" goes from a reference lesson. */
export function useLastCoreLesson(): string {
  return useSyncExternalStore(
    subscribe,
    () => read(KEYS.lastCore),
    () => "",
  );
}

/** Exit criteria ticked, as "<track>:<index>" strings. */
let exitRaw = "";
let exitList: string[] = EMPTY;
export function useExitTicks(): string[] {
  return useSyncExternalStore(
    subscribe,
    () => {
      const raw = read(KEYS.exit);
      if (raw !== exitRaw) {
        exitRaw = raw;
        exitList = parseList(raw);
      }
      return exitList;
    },
    () => EMPTY,
  );
}

export function toggleExit(key: string) {
  const cur = parseList(read(KEYS.exit));
  const next = cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key];
  write(KEYS.exit, JSON.stringify(next));
}

/* ── Tutor position ────────────────────────────────────────────────────── */

/**
 * Where the lesson tutor got to, per lesson: the chapter it last started and
 * whether it reached the end. Tied to the plan's version, so a rewritten plan
 * starts fresh instead of resuming into a chapter that no longer exists.
 */
export type TutorPosition = { v: number; chapter: number; done: boolean };

/** The raw stored map (a stable string snapshot). Parse with readTutorPosition. */
export function useTutorPositions(): string {
  return useSyncExternalStore(
    subscribe,
    () => read(KEYS.tutor),
    () => "",
  );
}

export function readTutorPosition(
  raw: string,
  id: string,
  version: number,
): TutorPosition | null {
  try {
    const all = JSON.parse(raw || "{}") as Record<
      string,
      Partial<TutorPosition>
    >;
    const p = all[id];
    if (!p || p.v !== version || typeof p.chapter !== "number") return null;
    return { v: p.v, chapter: p.chapter, done: !!p.done };
  } catch {
    return null;
  }
}

export function saveTutorPosition(id: string, pos: TutorPosition) {
  let all: Record<string, TutorPosition> = {};
  try {
    const v = JSON.parse(read(KEYS.tutor) || "{}");
    if (v && typeof v === "object" && !Array.isArray(v)) all = v;
  } catch {}
  const cur = all[id];
  if (
    cur &&
    cur.v === pos.v &&
    cur.chapter === pos.chapter &&
    cur.done === pos.done
  )
    return;
  all[id] = pos;
  write(KEYS.tutor, JSON.stringify(all));
}
