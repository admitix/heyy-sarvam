import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, Lock, PenLine } from "lucide-react";
import { Nav } from "@/components/v2/nav";
import { SiteFooter } from "@/components/v2/site-footer";
import { AdviceBanner, GeneratedSectionBlock, sectionId } from "@/components/courses/lesson-view";
import { getCourse, getLesson, getTranslation } from "@/lib/courses/api";
import { requestLang } from "@/lib/lang-server";
import { LANGUAGES, htmlLang } from "@/lib/lang";
import { CourseTutor, TutorPending } from "@/components/courses/course-tutor";
import { TranslateButton } from "@/components/courses/translate-button";
import { BuildPill, LessonCompleted, LessonDone } from "@/components/courses/progress";
import "../../../../heyy.css";
// Per viewer (the lesson opens by account and plan): rendered on every request, never cached
// (Next sends private, no-store for dynamic pages).
export const dynamic = "force-dynamic";
const SLUG = /^[a-z0-9-]{1,120}$/;
type Props = {
  params: Promise<{ slug: string; week: string; lesson: string }>;
  searchParams: Promise<{ lang?: string | string[] }>;
};
function parse(p: { slug: string; week: string; lesson: string }) {
  const week = Number(p.week);
  if (!SLUG.test(p.slug) || !SLUG.test(p.lesson) || !Number.isInteger(week) || week < 1 || week > 12) return null;
  return { slug: p.slug, week, lesson: p.lesson };
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = parse(await params);
  const l = p ? await getLesson(p.slug, p.week, p.lesson) : null;
  if (!l) return { title: "Lesson not found" };
  const path = `/c/${l.course_slug}/${l.week}/${l.slug}`;
  return {
    title: `${l.title} · ${l.course_title}`,
    description: l.summary,
    // English is the one indexed page. Other languages are made only when a learner asks (no crawler links to them).
    alternates: { canonical: path },
  };
}
/** One lesson in the learner's language: the page through Sarvam 105B, the tutor and Hey Coach through Sarvam Translate and Bulbul. */
export default async function CourseLessonPage({ params, searchParams }: Props) {
  const p = parse(await params);
  if (!p) notFound();
  const lang = await requestLang((await searchParams).lang);
  const [l, c, tr] = await Promise.all([
    getLesson(p.slug, p.week, p.lesson, lang),
    getCourse(p.slug),
    getTranslation(p.slug, p.week, p.lesson, lang),
  ]);
  if (!l || !c) notFound();
  const sections = tr?.sections ?? l.sections ?? [];
  const title = tr?.title ?? l.title;
  const week = c.weeks.find((w) => w.n === l.week);
  const flat = c.weeks.flatMap((w) => w.lessons.map((x) => ({ ...x, week: w.n })));
  const i = flat.findIndex((x) => x.week === l.week && x.slug === l.slug);
  const prev = i > 0 ? flat[i - 1] : null;
  const next = i >= 0 && i < flat.length - 1 ? flat[i + 1] : null;
  const here = `/c/${l.course_slug}/${l.week}/${l.slug}`;
  const teach = !l.locked && l.tutor && l.lesson_id ? l.tutor : null;
  return (
    <>
      <Nav active="courses" />
      {teach && <CourseTutor plan={teach} lessonKey={l.key} lang={lang} />}
      {!l.locked && !l.tutor_ready && <TutorPending />}
      {c.job && ["waiting", "queued", "running"].includes(c.job.status) && <BuildPill slug={l.course_slug} week={l.week} current={l.slug} />}
      <main id="main" className={`mx-auto max-w-3xl px-5 pt-28 sm:px-6 ${teach || !l.tutor_ready ? "pb-40" : "pb-24"}`}>
        <nav aria-label="Breadcrumb" className="lv2-mono flex flex-wrap items-center gap-1.5 text-[12px] uppercase text-[var(--lv2-muted)]">
          <Link href={`/c/${l.course_slug}`} className="inline-flex items-center gap-1 hover:text-[var(--lv2-ink)]">
            <ArrowLeft aria-hidden size={13} /> {l.course_title}
          </Link>
          <span aria-hidden>·</span>
          <span>
            Week {l.week}: {l.week_title}
          </span>
        </nav>
        <article className="mt-6" lang={htmlLang(lang)}>
          <header className="mb-10 space-y-3">
            <p className="lv2-mono text-[12px] uppercase text-[var(--lv2-ember)]">
              Lesson {l.n} of {week?.lessons.length ?? "?"} · {l.minutes} min
              <LessonCompleted slug={l.course_slug} week={l.week} lessonSlug={l.slug} />
            </p>
            <h1 className="lv2-t-display-sm text-[var(--lv2-ink)]">{title}</h1>
            <p className="text-[18px] leading-relaxed text-[var(--lv2-ink-2)]">{l.summary}</p>
            {l.advice_banner && <AdviceBanner kind={l.advice_banner} />}
            {lang !== "en-IN" && !tr && !l.locked && (
              <TranslateButton
                slug={l.course_slug}
                week={l.week}
                lesson={l.slug}
                lang={lang}
                language={LANGUAGES.find((x) => x.code === lang)?.native ?? lang}
                here={`${here}?lang=${lang}`}
              />
            )}
          </header>
          {l.locked ? (
            <Locked l={l} here={here} prevHref={prev ? `/c/${l.course_slug}/${prev.week}/${prev.slug}` : null} />
          ) : (
            <>
              <nav aria-label="On this page" className="mb-10 flex flex-wrap gap-2">
                {sections.map((s) => (
                  <a
                    key={s.kind}
                    href={`#${sectionId(s)}`}
                    className="lv2-mono rounded-full border border-[var(--lv2-line)] px-3 py-1 text-[11px] uppercase text-[var(--lv2-ink-2)] hover:border-[var(--lv2-ink)]"
                  >
                    {s.title}
                  </a>
                ))}
              </nav>
              <div className="space-y-14">
                {sections.map((s, n) => (
                  <GeneratedSectionBlock key={s.kind} s={s} n={n + 1} art={s.kind === "mental" ? l.art_url : null} />
                ))}
              </div>
              <div className="mt-14">
                <LessonDone
                  lessonId={l.lesson_id!}
                  practiceHref={`/c/${l.course_slug}/${l.week}/practice`}
                  slug={l.course_slug}
                  week={l.week}
                  lessonSlug={l.slug}
                />
              </div>
              <p className="mt-10 text-[13px] text-[var(--lv2-muted)]">
                Written with Sarvam 105B and checked by a second model for accuracy.
                {lang !== "en-IN" && tr ? " Translated with Sarvam AI." : ""}
              </p>
            </>
          )}
        </article>
        <nav aria-label="Lessons" className="mt-14 grid gap-3 sm:grid-cols-2">
          {prev ? (
            <Link
              href={`/c/${l.course_slug}/${prev.week}/${prev.slug}`}
              className="rounded-[var(--lv2-r-md)] border border-[var(--lv2-line)] p-4 hover:border-[var(--lv2-ink)]"
            >
              <span className="lv2-mono text-[11px] uppercase text-[var(--lv2-muted)]">Previous</span>
              <span className="mt-1 block font-medium text-[var(--lv2-ink)]">{prev.title}</span>
            </Link>
          ) : (
            <span />
          )}
          {next && (
            <Link
              href={next.status === "ready" ? `/c/${l.course_slug}/${next.week}/${next.slug}` : `/c/${l.course_slug}`}
              className="rounded-[var(--lv2-r-md)] border-2 border-[var(--lv2-ink)] p-4 text-right hover:bg-[var(--lv2-card)]"
            >
              <span className="lv2-mono inline-flex items-center gap-1 text-[11px] uppercase text-[var(--lv2-muted)]">
                Next {next.status === "writing" ? "· being written" : next.status !== "ready" ? "· written when you finish this one" : ""} <ArrowRight aria-hidden size={12} />
              </span>
              <span className="mt-1 block font-medium text-[var(--lv2-ink)]">{next.title}</span>
            </Link>
          )}
        </nav>
      </main>
      <SiteFooter />
    </>
  );
}
function Locked({ l, here, prevHref }: { l: NonNullable<Awaited<ReturnType<typeof getLesson>>>; here: string; prevHref: string | null }) {
  const box = "rounded-[var(--lv2-r-lg)] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] p-6 shadow-[var(--lv2-elev-stamp)] sm:p-8";
  // Lessons are written on demand: "writing" is a lesson in progress; any other unwritten lesson waits for the one before.
  if (l.locked === "writing" && l.status === "writing")
    return (
      <div className={box}>
        <PenLine aria-hidden className="heyy-scribble text-[var(--lv2-ember)]" />
        <p className="mt-3 text-[18px] font-semibold text-[var(--lv2-ink)]">This lesson is being written right now.</p>
        <Link href={`/c/${l.course_slug}`} className="mt-4 inline-flex font-semibold underline underline-offset-2">
          Watch the build
        </Link>
      </div>
    );
  if (l.locked === "writing")
    return (
      <div className={box}>
        <PenLine aria-hidden className="text-[var(--lv2-ember)]" />
        <p className="mt-3 text-[18px] font-semibold text-[var(--lv2-ink)]">This lesson is written when you finish the one before.</p>
        <p className="mt-2 text-[var(--lv2-ink-2)]">Mark the previous lesson done and we write this one for you. It takes a few minutes. You&rsquo;ll learn to:</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[var(--lv2-ink-2)]">
          {l.objectives.map((o) => (
            <li key={o}>{o}</li>
          ))}
        </ul>
        <Link href={prevHref ?? `/c/${l.course_slug}`} className="mt-4 inline-flex font-semibold underline underline-offset-2">
          {prevHref ? "Go to the previous lesson" : "Back to the course"}
        </Link>
      </div>
    );
  const pro = l.locked === "pro";
  return (
    <div className={box}>
      <Lock aria-hidden className="text-[var(--lv2-ember)]" />
      <p className="mt-3 text-[20px] font-semibold text-[var(--lv2-ink)]">
        {pro ? "This week is part of Pro." : "Create a free account to keep going."}
      </p>
      <p className="mt-2 text-[var(--lv2-ink-2)]">
        {pro
          ? "Pro opens every week of every course, with the tutor, Hey Coach and graded practice."
          : "A free account opens all of week 1, the tutor and Hey Coach. No card needed."}{" "}
        You&rsquo;ll learn to:
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-[var(--lv2-ink-2)]">
        {l.objectives.map((o) => (
          <li key={o}>{o}</li>
        ))}
      </ul>
      <Link
        href={pro ? "/pricing#plans" : `/signup?redirect=${encodeURIComponent(here)}`}
        className="mt-6 inline-flex h-12 items-center rounded-[14px] bg-[var(--lv2-ink)] px-5 font-semibold text-[var(--lv2-paper)] hover:bg-[var(--lv2-ember)]"
      >
        {pro ? "See plans" : "Create a free account"}
      </Link>
      <p className="mt-3 text-[14px] text-[var(--lv2-muted)]">
        {pro ? "Already have Pro? " : "Already have an account? "}
        <Link href={`/login?redirect=${encodeURIComponent(here)}`} className="underline">
          Log in
        </Link>
      </p>
    </div>
  );
}
