"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, m } from "motion/react";
import { ArrowRight, Check, ClipboardCheck, Clock, Lock, PenLine, Play, Search, Sparkles } from "lucide-react";
import { PUBLIC_API } from "@/lib/api-base";
import type { BuildEvent, CourseDetail, CourseLessonRef, CourseWeek } from "@/lib/courses/types";
import { cn } from "@/lib/utils";
import { useEntitlement } from "@/lib/billing/client";
import { isLessonDone, useCourseProgress } from "@/lib/courses/progress-store";

const POLL_MS = 3000;
/** Rough wall-clock per lesson (write + review), for the countdown. Measured on the first generated courses. */
const SEC_PER_LESSON = 45;

const active = (c: CourseDetail) => c.job && (c.job.status === "waiting" || c.job.status === "queued" || c.job.status === "running");

/**
 * A course's weeks and lessons, live. While its week is being written the page polls the public course endpoint and
 * shows the build: the stations (topic, curriculum, lessons, ready), each lesson card changing state as the writer
 * and the reviewer get to it, and a running log. When the week finishes it celebrates and settles into the outline.
 */
export function CourseOutline({ initial, fresh }: { initial: CourseDetail; fresh?: boolean }) {
  const [c, setC] = useState(initial);
  const [justDone, setJustDone] = useState(false);
  const wasActive = useRef(Boolean(active(initial)));
  const router = useRouter();

  const learner = useCourseProgress(initial.slug);
  const progress: Record<number, number> = Object.fromEntries((learner?.weeks ?? []).map((w) => [w.week, w.percent]));

  // A new course: open lesson 1 the moment it is written, so the learner starts while the rest is built.
  const opening: CourseLessonRef | null = fresh ? (c.weeks.find((w) => w.n === 1)?.lessons.find((l) => l.status === "ready") ?? null) : null;
  const openSlug = opening?.slug;
  useEffect(() => {
    if (!openSlug) return;
    const t = setTimeout(() => router.push(`/c/${c.slug}/1/${openSlug}`), 2200);
    return () => clearTimeout(t);
  }, [c.slug, openSlug, router]);


  useEffect(() => {
    if (!active(c)) return;
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`${PUBLIC_API}/courses/${encodeURIComponent(c.slug)}`, { cache: "no-store" });
        if (r.ok) {
          const j = await r.json();
          const next = (j?.data ?? j) as CourseDetail;
          setC(next);
          if (wasActive.current && !active(next) && next.job?.status === "done") setJustDone(true);
          wasActive.current = Boolean(active(next));
        }
      } catch {
        /* keep the last state; try again on the next tick */
      }
    }, POLL_MS);
    return () => clearTimeout(t);
  }, [c]);

  return (
    <div className="space-y-10">
      <AnimatePresence>
        {opening && (
          <m.div
            key="opening"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[80] grid place-items-center bg-[rgb(10_10_8/0.72)] p-6 backdrop-blur-md"
            role="status"
            aria-live="assertive"
          >
            <m.div
              initial={{ scale: 0.85, y: 30, rotate: -3 }}
              animate={{ scale: 1, y: 0, rotate: 0 }}
              transition={{ type: "spring", stiffness: 220, damping: 18 }}
              className="relative w-full max-w-md overflow-hidden rounded-[30px] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] p-8 text-center shadow-[var(--lv2-elev-stamp)]"
            >
              <Burst />
              <m.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.15, type: "spring", stiffness: 300, damping: 14 }} className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[var(--lv2-volt)] text-[var(--lv2-ink)]">
                <Play aria-hidden size={26} />
              </m.span>
              <p className="lv2-mono mt-5 text-[11px] uppercase tracking-[0.14em] text-[var(--lv2-ember)]">Lesson 1 is ready</p>
              <p className="mt-2 text-[22px] font-semibold leading-snug text-[var(--lv2-ink)]">{opening.title}</p>
              <p className="mt-2 text-[15px] text-[var(--lv2-ink-2)]">Opening it now. We keep writing the rest of the week while you learn.</p>
              <div className="mx-auto mt-6 h-1.5 w-40 overflow-hidden rounded-full bg-[var(--lv2-line)]">
                <m.div className="h-full bg-[var(--lv2-ink)]" initial={{ width: "0%" }} animate={{ width: "100%" }} transition={{ duration: 2.1, ease: "linear" }} />
              </div>
              <Link href={`/c/${c.slug}/1/${opening.slug}`} className="mt-6 inline-flex items-center gap-1.5 font-semibold text-[var(--lv2-ink)] underline underline-offset-4">
                Open now <ArrowRight aria-hidden size={15} />
              </Link>
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
      {(active(c) || justDone || c.job?.status === "failed") && <BuildTracker c={c} fresh={fresh} done={justDone} />}
      <div className="space-y-4">
        <h2 className="lv2-t-title text-[var(--lv2-ink)]">The course, week by week</h2>
        <ol className="space-y-3">
          {c.weeks.length ? (
            c.weeks.map((w) => <WeekRow key={w.n} c={c} w={w} pct={progress[w.n]} />)
          ) : (
            <li className="rounded-[var(--lv2-r-lg)] border border-dashed border-[var(--lv2-line-strong)] p-6 text-[var(--lv2-muted)]">
              The weeks appear here as soon as the curriculum is designed.
            </li>
          )}
        </ol>
      </div>
    </div>
  );
}

