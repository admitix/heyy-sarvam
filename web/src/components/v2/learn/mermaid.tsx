"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ScrollRegion } from "./scroll-region";

/**
 * Renders a mermaid diagram on the client. Mermaid is ~1 MB, so it is only
 * imported when a diagram scrolls near the viewport, and re-rendered when the
 * theme changes so its colours follow the palette. Until then (and without
 * JS) the source is shown as a readable code block.
 */

let mermaidPromise: Promise<typeof import("mermaid").default> | null = null;
const loadMermaid = () => (mermaidPromise ??= import("mermaid").then((m) => m.default));

function cssVar(name: string) {
  const el = document.querySelector(".lv2") ?? document.documentElement;
  return getComputedStyle(el).getPropertyValue(name).trim();
}

export function Mermaid({ chart }: { chart: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const rawId = useId();
  const id = `mmd-${rawId.replace(/[^a-zA-Z0-9]/g, "")}`;
  const [svg, setSvg] = useState<string | null>(null);
  const [near, setNear] = useState(false);
  const [theme, setTheme] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "600px" },
    );
    io.observe(el);
    const onTheme = () => setTheme((t) => t + 1);
    window.addEventListener("lv2-theme", onTheme);
    return () => {
      io.disconnect();
      window.removeEventListener("lv2-theme", onTheme);
    };
  }, []);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    loadMermaid()
      .then(async (mermaid) => {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: "base",
          fontFamily: "inherit",
          themeVariables: {
            fontSize: "14px",
            background: cssVar("--lv2-card"),
            primaryColor: cssVar("--lv2-paper"),
            primaryBorderColor: cssVar("--lv2-line-strong"),
            primaryTextColor: cssVar("--lv2-ink"),
            secondaryColor: cssVar("--lv2-lilac"),
            tertiaryColor: cssVar("--lv2-paper-2"),
            lineColor: cssVar("--lv2-ember"),
            textColor: cssVar("--lv2-ink-2"),
            edgeLabelBackground: cssVar("--lv2-card"),
            clusterBkg: cssVar("--lv2-paper-2"),
            clusterBorder: cssVar("--lv2-line"),
          },
        });
        const { svg } = await mermaid.render(`${id}-${theme}`, chart);
        if (!cancelled) setSvg(svg);
      })
      .catch(() => {
        // Leave the source visible if a diagram fails to parse.
      });
    return () => {
      cancelled = true;
    };
  }, [near, theme, chart, id]);

  return (
    <figure
      ref={ref}
      className="lv2-diagram relative max-w-none rounded-2xl border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-4 sm:p-6"
    >
      <span className="lv2-t-micro absolute left-4 top-3 uppercase text-[var(--lv2-muted)]">Diagram</span>
      {svg ? (
        <ScrollRegion className="overflow-x-auto pt-4" label="Diagram, scrolls sideways">
          <div dangerouslySetInnerHTML={{ __html: svg }} />
        </ScrollRegion>
      ) : (
        <ScrollRegion
          as="pre"
          className="lv2-mono mt-5 overflow-x-auto whitespace-pre text-lv2-micro leading-relaxed text-[var(--lv2-muted)]"
          label="Diagram source, scrolls sideways"
        >
          {chart}
        </ScrollRegion>
      )}
    </figure>
  );
}
