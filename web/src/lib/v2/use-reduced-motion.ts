"use client";

import { useSyncExternalStore } from "react";

const REDUCE = "(prefers-reduced-motion: reduce)";

const subscribe = (cb: () => void) => {
  const mq = window.matchMedia(REDUCE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};

/** Reduced motion, read so hydration matches the server (false), then the real setting straight after. */
export const useReducedMotionSafe = () => useSyncExternalStore(subscribe, () => window.matchMedia(REDUCE).matches, () => false);
