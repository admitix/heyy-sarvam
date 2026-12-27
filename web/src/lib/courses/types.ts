import type { TutorPlan } from "@/lib/v2/learn/tutor-plan";

/** Shapes returned by the backend's /courses API (client-safe types only). */

export const STREAMS = [
  "Technology",
  "Data & AI",
  "Business",
  "Finance",
  "Design",
  "Creative Arts",
  "Music",
  "Science",
  "Mathematics",
  "Health & Wellbeing",
  "Languages",
  "Humanities",
  "Life Skills",
  "Career",
] as const;
export type Stream = (typeof STREAMS)[number];

export type CatalogueCourse = {
  slug: string;
  title: string;
  summary: string;
  stream: Stream;
  domain: string;
  weeks_planned: number;
  learners: number;
  lessons_ready: number;
  weeks_ready: number;
  cover_url?: string | null;
};
export type Catalogue = {
  courses: CatalogueCourse[];
  streams: { stream: Stream; n: number }[];
};

export type LiveCourse = {
  slug: string;
  title: string;
  stream: Stream;
  week_n: number;
  stage: string;
  status: "queued" | "running" | "done" | "failed";
  updated_at: string;
};

export type LessonStatus = "planned" | "writing" | "ready" | "failed";
export type CourseLessonRef = {
  n: number;
  slug: string;
  title: string;
  summary: string;
  minutes: number;
  status: LessonStatus;
};
export type CourseWeek = {
  n: number;
  title: string;
  summary: string;
  level: "beginner" | "intermediate" | "advanced";
  objectives: string[];
  status: "planned" | "generating" | "ready" | "failed";
  has_practice?: boolean;
  lessons: CourseLessonRef[];
};
export type BuildEvent = {
  at: string;
  stage: string;
  text: string;
  lesson?: number;
  weeks?: string[];
  lessons?: string[];
};
export type CourseJob = {
  week_n: number;
  /** waiting: this account is building another course; it starts when that one finishes (`after`). */
  status: "waiting" | "queued" | "running" | "done" | "failed";
  after?: string | null;
  stage: string;
  events: BuildEvent[];
  ahead: number;
  updated_at: string;
  created_at: string;
};
export type CourseDetail = {
  slug: string;
  title: string;
  summary: string;
  audience: string;
  stream: Stream;
  domain: string;
  outcomes: string[];
  weeks_planned: number;
  status: "generating" | "ready" | "failed";
  advice_banner: "medical" | "legal" | "financial" | null;
  learners: number;
  created_at: string;
  weeks: CourseWeek[];
  job: CourseJob | null;
  cover_url?: string | null;
};

export type LessonKind =
  | "objectives"
  | "short"
  | "mental"
  | "concepts"
  | "worked"
  | "field"
  | "myths"
  | "exercise"
  | "check";
export type GeneratedSection = {
  kind: LessonKind;
  title: string;
  md: string;
  quiz: { q: string; a: string }[];
  myths: { myth: string; reality: string }[];
};
export type CourseLesson = {
  course_slug: string;
  course_title: string;
  advice_banner: CourseDetail["advice_banner"];
  week: number;
  week_title: string;
  n: number;
  slug: string;
  title: string;
  summary: string;
  objectives: string[];
  minutes: number;
  status: LessonStatus;
  /** Why the viewer can't open it: still being written, needs a (free) account, or needs Pro. */
  locked: null | "writing" | "signin" | "pro";
  sections?: GeneratedSection[];
  /** The site-wide key for this lesson (tutor positions, Hey Coach): "c-<course>/w<week>-<lesson>". */
  key: string;
  /** The tutor plan is written (the lesson can be taught). */
  tutor_ready: boolean;
  /** The plan with clip URLs, when the viewer can open the lesson. */
  tutor?: TutorPlan | null;
  lesson_id?: string;
  /** An illustration of the mental model, when there is one. */
  art_url?: string | null;
};

export type RequestResult =
  | { status: "matched"; slug: string; title: string; ready: boolean }
  | { status: "queued"; slug: string; title: string; after?: string }
  | { status: "busy"; slug: string; title: string }
  | { status: "declined"; message: string }
  | { status: "limit"; message: string };

/* ── The goal journey: /courses/:slug/goal* and /courses/:slug/journey (same shapes as the API's copy) ── */

