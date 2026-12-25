"use client";

import { LazyMotion } from "motion/react";
import type { ReactNode } from "react";

// Load the motion feature bundle lazily (see motion-features.ts). Combined with
// using the lightweight `m` components everywhere instead of `motion`, this
// keeps the heavy Framer Motion runtime out of the initial bundle.
const loadFeatures = () =>
    import("@/lib/motion-features").then((mod) => mod.default);

export function MotionProvider({ children }: { children: ReactNode }) {
    return <LazyMotion features={loadFeatures}>{children}</LazyMotion>;
}
