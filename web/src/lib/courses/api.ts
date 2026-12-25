import "server-only";
import { SERVER_API } from "@/lib/api-base";
import type { Lang } from "@/lib/lang";
import type { Catalogue, CourseDetail, CourseLesson, GeneratedSection, LiveCourse } from "./types";
/** Server-side reads of the courses API. Public reads are cached briefly; lessons are read fresh. */
async function get<T>(path: string, o: { revalidate?: number; timeoutMs?: number } = {}): Promise<T | null> {
  try {
    const res = await fetch(`${SERVER_API}${path}`, {
      // The site's own server is not rate-limited like a visitor (SITE_INTERNAL_KEY, shared with the API).
      headers: process.env.SITE_INTERNAL_KEY ? { "X-Site-Key": process.env.SITE_INTERNAL_KEY } : undefined,
      ...(o.revalidate === 0 ? { cache: "no-store" as const } : { next: { revalidate: o.revalidate ?? 30 } }),
      signal: AbortSignal.timeout(o.timeoutMs ?? 6000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`${path} ${res.status}`);
    const j = await res.json();
    return (j?.data ?? j) as T;
  } catch (err) {
    console.error("courses api", path, String(err));
    return null;
  }
}
export const getCatalogue = (o: { stream?: string; q?: string; limit?: number } = {}) => {
  const p = new URLSearchParams();
  if (o.stream) p.set("stream", o.stream);
  if (o.q) p.set("q", o.q);
  if (o.limit) p.set("limit", String(o.limit));
  const qs = p.toString();
  return get<Catalogue>(`/courses${qs ? `?${qs}` : ""}`, { revalidate: o.q ? 0 : 60 });
};
export const getLive = () => get<LiveCourse[]>("/courses/live", { revalidate: 15 });
export const getCourse = (slug: string) => get<CourseDetail>(`/courses/${encodeURIComponent(slug)}`, { revalidate: 0 });
const lessonPath = (slug: string, week: number, lesson: string) =>
  `/courses/${encodeURIComponent(slug)}/weeks/${week}/lessons/${encodeURIComponent(lesson)}`;
/** A lesson with its tutor plan voiced in `lang`. */
export const getLesson = (slug: string, week: number, lesson: string, lang: Lang = "en-IN") =>
  get<CourseLesson>(`${lessonPath(slug, week, lesson)}?lang=${lang}`, { revalidate: 0 });
export type LessonTranslation = { lang: Lang; title: string; sections: GeneratedSection[] };
/**
 * The lesson's page in another language (Sarvam Translate). The first request for a language translates the whole
 * lesson, which can take a while; on a timeout the page shows English and the translation is ready on the next visit.
 */
export const getTranslation = (slug: string, week: number, lesson: string, lang: Lang) =>
  lang === "en-IN"
    ? Promise.resolve(null)
    : get<LessonTranslation>(`${lessonPath(slug, week, lesson)}/translation?lang=${lang}`, { revalidate: 0, timeoutMs: 25_000 });
