"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { ArrowRight, Check, ChevronsRight, ClipboardCheck, Flag, Loader2, Lock, PenLine, Play, Scissors, Sparkles, Target } from "lucide-react";
import { PUBLIC_API } from "@/lib/api-base";
import { coachFetch } from "@/lib/session";
import { useEntitlement } from "@/lib/billing/client";
import { useCourseProgress, type CourseProgress } from "@/lib/courses/progress-store";
import type { CourseDetail, Journey, MapLesson } from "@/lib/courses/types";
import type { Lang } from "@/lib/lang";
import { cn } from "@/lib/utils";

gsap.registerPlugin(useGSAP, ScrollTrigger);
const MOTION_OK = "(prefers-reduced-motion: no-preference)";
/** The goal sheet loads only when it opens. */
const GoalFlow = dynamic(() => import("./goal-flow").then((m) => m.GoalFlow), { ssr: false });

/* ── API ────────────────────────────────────────────────────────────── */

export class GoalApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
/**
 * One call to the goal and journey endpoints (/api/v1/courses/:slug/...), with the learner cookie. Unwraps the API's
 * {message, statusCode, data} envelope; a failed call throws GoalApiError with the API's message when it has one.
 */
export async function journeyCall<T>(slug: string, path: string, init: { method?: "GET" | "POST" | "PUT" | "DELETE"; body?: unknown } = {}): Promise<T> {
  const r = await coachFetch(`${PUBLIC_API}/courses/${encodeURIComponent(slug)}${path}`, {
    method: init.method ?? "GET",
    cache: "no-store",
    ...(init.body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }),
  });
  const j = (await r.json().catch(() => null)) as { message?: string | string[]; data?: T } | null;
  if (!r.ok) {
    const m = Array.isArray(j?.message) ? j.message[0] : j?.message;
    throw new GoalApiError(r.status, typeof m === "string" && m.length < 200 ? m : "");
  }
  return (j && "data" in j ? j.data : j) as T;
}

/* ── The map from the outline, when the journey endpoint can't answer ── */

/**
 * The same map, built in the browser from the public outline and the learner's progress: no goal, no skips. Lessons
 * that are not written yet, or that need Pro (weeks 2 onward), are locked.
 */
export function journeyFromOutline(c: CourseDetail, p: CourseProgress | null | undefined, pro: boolean): Journey {
  let current: MapLesson | null = null;
  let started = false;
  let done = 0;
  let known = 0;
  const weeks = c.weeks.map((w) => {
    const row = p?.weeks.find((x) => x.week === w.n);
    const doneSet = new Set(row?.lessons ?? []);
    const open = w.n === 1 || pro;
    const lessons: MapLesson[] = w.lessons.map((l) => {
      const isDone = doneSet.has(l.slug);
      if (isDone) {
        started = true;
        done++;
      }
      known++;
      const state: MapLesson["state"] = isDone ? "done" : l.status !== "ready" || !open ? "locked" : "open";
      return { key: `${w.n}-${l.n}`, week: w.n, n: l.n, title: l.title, minutes: l.minutes, state, href: `/c/${c.slug}/${w.n}/${l.slug}`, pro: w.n > 1 };
    });
    for (const l of lessons)
      if (!current && l.state === "open") {
        l.state = "current";
        current = l;
      }
    const ready = w.lessons.some((l) => l.status === "ready");
    const checkpoint = {
      href: `/c/${c.slug}/${w.n}/practice`,
      state: ((row?.percent ?? 0) >= 100 ? "done" : ready && w.has_practice && open ? "open" : "locked") as "done" | "open" | "locked",
    };
    return { n: w.n, title: w.title, level: w.level, ready, lessons, checkpoint };
  });
  // Weeks not written yet count as about five lessons each, so the bar doesn't jump to 100% after week 1.
  const planned = known + Math.max(0, c.weeks_planned - c.weeks.filter((w) => w.lessons.length).length) * 5;
  const cur = current as MapLesson | null;
  const practise = weeks.find((w) => w.checkpoint.state === "open");
  return {
    course: { slug: c.slug, title: c.title, weeks: c.weeks_planned },
    profile: null,
    check: null,
    plan: null,
    weeks,
    finish: { title: "Finish line", state: "locked" },
    next: cur
      ? { href: cur.href, label: `${started ? "Continue" : "Start"} lesson ${cur.week}.${cur.n}` }
      : practise
        ? { href: practise.checkpoint.href, label: `Practise week ${practise.n}` }
        : null,
    progressPct: planned ? Math.round((done / planned) * 100) : 0,
  };
}

