import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Nav } from "@/components/v2/nav";
import { SiteFooter } from "@/components/v2/site-footer";
import { PracticeRoom } from "@/components/courses/practice-room";
import { getCourse } from "@/lib/courses/api";
import "../../../../heyy.css";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string; week: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, week } = await params;
  return { title: `Practice, week ${week}`, alternates: { canonical: `/c/${slug}/${week}/practice` }, robots: { index: false } };
}

/** The end-of-week practice: drills, a lab and a real-world task, reviewed by AI. */
export default async function PracticePage({ params }: Props) {
  const { slug, week } = await params;
  const n = Number(week);
  if (!/^[a-z0-9-]{1,120}$/.test(slug) || !Number.isInteger(n) || n < 1 || n > 12) notFound();
  const c = await getCourse(slug);
  const w = c?.weeks.find((x) => x.n === n);
  if (!c || !w) notFound();
  return (
    <>
      <Nav active="courses" />
      <main id="main" className="mx-auto max-w-5xl px-5 pb-24 pt-28 sm:px-6">
        <Link href={`/c/${slug}`} className="lv2-mono inline-flex items-center gap-1.5 text-[12px] uppercase text-[var(--lv2-muted)] hover:text-[var(--lv2-ink)]">
          <ArrowLeft aria-hidden size={13} /> {c.title}
        </Link>
        <header className="mb-8 mt-5">
          <p className="lv2-mono text-[12px] uppercase tracking-[0.12em] text-[var(--lv2-ember)]">Week {n} practice</p>
          <h1 className="lv2-t-display-sm text-[var(--lv2-ink)]">{w.title}</h1>
          <p className="mt-2 max-w-2xl text-[17px] text-[var(--lv2-ink-2)]">Answer the drills, do the lab and solve the real-world task. Each one moves your week forward. At 80%, we write the next week.</p>
        </header>
        <PracticeRoom slug={slug} week={n} />
      </main>
      <SiteFooter />
    </>
  );
}
