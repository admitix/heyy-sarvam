"use client";
/**
 * Chalk primitives for the "Hey Coach" blackboard: line icons that draw themselves stroke by stroke, handwriting that
 * writes itself in left to right, and arrows. Everything is driven by `on` (has the voice reached this word yet?)
 * with CSS transitions only, so the board stays cheap while audio plays.
 */
import type { CSSProperties, ReactNode } from "react";
import { hand } from "../tutor/fonts";
import type { Icon } from "@/lib/v2/clarify/api";

export const CHALK = "#f2efe4";
export const CHALK_DIM = "rgba(242,239,228,0.5)";
export const VOLT = "#d6ff2e";
export const EMBER = "#ff8a5c";

/** Shared SVG filter: a slight wobble and grain so strokes look like chalk, not vectors. */
export function ChalkDefs() {
  return (
    <svg width="0" height="0" aria-hidden className="absolute">
      <defs>
        <filter id="hc-chalk" x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="3" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="1.8" xChannelSelector="R" yChannelSelector="G" result="d" />
          <feComposite in="d" in2="n" operator="arithmetic" k1="0" k2="1" k3="-0.12" k4="0" />
        </filter>
      </defs>
    </svg>
  );
}

/** One stroke that draws itself when `on` turns true. pathLength=1 makes the dash maths size-free. */
export function Stroke({
  d,
  on,
  delay = 0,
  ms = 800,
  color = CHALK,
  width = 2.2,
  fill = "none",
}: {
  d: string;
  on: boolean;
  delay?: number;
  ms?: number;
  color?: string;
  width?: number;
  fill?: string;
}) {
  return (
    <path
      d={d}
      pathLength={1}
      fill={fill}
      stroke={color}
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{
        strokeDasharray: 1,
        strokeDashoffset: on ? 0 : 1,
        opacity: on ? 1 : 0,
        transition: `stroke-dashoffset ${ms}ms cubic-bezier(.45,.05,.3,1) ${delay}ms, opacity 120ms linear ${delay}ms`,
      }}
    />
  );
}

/** Handwritten text that writes in left to right. */
export function Write({
  on,
  children,
  delay = 0,
  ms = 700,
  className = "",
  style,
  as: Tag = "span",
}: {
  on: boolean;
  children: ReactNode;
  delay?: number;
  ms?: number;
  className?: string;
  style?: CSSProperties;
  as?: "span" | "p" | "h2" | "h3" | "div";
}) {
  return (
    <Tag
      className={`${hand.className} ${className}`}
      style={{
        // An inline span that wraps is clipped as one box per line, which hides the later lines: write as a block.
        ...(Tag === "span" ? { display: "inline-block" } : {}),
        clipPath: on ? "inset(-0.2em -0.2em -0.3em -0.2em)" : "inset(-0.2em 100% -0.3em -0.2em)",
        opacity: on ? 1 : 0,
        transition: `clip-path ${ms}ms steps(18, end) ${delay}ms, opacity 80ms linear ${delay}ms`,
        ...style,
      }}
    >
      {children}
    </Tag>
  );
}