/* ── The build tracker ──────────────────────────────────────────────── */

const STATIONS = [
  { key: "topic", label: "Topic checked" },
  { key: "outline", label: "Curriculum designed" },
  { key: "lessons", label: "Lessons written" },
  { key: "ready", label: "Week ready" },
] as const;

function stationOf(c: CourseDetail): number {
  const s = c.job?.stage ?? "queued";
  if (s === "done") return 4;
  if (["writing", "reviewing", "revising", "lesson_ready", "week_planned", "planning_week"].includes(s)) return 2;
  if (s === "outline" || s === "outline_done") return 1;
  return c.weeks.length ? 2 : 1;
}

function BuildTracker({ c, fresh, done }: { c: CourseDetail; fresh?: boolean; done: boolean }) {
  const job = c.job!;
  const week = c.weeks.find((w) => w.n === job.week_n);
  const lessons = week?.lessons ?? [];
  const ready = lessons.filter((l) => l.status === "ready").length;
  const station = done ? 4 : stationOf(c);
  const failed = job.status === "failed";
  // Events carry ISO times with a zone; created_at is a zone-less Postgres timestamp, so time the build from events.
  const elapsed = useElapsed(job.events[0]?.at ?? new Date().toISOString(), !done && !failed);
  const left = lessons.length ? Math.max(0, (lessons.length - ready) * SEC_PER_LESSON) : 8 * SEC_PER_LESSON;
  const latest = job.events[job.events.length - 1];
  const pct = done ? 100 : Math.round(((station >= 2 ? 25 : station * 12) + (lessons.length ? (ready / lessons.length) * 70 : 0)) * 1);

  return (
    <section
      aria-label="Your course is being written"
      className="heyy-build relative overflow-hidden rounded-[28px] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-ink)] p-5 text-[var(--lv2-paper)] shadow-[var(--lv2-elev-stamp)] sm:p-8"
    >
      <div aria-hidden className="heyy-build-grid pointer-events-none absolute inset-0 opacity-[0.18]" />
      <div className="relative flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <Orb state={failed ? "failed" : done ? "done" : "working"} />
          <div>
            <p className="lv2-mono text-[11px] uppercase tracking-[0.14em] text-[var(--lv2-volt)]">
              {failed ? "Stopped" : done ? "Ready" : job.status === "waiting" ? "Next up" : job.status === "queued" ? `In the queue${job.ahead ? ` · ${job.ahead} ahead` : ""}` : `Building week ${job.week_n}`}
            </p>
            <AnimatePresence mode="wait">
              <m.p
                key={latest?.text ?? "queued"}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="mt-1 max-w-xl text-[19px] font-semibold leading-snug sm:text-[22px]"
              >
                {done
                  ? `Week ${job.week_n} is ready. Dive in.`
                  : job.status === "waiting"
                    ? `Starts as soon as “${job.after ?? "your other course"}” finishes. One course builds at a time.`
                    : (latest?.text ?? "Warming up the writers.")}
              </m.p>
            </AnimatePresence>
            {fresh && !done && !failed && (
              <p className="mt-1 text-[14px] text-[rgb(var(--lv2-paper-rgb)/0.7)]">Lesson 1 opens the moment it&rsquo;s written. You can leave: it keeps going.</p>
            )}
          </div>
        </div>
        {!done && !failed && job.status !== "waiting" && (
          <div className="lv2-mono text-right text-[12px] leading-5 text-[rgb(var(--lv2-paper-rgb)/0.7)]">
            <div>
              <Clock aria-hidden size={12} className="mr-1 inline" />
              {fmt(elapsed)} elapsed
            </div>
            <div>about {Math.max(1, Math.round(left / 60))} min to go</div>
          </div>
        )}
      </div>

      {/* Progress bar with a running spark */}
      <div className="relative mt-6 h-2.5 overflow-hidden rounded-full bg-[rgb(var(--lv2-paper-rgb)/0.12)]">
        <m.div className="absolute inset-y-0 left-0 rounded-full bg-[var(--lv2-volt)]" animate={{ width: `${Math.max(4, pct)}%` }} transition={{ type: "spring", stiffness: 60, damping: 18 }} />
        {!done && !failed && <div aria-hidden className="heyy-spark absolute inset-y-0 w-24" />}
      </div>

      {c.weeks.length > 0 && <CurriculumPath weeks={c.weeks} current={job.week_n} />}

      <ol className="relative mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {STATIONS.map((s, i) => {
          const state = i < station ? "done" : i === station && !failed ? "now" : "todo";
          return (
            <li key={s.key} className={cn("flex items-center gap-2 rounded-xl px-3 py-2 text-[13px] font-medium transition", state === "done" ? "bg-[rgb(var(--lv2-volt-rgb)/0.16)] text-[var(--lv2-volt)]" : state === "now" ? "bg-[rgb(var(--lv2-paper-rgb)/0.1)] text-[var(--lv2-paper)]" : "text-[rgb(var(--lv2-paper-rgb)/0.45)]")}>
              <span className={cn("grid h-5 w-5 place-items-center rounded-full border", state === "done" ? "border-[var(--lv2-volt)] bg-[var(--lv2-volt)] text-[var(--lv2-ink)]" : "border-current")}>
                {state === "done" ? <Check aria-hidden size={12} strokeWidth={3} /> : state === "now" ? <span className="heyy-pulse h-1.5 w-1.5 rounded-full bg-current" /> : null}
              </span>
              {s.label}
            </li>
          );
        })}
      </ol>

      {lessons.length > 0 && (
        <ul className="relative mt-6 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          <AnimatePresence initial={false}>
            {lessons.map((l, i) => (
              <m.li key={l.slug} layout initial={{ opacity: 0, y: 16, rotate: -2 }} animate={{ opacity: 1, y: 0, rotate: 0 }} transition={{ delay: i * 0.06, type: "spring", stiffness: 160, damping: 18 }}>
                <BuildCard c={c} week={job.week_n} l={l} phase={phaseOf(job.events, l)} />
              </m.li>
            ))}
          </AnimatePresence>
        </ul>
      )}

      <Ticker events={job.events} />
      {done && <Burst />}
    </section>
  );
}

