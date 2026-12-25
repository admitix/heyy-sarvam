/**
 * The shell of the larger illustrations: a 160 × 120 inline SVG,
 * `size` wide. Decorative (aria-hidden) unless it has a `title`. Ink is currentColor; fills are --lv2-* variables, so
 * light and dark need nothing extra.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type IllustrationProps = { size?: number; className?: string; title?: string };

export function Illustration({ size = 160, className, title, children }: IllustrationProps & { children: ReactNode }) {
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
