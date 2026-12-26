import "server-only";
import { SERVER_API } from "@/lib/api-base";
import { apiHeaders, requestToken } from "@/lib/billing/viewer";
import type { Lang } from "@/lib/lang";
import type {
  Catalogue,
  CourseDetail,
  CourseLesson,
  GeneratedSection,
  LiveCourse,
} from "./types";
/**
 * Server-side reads of the courses API. Public reads are cached briefly. A lesson is per viewer (what it unlocks
 * depends on their account and plan), so it is never cached and goes with the viewer's session token.
 */
async function get<T>(
  path: string,
  o: { revalidate?: number; timeoutMs?: number; token?: string | null } = {},
): Promise<T | null> {
  try {
    const res = await fetch(`${SERVER_API}${path}`, {
      headers: apiHeaders(o.token ?? null),
      ...(o.token || o.revalidate === 0
        ? { cache: "no-store" as const }
        : { next: { revalidate: o.revalidate ?? 30 } }),
      signal: AbortSignal.timeout(o.timeoutMs ?? 6000),
    });
    // 401/402: a locked lesson's translation (the page shows the lock instead).
    if (res.status === 404 || res.status === 401 || res.status === 402)
      return null;
    if (!res.ok) throw new Error(`${path} ${res.status}`);
    const j = await res.json();
    return (j?.data ?? j) as T;
  } catch (err) {
    console.error("courses api", path, String(err));
    return null;
  }
}
export const getCatalogue = (
  o: { stream?: string; q?: string; limit?: number } = {},
) => {
  const p = new URLSearchParams();
  if (o.stream) p.set("stream", o.stream);
  if (o.q) p.set("q", o.q);
  if (o.limit) p.set("limit", String(o.limit));
  const qs = p.toString();
  return get<Catalogue>(`/courses${qs ? `?${qs}` : ""}`, {
    revalidate: o.q ? 0 : 60,
  });
};
export const getLive = () =>
  get<LiveCourse[]>("/courses/live", { revalidate: 15 });
export const getCourse = (slug: string) =>
  get<CourseDetail>(`/courses/${encodeURIComponent(slug)}`, { revalidate: 0 });
const lessonPath = (slug: string, week: number, lesson: string) =>
  `/courses/${encodeURIComponent(slug)}/weeks/${week}/lessons/${encodeURIComponent(lesson)}`;
/** A lesson for the current viewer, with its tutor plan voiced in `lang`. `locked` says why it is closed. */
export async function getLesson(
  slug: string,
  week: number,
  lesson: string,
  lang: Lang = "en-IN",
) {
  const token = await requestToken();
  return get<CourseLesson>(`${lessonPath(slug, week, lesson)}?lang=${lang}`, {
    revalidate: 0,
    token,
  });
}
export type LessonTranslation = {
  lang: Lang;
  title: string;
  sections: GeneratedSection[];
};
/**
 * The lesson's page in another language, if a learner has already asked for it. Reading never translates (no Sarvam
 * credits are spent on a page view or a crawler); the page shows a "Translate this lesson" button instead.
 */
export async function getTranslation(
  slug: string,
  week: number,
  lesson: string,
  lang: Lang,
) {
  if (lang === "en-IN") return null;
  const token = await requestToken();
  const r = await get<LessonTranslation | { pending: true }>(
    `${lessonPath(slug, week, lesson)}/translation?lang=${lang}`,
    {
      revalidate: 0,
      timeoutMs: 6_000,
      token,
    },
  );
  return r && "sections" in r ? r : null;
}
