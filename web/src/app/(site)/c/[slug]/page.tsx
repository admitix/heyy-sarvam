import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Users } from "lucide-react";
import { Nav } from "@/components/v2/nav";
import { SiteFooter } from "@/components/v2/site-footer";
import { CourseOutline } from "@/components/courses/course-outline";
import { AdviceBanner } from "@/components/courses/lesson-view";
import { getCourse } from "@/lib/courses/api";
import { requestLang } from "@/lib/lang-server";
import "../../heyy.css";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ new?: string; lang?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const c = /^[a-z0-9-]{1,120}$/.test(slug) ? await getCourse(slug) : null;
  if (!c) return { title: "Course not found" };
  return {
    title: `${c.title}: a complete course, beginner to advanced`,
    description: c.summary,
    alternates: { canonical: `/c/${c.slug}` },
    ...(c.cover_url ? { openGraph: { images: [{ url: c.cover_url, width: 1376, height: 768 }] } } : {}),
  };
}

/** One generated course: what it covers, its weeks, and (while it is being written) the live build. */
export default async function CoursePage({ params, searchParams }: Props) {
  const { slug } = await params;
  if (!/^[a-z0-9-]{1,120}$/.test(slug)) notFound();
  const c = await getCourse(slug);
  if (!c) notFound();
  const { new: fresh, lang: langQuery } = await searchParams;
  const lang = await requestLang(langQuery);

  return (
    <>
      <Nav active="courses" />
      <main id="main" className="mx-auto max-w-5xl px-5 pb-24 pt-28 sm:px-6">
        <Link href="/courses" className="lv2-mono inline-flex items-center gap-1.5 text-[12px] uppercase text-[var(--lv2-muted)] hover:text-[var(--lv2-ink)]">
          <ArrowLeft aria-hidden size={13} /> All courses
        </Link>
        {c.cover_url && (
          <figure className="heyy-rise mt-5 overflow-hidden rounded-[var(--lv2-r-lg)] border border-[var(--lv2-line)] bg-[var(--lv2-card)]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={c.cover_url} alt="" width={1376} height={768} className="block h-[200px] w-full object-cover sm:h-[300px]" />
          </figure>
        )}
        <header className="mt-5 space-y-4">
          <p className="lv2-mono text-[12px] uppercase tracking-[0.12em] text-[var(--lv2-ember)]">
            {c.stream} · {c.domain}
          </p>
          <h1 className="lv2-t-display-md max-w-3xl text-[var(--lv2-ink)]">{c.title}</h1>
          <p className="max-w-2xl text-[18px] leading-relaxed text-[var(--lv2-ink-2)]">{c.summary}</p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[14px] text-[var(--lv2-muted)]">
            <span>Beginner to advanced</span>
            {c.weeks_planned > 0 && <span>{c.weeks_planned} weeks</span>}
            {c.learners > 1 && (
              <span className="inline-flex items-center gap-1.5">
                <Users aria-hidden size={14} /> {c.learners} learners asked for this
              </span>
            )}
          </div>
        </header>
        {c.advice_banner && (
          <div className="mt-6">
            <AdviceBanner kind={c.advice_banner} />
          </div>
        )}

        <div className="mt-10">
          {c.status === "failed" && !c.job ? (
            <p className="rounded-[var(--lv2-r-lg)] border border-[var(--lv2-ember)] p-5 text-[var(--lv2-ink-2)]">We couldn&rsquo;t finish this course. Ask for it again from the home page and we&rsquo;ll retry.</p>
          ) : (
            <CourseOutline initial={c} fresh={fresh === "1"} lang={lang} />
          )}
        </div>
        {c.outcomes?.length > 0 && (
          <section aria-label="What you'll be able to do" className="mt-10 rounded-[var(--lv2-r-lg)] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-[var(--lv2-pad-card)]">
            <p className="lv2-t-micro mb-3 uppercase text-[var(--lv2-muted)]">By the end you&rsquo;ll be able to</p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {c.outcomes.map((o) => (
                <li key={o} className="flex gap-2 text-[15px] text-[var(--lv2-ink-2)]">
                  <span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--lv2-ember)]" />
                  {o}
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
      <SiteFooter />
    </>
  );
}
