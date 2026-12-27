"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, m } from "motion/react";
import { ArrowRight, Check, PenLine, Sparkles } from "lucide-react";
import { PUBLIC_API } from "@/lib/api-base";
import { coachFetch } from "@/lib/session";
import type { CourseDetail } from "@/lib/courses/types";
import { cn } from "@/lib/utils";
import { isLessonDone, markLessonDone, useCourseProgress } from "@/lib/courses/progress-store";

export type NextWeek = { week: number; status: "ready" | "started" | "writing" | "pro" | "locked" | "last" } | null;
/** The lesson after the one just finished: written already, being written, queued now, or behind sign-in or Pro. */
export type NextLesson = { week: number; n: number; slug: string | null; status: "ready" | "writing" | "queued" | "pro" | "signin" | "last" };
export type WeekProgress = { percent: number; done: string[]; items: string[]; next: NextWeek; nextLesson?: NextLesson };

/** A progress ring that animates to `pct`. */
export function Ring({ pct, size = 56, label }: { pct: number; size?: number; label?: string }) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  return (
    <span className="relative inline-grid place-items-center" style={{ width: size, height: size }} role="img" aria-label={label ?? `${pct}% of this week done`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--lv2-line)" strokeWidth={6} />
        <m.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={pct >= 80 ? "var(--lv2-moss)" : "var(--lv2-ember)"}
          strokeWidth={6}
          strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c * (1 - pct / 100) }}
          transition={{ type: "spring", stiffness: 60, damping: 16 }}
        />
      </svg>
      <span className="lv2-mono absolute text-[12px] font-semibold text-[var(--lv2-ink)]">{pct}%</span>
    </span>
  );
}

export function nextWeekText(n: NextWeek): { text: string; href?: string; cta?: string } | null {
  if (!n) return null;
  if (n.status === "started" || n.status === "writing") return { text: `Week ${n.week} is being written. It will be ready soon.` };
  if (n.status === "ready") return { text: `Week ${n.week} is ready for you.` };
  if (n.status === "pro") return { text: `Week ${n.week} and the rest of the course come with Pro.`, href: "/pricing", cta: "See Pro" };
  if (n.status === "last") return { text: "This is the last week of the course." };
  return { text: `Week ${n.week} is written as you finish this week's lessons.` };
}
/** What happens to the next lesson now that this one is done (each lesson is written when the one before is finished). */
export function nextLessonText(n: NextLesson | undefined, slug: string): { text: string; href?: string; cta?: string } | null {
  if (!n) return null;
  const href = n.slug ? `/c/${slug}/${n.week}/${n.slug}` : undefined;
  if (n.status === "ready") return { text: "The next lesson is ready.", href, cta: "Open it" };
  if (n.status === "queued" || n.status === "writing") return { text: "We are writing the next lesson for you now. It takes a few minutes.", href: `/c/${slug}`, cta: "Watch the build" };
  if (n.status === "pro") return { text: `Week ${n.week} and the rest of the course come with Pro.`, href: "/pricing", cta: "See Pro" };
  if (n.status === "signin") return { text: "Sign in and mark this lesson done to have the next one written.", href: "/login", cta: "Log in" };
  return { text: "This is the last lesson of the course." };
}