/* ── The journey: goal strip, map, Continue ─────────────────────────── */

const seenKey = (slug: string) => `heyy-goal-seen:${slug}`;

/**
 * The course page's journey. The map renders on the server from the outline (so the week list is in the HTML), then
 * the learner's own journey (GET /courses/:slug/journey: goal, plan, skips, progress) replaces it. On a learner's
 * first visit to a course with no goal, the goal sheet opens once; it can be skipped.
 */
export function JourneyView({ c, lang, fresh }: { c: CourseDetail; lang: Lang; fresh?: boolean }) {
  const progress = useCourseProgress(c.slug);
  const { pro } = useEntitlement();
  const [remote, setRemote] = useState<Journey | null>(null);
  const [failed, setFailed] = useState(false);
  const [sheet, setSheet] = useState(false);
  // Refetch when the build writes another lesson.
  const written = c.weeks.reduce((n, w) => n + w.lessons.filter((l) => l.status === "ready").length, 0);
  useEffect(() => {
    let off = false;
    journeyCall<{ journey: Journey }>(c.slug, "/journey")
      .then((r) => {
        if (off || !r?.journey) return;
        setRemote(r.journey);
        setFailed(false);
        // First visit, no goal yet: offer the interview once (not over a brand-new course opening lesson 1).
        if (!r.journey.profile && !fresh && r.journey.next) {
          try {
            if (!localStorage.getItem(seenKey(c.slug))) {
              localStorage.setItem(seenKey(c.slug), "1");
              setSheet(true);
            }
          } catch {
            /* storage blocked: never auto-open */
          }
        }
      })
      .catch(() => !off && setFailed(true));
    return () => {
      off = true;
    };
  }, [c.slug, written, fresh]);

  const j = remote ?? journeyFromOutline(c, progress, pro);
  // The goal flow needs the API: without it the page is the plain map.
  const goalOn = Boolean(remote) && !failed;
  const firstHref = j.weeks[0]?.lessons.find((l) => l.state !== "locked")?.href ?? null;

  return (
    <>
      <section aria-labelledby="journey-title" className="lg:grid lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)] lg:items-start lg:gap-12">
        <aside className="space-y-4 lg:sticky lg:top-28">
          <GoalPanel j={j} goalOn={goalOn} onOpen={() => setSheet(true)} onJourney={setRemote} />
        </aside>
        <div className="mt-10 lg:mt-0">
          <h2 id="journey-title" className="heyy-display text-[clamp(2.2rem,6vw,3.4rem)] text-[var(--lv2-ink)]">
            Your path
          </h2>
          <p className="mt-2 text-[15px] text-[var(--lv2-muted)]">One lesson at a time. The checkpoint ends each week.</p>
          <JourneyMap j={j} c={c} />
        </div>
      </section>
      <ContinueBar next={j.next} hidden={sheet} />
      {sheet && (
        <GoalFlow
          slug={c.slug}
          courseTitle={c.title}
          lang={lang}
          journey={j}
          firstHref={firstHref}
          onJourney={setRemote}
          onClose={() => setSheet(false)}
        />
      )}
    </>
  );
}

const fmtDate = (iso: string | null | undefined, o: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) => {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-IN", o);
};

const BTN =
  "inline-flex h-12 items-center justify-center gap-2 rounded-[14px] px-5 font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--lv2-ink)]";

