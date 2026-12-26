import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The shell of the larger illustrations: a 160 × 120 inline SVG,
 * `size` wide. Decorative (aria-hidden) unless it has a `title`. Ink is currentColor; fills are --lv2-* variables, so
 * light and dark need nothing extra.
 */
type IllustrationProps = { size?: number; className?: string; title?: string };

function Illustration({ size = 160, className, title, children }: IllustrationProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={Math.round((size * 3) / 4)}
      viewBox="0 0 160 120"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("shrink-0 overflow-visible text-[var(--lv2-ink)]", className)}
      {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true })}
    >
      {title && <title>{title}</title>}
      {children}
    </svg>
  );
}

/**
 * The 404: a lost shipment. A freight crate with an ember band and a stencil, with a
 * "?" luggage tag on a string. On load the crate lands (a springy drop, its shadow spreading), the tag swings and
 * settles, then the crate floats gently (lv2-float). All CSS (v2.css `.lv2-crate-*`), so the page carries no client
 * JS for it: the root not-found boundary is preloaded with every page, and Motion here would ship on all of them.
 * Transforms and opacity only; reduced motion lands it at once (the global rule) with no float.
 */

export function LostCrate(p: IllustrationProps) {
  return (
    <Illustration {...p}>
      <ellipse className="lv2-crate-shadow" cx="72" cy="110" rx="46" ry="5" fill="rgb(var(--lv2-shadow-rgb) / 0.14)" stroke="none" />
      <g className="lv2-crate-drop">
        <g className="lv2-float">
          {/* The crate, three faces. */}
          <path d="M28 40 72 22l44 18v46L72 104 28 86z" fill="var(--lv2-card)" stroke="var(--lv2-ink)" strokeWidth={3} />
          <path d="M28 40l44 18 44-18M72 58v46" stroke="var(--lv2-ink)" strokeWidth={3} />
          <path d="M72 58l44-18v46L72 104z" fill="var(--lv2-paper-2)" stroke="var(--lv2-ink)" strokeWidth={3} />
          {/* The ember band round it, and slats. */}
          <path d="M28 58l44 18 44-18" stroke="var(--lv2-ember)" strokeWidth={8} />
          <path d="M28 58l44 18 44-18" stroke="var(--lv2-ink)" strokeWidth={1.5} strokeOpacity={0.4} />
          <path d="M40 48v30M52 53v30" stroke="var(--lv2-line-strong)" strokeWidth={2} />
          {/* The "H" stencil on the front face. */}
          <path d="M84 70v18M100 63v18M84 79l16-7" stroke="var(--lv2-ink)" strokeWidth={3.5} />
          {/* The tag, on a string from the crate's corner, swinging once. */}
          <g className="lv2-crate-tag">
            <path d="M116 40c6 4 10 10 12 18" stroke="var(--lv2-ink)" strokeWidth={2} />
            <path d="M120 56l16-4 6 22-16 4z" fill="var(--lv2-volt)" stroke="var(--lv2-ink)" strokeWidth={2.5} />
            <circle cx="125" cy="59" r="1.8" fill="var(--lv2-ink)" stroke="none" />
            <path d="M128 63a4 4 0 1 1 6 3c-1.5.8-2 1.6-1.6 3" stroke="var(--lv2-on-pop)" strokeWidth={2.5} />
            <circle cx="133.6" cy="72.6" r="1.4" fill="var(--lv2-on-pop)" stroke="none" />
          </g>
        </g>
      </g>
    </Illustration>
  );
}
