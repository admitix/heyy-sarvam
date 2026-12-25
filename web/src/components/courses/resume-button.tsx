"use client";

import Link from "next/link";
import { ArrowRight, Play, RotateCcw } from "lucide-react";
import type { CourseDetail } from "@/lib/courses/types";
import { useCourseProgress } from "@/lib/courses/progress-store";

/**
 * The course page's main button. A new learner starts week 1. A returning learner resumes at the first ready lesson
 * they have not finished; with every written lesson done, they go to that week's practice, then back to the start.
 */
export function ResumeButton({ c }: { c: CourseDetail }) {
  const p = useCourseProgress(c.slug);
  const first = c.weeks[0]?.lessons.find((l) => l.status === "ready");
  if (!first) return null;

  const cls =
    "inline-flex h-12 items-center gap-2 rounded-[14px] bg-[var(--lv2-ink)] px-5 font-semibold text-[var(--lv2-paper)] transition hover:bg-[var(--lv2-ember)]";
  const started = Boolean(p?.weeks.some((w) => w.lessons.length || w.done.length));
  if (!started)
    return (
      <Link href={`/c/${c.slug}/1/${first.slug}`} className={cls}>
        <Play aria-hidden size={16} /> Start week 1
      </Link>
    );

  const doneIn = (n: number) => new Set(p?.weeks.find((x) => x.week === n)?.lessons ?? []);
  for (const w of c.weeks) {
    const done = doneIn(w.n);
    const next = w.lessons.find((l) => l.status === "ready" && !done.has(l.slug));
    if (next)
      return (
        <span className="flex flex-wrap items-center gap-3">
          <Link href={`/c/${c.slug}/${w.n}/${next.slug}`} className={cls}>
            <Play aria-hidden size={16} /> Resume
          </Link>
          <span className="text-[14px] text-[var(--lv2-muted)]">
            Week {w.n}, lesson {next.n}: {next.title}
          </span>
        </span>
      );
  }
  // Every written lesson is done: the latest written week's practice, if it is not finished.
  const last = [...c.weeks].reverse().find((w) => w.lessons.length);
  const lastPct = p?.weeks.find((x) => x.week === last?.n)?.percent ?? 0;
  if (last?.has_practice && lastPct < 100)
    return (
      <span className="flex flex-wrap items-center gap-3">
        <Link href={`/c/${c.slug}/${last.n}/practice`} className={cls}>
          Practise week {last.n} <ArrowRight aria-hidden size={16} />
        </Link>
        <span className="text-[14px] text-[var(--lv2-muted)]">Every lesson so far is done.</span>
      </span>
    );
  return (
    <span className="flex flex-wrap items-center gap-3">
      <Link href={`/c/${c.slug}/1/${first.slug}`} className={cls}>
        <RotateCcw aria-hidden size={16} /> Review from the start
      </Link>
      <span className="text-[14px] text-[var(--lv2-muted)]">You have finished every written lesson.</span>
    </span>
  );
}
