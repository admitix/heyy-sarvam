"use client";
/**
 * What the coach draws for one scene. Each part appears when the voice reaches its word: `seen(w)` is true once word
 * `w` of the scene's line has started. Layout is HTML (so labels wrap); strokes and icons are SVG.
 */
import type { CardsDrawing, CompareDrawing, Drawing, FlowDrawing, TimelineDrawing } from "@/lib/v2/clarify/api";
import { hand } from "../tutor/fonts";
import { ArrowRight, CHALK, CHALK_DIM, ChalkBox, ChalkIcon, EMBER, Stroke, VOLT, Write } from "./chalk";


export type Seen = (w: number) => boolean;

export function DrawingView({ d, seen }: { d: Drawing; seen: Seen }) {
  const body =
    d.kind === "flow" ? (
      <Flow d={d} seen={seen} />
    ) : d.kind === "compare" ? (
      <Compare d={d} seen={seen} />
    ) : d.kind === "timeline" ? (
      <Timeline d={d} seen={seen} />
    ) : (
      <Cards d={d} seen={seen} />
    );
  return (
    <figure className="flex h-full w-full flex-col justify-center gap-6">
      {body}
      {d.caption && (
        <figcaption className="text-center">
          <Write on={seen(0)} delay={900} className="text-[22px] text-[rgba(242,239,228,0.72)] sm:text-[26px]">
            {d.caption}
          </Write>
        </figcaption>
      )}
    </figure>
  );
}

