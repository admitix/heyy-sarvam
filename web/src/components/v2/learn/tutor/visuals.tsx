"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { m } from "motion/react";
import { AlertTriangle, ArrowRight, Check, X } from "lucide-react";
import type { ListIcon, Tone, Visual } from "@/lib/v2/learn/tutor-plan";
import { cn } from "@/lib/utils";
import { hand } from "./fonts";
import { smooth } from "./ink";

/**
 * The board's diagram types. Each one draws itself in about 260-420px of
 * width, on the tutor's dark glass, and reveals its parts as the voice
 * mentions them: `shown(at)` is true once the words `at` have been spoken
 * (or immediately, for parts without `at`). Parts not yet mentioned stay as
 * faint ghosts where the layout benefits from showing what's coming (lists,
 * formulas), or are left out until their moment (bars, blocks, lines).
 *
 * The data rules (counts, lengths) are enforced by scripts/tutor/visuals.mjs.
 */

export const TONE: Record<Tone, string> = {
  ember: "#ff5a26",
  volt: "#d6ff2e",
  pink: "#ff5ca8",
  violet: "#a48bff",
  ink: "#f3f0e4",
  muted: "#8f8b80",
  good: "#9be564",
  bad: "#ff6b5e",
};
const toneOf = (t: Tone | undefined, d: Tone = "ember") => TONE[t ?? d];
/** A tone at reduced opacity, for fills. */
const tint = (hex: string, a: number) =>
  `rgb(${parseInt(hex.slice(1, 3), 16)} ${parseInt(hex.slice(3, 5), 16)} ${parseInt(hex.slice(5, 7), 16)} / ${a})`;

export type Shown = (at?: string) => boolean;
type Of<T extends Visual["type"]> = Extract<Visual, { type: T }>;

const EASE = [0.2, 0.8, 0.2, 1] as const;
/** Order for parts that appear together: a small cascade. */
const stagger = (i: number) => i * 0.07;

function Reveal({
  on,
  ghost = true,
  delay = 0,
  className,
  style,
  children,
}: {
  on: boolean;
  ghost?: boolean;
  delay?: number;
  className?: string;
  style?: React.CSSProperties;
  children: ReactNode;
}) {
  return (
    <m.div
      className={className}
      style={style}
      initial={{ opacity: 0, y: 6 }}
      animate={on ? { opacity: 1, y: 0 } : { opacity: ghost ? 0.16 : 0, y: ghost ? 0 : 6 }}
      transition={{ duration: 0.45, ease: EASE, delay: on ? delay : 0 }}
    >
      {children}
    </m.div>
  );
}

const fmt = (n: number) =>
  n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${+(n / 1e3).toFixed(0)}K` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}K` : `${+n.toFixed(2)}`;

export function VisualView({ v, shown }: { v: Visual; shown: Shown }) {
  switch (v.type) {
    case "distribution":
      return <Distribution v={v} shown={shown} />;
    case "tokens":
      return <Tokens v={v} shown={shown} />;
    case "flow":
      return <Flow v={v} shown={shown} />;
    case "stack":
      return <Stack v={v} shown={shown} />;
    case "window":
      return <Window v={v} shown={shown} />;
    case "curve":
      return <Curve v={v} shown={shown} />;
    case "compare":
      return <Compare v={v} shown={shown} />;
    case "list":
      return <List v={v} shown={shown} />;
    case "stat":
      return <Stat v={v} shown={shown} />;
    case "formula":
      return <Formula v={v} shown={shown} />;
    case "branch":
      return <Branch v={v} shown={shown} />;
    case "quote":
      return <Quote v={v} shown={shown} />;
  }
}

/* ── distribution ─────────────────────────────────────────────────────── */

/**
 * Reshape probabilities for temperature t: p^(1/t), renormalised. t = 0 is
 * greedy (all mass on the top token). The mass not listed ("other tokens") is
 * treated as many small tokens, so it shrinks as t falls, as it really would.
 */
