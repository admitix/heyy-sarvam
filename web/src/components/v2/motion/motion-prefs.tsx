"use client";

import type { ReactNode } from "react";
import { MotionConfig } from "motion/react";

/**
 * Every Motion animation on the site honours the OS "reduce motion" setting: transforms and layout animations land
 * at once. Components that animate other values (path length, counters, confetti) also read
 * useReducedMotionSafe and render their final state.
 */
export function MotionPrefs({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