/** The goal and progress beside the map: the plan when there is one, else the "Set my goal" invitation. */
function GoalPanel({ j, goalOn, onOpen, onJourney }: { j: Journey; goalOn: boolean; onOpen: () => void; onJourney: (j: Journey) => void }) {
  const lessons = j.weeks.flatMap((w) => w.lessons);
  const done = lessons.filter((l) => l.state === "done").length;
  const skipped = lessons.filter((l) => l.state === "skipped").length;
  const optional = lessons.filter((l) => l.state === "optional").length;
  const plan = j.plan;
  return (
    <>
      {plan ? (
        <div className="relative overflow-hidden rounded-[28px] bg-[#0a0a08] p-6 text-[#f3f0e4] shadow-[var(--lv2-elev-2)]">
          <div aria-hidden className="heyy-grid-dark absolute inset-0" />
          <div className="relative">
            <p className="lv2-mono inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.14em] text-[#d6ff2e]">
              <Target aria-hidden size={13} /> Your goal
            </p>
            <p className="heyy-display mt-3 text-[clamp(1.9rem,5vw,2.5rem)] leading-[1.02]">{plan.headline}</p>
            <p className="mt-3 text-[14px] text-[#c6c2b4]">
              {plan.when}
              {plan.goalDate && <> · finish by {fmtDate(plan.goalDate, { day: "numeric", month: "long" })}</>}
            </p>
            {plan.milestones.length > 0 && (
              <ol aria-label="Milestones" className="mt-5 flex items-start gap-1">
                {plan.milestones.map((m) => {
                  const w = j.weeks.find((x) => x.n === m.week);
                  const wDone = Boolean(w?.lessons.length) && w!.lessons.every((l) => l.state === "done" || l.state === "skipped");
                  return (
                    <li key={m.week} className={cn("min-w-0 flex-1", m.optional && "opacity-45")} title={`Week ${m.week}: ${m.title}${m.optional ? " (optional)" : ""}`}>
                      <span className={cn("block h-1.5 rounded-full", wDone ? "bg-[#d6ff2e]" : m.optional ? "border border-dashed border-white/40" : "bg-white/15")} />
                      <span className="lv2-mono mt-1.5 block truncate text-[10px] uppercase text-white/55">W{m.week}</span>
                      <span className="lv2-mono block truncate text-[10px] text-white/80">{m.optional ? "opt." : fmtDate(m.by)}</span>
                    </li>
                  );
                })}
              </ol>
            )}
            <p className="mt-5 flex gap-2 rounded-2xl bg-white/[0.06] p-3 text-[13.5px] leading-snug text-[#eceae2]">
              <Flag aria-hidden size={15} className="mt-0.5 shrink-0 text-[#ff6a2f]" />
              <span>
                <span className="lv2-mono block text-[10px] uppercase text-white/55">Finish line</span>
                {plan.capstone}
              </span>
            </p>
            {plan.trim && <ShortPath slug={j.course.slug} trim={plan.trim} onJourney={onJourney} />}
            <button type="button" onClick={onOpen} className="lv2-mono mt-4 inline-flex items-center gap-1.5 text-[11px] uppercase text-white/70 underline-offset-4 hover:text-white hover:underline">
              <PenLine aria-hidden size={12} /> Change my goal
            </button>
          </div>
        </div>
      ) : goalOn ? (
        <div className="relative overflow-hidden rounded-[28px] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] p-6 shadow-[var(--lv2-elev-stamp)]">
          <p className="lv2-mono text-[11px] uppercase tracking-[0.14em] text-[var(--lv2-ember)]">{j.profile ? "Almost there" : "Make it yours"}</p>
          <p className="heyy-display mt-2 text-[clamp(1.9rem,5vw,2.4rem)] leading-[1.02] text-[var(--lv2-ink)]">
            {j.profile ? "Finish your plan." : "Tell us your goal. We build the path."}
          </p>
          <p className="mt-3 text-[15px] leading-relaxed text-[var(--lv2-ink-2)]">
            {j.profile
              ? "Your answers are saved. A short quiz and your dated plan are next."
              : "Six quick questions and a 2-minute quiz. We skip what you know and date every week."}
          </p>
          <button type="button" onClick={onOpen} className={cn(BTN, "mt-5 w-full bg-[var(--lv2-ember)] text-white hover:bg-[var(--lv2-ink)] hover:text-[var(--lv2-paper)]")}>
            <Sparkles aria-hidden size={16} /> {j.profile ? "Finish my plan" : "Set my goal · 90 s"}
          </button>
          {!j.profile && <p className="mt-2 text-center text-[12.5px] text-[var(--lv2-muted)]">Shorter than most ads.</p>}
        </div>
      ) : null}
      <div className="rounded-[24px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-5">
        <div className="flex items-baseline justify-between gap-3">
          <p className="lv2-mono text-[11px] uppercase tracking-[0.12em] text-[var(--lv2-muted)]">Progress</p>
          <p className="lv2-mono text-[12px] text-[var(--lv2-muted)]">
            {done} of {lessons.length} done{skipped ? ` · ${skipped} skipped` : ""}
            {optional ? ` · ${optional} optional` : ""}
          </p>
        </div>
        <p className="heyy-display mt-1 text-[44px] leading-none text-[var(--lv2-ink)]">{j.progressPct}%</p>
        <div
          role="progressbar"
          aria-label="Course progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={j.progressPct}
          className="mt-3 h-3 overflow-hidden rounded-full bg-[var(--lv2-paper-2)]"
        >
          <span className="block h-full rounded-full bg-[var(--lv2-volt)] shadow-[inset_0_-3px_0_rgb(0_0_0/0.12)] transition-[width] duration-700" style={{ width: `${Math.max(j.progressPct, j.progressPct ? 4 : 0)}%` }} />
        </div>
        {j.next && (
          <Link href={j.next.href} className={cn(BTN, "mt-5 hidden w-full bg-[var(--lv2-ink)] text-[var(--lv2-paper)] hover:bg-[var(--lv2-ember)] hover:text-white lg:flex")}>
            <Play aria-hidden size={16} /> {j.next.label}
          </Link>
        )}
      </div>
    </>
  );
}