/** 48x48 line icons, each a few strokes, drawn in order. */
const ICON_PATHS: Record<Exclude<Icon, "none">, string[]> = {
  person: ["M24 8a7 7 0 1 1 0 14a7 7 0 1 1 0-14", "M11 41c1-9 6-14 13-14s12 5 13 14"],
  team: [
    "M17 10a6 6 0 1 1 0 12a6 6 0 1 1 0-12",
    "M6 40c1-8 5-12 11-12s10 4 11 12",
    "M32 13a5 5 0 1 1 0 10a5 5 0 1 1 0-10",
    "M30 28c6 0 10 4 11 11",
  ],
  doc: ["M13 6h16l7 7v29H13z", "M29 6v7h7", "M18 22h13", "M18 28h13", "M18 34h9"],
  screen: ["M6 9h36v24H6z", "M18 41h12", "M24 33v8", "M11 15h14", "M11 21h20"],
  db: [
    "M10 12c0-3 6-5 14-5s14 2 14 5s-6 5-14 5s-14-2-14-5",
    "M10 12v24c0 3 6 5 14 5s14-2 14-5V12",
    "M10 24c0 3 6 5 14 5s14-2 14-5",
  ],
  clock: ["M24 6a18 18 0 1 1 0 36a18 18 0 1 1 0-36", "M24 13v11l8 5"],
  mail: ["M6 12h36v24H6z", "M6 13l18 13l18-13"],
  phone: ["M16 4h16a3 3 0 0 1 3 3v34a3 3 0 0 1-3 3H16a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3", "M21 38h6"],
  warning: ["M24 6L44 41H4z", "M24 18v11", "M24 34v1"],
  check: ["M24 6a18 18 0 1 1 0 36a18 18 0 1 1 0-36", "M15 24l6 6l12-13"],
  cross: ["M24 6a18 18 0 1 1 0 36a18 18 0 1 1 0-36", "M17 17l14 14", "M31 17L17 31"],
  eye: ["M4 24c5-9 12-14 20-14s15 5 20 14c-5 9-12 14-20 14S9 33 4 24", "M24 17a7 7 0 1 1 0 14a7 7 0 1 1 0-14"],
  chat: ["M6 9h36v22H20l-9 8v-8H6z", "M13 17h22", "M13 23h14"],
  gear: [
    "M24 15a9 9 0 1 1 0 18a9 9 0 1 1 0-18",
    "M24 4v6M24 38v6M4 24h6M38 24h6M10 10l4 4M34 34l4 4M38 10l-4 4M14 34l-4 4",
  ],
  chart: ["M7 41h35", "M7 41V7", "M14 34V24", "M23 34V15", "M32 34V20"],
  box: ["M8 15l16-8l16 8v19l-16 8l-16-8z", "M8 15l16 8l16-8", "M24 23v19"],
};

export function ChalkIcon({
  icon,
  on,
  size = 48,
  delay = 0,
  color = CHALK,
}: {
  icon: Icon;
  on: boolean;
  size?: number;
  delay?: number;
  color?: string;
}) {
  if (icon === "none") return null;
  const paths = ICON_PATHS[icon] ?? ICON_PATHS.box;
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden style={{ filter: "url(#hc-chalk)", overflow: "visible" }}>
      {paths.map((d, i) => (
        <Stroke key={i} d={d} on={on} delay={delay + i * 260} ms={650} color={color} width={2.4} />
      ))}
    </svg>
  );
}

/** A hand-drawn arrow pointing right, stretching to fill its box. */
export function ArrowRight({ on, delay = 0, color = CHALK }: { on: boolean; delay?: number; color?: string }) {
  return (
    <svg viewBox="0 0 60 20" preserveAspectRatio="none" className="h-5 w-full" aria-hidden style={{ filter: "url(#hc-chalk)" }}>
      <Stroke d="M3 11c15-2 33-2 51-1" on={on} delay={delay} ms={500} color={color} />
      <Stroke d="M45 4l10 6l-10 6" on={on} delay={delay + 380} ms={300} color={color} />
    </svg>
  );
}

/** A loose chalk underline under a heading. */
export function Underline({ on, delay = 0, color = VOLT }: { on: boolean; delay?: number; color?: string }) {
  return (
    <svg viewBox="0 0 200 10" preserveAspectRatio="none" className="mt-0.5 h-2.5 w-full" aria-hidden style={{ filter: "url(#hc-chalk)" }}>
      <Stroke d="M2 6c40-3 90-4 196-2" on={on} delay={delay} ms={600} color={color} width={2.6} />
    </svg>
  );
}

/** A rough box drawn around its content. */
export function ChalkBox({
  on,
  delay = 0,
  color = CHALK_DIM,
  children,
  className = "",
}: {
  on: boolean;
  delay?: number;
  color?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full"
        aria-hidden
        style={{ filter: "url(#hc-chalk)", overflow: "visible" }}
      >
        <Stroke d="M2 3C30 1 70 2 98 3C99 35 98 70 97 97C65 99 35 98 3 97C1 65 2 30 2 3" on={on} delay={delay} ms={900} color={color} width={1.6} />
      </svg>
      <div className="relative">{children}</div>
    </div>
  );
}
