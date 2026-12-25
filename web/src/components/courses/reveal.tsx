"use client";

import type { ReactNode } from "react";
import { m, useReducedMotion } from "motion/react";

/** Fades and lifts its content into place the first time it scrolls into view (still for reduced motion). */
export function Reveal({
  children,
  delay = 0,
  className,
  as = "div",
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
  as?: "div" | "li";
}) {
  const reduce = useReducedMotion();
  const C = as === "li" ? m.li : m.div;
  return (
    <C
      className={className}
      initial={reduce ? false : { opacity: 0, y: 22 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.55, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </C>
  );
}