function reshape(p: number[], rest: number, t: number | null) {
  if (t === null || t === 1) return { items: p, rest };
  if (t === 0) {
    const top = p.indexOf(Math.max(...p));
    return { items: p.map((_, i) => (i === top ? 1 : 0)), rest: 0 };
  }
  const K = 25;
  const e = 1 / t;
  const w = p.map((x) => x ** e);
  const wr = rest > 0 ? K * (rest / K) ** e : 0;
  const z = w.reduce((a, b) => a + b, 0) + wr;
  return { items: w.map((x) => x / z), rest: wr / z };
}

function Distribution({ v, shown }: { v: Of<"distribution">; shown: Shown }) {
  let t: number | null = null;
  for (const tp of v.temps ?? []) {
    if (!shown(tp.at)) break;
    t = tp.t;
  }
  const picked = v.pick && shown(v.pick.at) ? v.pick.label : null;
  const base = v.items.map((i) => i.p);
  const rest0 = Math.max(0, 1 - base.reduce((a, b) => a + b, 0));
  const { items, rest } = reshape(base, rest0, t);
  const rows = [...v.items.map((it, i) => ({ label: it.label, p: items[i], other: false }))];
  if (rest0 >= 0.02) rows.push({ label: "others", p: rest, other: true });

  return (
    <div>
      {(v.context || v.temps) && (
        <div className="mb-3 flex flex-col gap-2">
          {v.context ? (
            <p className="lv2-mono min-w-0 rounded-lg bg-[rgb(255_255_255/0.04)] px-2.5 py-2 text-[12.5px] leading-relaxed text-[#d8d4c6]">
              {v.context}{" "}
              {picked ? (
                <m.span
                  key={picked}
                  initial={{ opacity: 0, y: -8, scale: 0.8 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ type: "spring", stiffness: 420, damping: 22 }}
                  className="inline-block rounded-md bg-[#d6ff2e] px-1.5 text-[#0a0a08]"
                >
                  {picked}
                </m.span>
              ) : (
                <span className="lv2-caret inline-block h-[1.05em] w-[0.55em] translate-y-[0.15em] rounded-[2px] bg-[#ff5a26]" />
              )}
            </p>
          ) : null}
          {v.temps && (
            <div className="flex items-center gap-1.5">
              {v.temps.map((tp, i) => (
                <span
                  key={i}
                  className={cn(
                    "lv2-mono rounded-md px-1.5 py-0.5 text-[10.5px] uppercase transition-colors duration-300",
                    t === tp.t ? "bg-[#ff5a26] text-[#0a0a08]" : "text-[#8f8b80] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)]",
                  )}
                >
                  T = {tp.t}
                  {tp.t === 0 && " · greedy"}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="space-y-1.5">
        {rows.map((r, i) => {
          const isPick = picked === r.label && !r.other;
          return (
            <Reveal key={r.label} on delay={stagger(i)} className="grid grid-cols-[minmax(0,92px)_1fr_42px] items-center gap-2">
              <span
                className={cn(
                  "lv2-mono truncate text-[12px]",
                  r.other ? "text-[#8f8b80]" : isPick ? "font-semibold text-[#d6ff2e]" : "text-[#e9e5d8]",
                )}
              >
                {r.label}
              </span>
              <span className="relative h-[18px] overflow-hidden rounded-[5px] bg-[rgb(255_255_255/0.06)]">
                <m.span
                  className="absolute inset-y-0 left-0 rounded-[5px]"
                  style={{ background: r.other ? "#4a4842" : isPick ? "#d6ff2e" : i === 0 ? "#ff5a26" : tint("#ff5a26", 0.55) }}
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.max(r.p * 100, r.p > 0 ? 1.5 : 0)}%` }}
                  transition={{ duration: 0.7, ease: EASE, delay: stagger(i) }}
                />
              </span>
              <span className="lv2-mono text-right text-[11.5px] tabular-nums text-[#c6c2b4]">{Math.round(r.p * 100)}%</span>
            </Reveal>
          );
        })}
      </div>
    </div>
  );
}

/* ── tokens ───────────────────────────────────────────────────────────── */

function Tokens({ v, shown }: { v: Of<"tokens">; shown: Shown }) {
  const max = Math.max(...v.rows.map((r) => r.count));
  return (
    <div className="space-y-3.5">
      {v.rows.map((r, i) => {
        const on = shown(r.at);
        const c = toneOf(r.tone, i === 0 ? "volt" : "ember");
        const squares = !r.pieces && r.count <= 120;
        return (
          <Reveal key={`${r.label}-${i}`} on={on} delay={r.at ? 0 : stagger(i)}>
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <span className="truncate text-[12.5px] font-medium text-[#e9e5d8]">{r.label}</span>
              <span className="lv2-mono shrink-0 text-[12px] tabular-nums" style={{ color: c }}>
                {r.count} {v.unit ?? "tokens"}
              </span>
            </div>
            {r.pieces ? (
              <div className="flex flex-wrap gap-[3px]">
                {r.pieces.map((p, j) => (
                  <m.span
                    key={j}
                    initial={{ opacity: 0, scale: 0.7 }}
                    animate={on ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.7 }}
                    transition={{ delay: on ? j * 0.05 : 0, duration: 0.25 }}
                    className="lv2-mono whitespace-pre rounded-[4px] px-1 py-px text-[11.5px] text-[#f3f0e4]"
                    style={{ background: tint(c, j % 2 ? 0.2 : 0.34), boxShadow: `inset 0 0 0 1px ${tint(c, 0.4)}` }}
                  >
                    {p.replace(/ /g, "·")}
                  </m.span>
                ))}
              </div>
            ) : squares ? (
              <div className="flex flex-wrap gap-[2px]">
                {Array.from({ length: r.count }, (_, j) => (
                  <m.span
                    key={j}
                    className="block h-[7px] w-[7px] rounded-[1.5px]"
                    style={{ background: c }}
                    initial={{ opacity: 0, scale: 0 }}
                    animate={on ? { opacity: 0.9, scale: 1 } : { opacity: 0, scale: 0 }}
                    transition={{ delay: on ? (j * 0.7) / r.count : 0, duration: 0.18 }}
                  />
                ))}
              </div>
            ) : (
              <span className="block h-2 overflow-hidden rounded-full bg-[rgb(255_255_255/0.06)]">
                <m.span
                  className="block h-full rounded-full"
                  style={{ background: c }}
                  initial={{ width: 0 }}
                  animate={{ width: on ? `${(r.count / max) * 100}%` : 0 }}
                  transition={{ duration: 0.7, ease: EASE }}
                />
              </span>
            )}
          </Reveal>
        );
      })}
    </div>
  );
}

/* ── flow ─────────────────────────────────────────────────────────────── */

function Flow({ v, shown }: { v: Of<"flow">; shown: Shown }) {
  const box = useRef<HTMLDivElement>(null);
  const nodes = useRef<(HTMLDivElement | null)[]>([]);
  const [loop, setLoop] = useState<{ d: string; lx: number; ly: number } | null>(null);
  const loopSpec = v.loop;

  useLayoutEffect(() => {
    if (!loopSpec || !box.current) return;
    const measure = () => {
      const base = box.current!.getBoundingClientRect();
      const a = nodes.current[loopSpec.from]?.getBoundingClientRect();
      const b = nodes.current[loopSpec.to]?.getBoundingClientRect();
      if (!a || !b) return;
      const x0 = a.right - base.left;
      const y0 = a.top - base.top + a.height / 2;
      const x1 = b.right - base.left;
      const y1 = b.top - base.top + b.height / 2;
      const out = Math.max(x0, x1) + 22;
      const d =
        loopSpec.from === loopSpec.to
          ? `M${x0},${y0 + 8} C${out + 8},${y0 + 26} ${out + 8},${y0 - 26} ${x0 + 1},${y0 - 7}`
          : `M${x0},${y0} C${out},${y0} ${out},${y1} ${x1 + 1},${y1}`;
      setLoop({ d, lx: out + 6, ly: (y0 + y1) / 2 });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [loopSpec]);

  const loopOn = !!loopSpec && shown(loopSpec.at);
  return (
    <div ref={box} className={cn("relative", loopSpec && "pr-[86px]")}>
      {v.nodes.map((n, i) => {
        const c = toneOf(n.tone, "ink");
        const on = shown(n.at);
        return (
          <div key={i}>
            {i > 0 && (
              <svg width="16" height="18" viewBox="0 0 16 18" className="mx-auto block" aria-hidden>
                <m.path
                  d="M8,1 L8,15 M3,10 L8,16 L13,10"
                  fill="none"
                  stroke="#8f8b80"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={on ? { pathLength: 1, opacity: 1 } : { pathLength: 0, opacity: 0.2 }}
                  transition={{ duration: 0.4, delay: n.at ? 0 : stagger(i) }}
                />
              </svg>
            )}
            <Reveal on={on} delay={n.at ? 0.1 : stagger(i)}>
              <div
                ref={(el) => {
                  nodes.current[i] = el;
                }}
                className="rounded-xl px-3 py-2"
                style={{ background: tint(c, 0.08), boxShadow: `inset 0 0 0 1px ${tint(c, 0.35)}` }}
              >
                <p className="text-[13px] font-semibold leading-tight" style={{ color: c === TONE.ink ? "#f3f0e4" : c }}>
                  {n.label}
                </p>
                {n.sub && <p className="lv2-mono mt-0.5 text-[10.5px] leading-snug text-[#a9a597]">{n.sub}</p>}
              </div>
            </Reveal>
          </div>
        );
      })}
      {loop && loopSpec && (
        <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden>
          <m.path
            d={loop.d}
            fill="none"
            stroke="#ff5a26"
            strokeWidth="1.8"
            strokeLinecap="round"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: loopOn ? 1 : 0 }}
            transition={{ duration: 0.8, ease: EASE }}
          />
          <m.text
            x={loop.lx}
            y={loop.ly}
            className={hand.className}
            fill="#ff5a26"
            fontSize="17"
            dominantBaseline="middle"
            initial={{ opacity: 0 }}
            animate={{ opacity: loopOn ? 1 : 0 }}
            transition={{ delay: loopOn ? 0.5 : 0 }}
          >
            {loopSpec.label}
          </m.text>
        </svg>
      )}
    </div>
  );
}

/* ── stack ────────────────────────────────────────────────────────────── */

function Stack({ v, shown }: { v: Of<"stack">; shown: Shown }) {
  const totals = v.rows.map((r) => r.segments.reduce((a, s) => a + s.value, 0));
  const max = Math.max(...totals);
  const legend = new Map<string, string>();
  v.rows.forEach((r) => r.segments.forEach((s, j) => legend.set(s.label, toneOf(s.tone, (["muted", "violet", "pink", "ember", "volt"] as Tone[])[j % 5]))));
  const unit = v.unit;
  const show = (n: number) => (unit === "%" ? `${+n.toFixed(1)}%` : unit === "$" ? `$${+n.toFixed(5)}` : `${+n.toFixed(2)}${unit === "s" ? " s" : ` ${unit}`}`);
  return (
    <div>
      <div className="space-y-3">
        {v.rows.map((r, i) => (
          <div key={i}>
            <div className="mb-1 flex items-baseline justify-between gap-2">
              <span className="truncate text-[12.5px] font-medium text-[#e9e5d8]">{r.label}</span>
              <span className="lv2-mono shrink-0 text-[12px] tabular-nums text-[#f3f0e4]">{show(totals[i])}</span>
            </div>
            <div className="flex h-7 overflow-hidden rounded-lg bg-[rgb(255_255_255/0.05)]" style={{ width: `${(totals[i] / max) * 100}%` }}>
              {r.segments.map((s, j) => {
                const on = shown(s.at);
                const pct = (s.value / totals[i]) * 100;
                const c = legend.get(s.label)!;
                return (
                  <m.div
                    key={j}
                    className="lv2-mono flex h-full items-center justify-center overflow-hidden whitespace-nowrap text-[10.5px] font-semibold"
                    style={{ background: c, color: "#0a0a08", boxShadow: "inset -1px 0 0 rgb(10 10 8 / 0.5)" }}
                    initial={{ width: 0 }}
                    animate={{ width: on ? `${pct}%` : 0 }}
                    transition={{ duration: 0.7, ease: EASE, delay: s.at ? 0 : stagger(j) }}
                  >
                    {pct >= 16 && show(s.value)}
                  </m.div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1">
        {[...legend.entries()].map(([label, c]) => (
          <span key={label} className="flex items-center gap-1.5 text-[11.5px] text-[#c6c2b4]">
            <span className="h-2 w-2 rounded-[2px]" style={{ background: c }} />
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ── window ───────────────────────────────────────────────────────────── */

function Window({ v, shown }: { v: Of<"window">; shown: Shown }) {
  const H = 180;
  let used = 0;
  const inside: { b: (typeof v.blocks)[number]; h: number; i: number }[] = [];
  const spill: { b: (typeof v.blocks)[number]; h: number; i: number }[] = [];
  v.blocks.forEach((b, i) => {
    const h = Math.max(18, (b.size / v.capacity) * H);
    if (used + b.size <= v.capacity) inside.push({ b, h, i });
    else spill.push({ b, h: Math.min(h, 60), i });
    used += b.size;
  });
  const fill = Math.min(1, v.blocks.filter((b) => shown(b.at)).reduce((a, b) => a + b.size, 0) / v.capacity);
  const unit = v.unit ?? "tokens";
  const block = ({ b, h, i }: { b: (typeof v.blocks)[number]; h: number; i: number }, over: boolean) => {
    const c = over ? TONE.bad : toneOf(b.tone, (["violet", "pink", "ember", "volt", "muted"] as Tone[])[i % 5]);
    return (
      <Reveal key={i} on={shown(b.at)} ghost={false} delay={b.at ? 0 : stagger(i)}>
        <div
          className="flex items-center justify-between gap-2 rounded-md px-2"
          style={{
            height: h,
            background: tint(c, over ? 0.12 : 0.24),
            boxShadow: `inset 0 0 0 1px ${tint(c, 0.6)}`,
            border: over ? `1px dashed ${c}` : undefined,
          }}
        >
          <span className="truncate text-[11.5px] font-medium text-[#f3f0e4]">{b.label}</span>
          <span className="lv2-mono shrink-0 text-[10.5px] text-[#d8d4c6]">{fmt(b.size)}</span>
        </div>
      </Reveal>
    );
  };
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <span className="lv2-mono text-[10.5px] uppercase text-[#8f8b80]">
          Window · {fmt(v.capacity)} {unit}
        </span>
        <span className="lv2-mono text-[10.5px] tabular-nums text-[#c6c2b4]">{Math.round(fill * 100)}% used</span>
      </div>
      <div className="relative rounded-xl p-1.5" style={{ height: H + 12, boxShadow: "inset 0 0 0 1.5px rgb(255 255 255 / 0.22)" }}>
        <div className="flex flex-col gap-[3px]">{inside.map((x) => block(x, false))}</div>
      </div>
      {spill.length > 0 && (
        <div className="mt-1.5">
          <p className={cn(hand.className, "mb-1 text-[18px] leading-none")} style={{ color: TONE.bad }}>
            doesn&rsquo;t fit
          </p>
          <div className="flex flex-col gap-[3px]">{spill.map((x) => block(x, true))}</div>
        </div>
      )}
    </div>
  );
}

/* ── curve ────────────────────────────────────────────────────────────── */

function Curve({ v, shown }: { v: Of<"curve">; shown: Shown }) {
  const W = 300;
  const H = 160;
  const L = 26;
  const R = 10;
  const T = 14;
  const B = 30;
  const px = (x: number) => L + x * (W - L - R);
  const py = (y: number) => T + (1 - y) * (H - T - B);
  const pts = v.points.map((y, i) => [px(i / (v.points.length - 1)), py(y)] as [number, number]);
  const d = smooth(pts);
  const at = (x: number) => {
    const f = x * (v.points.length - 1);
    const i = Math.min(v.points.length - 2, Math.floor(f));
    return v.points[i] + (v.points[i + 1] - v.points[i]) * (f - i);
  };
  const on = shown(v.at);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full overflow-visible" aria-hidden>
      <line x1={L} y1={T - 4} x2={L} y2={H - B} stroke="rgb(255 255 255 / 0.25)" />
      <line x1={L} y1={H - B} x2={W - R} y2={H - B} stroke="rgb(255 255 255 / 0.25)" />
      <text x={L + 4} y={T - 2} fill="#8f8b80" fontSize="10" className="lv2-mono">
        {v.y}
      </text>
      <text x={(L + W - R) / 2} y={H - 8} fill="#8f8b80" fontSize="10" textAnchor="middle" className="lv2-mono">
        {v.x}
      </text>
      <m.path
        d={`${d} L${px(1)},${py(0)} L${px(0)},${py(0)} Z`}
        fill={tint("#ff5a26", 0.12)}
        initial={{ opacity: 0 }}
        animate={{ opacity: on ? 1 : 0 }}
        transition={{ duration: 0.6, delay: on ? 0.7 : 0 }}
      />
      <m.path
        d={d}
        fill="none"
        stroke="#ff5a26"
        strokeWidth="2.4"
        strokeLinecap="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: on ? 1 : 0 }}
        transition={{ duration: 1.1, ease: EASE }}
      />
      {(v.marks ?? []).map((mk, i) => {
        const mon = on && shown(mk.at);
        const x = px(mk.x);
        const y = py(at(mk.x));
        const above = y > T + 30;
        return (
          <m.g key={i} initial={{ opacity: 0 }} animate={{ opacity: mon ? 1 : 0 }} transition={{ duration: 0.35 }}>
            <line x1={x} y1={y} x2={x} y2={H - B} stroke="#d6ff2e" strokeDasharray="2 3" strokeWidth="1" />
            <circle cx={x} cy={y} r="4.5" fill="#d6ff2e" />
            <text
              x={Math.min(Math.max(x, L + 30), W - R - 30)}
              y={above ? y - 10 : y + 18}
              fill="#d6ff2e"
              fontSize="17"
              textAnchor="middle"
              className={hand.className}
            >
              {mk.label}
            </text>
          </m.g>
        );
      })}
    </svg>
  );
}

/* ── compare ──────────────────────────────────────────────────────────── */

function Compare({ v, shown }: { v: Of<"compare">; shown: Shown }) {
  return (
    <div className="grid grid-cols-1 gap-2 @min-[300px]:grid-cols-2">
      {([v.left, v.right] as const).map((s, i) => {
        const c = toneOf(s.tone, i === 0 ? "muted" : "volt");
        return (
          <Reveal key={i} on={shown(s.at)} delay={s.at ? 0 : stagger(i * 2)}>
            <div className="h-full rounded-xl p-2.5" style={{ background: tint(c, 0.08), boxShadow: `inset 0 0 0 1px ${tint(c, 0.4)}` }}>
              <p className="mb-1.5 text-[12.5px] font-semibold" style={{ color: c }}>
                {s.title}
              </p>
              <ul className="space-y-1">
                {s.items.map((t, j) => (
                  <li key={j} className="text-[12px] leading-snug text-[#e1ddd0]">
                    {t}
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>
        );
      })}
    </div>
  );
}

/* ── list ─────────────────────────────────────────────────────────────── */

const ICON: Record<ListIcon, (c: string) => ReactNode> = {
  check: (c) => <Check size={13} strokeWidth={3} color={c} />,
  cross: (c) => <X size={13} strokeWidth={3} color={c} />,
  warn: (c) => <AlertTriangle size={12} strokeWidth={2.5} color={c} />,
  dot: (c) => <span className="block h-1.5 w-1.5 rounded-full" style={{ background: c }} />,
  arrow: (c) => <ArrowRight size={13} strokeWidth={2.5} color={c} />,
};
const ICON_TONE: Record<ListIcon, string> = { check: TONE.good, cross: TONE.bad, warn: "#ffb224", dot: TONE.ember, arrow: TONE.ember };

function List({ v, shown }: { v: Of<"list">; shown: Shown }) {
  return (
    <ol className="space-y-2">
      {v.items.map((it, i) => {
        const on = shown(it.at);
        const icon = it.icon ?? (v.ordered ? undefined : "dot");
        return (
          <li key={i}>
            <Reveal on={on} delay={it.at ? 0 : stagger(i)} className="flex gap-2.5">
              <span
                className="lv2-mono mt-[1px] flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[10.5px]"
                style={
                  icon
                    ? { background: tint(ICON_TONE[icon], 0.14) }
                    : { background: on ? "#ff5a26" : "rgb(255 255 255 / 0.1)", color: "#0a0a08" }
                }
              >
                {icon ? ICON[icon](ICON_TONE[icon]) : i + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-[13px] font-medium leading-snug text-[#f3f0e4]">{it.text}</span>
                {it.sub && <span className="mt-0.5 block text-[12px] leading-snug text-[#a9a597]">{it.sub}</span>}
              </span>
            </Reveal>
          </li>
        );
      })}
    </ol>
  );
}

/* ── stat ─────────────────────────────────────────────────────────────── */

/** Counts the leading number up from zero once, keeping any prefix and suffix. */
function CountUp({ value, run }: { value: string; run: boolean }) {
  const m_ = value.match(/^([^\d]*)([\d][\d,]*(?:\.\d+)?)(.*)$/);
  const target = m_ ? Number(m_[2].replace(/,/g, "")) : NaN;
  const decimals = m_?.[2].split(".")[1]?.length ?? 0;
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!run || !Number.isFinite(target)) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / 800);
      setN(target * (1 - (1 - k) ** 3));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [run, target]);
  if (!m_ || !Number.isFinite(target)) return <>{value}</>;
  const shownN = run ? n : 0;
  const text = m_[2].includes(",") ? Math.round(shownN).toLocaleString("en-US") : shownN.toFixed(decimals);
  return (
    <>
      {m_[1]}
      {text}
      {m_[3]}
    </>
  );
}

function Stat({ v, shown }: { v: Of<"stat">; shown: Shown }) {
  const one = v.stats.length === 1;
  return (
    <div className={cn("grid gap-3", one ? "grid-cols-1" : v.stats.length === 2 ? "grid-cols-2" : "grid-cols-3")}>
      {v.stats.map((s, i) => {
        const on = shown(s.at);
        const c = toneOf(s.tone, i === 0 ? "volt" : i === 1 ? "ember" : "pink");
        // Until mentioned: a faint label and a dash, so the space reads as "coming".
        return (
          <Reveal key={i} on={on} delay={s.at ? 0 : stagger(i * 2)}>
            <p
              className={cn("font-semibold leading-none tracking-[-0.04em] tabular-nums", one ? "text-[46px]" : "text-[30px]")}
              style={{ color: c }}
            >
              {on ? <CountUp value={s.value} run /> : "—"}
            </p>
            <p className="mt-1.5 text-[12px] leading-snug text-[#c6c2b4]">{s.label}</p>
          </Reveal>
        );
      })}
    </div>
  );
}

/* ── formula ──────────────────────────────────────────────────────────── */

function Formula({ v, shown }: { v: Of<"formula">; shown: Shown }) {
  const brace = v.brace;
  const braceOn = !!brace && shown(brace.at);
  return (
    <div className="grid grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-x-1.5 gap-y-1.5">
      {v.terms.map((t, i) => {
        const on = shown(t.at);
        const c = toneOf(t.tone, "ink");
        return (
          <Fragment key={i}>
            <m.span
              className="lv2-mono text-right text-[14px] text-[#8f8b80]"
              style={{ gridRow: i + 1, gridColumn: 1 }}
              initial={{ opacity: 0 }}
              animate={{ opacity: on ? 1 : 0.2 }}
              transition={{ duration: 0.4, delay: on && !t.at ? stagger(i) : 0 }}
            >
              {t.op}
            </m.span>
            <span style={{ gridRow: i + 1, gridColumn: 2 }} className="min-w-0">
              <m.span
                className="lv2-mono inline-block rounded-lg px-2 py-1 text-[12px] leading-snug text-[#f3f0e4]"
                initial={{ opacity: 0 }}
                animate={{
                  opacity: on ? 1 : 0.18,
                  boxShadow: on ? `inset 0 0 0 1.5px ${tint(c, 0.9)}, 0 0 18px ${tint(c, c === TONE.ink ? 0 : 0.25)}` : `inset 0 0 0 1px ${tint(c, 0.3)}`,
                }}
                transition={{ duration: 0.4 }}
                style={{ background: tint(c, 0.08) }}
              >
                {t.text}
              </m.span>
              {t.note && (
                <m.span
                  className={cn(hand.className, "ml-2 text-[17px] leading-none")}
                  style={{ color: c === TONE.ink ? TONE.volt : c }}
                  animate={{ opacity: on ? 1 : 0 }}
                  transition={{ delay: on ? 0.3 : 0 }}
                >
                  {t.note}
                </m.span>
              )}
            </span>
          </Fragment>
        );
      })}
      {brace && (
        <m.div
          className="flex h-full items-center gap-1.5 self-stretch"
          style={{ gridColumn: 3, gridRow: `${brace.from + 1} / ${brace.to + 2}` }}
          initial={{ opacity: 0, x: -4 }}
          animate={{ opacity: braceOn ? 1 : 0, x: braceOn ? 0 : -4 }}
          transition={{ duration: 0.4 }}
        >
          <span className="h-full w-2 shrink-0 rounded-r-md border-y-2 border-r-2 border-[#d6ff2e]" />
          <span className={cn(hand.className, "max-w-[64px] text-[16px] leading-[0.95] text-[#d6ff2e]")}>{brace.label}</span>
        </m.div>
      )}
    </div>
  );
}

/* ── branch ───────────────────────────────────────────────────────────── */

function Branch({ v, shown }: { v: Of<"branch">; shown: Shown }) {
  return (
    <div>
      <span className="lv2-mono inline-block rounded-lg bg-[rgb(255_255_255/0.08)] px-2 py-1 text-[12.5px] text-[#f3f0e4]">{v.root}</span>
      <div className="relative ml-3 mt-1 border-l border-dashed border-[rgb(255_255_255/0.22)] pl-3">
        {v.branches.map((b, i) => {
          const c = toneOf(b.tone, "ink");
          return (
            <Reveal key={i} on={shown(b.at)} delay={b.at ? 0 : stagger(i)} className="relative py-1">
              <span className="absolute -left-3 top-1/2 h-px w-2.5 bg-[rgb(255_255_255/0.22)]" />
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span
                  className="lv2-mono max-w-full rounded-md px-1.5 py-0.5 text-[11.5px] [overflow-wrap:anywhere]"
                  style={{ color: c === TONE.ink ? "#f3f0e4" : c, background: tint(c, 0.12), boxShadow: `inset 0 0 0 1px ${tint(c, 0.45)}` }}
                >
                  {b.when}
                </span>
                <span className="text-[12.5px] leading-snug text-[#d8d4c6]">{b.then}</span>
              </div>
            </Reveal>
          );
        })}
      </div>
    </div>
  );
}

/* ── quote ────────────────────────────────────────────────────────────── */

function Quote({ v, shown }: { v: Of<"quote">; shown: Shown }) {
  return (
    <div className="space-y-2.5">
      {v.lines.map((l, i) => {
        const right = l.side === "right";
        return (
          <Reveal key={i} on={shown(l.at)} ghost={false} delay={l.at ? 0 : stagger(i * 2)} className={cn("flex flex-col", right ? "items-end" : "items-start")}>
            <span className="lv2-mono mb-1 text-[10px] uppercase text-[#8f8b80]">{l.who}</span>
            <p
              className={cn(
                "max-w-[92%] rounded-2xl px-3 py-2 text-[12.5px] leading-snug",
                right ? "rounded-br-md bg-[rgb(255_90_38/0.16)] text-[#fbe9e1] shadow-[inset_0_0_0_1px_rgb(255_90_38/0.4)]" : "rounded-bl-md bg-[rgb(255_255_255/0.07)] text-[#ece8db]",
              )}
            >
              {l.text}
            </p>
          </Reveal>
        );
      })}
    </div>
  );
}