function Flow({ d, seen }: { d: FlowDrawing; seen: Seen }) {
  const n = d.steps.length;
  const loop = d.loop.from >= 0 ? d.loop : null;
  return (
    <div className="relative px-2 pt-16 sm:pt-20">
      {loop && <LoopArrow n={n} from={loop.from} to={loop.to} label={loop.label} on={seen(loop.w)} />}
      <ol className="flex items-start" style={{ gap: 0 }}>
        {d.steps.map((s, i) => {
          const on = seen(s.w);
          return (
            <li key={i} className="contents">
              {i > 0 && (
                <div className="mt-6 w-[5%] min-w-5 shrink-0 sm:mt-8">
                  <ArrowRight on={on} />
                </div>
              )}
              <div className="flex min-w-0 flex-1 flex-col items-center text-center">
                <div className="grid size-14 place-items-center sm:size-[72px]">
                  {s.icon !== "none" ? (
                    <ChalkIcon icon={s.icon} on={on} size={56} />
                  ) : (
                    <svg viewBox="0 0 48 48" width={52} height={52} aria-hidden style={{ filter: "url(#hc-chalk)" }}>
                      <Stroke d="M24 5a19 19 0 1 1 0 38a19 19 0 1 1 0-38" on={on} ms={700} />
                      <text x="24" y="31" textAnchor="middle" fill={CHALK} className={hand.className} fontSize="20" style={{ opacity: on ? 1 : 0, transition: "opacity .4s .5s" }}>
                        {i + 1}
                      </text>
                    </svg>
                  )}
                </div>
                <Write on={on} delay={350} className="mt-2 block text-[21px] leading-tight text-[#f2efe4] sm:text-[26px]">
                  {s.label}
                </Write>
                {s.sub && (
                  <Write on={on} delay={700} className="mt-1 block text-[16px] leading-tight text-[rgba(242,239,228,0.62)] sm:text-[19px]">
                    {s.sub}
                  </Write>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** A curved arrow above the flow, from step `from` back to an earlier step: rework. */
function LoopArrow({ n, from, to, label, on }: { n: number; from: number; to: number; label: string; on: boolean }) {
  // Step centres, in % of the row (arrows between steps take ~5% each, steps share the rest).
  const step = (100 - 5 * (n - 1)) / n;
  const cx = (i: number) => i * (step + 5) + step / 2;
  const x1 = cx(from);
  const x2 = cx(to);
  return (
    <div className="pointer-events-none absolute inset-x-2 top-0 h-16 sm:h-20">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-full w-full" aria-hidden style={{ filter: "url(#hc-chalk)", overflow: "visible" }}>
        <Stroke d={`M${x1} 38C${x1} 6 ${x2} 6 ${x2} 36`} on={on} ms={900} color={EMBER} width={2.4} />
        <Stroke d={`M${x2 - 1.6} 30L${x2} 37L${x2 + 1.6} 30`} on={on} delay={850} ms={250} color={EMBER} width={2.4} />
      </svg>
      {label && (
        <Write on={on} delay={600} className="absolute top-0 -translate-x-1/2 whitespace-nowrap text-[18px] text-[#ff8a5c] sm:text-[22px]" style={{ left: `${(x1 + x2) / 2}%` }}>
          {label}
        </Write>
      )}
    </div>
  );
}

function Compare({ d, seen }: { d: CompareDrawing; seen: Seen }) {
  const side = (s: CompareDrawing["left"], tone: string, delay: number) => {
    const on = seen(s.w);
    return (
      <div className="flex min-w-0 flex-1 flex-col items-center px-2 text-center sm:px-6">
        <ChalkIcon icon={s.icon === "none" ? "doc" : s.icon} on={on} size={46} color={tone} delay={delay} />
        <Write on={on} delay={delay + 300} className="mt-2 text-[26px] leading-tight sm:text-[32px]" style={{ color: tone }}>
          {s.title}
        </Write>
        <ul className="mt-4 space-y-2 text-left">
          {s.items.map((t, i) => (
            <li key={i} className="flex gap-2">
              <Write on={on} delay={delay + 650 + i * 450} className="text-[19px] leading-snug text-[#f2efe4] sm:text-[23px]">
                <span style={{ color: tone }}>·</span> {t}
              </Write>
            </li>
          ))}
        </ul>
      </div>
    );
  };
  const mid = seen(Math.min(d.left.w, d.right.w));
  return (
    <div className="flex w-full items-stretch">
      {side(d.left, VOLT, 0)}
      <div className="flex w-10 shrink-0 flex-col items-center sm:w-14">
        <svg viewBox="0 0 10 100" preserveAspectRatio="none" className="h-full w-3" aria-hidden style={{ filter: "url(#hc-chalk)" }}>
          <Stroke d="M5 2C4 35 6 65 5 98" on={mid} ms={700} color={CHALK_DIM} width={1.4} />
        </svg>
      </div>
      {side(d.right, EMBER, 0)}
    </div>
  );
}

function Timeline({ d, seen }: { d: TimelineDrawing; seen: Seen }) {
  const total = d.segments.reduce((a, s) => a + s.value, 0) || 1;
  // Very short parts still get room for their label.
  const widths = d.segments.map((s) => Math.max(s.value / total, 0.09));
  const sum = widths.reduce((a, b) => a + b, 0);
  const work = d.segments.filter((s) => s.type === "work").reduce((a, s) => a + s.value, 0);
  const wait = total - work;
  const last = seen(d.segments[d.segments.length - 1].w);
  return (
    <div className="px-2">
      <div className="flex items-end">
        {d.segments.map((s, i) => {
          const on = seen(s.w);
          const isWait = s.type === "wait";
          return (
            <div key={i} className="flex min-w-0 flex-col items-center" style={{ width: `${(widths[i] / sum) * 100}%` }}>
              <Write on={on} delay={300} className="mb-2 block px-1 text-center text-[17px] leading-tight text-[#f2efe4] sm:text-[21px]">
                {s.label}
              </Write>
              <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-9 w-full sm:h-11" aria-hidden style={{ filter: "url(#hc-chalk)" }}>
                {isWait ? (
                  <Stroke d="M2 15H98" on={on} ms={900} color={EMBER} width={3} />
                ) : (
                  <>
                    <Stroke d="M2 4H98V26H2Z" on={on} ms={700} color={VOLT} width={2} />
                    <Stroke d="M8 24L20 6M24 24L36 6M40 24L52 6M56 24L68 6M72 24L84 6M88 24L96 12" on={on} delay={500} ms={600} color={VOLT} width={1.4} />
                  </>
                )}
              </svg>
              <Write on={on} delay={600} className="mt-1 block text-[16px] sm:text-[19px]" style={{ color: isWait ? EMBER : VOLT }}>
                {fmt(s.value)} {d.unit}
              </Write>
            </div>
          );
        })}
      </div>
      <div className="mt-6 flex flex-wrap justify-center gap-x-10 gap-y-2">
        <Write on={last} delay={800} className="text-[22px] sm:text-[26px]" style={{ color: VOLT }}>
          Work: {fmt(work)} {d.unit}
        </Write>
        <Write on={last} delay={1300} className="text-[22px] sm:text-[26px]" style={{ color: EMBER }}>
          Waiting: {fmt(wait)} {d.unit}
        </Write>
      </div>
    </div>
  );
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function Cards({ d, seen }: { d: CardsDrawing; seen: Seen }) {
  if (!d.cards.length) return null;
  return (
    <div className={`grid gap-4 sm:gap-6 ${d.cards.length === 4 ? "grid-cols-2" : d.cards.length === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-1 sm:grid-cols-2"}`}>
      {d.cards.map((c, i) => {
        const on = seen(c.w);
        return (
          <ChalkBox key={i} on={on} className="px-4 py-4 sm:px-5 sm:py-5">
            <div className="flex items-start gap-3">
              {c.icon !== "none" && (
                <div className="shrink-0">
                  <ChalkIcon icon={c.icon} on={on} size={42} delay={300} />
                </div>
              )}
              <div className="min-w-0">
                <Write on={on} delay={400} className="block text-[23px] leading-tight text-[#d6ff2e] sm:text-[27px]">
                  {c.title}
                </Write>
                <Write on={on} delay={800} className="mt-1 block text-[18px] leading-snug text-[#f2efe4] sm:text-[21px]">
                  {c.text}
                </Write>
              </div>
            </div>
          </ChalkBox>
        );
      })}
    </div>
  );
}
