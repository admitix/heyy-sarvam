"use client";

import { LazyMotion, MotionConfig } from "motion/react";
import type { ReactNode } from "react";

// Load the motion feature bundle lazily (see motion-features.ts). Combined with
// using the lightweight `m` components everywhere instead of `motion`, this
// keeps the heavy Framer Motion runtime out of the initial bundle.
const loadFeatures = () =>
    import("@/lib/motion-features").then((mod) => mod.default);

export function MotionProvider({ children }: { children: ReactNode }) {
    return <LazyMotion features={loadFeatures}>{children}</LazyMotion>;
}


/**
 * Every Motion animation on the site honours the OS "reduce motion" setting: transforms and layout animations land
 * at once.
 */
export function MotionPrefs({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
