"use client";

import { useEffect, useSyncExternalStore } from "react";
import { PUBLIC_API } from "@/lib/api-base";
import { coachFetch, hasCoachSession } from "@/lib/session";

/** One learner's progress on one course: GET /courses/:slug/progress (signed in only). */
export type WeekProgressRow = { week: number; percent: number; done: string[]; lessons: string[] };
export type CourseProgress = { weeks: WeekProgressRow[]; pro: boolean };

/**
 * Shared by the course page (resume button, outline) and the lesson page (completed marker): one fetch per course per
 * page, and every reader updates when a lesson is marked done.
 */
const cache = new Map<string, CourseProgress | null>();
const inflight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function loadCourseProgress(slug: string, force = false): Promise<void> {
  if (!hasCoachSession()) return Promise.resolve();
  if (!force && (cache.has(slug) || inflight.has(slug))) return inflight.get(slug) ?? Promise.resolve();
  const p = coachFetch(`${PUBLIC_API}/courses/${encodeURIComponent(slug)}/progress`)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      cache.set(slug, (j?.data ?? null) as CourseProgress | null);
      emit();
    })
    .catch(() => undefined)
    .finally(() => inflight.delete(slug));
  inflight.set(slug, p);
  return p;
}

/** Record a lesson as done here at once (the server already has it), so markers update without a refetch. */
export function markLessonDone(slug: string, week: number, lessonSlug: string, percent?: number) {
  const cur = cache.get(slug);
  if (!cur) return void loadCourseProgress(slug, true);
  const weeks = cur.weeks.some((w) => w.week === week) ? cur.weeks : [...cur.weeks, { week, percent: 0, done: [], lessons: [] }];
  cache.set(slug, {
    ...cur,
    weeks: weeks.map((w) =>
      w.week === week ? { ...w, percent: percent ?? w.percent, lessons: w.lessons.includes(lessonSlug) ? w.lessons : [...w.lessons, lessonSlug] } : w,
    ),
  });
  emit();
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

/** undefined while unknown (signed out, or loading), else the learner's progress. */
export function useCourseProgress(slug: string): CourseProgress | null | undefined {
  const v = useSyncExternalStore(
    subscribe,
    () => (cache.has(slug) ? cache.get(slug) : undefined),
    () => undefined,
  );
  useEffect(() => {
    void loadCourseProgress(slug);
  }, [slug]);
  return v;
}

export const isLessonDone = (p: CourseProgress | null | undefined, week: number, lessonSlug: string) =>
  Boolean(p?.weeks.find((w) => w.week === week)?.lessons.includes(lessonSlug));