/** The learner's short path on the goal panel, with "Restore the full course" (asks first). */
function ShortPath({ slug, trim, onJourney }: { slug: string; trim: NonNullable<NonNullable<Journey["plan"]>["trim"]>; onJourney: (j: Journey) => void }) {
  const [step, setStep] = useState<"idle" | "ask" | "busy" | "failed">("idle");
  const restore = async () => {
    setStep("busy");
    try {
      const r = await journeyCall<{ journey: Journey }>(slug, "/goal/plan/trim", { method: "DELETE" });
      onJourney(r.journey);
    } catch {
      setStep("failed");
    }
  };
  return (
    <div className="mt-3 rounded-2xl border border-white/15 p-3 text-[13.5px] leading-snug text-[#eceae2]">
      <p className="lv2-mono inline-flex items-center gap-1.5 text-[10px] uppercase text-[#d6ff2e]">
        <Scissors aria-hidden size={12} /> Short path: {trim.keptLessons} of {trim.totalLessons} lessons
      </p>
      {trim.means && <p className="mt-1.5">{trim.means}</p>}
      {step === "ask" || step === "busy" ? (
        <div className="mt-2.5">
          <p className="text-[13px] text-[#c6c2b4]">All {trim.totalLessons} lessons come back. Your finish date moves later.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => void restore()} disabled={step === "busy"} className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#d6ff2e] px-3 text-[13px] font-semibold text-[#0a0a08] disabled:opacity-60">
              {step === "busy" && <Loader2 aria-hidden size={14} className="animate-spin" />} Restore it
            </button>
            <button type="button" onClick={() => setStep("idle")} disabled={step === "busy"} className="h-9 rounded-xl border border-white/25 px-3 text-[13px] text-white/85 hover:border-white/60">
              Keep the short path
            </button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setStep("ask")} className="lv2-mono mt-2 text-[11px] uppercase text-white/75 underline underline-offset-4 hover:text-white">
          Restore the full course
        </button>
      )}
      <p aria-live="polite" className="mt-1 text-[12.5px] text-[#ff9b73]">
        {step === "failed" ? "That did not work. Your short path is still on. Try again." : ""}
      </p>
    </div>
  );
}