/** The curriculum as a path: a node per week that pops in as the plan arrives, joined by a line that draws itself. */
function CurriculumPath({ weeks, current }: { weeks: CourseWeek[]; current: number }) {
  const n = weeks.length;
  const x = (i: number) => (n === 1 ? 50 : 4 + (i * 92) / (n - 1));
  return (
    <div className="relative mt-6">
      <svg aria-hidden viewBox="0 0 100 10" preserveAspectRatio="none" className="absolute inset-x-0 top-[13px] h-3 w-full overflow-visible">
        <m.path
          d={`M ${x(0)} 5 ${weeks.map((_, i) => `L ${x(i)} ${i % 2 ? 3 : 7}`).join(" ")}`}
          fill="none"
          stroke="rgb(214 255 46 / 0.55)"
          strokeWidth={0.6}
          strokeDasharray="1.4 1.2"
          vectorEffect="non-scaling-stroke"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 1.4, ease: "easeInOut" }}
        />
      </svg>
      <ol className="relative flex justify-between">
        {weeks.map((w, i) => (
          <m.li
            key={w.n}
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 0.1 + i * 0.09, type: "spring", stiffness: 380, damping: 18 }}
            className="flex w-0 flex-col items-center"
            title={w.title}
          >
            <span
              className={cn(
                "lv2-mono grid h-8 w-8 place-items-center rounded-full border-2 text-[11px] font-semibold",
                w.status === "ready"
                  ? "border-[var(--lv2-volt)] bg-[var(--lv2-volt)] text-[var(--lv2-ink)]"
                  : w.n === current
                    ? "heyy-node-pulse border-[var(--lv2-volt)] bg-[var(--lv2-ink)] text-[var(--lv2-volt)]"
                    : "border-white/25 bg-[var(--lv2-ink)] text-white/60",
              )}
            >
              {w.status === "ready" ? <Check size={13} strokeWidth={3} /> : w.n}
            </span>
            <span className="mt-1.5 hidden w-24 truncate text-center text-[10.5px] text-white/60 sm:block">{w.title}</span>
          </m.li>
        ))}
      </ol>
    </div>
  );
}