/** "I've finished this lesson": records it, then shows the week's progress and what happens next. */
export function LessonDone({ lessonId, practiceHref, slug, week, lessonSlug }: { lessonId: string; practiceHref: string; slug: string; week: number; lessonSlug: string }) {
  const [state, setState] = useState<"idle" | "saving" | "done" | "error">("idle");
  const [p, setP] = useState<WeekProgress | null>(null);
  const learner = useCourseProgress(slug);
  // Finished on an earlier visit: show the finished state, with this week's percentage, without marking it again.
  const earlier = state === "idle" && isLessonDone(learner, week, lessonSlug);
  const shown = earlier ? "done" : state;
  const percent = p?.percent ?? learner?.weeks.find((w) => w.week === week)?.percent ?? 0;
  const done = async () => {
    setState("saving");
    try {
      const r = await coachFetch(`${PUBLIC_API}/courses/lessons/${lessonId}/done`, { method: "POST" });
      const j = await r.json().catch(() => null);
      if (!r.ok) throw new Error(j?.message);
      setP(j.data);
      setState("done");
      markLessonDone(slug, week, lessonSlug, j.data?.percent);
    } catch {
      setState("error");
    }
  };
  const nx = nextLessonText(p?.nextLesson, slug) ?? nextWeekText(p?.next ?? null);
  return (
    <div className="rounded-[var(--lv2-r-lg)] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] p-6 shadow-[var(--lv2-elev-stamp)]">
      <AnimatePresence mode="wait">
        {shown !== "done" ? (
          <m.div key="ask" exit={{ opacity: 0, y: -8 }} className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-[18px] font-semibold text-[var(--lv2-ink)]">Finished this lesson?</p>
              <p className="text-[15px] text-[var(--lv2-ink-2)]">Mark it done to track your progress through the week.</p>
            </div>
            <button
              type="button"
              onClick={() => void done()}
              disabled={state === "saving"}
              className="inline-flex h-12 items-center gap-2 rounded-[14px] bg-[var(--lv2-ink)] px-5 font-semibold text-[var(--lv2-paper)] transition hover:bg-[var(--lv2-moss)] disabled:opacity-60"
            >
              <Check aria-hidden size={18} /> {state === "saving" ? "Saving" : "Mark as done"}
            </button>
            {state === "error" && <p className="w-full text-[14px] text-[var(--lv2-ember)]">We could not save that. Try again.</p>}
          </m.div>
        ) : (
          <m.div key="done" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-wrap items-center gap-5">
            <Ring pct={percent} size={64} />
            <div className="min-w-0 flex-1">
              <p className="text-[18px] font-semibold text-[var(--lv2-ink)]">{earlier ? "You completed this lesson." : "Nice work."} {percent}% of this week is done.</p>
              {nx && (
                <p className="text-[15px] text-[var(--lv2-ink-2)]">
                  {nx.text}{" "}
                  {nx.href && (
                    <Link href={nx.href} className="font-semibold underline underline-offset-2">
                      {nx.cta}
                    </Link>
                  )}
                </p>
              )}
            </div>
            <Link href={practiceHref} className="inline-flex h-11 items-center gap-2 rounded-[14px] border-2 border-[var(--lv2-ink)] px-4 font-semibold text-[var(--lv2-ink)] hover:bg-[var(--lv2-paper)]">
              Practise this week <ArrowRight aria-hidden size={16} />
            </Link>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * While the rest of the week is being written, a pill follows the learner through the lesson: how far the build is,
 * and a toast with a link the moment the next lesson is ready.
 */
export function BuildPill({ slug, week, current }: { slug: string; week: number; current: string }) {
  const [c, setC] = useState<CourseDetail | null>(null);
  const [toast, setToast] = useState<{ title: string; href: string } | null>(null);
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    let stop = false;
    let t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const r = await fetch(`${PUBLIC_API}/courses/${encodeURIComponent(slug)}`, { cache: "no-store" });
        const j = await r.json();
        const next = j?.data as CourseDetail;
        if (stop || !next) return;
        const w = next.weeks.find((x) => x.n === week);
        const ready = new Set((w?.lessons ?? []).filter((l) => l.status === "ready").map((l) => l.slug));
        if (seen.current) {
          const fresh = (w?.lessons ?? []).find((l) => ready.has(l.slug) && !seen.current!.has(l.slug) && l.slug !== current);
          if (fresh) setToast({ title: fresh.title, href: `/c/${slug}/${week}/${fresh.slug}` });
        }
        seen.current = ready;
        setC(next);
        const active = next.job && ["waiting", "queued", "running"].includes(next.job.status);
        if (active) t = setTimeout(tick, 4000);
      } catch {
        t = setTimeout(tick, 8000);
      }
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [slug, week, current]);

  const w = c?.weeks.find((x) => x.n === week);
  const total = w?.lessons.length ?? 0;
  const ready = w?.lessons.filter((l) => l.status === "ready").length ?? 0;
  const active = c?.job && ["waiting", "queued", "running"].includes(c.job.status);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-20 z-[55] flex flex-col items-center gap-2 px-4">
      <AnimatePresence>
        {active && total > 0 && (
          <m.div
            key="pill"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="pointer-events-auto inline-flex items-center gap-3 rounded-full bg-[var(--lv2-ink)] py-2 pl-2 pr-4 text-[13px] text-[var(--lv2-paper)] shadow-xl"
          >
            <span className="grid h-7 w-7 place-items-center rounded-full bg-[var(--lv2-volt)] text-[var(--lv2-on-pop)]">
              <PenLine aria-hidden size={14} className="heyy-scribble" />
            </span>
            <span>
              Writing the rest of week {week}: <b>{ready}</b> of {total} lessons ready
            </span>
            <span className="h-1.5 w-20 overflow-hidden rounded-full bg-white/15">
              <m.span className="block h-full rounded-full bg-[var(--lv2-volt)]" animate={{ width: `${(ready / total) * 100}%` }} />
            </span>
          </m.div>
        )}
        {toast && (
          <m.div
            key={toast.href}
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10 }}
            className="pointer-events-auto inline-flex items-center gap-3 rounded-2xl border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] px-4 py-2.5 text-[14px] shadow-[var(--lv2-elev-stamp)]"
            role="status"
          >
            <Sparkles aria-hidden size={16} className="text-[var(--lv2-ember)]" />
            <span>
              Ready: <b>{toast.title}</b>
            </span>
            <Link href={toast.href} className={cn("rounded-full bg-[var(--lv2-ink)] px-3 py-1 text-[12px] font-semibold text-[var(--lv2-paper)]")}>
              Open
            </Link>
            <button type="button" onClick={() => setToast(null)} className="text-[12px] text-[var(--lv2-muted)]" aria-label="Dismiss">
              ✕
            </button>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** "Completed" next to the lesson title, once the learner has finished it. */
export function LessonCompleted({ slug, week, lessonSlug }: { slug: string; week: number; lessonSlug: string }) {
  const learner = useCourseProgress(slug);
  if (!isLessonDone(learner, week, lessonSlug)) return null;
  return (
    <m.span initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="lv2-mono ml-2 inline-flex items-center gap-1 rounded-full bg-[var(--lv2-moss)] px-2 py-0.5 align-middle text-[11px] uppercase text-white">
      <Check aria-hidden size={12} strokeWidth={3} /> Completed
    </m.span>
  );
}