/** The learner's goal for one course, structured from the interview ("Here's what I heard"). */
export type GoalProfile = {
  /** "Pass a Python interview" */
  outcome: string;
  /** ISO date "2027-03-15", or null when vague. */
  deadline: string | null;
  /** The learner's words: "by 15 March". */
  deadlineText: string;
  /** The learner's words, at most 140 characters. */
  why: string;
  /** 0 new, 1 heard of it, 2 used it, 3 confident. */
  level: 0 | 1 | 2 | 3;
  minutesPerDay: 5 | 10 | 15 | 20;
  slot: "morning" | "afternoon" | "evening" | "night";
  /** Work or interests, for examples; at most 140 characters. */
  context: string;
  /** e.g. "mr-IN" */
  language: string;
};
/** The interview's raw answers (POST /courses/:slug/goal/heard). */
export type GoalAnswers = {
  do: string;
  by: string;
  why: string;
  know: GoalProfile["level"];
  minutes: GoalProfile["minutesPerDay"];
  slot: GoalProfile["slot"];
  context: string;
};
/**
 * One quick-check question. The answer never leaves the server. `lesson` is a lesson key, e.g. "1-2". `audio` is the
 * tutor voice asking it (a stored clip, or the endpoint that makes it on first fetch), null when there is none.
 */
export type CheckQuestion = { id: string; q: string; options: string[]; lesson: string; audio?: { src: string } | null };
export type CheckResult = {
  score: number;
  total: number;
  /** Lesson keys skipped because the learner knows them. */
  known: string[];
  startLesson: string;
};
export type Plan = {
  /** ISO */
  goalDate: string;
  /** "Pass the Python interview by 15 March." */
  headline: string;
  /** 2-3 items: "You said you've used lists" → "We skip lesson 1.2". */
  because: { said: string; so: string }[];
  /** `optional`: the week is cut from this learner's short path. */
  milestones: { week: number; by: string; title: string; optional?: boolean }[];
  /** The capstone, in the learner's context. */
  capstone: string;
  /** "Evenings, 10 minutes" */
  when: string;
  /** The interview and the check counted as progress, 5-12. */
  headStartPct: number;
  /** When the learner finishes at their pace (goalDate is their own deadline when they gave one). */
  finishDate?: string;
  /** The deadline is tight at this pace; the plan offers "Move my goal" or "Keep my date". */
  tight?: boolean;
  /** This learner's short path (they kept their date), or null for the full course. */
  trim?: PlanTrim | null;
};
export type PlanTrim = {
  keptLessons: number;
  totalLessons: number;
  /** "We keep 14 of 38 lessons and the capstone." */
  summary: string;
  /** What the short path means, in the learner's language. */
  means: string;
  droppedWeeks: number[];
};
/** POST /courses/:slug/goal/plan/deadline {choice: "keep", preview: true}: what a short path keeps. Nothing is stored yet. */
export type CutPreview = {
  key: string;
  /** False: even the shortest path misses the date; only "Move my goal" makes sense. */
  fits: boolean;
  deadline: string;
  finishDate: string | null;
  fullFinish: string;
  minutesPerDay: number;
  budgetMinutes: number;
  keptMinutes: number;
  fullMinutes: number;
  keptLessons: number;
  totalLessons: number;
  summary: string;
  means: string;
  /** `cut`: lesson titles skipped ("2.3 Empathy maps"); empty for weeks not written yet. */
  weeks: { n: number; title: string; mode: "keep" | "trim" | "drop"; planned: boolean; kept: number; total: number; cut: string[] }[];
};
export type MapLesson = {
  key: string;
  week: number;
  n: number;
  title: string;
  minutes: number;
  /** optional: cut from this learner's short path; still openable. */
  state: "done" | "current" | "open" | "locked" | "skipped" | "optional";
  href: string;
  pro: boolean;
  /** Why the viewer can't open it (access policy). The current lesson can carry one: "signin" means a free account. */
  lock?: null | "writing" | "signin" | "pro";
};
export type Journey = {
  course: { slug: string; title: string; weeks: number };
  profile: GoalProfile | null;
  check: CheckResult | null;
  plan: Plan | null;
  weeks: {
    n: number;
    title: string;
    level: string;
    ready: boolean;
    /** The whole week is cut from this learner's short path. */
    optional?: boolean;
    lessons: MapLesson[];
    checkpoint: { href: string; state: "done" | "open" | "locked" };
  }[];
  finish: { title: string; state: "locked" | "open" | "done" };
  /** The one "Continue" button. */
  next: { href: string; label: string } | null;
  progressPct: number;
};
