import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Search } from "lucide-react";
import { Nav } from "@/components/v2/nav";
import { SiteFooter } from "@/components/v2/site-footer";
import { AskBox } from "@/components/courses/ask-box";
import { CourseCard, catalogueMeta } from "@/components/courses/course-card";
import { getCatalogue } from "@/lib/courses/api";
import { STREAMS, type Stream } from "@/lib/courses/types";
import { cn } from "@/lib/utils";
import "../heyy.css";

export const metadata: Metadata = {
  title: "All courses",
  description: "Every course on heyy.coach, by stream. Each runs from beginner to advanced. If you cannot find yours, ask for it.",
  alternates: { canonical: "/courses" },
};
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ stream?: string; q?: string }> };

/** The shared catalogue: every course anyone has asked for, filterable by stream, searchable by title. */
export default async function CoursesPage({ searchParams }: Props) {
  const sp = await searchParams;
  const stream = STREAMS.includes(sp.stream as Stream) ? (sp.stream as Stream) : undefined;
  const q = (sp.q ?? "").trim().slice(0, 80) || undefined;
  const cat = await getCatalogue({ stream, q, limit: 120 });
  const counts = new Map((cat?.streams ?? []).map((s) => [s.stream, s.n]));
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const href = (s?: string) => {
    const p = new URLSearchParams();
    if (s) p.set("stream", s);
    if (q) p.set("q", q);
    const qs = p.toString();
    return `/courses${qs ? `?${qs}` : ""}`;
  };

  return (
    <>
      <Nav active="courses" />
      <main id="main" className="mx-auto max-w-6xl px-5 pb-24 pt-28 sm:px-6">
        <header className="max-w-3xl space-y-4">
          <p className="lv2-mono text-[12px] uppercase tracking-[0.12em] text-[var(--lv2-ember)]">{total} courses and counting</p>
          <h1 className="lv2-t-display-md text-[var(--lv2-ink)]">Every course, by stream</h1>
          <p className="text-[18px] text-[var(--lv2-ink-2)]">Each one was asked for by a learner. Each one runs from beginner to advanced, with graded practice every week.</p>
        </header>

        <div className="mt-8 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <nav aria-label="Streams" className="flex flex-wrap gap-2">
            <Link href={href()} aria-current={!stream ? "page" : undefined} className={cn("rounded-full border px-3.5 py-1.5 text-[13px] font-medium", !stream ? "border-[var(--lv2-ink)] bg-[var(--lv2-ink)] text-[var(--lv2-paper)]" : "border-[var(--lv2-line)] text-[var(--lv2-ink-2)] hover:border-[var(--lv2-ink)]")}>
              All
            </Link>
            {STREAMS.filter((s) => counts.has(s)).map((s) => (
              <Link key={s} href={href(s)} aria-current={stream === s ? "page" : undefined} className={cn("rounded-full border px-3.5 py-1.5 text-[13px] font-medium", stream === s ? "border-[var(--lv2-ink)] bg-[var(--lv2-ink)] text-[var(--lv2-paper)]" : "border-[var(--lv2-line)] text-[var(--lv2-ink-2)] hover:border-[var(--lv2-ink)]")}>
                {s} <span className="lv2-mono ml-1 text-[11px] opacity-60">{counts.get(s) ?? 0}</span>
              </Link>
            ))}
          </nav>
          <form action="/courses" className="flex w-full items-center gap-2 rounded-xl border border-[var(--lv2-line)] bg-[var(--lv2-card)] px-3 lg:w-72">
            {stream && <input type="hidden" name="stream" value={stream} />}
            <Search aria-hidden size={15} className="text-[var(--lv2-muted)]" />
            <label htmlFor="course-q" className="sr-only">
              Search courses
            </label>
            <input id="course-q" name="q" defaultValue={q} maxLength={80} placeholder="Search courses" className="h-10 w-full bg-transparent text-[14px] outline-none" />
          </form>
        </div>

        <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(cat?.courses ?? []).map((c) => (
            <li key={c.slug}>
              <CourseCard href={`/c/${c.slug}`} title={c.title} stream={c.stream} domain={c.domain} summary={c.summary} meta={catalogueMeta(c)} />
            </li>
          ))}
        </ul>
        {!cat && <p className="mt-6 text-[var(--lv2-muted)]">The catalogue didn&rsquo;t load. Refresh in a moment.</p>}

        <section aria-label="Ask for a course" className="mt-16 rounded-[28px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-6 sm:p-10">
          <h2 className="lv2-t-title text-[var(--lv2-ink)]">{q ? `No “${q}” course yet? Ask for it.` : "Not here yet? Ask for it."}</h2>
          <p className="mb-5 mt-2 text-[var(--lv2-ink-2)]">Lesson 1 is ready in about two minutes. The rest of week 1 follows while you read.</p>
          <Suspense>
            <AskBox size="md" id="ask-catalogue" />
          </Suspense>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
