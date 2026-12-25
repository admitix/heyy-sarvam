"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * A wrapper that scrolls on narrow screens (wide tables, diagram source, a widget's capped pane). While its content overflows it
 * becomes keyboard-focusable and named, so a keyboard user can scroll it with the arrow keys (WCAG 2.1.1; axe's
 * scrollable-region-focusable). When everything fits it stays a plain div, so it adds no tab stop. The attributes
 * are set on the element directly; nothing re-renders.
 */
export function ScrollRegion({
  className,
  label,
  children,
  as: Tag = "div",
}: {
  className?: string;
  label: string;
  children: ReactNode;
  as?: "div" | "pre";
}) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sync = () => {
      // Either axis: widget panes cap their height and scroll down as well as sideways.
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) {
        el.tabIndex = 0;
        el.setAttribute("role", "group");
        el.setAttribute("aria-label", label);
      } else {
        el.removeAttribute("tabindex");
        el.removeAttribute("role");
        el.removeAttribute("aria-label");
      }
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [label]);

  return (
    <Tag ref={ref as React.Ref<HTMLDivElement & HTMLPreElement>} className={className}>
      {children}
    </Tag>
  );
}
