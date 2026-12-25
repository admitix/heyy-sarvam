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