type Phase = "planned" | "writing" | "reviewing" | "revising" | "ready" | "failed";
function phaseOf(events: BuildEvent[], l: CourseLessonRef): Phase {
  if (l.status === "ready") return "ready";
  if (l.status === "failed") return "failed";
  if (l.status === "planned") return "planned";
  const last = [...events].reverse().find((e) => e.lesson === l.n);
  return last?.stage === "reviewing" ? "reviewing" : last?.stage === "revising" ? "revising" : "writing";
}

function BuildCard({ c, week, l, phase }: { c: CourseDetail; week: number; l: CourseLessonRef; phase: Phase }) {
  const body = (
    <div
      className={cn(
        "relative flex h-full items-start gap-3 overflow-hidden rounded-2xl border p-3.5 transition",
        phase === "ready" && "border-[var(--lv2-volt)] bg-[rgb(var(--lv2-volt-rgb)/0.1)] hover:bg-[rgb(var(--lv2-volt-rgb)/0.18)]",
        (phase === "writing" || phase === "reviewing" || phase === "revising") && "border-[rgb(var(--lv2-paper-rgb)/0.35)] bg-[rgb(var(--lv2-paper-rgb)/0.07)]",
        phase === "planned" && "border-dashed border-[rgb(var(--lv2-paper-rgb)/0.2)]",
        phase === "failed" && "border-[var(--lv2-ember)]",
      )}
    >
      {(phase === "writing" || phase === "revising") && <div aria-hidden className="heyy-shimmer absolute inset-0" />}
      <span className={cn("lv2-mono relative grid h-8 w-8 shrink-0 place-items-center rounded-xl text-[12px]", phase === "ready" ? "bg-[var(--lv2-volt)] text-[var(--lv2-ink)]" : "bg-[rgb(var(--lv2-paper-rgb)/0.1)]")}>
        {phase === "ready" ? <Check aria-hidden size={15} strokeWidth={3} /> : phase === "reviewing" ? <Search aria-hidden size={14} className="heyy-wobble" /> : phase === "writing" || phase === "revising" ? <PenLine aria-hidden size={14} className="heyy-scribble" /> : String(l.n).padStart(2, "0")}
      </span>
      <span className="relative min-w-0">
        <span className="block text-[14px] font-semibold leading-snug">{l.title}</span>
        <span className="lv2-mono mt-1 block text-[11px] uppercase tracking-wide text-[rgb(var(--lv2-paper-rgb)/0.6)]">
          {phase === "ready" ? "Open lesson →" : phase === "reviewing" ? "Fact-checking" : phase === "revising" ? "Polishing" : phase === "writing" ? "Writing" : phase === "failed" ? "Failed" : "Up next"}
        </span>
      </span>
    </div>
  );
  return phase === "ready" ? (
    <Link href={`/c/${c.slug}/${week}/${l.slug}`} className="block h-full rounded-2xl focus-visible:outline-2 focus-visible:outline-[var(--lv2-volt)]">
      {body}
    </Link>
  ) : (
    body
  );
}