/** The one Continue button, pinned to the bottom of a phone or tablet screen (the side panel has it on desktop). */
function ContinueBar({ next, hidden }: { next: Journey["next"]; hidden: boolean }) {
  if (!next || hidden) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] bg-gradient-to-t from-[var(--lv2-paper)] via-[rgb(var(--lv2-paper-rgb)/0.92)] to-transparent px-4 pb-[max(14px,env(safe-area-inset-bottom))] pt-8 lg:hidden">
      <Link
        href={next.href}
        className="pointer-events-auto mx-auto flex h-14 max-w-md items-center justify-center gap-2 rounded-[18px] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-ember)] text-[17px] font-semibold text-white shadow-[0_5px_0_var(--lv2-ink)] transition active:translate-y-[3px] active:shadow-[0_2px_0_var(--lv2-ink)]"
      >
        {next.label} <ArrowRight aria-hidden size={18} />
      </Link>
    </div>
  );
}

/* ── The map ────────────────────────────────────────────────────────── */

/** A gentle S: each row's horizontal offset, as a share of the half-width. */
const WAVE = [-0.55, -0.2, 0.2, 0.55, 0.2, -0.2];
/** Row height in px; the SVG path between nodes uses the same grid. */
const ROW = 118;
const xOf = (off: number) => 50 + off * 46;

type Row =
  | { kind: "lesson"; l: MapLesson }
  | { kind: "ghost"; label: string; optional?: boolean }
  | { kind: "checkpoint"; week: number; href: string; state: "done" | "open" | "locked"; optional?: boolean };

const rowDone = (r: Row) => (r.kind === "lesson" ? r.l.state === "done" || r.l.state === "skipped" : r.kind === "checkpoint" && r.state === "done");
const rowReached = (r: Row) => rowDone(r) || (r.kind === "lesson" && r.l.state === "current");

