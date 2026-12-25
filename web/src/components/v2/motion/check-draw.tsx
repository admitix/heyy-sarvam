"use client";
import { useState } from "react";
import { m } from "motion/react";
import { dur, ease } from "@/lib/v2/motion";
import { useReducedMotionSafe } from "@/lib/v2/use-reduced-motion";
/**
 * A tick that draws itself (pathLength 0 → 1) each time `on` turns true while it's on screen: the lesson's
 * "Understood", a lab's passing Result. Already on at mount (a reload, a lab passed before) it is simply drawn; off,
 * it shows a faint tick. Reduced motion: drawn at once. Decorative: the words beside it say the state.
 */
export function CheckDraw({
  on,
  size = 16,
  strokeWidth = 3,
  className,
}: {
  on: boolean;
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  const reduce = useReducedMotionSafe();
  // Count the off → on changes seen since mount (adjusted during render, React's "previous value" pattern).
  const [was, setWas] = useState(on);
  const [ticks, setTicks] = useState(0);
  if (was !== on) {
    setWas(on);
    if (on) setTicks(ticks + 1);
  }
  const draw = on && ticks > 0 && !reduce;
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" className={className}>
      <m.path
        key={draw ? ticks : "rest"}
        d="M5 12.5l4.5 4.5L19 7.5"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={draw ? { pathLength: 0, opacity: 1 } : false}
        animate={{ pathLength: 1, opacity: on ? 1 : 0.45 }}
        transition={draw ? { pathLength: { duration: dur.base, ease: ease.out } } : { duration: 0 }}
      />
    </svg>
  );
}