function Ticker({ events }: { events: BuildEvent[] }) {
  const last = events.slice(-5);
  return (
    <ol aria-label="Build log" className="lv2-mono relative mt-6 space-y-1 rounded-2xl bg-[rgb(0_0_0/0.35)] p-4 text-[12px] leading-5 text-[rgb(var(--lv2-paper-rgb)/0.75)]">
      <AnimatePresence initial={false}>
        {last.map((e, i) => (
          <m.li key={`${e.at}-${e.stage}`} initial={{ opacity: 0, x: -8 }} animate={{ opacity: i === last.length - 1 ? 1 : 0.55, x: 0 }} className="flex gap-3">
            <span className="shrink-0 text-[var(--lv2-volt)]">{new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
            <span className="min-w-0 truncate">{e.text}</span>
          </m.li>
        ))}
      </AnimatePresence>
      <li aria-hidden className="heyy-caret h-4 w-2 bg-[var(--lv2-volt)]" />
    </ol>
  );
}

function Orb({ state }: { state: "working" | "done" | "failed" }) {
  return (
    <span aria-hidden className={cn("heyy-orb relative grid h-14 w-14 shrink-0 place-items-center rounded-full", state === "failed" ? "bg-[var(--lv2-ember)]" : "bg-[var(--lv2-volt)]", state === "working" && "heyy-orb-spin")}>
      <Sparkles size={22} className="text-[var(--lv2-ink)]" />
    </span>
  );
}

function Burst() {
  // Deterministic scatter (render must stay pure): a cheap hash of the index stands in for Math.random.
  const bits = useMemo(
    () =>
      Array.from({ length: 28 }, (_, i) => {
        const r = (k: number) => ((Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1 + 1) % 1;
        return { i, x: (r(1) - 0.5) * 520, y: -r(2) * 260 - 40, r: r(3) * 360, c: ["var(--lv2-volt)", "var(--lv2-ember)", "var(--lv2-lilac)", "var(--lv2-paper)"][i % 4] };
      }),
    [],
  );
  return (
    <div aria-hidden className="pointer-events-none absolute left-1/2 top-1/2">
      {bits.map((b) => (
        <m.span key={b.i} className="absolute h-2.5 w-1.5 rounded-sm" style={{ background: b.c }} initial={{ x: 0, y: 0, opacity: 1, rotate: 0 }} animate={{ x: b.x, y: [0, b.y, b.y + 320], opacity: [1, 1, 0], rotate: b.r }} transition={{ duration: 1.8, ease: "easeOut" }} />
      ))}
    </div>
  );
}

/* ── The outline ────────────────────────────────────────────────────── */

const LEVEL_TONE: Record<CourseWeek["level"], string> = {
  beginner: "bg-[rgb(var(--lv2-volt-rgb)/0.35)]",
  intermediate: "bg-[var(--lv2-lilac)] text-[var(--lv2-on-pop)]",
  advanced: "bg-[var(--lv2-ember-deep)] text-white",
};

function WeekRow({ c, w, pct }: { c: CourseDetail; w: CourseWeek; pct?: number }) {
  const [open, setOpen] = useState(w.n === 1);
  const learner = useCourseProgress(c.slug);
  const pro = w.n > 1;
  // A Pro learner sees weeks 2 onward as theirs, not locked.
  const { pro: hasPro } = useEntitlement();
  return (
    <li className="rounded-[var(--lv2-r-lg)] border border-[var(--lv2-line)] bg-[var(--lv2-card)]">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-start gap-4 p-4 text-left sm:p-5">
        <span className="lv2-mono grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--lv2-chip)] text-[13px] text-[var(--lv2-volt)]">W{w.n}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-[17px] font-semibold text-[var(--lv2-ink)]">{w.title}</span>
            <span className={cn("lv2-mono rounded-md px-1.5 py-0.5 text-[10px] uppercase", LEVEL_TONE[w.level])}>{w.level}</span>
            {pro && hasPro ? (
              <span className="lv2-mono inline-flex items-center gap-1 rounded-md bg-[rgb(var(--lv2-volt-rgb)/0.35)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--lv2-ink)]">
                <Check aria-hidden size={10} /> In your plan
              </span>
            ) : pro ? (
              <span className="lv2-mono inline-flex items-center gap-1 rounded-md border border-[var(--lv2-line)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--lv2-muted)]">
                <Lock aria-hidden size={10} /> Pro
              </span>
            ) : (
              <span className="lv2-mono rounded-md bg-[var(--lv2-ink)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--lv2-paper)]">Free</span>
            )}
          </span>
          <span className="mt-1 block text-[14px] text-[var(--lv2-ink-2)]">{w.summary}</span>
          {pct !== undefined && pct > 0 && (
            <span className="mt-2 flex items-center gap-2">
              <span className="h-1.5 w-32 overflow-hidden rounded-full bg-[var(--lv2-line)]">
                <m.span className="block h-full rounded-full bg-[var(--lv2-moss)]" initial={{ width: 0 }} animate={{ width: `${pct}%` }} />
              </span>
              <span className="lv2-mono text-[11px] text-[var(--lv2-muted)]">{pct}% done</span>
            </span>
          )}
        </span>
        <span className="lv2-mono shrink-0 text-[11px] uppercase text-[var(--lv2-muted)]">
          {w.status === "ready" ? `${w.lessons.length} lessons` : w.status === "generating" ? "Being written" : "Not written yet"}
        </span>
      </button>
      {open && (
        <div className="border-t border-[var(--lv2-line)] px-4 pb-4 pt-3 sm:px-5">
          {w.lessons.length ? (
            <ol className="divide-y divide-[var(--lv2-line)]">
              {w.lessons.map((l) => (
                <li key={l.slug}>
                  {l.status === "ready" ? (
                    <Link href={`/c/${c.slug}/${w.n}/${l.slug}`} className="group flex items-center gap-3 py-3">
                      {isLessonDone(learner, w.n, l.slug) ? (
                        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--lv2-moss)] text-white" title="Completed">
                          <Check aria-hidden size={14} strokeWidth={3} />
                          <span className="sr-only">Completed:</span>
                        </span>
                      ) : (
                        <span className="lv2-mono w-6 text-[12px] text-[var(--lv2-muted)]">{String(l.n).padStart(2, "0")}</span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium text-[var(--lv2-ink)] group-hover:underline">{l.title}</span>
                        <span className="block text-[13px] text-[var(--lv2-muted)]">{l.summary}</span>
                      </span>
                      <span className="lv2-mono shrink-0 text-[11px] text-[var(--lv2-muted)]">
                        {isLessonDone(learner, w.n, l.slug) ? <span className="text-[var(--lv2-moss)]">Done</span> : `${l.minutes} min`}
                      </span>
                    </Link>
                  ) : (
                    <div className="flex items-center gap-3 py-3 text-[var(--lv2-muted)]">
                      <span className="lv2-mono w-6 text-[12px]">{String(l.n).padStart(2, "0")}</span>
                      <span className="flex-1">{l.title}</span>
                      <span className="lv2-mono text-[11px] uppercase">{l.status === "writing" ? "Writing" : l.status === "failed" ? "Failed" : "Up next"}</span>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          ) : null}
          {w.lessons.some((l) => l.status === "ready") && (
            <Link href={`/c/${c.slug}/${w.n}/practice`} className="mt-2 flex items-center gap-3 rounded-2xl border border-dashed border-[var(--lv2-line-strong)] px-3 py-3 font-medium text-[var(--lv2-ink)] hover:border-[var(--lv2-ink)]">
              <ClipboardCheck aria-hidden size={16} className="text-[var(--lv2-ember)]" />
              <span className="flex-1">Practice: drills, a lab and a real-world task</span>
              <ArrowRight aria-hidden size={15} />
            </Link>
          )}
          {!w.lessons.length && (
            <div className="space-y-2 py-2 text-[14px] text-[var(--lv2-ink-2)]">
              <ul className="list-disc space-y-1 pl-5">
                {w.objectives.map((o) => (
                  <li key={o}>{o}</li>
                ))}
              </ul>
              <p className="text-[13px] text-[var(--lv2-muted)]">
                {pro && hasPro ? "We write each lesson of this week when you finish the one before." : pro ? "Pro week. Its lessons are written when a Pro learner reaches them." : "Each lesson is written when you finish the one before."}
              </p>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** Seconds since `since`, ticking each second. null until mounted, so server and client HTML match. */
function useElapsed(since: string, running: boolean): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    if (!running) return () => clearTimeout(first);
    const t = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [running]);
  return now === null ? null : Math.max(0, Math.round((now - new Date(since).getTime()) / 1000));
}
const fmt = (s: number | null) => (s === null ? "0:00" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`);