function JourneyMap({ j, c }: { j: Journey; c: CourseDetail }) {
  const root = useRef<HTMLDivElement>(null);
  // A Pro learner sees weeks 2 onward as theirs, not locked.
  const { pro: hasPro } = useEntitlement();
  const sig = j.weeks.map((w) => w.lessons.map((l) => l.state[0]).join("") + w.checkpoint.state[0]).join("|");
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(MOTION_OK, () => {
        const nodes = gsap.utils.toArray<HTMLElement>("[data-pop]");
        gsap.set(nodes, { scale: 0.5, autoAlpha: 0 });
        ScrollTrigger.batch(nodes, {
          start: "top 94%",
          once: true,
          onEnter: (els) => gsap.to(els, { scale: 1, autoAlpha: 1, duration: 0.6, ease: "back.out(2.2)", stagger: 0.08, overwrite: true }),
        });
        gsap.utils.toArray<HTMLElement>("[data-pulse]").forEach((el) => {
          gsap.fromTo(el, { scale: 1, opacity: 0.75 }, { scale: 1.45, opacity: 0, duration: 1.7, ease: "power2.out", repeat: -1 });
        });
        gsap.utils.toArray<HTMLElement>("[data-bob]").forEach((el) => {
          gsap.to(el, { y: -5, duration: 0.9, ease: "sine.inOut", yoyo: true, repeat: -1 });
        });
      });
    },
    { scope: root, dependencies: [sig], revertOnUpdate: true },
  );
  if (!j.weeks.length)
    return (
      <p className="mt-6 rounded-[var(--lv2-r-lg)] border border-dashed border-[var(--lv2-line-strong)] p-6 text-[var(--lv2-muted)]">
        The path appears here as soon as the curriculum is designed.
      </p>
    );
  let wave = 0;
  return (
    <div ref={root} className="mt-6">
      <ol className="space-y-6">
        {j.weeks.map((w) => {
          const cw = c.weeks.find((x) => x.n === w.n);
          // A week that isn't written yet is one locked stop; its lessons appear when a learner gets there.
          const rows: Row[] = w.lessons.length
            ? [...w.lessons.map((l): Row => ({ kind: "lesson", l })), { kind: "checkpoint", week: w.n, href: w.checkpoint.href, state: w.checkpoint.state, optional: w.optional }]
            : [{ kind: "ghost", label: w.optional ? `Week ${w.n} is optional` : `Week ${w.n} opens when you get here`, optional: w.optional }];
          const offs = rows.map(() => WAVE[wave++ % WAVE.length]);
          const isCurrent = w.lessons.some((l) => l.state === "current");
          const doneN = w.lessons.filter((l) => l.state === "done" || l.state === "skipped").length;
          const pro = w.lessons.some((l) => l.pro) || w.n > 1;
          return (
            <li key={w.n} aria-labelledby={`week-${w.n}`}>
              <div
                className={cn(
                  "rounded-[22px] p-5",
                  isCurrent ? "bg-[#0a0a08] text-[#f3f0e4]" : w.optional ? "border border-dashed border-[var(--lv2-line-strong)] bg-transparent" : "border border-[var(--lv2-line)] bg-[var(--lv2-card)]",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <p className={cn("lv2-mono text-[11px] uppercase tracking-[0.12em]", isCurrent ? "text-[#d6ff2e]" : "text-[var(--lv2-muted)]")}>
                    Week {w.n} · {w.level}
                  </p>
                  <span
                    className={cn(
                      "lv2-mono shrink-0 rounded-md px-1.5 py-0.5 text-[10px] uppercase",
                      !pro ? (isCurrent ? "bg-[#d6ff2e] text-[#0a0a08]" : "bg-[var(--lv2-ink)] text-[var(--lv2-paper)]") : "border border-current opacity-70",
                    )}
                  >
                    {w.lessons.length ? `${doneN}/${w.lessons.length} · ` : ""}
                    {pro ? (hasPro ? "In your plan" : "Pro") : "Free"}
                  </span>
                </div>
                <h3 id={`week-${w.n}`} className={cn("mt-1.5 text-[19px] font-semibold leading-snug", w.optional && "text-[var(--lv2-ink-2)]")}>
                  {w.title}
                </h3>
                {w.optional && (
                  <p className="lv2-mono mt-1 inline-flex items-center gap-1.5 text-[10.5px] uppercase tracking-wide text-[var(--lv2-muted)]">
                    <Scissors aria-hidden size={12} /> Optional · cut for your deadline
                  </p>
                )}
                {cw?.summary && <p className={cn("mt-1 text-[14px] leading-relaxed", isCurrent ? "text-[#c6c2b4]" : "text-[var(--lv2-ink-2)]")}>{cw.summary}</p>}
                {!w.lessons.length && cw?.objectives.length ? (
                  <details className="group mt-2 text-[14px]">
                    <summary className="lv2-mono cursor-pointer list-none text-[11px] uppercase text-[var(--lv2-muted)] hover:text-[var(--lv2-ink)]">
                      What it covers <span className="inline-block transition group-open:rotate-90">›</span>
                    </summary>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-[var(--lv2-ink-2)]">
                      {cw.objectives.map((o) => (
                        <li key={o}>{o}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
              <Path rows={rows} offs={offs} />
            </li>
          );
        })}
        <li>
          <FinishNode j={j} />
        </li>
      </ol>
    </div>
  );
}

/** One week's nodes on the wave, joined by a path that turns solid as the learner moves along it. */
function Path({ rows, offs }: { rows: Row[]; offs: number[] }) {
  const h = rows.length * ROW;
  const pt = (i: number) => ({ x: xOf(offs[i]), y: i * ROW + ROW / 2 });
  const seg = (i: number) => {
    const a = pt(i - 1);
    const b = pt(i);
    const my = (a.y + b.y) / 2;
    return `M ${a.x} ${a.y} C ${a.x} ${my}, ${b.x} ${my}, ${b.x} ${b.y}`;
  };
  return (
    <ol className="relative mx-auto mt-8 max-w-[460px]" style={{ height: h }}>
      <svg aria-hidden viewBox={`0 0 100 ${h}`} preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
        {rows.slice(1).map((r, k) => {
          const i = k + 1;
          const solid = rowDone(rows[i - 1]) && rowReached(r);
          return (
            <path
              key={i}
              d={seg(i)}
              fill="none"
              stroke={solid ? "var(--lv2-ink)" : "var(--lv2-line-strong)"}
              strokeWidth={solid ? 5 : 4}
              strokeLinecap="round"
              strokeDasharray={solid ? undefined : "2 11"}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      </svg>
      {rows.map((r, i) => (
        <li key={i} className="absolute inset-x-0" style={{ top: i * ROW, height: ROW }}>
          <MapNode r={r} off={offs[i]} />
        </li>
      ))}
    </ol>
  );
}

const STATE_WORD: Record<MapLesson["state"], string> = {
  done: "Done",
  current: "Up next",
  open: "Open",
  locked: "Locked",
  skipped: "Skipped: you know this",
  optional: "Optional: cut for your deadline",
};

function MapNode({ r, off }: { r: Row; off: number }) {
  const x = xOf(off);
  // The label sits on the roomier side of the node.
  const right = off <= 0;
  const labelPos = right ? { left: `calc(${x}% + 48px)`, right: 0 } : { right: `calc(${100 - x}% + 48px)`, left: 0 };
  const state = r.kind === "lesson" ? r.l.state : r.kind === "ghost" ? "locked" : r.state;
  // Cut from this learner's short path: muted, still openable.
  const optional = r.kind === "lesson" ? r.l.state === "optional" : Boolean(r.optional);
  const current = state === "current";
  const size = current ? 80 : r.kind === "checkpoint" ? 70 : 64;
  const shape = r.kind === "checkpoint" ? "rounded-[22px]" : "rounded-full";
  const tone =
    state === "done"
      ? "border-[var(--lv2-ink)] bg-[var(--lv2-volt)] text-[#0a0a08] shadow-[0_5px_0_var(--lv2-ink)]"
      : current
        ? "border-[var(--lv2-ink)] bg-[var(--lv2-ember)] text-white shadow-[0_6px_0_var(--lv2-ink)]"
        : state === "open"
          ? r.kind === "checkpoint"
            ? "border-[var(--lv2-ink)] bg-[var(--lv2-lilac)] text-[#0a0a08] shadow-[0_5px_0_var(--lv2-ink)]"
            : "border-[var(--lv2-ink)] bg-[var(--lv2-card)] text-[var(--lv2-ink)] shadow-[0_5px_0_var(--lv2-ink)]"
          : state === "skipped"
            ? "border-dashed border-[var(--lv2-ink-2)] bg-[rgb(var(--lv2-volt-rgb)/0.35)] text-[var(--lv2-ink)]"
            : state === "optional"
              ? "border-dashed border-[var(--lv2-line-strong)] bg-[var(--lv2-card)] text-[var(--lv2-ink-2)]"
              : "border-[var(--lv2-line-strong)] bg-[var(--lv2-paper-2)] text-[var(--lv2-muted)] shadow-[0_4px_0_var(--lv2-line-strong)]";
  const icon =
    state === "done" ? (
      <Check aria-hidden size={28} strokeWidth={3.2} />
    ) : state === "skipped" ? (
      <ChevronsRight aria-hidden size={26} strokeWidth={2.6} />
    ) : state === "locked" ? (
      <Lock aria-hidden size={22} />
    ) : r.kind === "checkpoint" ? (
      <ClipboardCheck aria-hidden size={28} strokeWidth={2.2} />
    ) : current ? (
      <Play aria-hidden size={30} fill="currentColor" className="translate-x-[2px]" />
    ) : (
      <span className="lv2-mono text-[15px] font-semibold">{r.kind === "lesson" ? `${r.l.week}.${r.l.n}` : ""}</span>
    );
  const title = r.kind === "lesson" ? r.l.title : r.kind === "checkpoint" ? `Week ${r.week} checkpoint` : r.label;
  const meta =
    r.kind === "lesson"
      ? `${r.l.week}.${r.l.n} · ${
          state === "optional"
            ? "Optional · cut for your deadline"
            : state === "skipped"
            ? "You know it"
            : r.l.lock === "signin"
              ? "Free account"
              : state === "locked"
                ? r.l.lock === "pro" || (!r.l.lock && r.l.pro)
                  ? "Pro"
                  : "Not written yet"
                : `${r.l.minutes} min`
        }`
      : r.kind === "checkpoint"
        ? state === "done"
          ? "Passed"
          : optional
            ? "Optional · cut for your deadline"
            : "Drills, lab, real task"
        : optional
          ? "Optional · cut for your deadline"
          : "Lessons, then a checkpoint";
  const href = r.kind === "lesson" ? r.l.href : r.kind === "checkpoint" ? r.href : null;
  // A lesson locked only by sign-in still opens: its page asks for the free account.
  const linkable = href && (state === "optional" && r.kind === "lesson" ? !r.l.lock || r.l.lock === "signin" : state !== "locked" || (r.kind === "lesson" && r.l.lock === "signin"));
  const node = (
    <span
      className={cn(
        "relative grid place-items-center border-[3px] transition-transform",
        shape,
        tone,
        optional && state !== "optional" && "opacity-55",
        linkable && "group-hover:-translate-y-0.5 group-active:translate-y-[3px] group-active:shadow-none",
      )}
      style={{ width: size, height: size }}
    >
      {current && <span data-pulse aria-hidden className="absolute -inset-2 rounded-full border-[3px] border-[var(--lv2-ember)]" />}
      {icon}
    </span>
  );
  const body = (
    <>
      <span data-pop className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ left: `${x}%` }}>
        {current && (
          <span data-bob aria-hidden className="lv2-mono absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-[var(--lv2-ink)] px-2.5 py-1 text-[11px] uppercase lv2-inv-accent after:absolute after:left-1/2 after:top-full after:-translate-x-1/2 after:border-[5px] after:border-transparent after:border-t-[var(--lv2-ink)]">
            Start here
          </span>
        )}
        {node}
      </span>
      <span className={cn("absolute top-1/2 -translate-y-1/2", right ? "text-left" : "text-right")} style={labelPos}>
        <span className={cn("block text-[15px] font-semibold leading-snug [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden", state === "locked" || optional ? "text-[var(--lv2-ink-2)]" : "text-[var(--lv2-ink)]", linkable && "group-hover:underline")}>
          {title}
        </span>
        {meta && <span className="lv2-mono mt-0.5 block text-[10.5px] uppercase tracking-wide text-[var(--lv2-muted)]">{meta}</span>}
        <span className="sr-only">{r.kind === "lesson" ? `. ${STATE_WORD[r.l.state]}` : `. ${state}`}</span>
      </span>
    </>
  );
  return linkable ? (
    <Link href={href} className="group absolute inset-0 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-[var(--lv2-ink)]" aria-current={current ? "step" : undefined}>
      {body}
    </Link>
  ) : (
    <div className="absolute inset-0" aria-disabled="true">
      {body}
    </div>
  );
}

function FinishNode({ j }: { j: Journey }) {
  const done = j.finish.state === "done";
  return (
    <div className="flex flex-col items-center pb-4 pt-2 text-center">
      <span data-pop className={cn("grid h-24 w-24 place-items-center rounded-full border-[3px] border-[var(--lv2-ink)] shadow-[0_6px_0_var(--lv2-ink)]", done ? "bg-[var(--lv2-volt)] text-[#0a0a08]" : "bg-[#0a0a08] text-[#d6ff2e]")}>
        <Flag aria-hidden size={38} strokeWidth={2.4} />
      </span>
      <p className="lv2-mono mt-4 text-[11px] uppercase tracking-[0.14em] text-[var(--lv2-ember)]">Finish line</p>
      {j.plan?.capstone ? (
        <p className="mt-2 max-w-md text-balance text-[19px] font-semibold leading-snug text-[var(--lv2-ink)]">{j.plan.capstone}</p>
      ) : (
        <p className="heyy-display mt-1 max-w-md text-[clamp(1.8rem,5vw,2.4rem)] leading-[1.02] text-[var(--lv2-ink)]">{j.finish.title === "Finish line" ? `You finish ${j.course.title}.` : j.finish.title}</p>
      )}
      {j.plan?.goalDate && <p className="mt-2 text-[14px] text-[var(--lv2-muted)]">Target: {fmtDate(j.plan.goalDate, { day: "numeric", month: "long", year: "numeric" })}</p>}
    </div>
  );
}
