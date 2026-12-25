import { AlertTriangle } from "lucide-react";
import { Markdown } from "@/components/v2/learn/markdown";
import { KindIcon, QuizCard } from "./lesson-parts";
import type { SectionKind } from "@/lib/v2/learn/section-kind";
import type { CourseDetail, GeneratedSection } from "@/lib/courses/types";

/**
 * A generated lesson's sections, drawn with the site's lesson building blocks (Markdown, QuizCard, the section icons). Sections arrive as JSON from the courses API: no parsing here.
 */
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export function sectionId(s: GeneratedSection) {
  return slug(s.title) || s.kind;
}

function Head({ s, n }: { s: GeneratedSection; n: number }) {
  return (
    <div className="mb-4 flex items-center gap-3">
      <span className="lv2-mono grid h-8 w-8 place-items-center rounded-lg bg-[var(--lv2-chip)] text-[var(--lv2-volt)]">
        <KindIcon kind={s.kind as SectionKind} size={14} />
      </span>
      <h2 className="lv2-t-title text-[var(--lv2-ink)]">
        <span className="lv2-mono mr-2 text-[13px] text-[var(--lv2-muted)]">{String(n).padStart(2, "0")}</span>
        {s.title}
      </h2>
    </div>
  );
}

export function GeneratedSectionBlock({ s, n, art }: { s: GeneratedSection; n: number; art?: string | null }) {
  const id = sectionId(s);
  const wrap = (body: React.ReactNode) => (
    <section id={id} aria-label={s.title} className="lv2-section scroll-mt-28">
      {body}
    </section>
  );
  switch (s.kind) {
    case "short":
      return wrap(
        <div className="relative overflow-hidden rounded-[var(--lv2-r-lg)] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] p-[var(--lv2-pad-card)] shadow-[var(--lv2-elev-stamp)]">
          <p className="lv2-t-micro mb-3 inline-flex items-center gap-1.5 rounded-md bg-[var(--lv2-chip)] px-2 py-1 uppercase text-[var(--lv2-volt)]">
            <KindIcon kind="short" size={11} /> {s.title}
          </p>
          <Markdown md={s.md} className="lv2-takeaways max-w-none" />
        </div>,
      );
    case "field":
      return wrap(
        <>
          <Head s={s} n={n} />
          <div className="relative rounded-[var(--lv2-r-lg)] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-[var(--lv2-pad-card)]">
            <span className="lv2-sticker lv2-t-micro absolute -top-3 right-5 rotate-[3deg] rounded-lg bg-[var(--lv2-lilac)] px-2.5 py-1 uppercase text-[var(--lv2-on-pop)]">Field note</span>
            <Markdown md={s.md} />
          </div>
        </>,
      );
    case "myths":
      return wrap(
        <>
          <Head s={s} n={n} />
          {s.md && <Markdown md={s.md} />}
          <div className="grid gap-3 md:grid-cols-2">
            {s.myths.map((m) => (
              <div key={m.myth} className="rounded-[var(--lv2-r-md)] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-[var(--lv2-pad-card)]">
                <p className="lv2-t-micro mb-1 uppercase text-[var(--lv2-ember)]">Myth</p>
                <p className="font-medium text-[var(--lv2-ink)]">{m.myth}</p>
                <p className="lv2-t-micro mb-1 mt-3 uppercase text-[var(--lv2-moss)]">Reality</p>
                <Markdown md={m.reality} className="text-lv2-body" />
              </div>
            ))}
          </div>
        </>,
      );
    case "exercise":
      return wrap(
        <>
          <Head s={s} n={n} />
          <div className="rounded-[var(--lv2-r-lg)] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-paper)] p-[var(--lv2-pad-card)]">
            <p className="lv2-t-micro mb-3 uppercase text-[var(--lv2-ember)]">Hands-on · do this now</p>
            <Markdown md={s.md} />
          </div>
        </>,
      );
    case "check":
      return wrap(
        <>
          <Head s={s} n={n} />
          {s.md && <Markdown md={s.md} />}
          <div className="space-y-3">
            {s.quiz.map((q, i) => (
              <QuizCard key={q.q} n={i + 1} question={<Markdown md={q.q} />} answer={<Markdown md={q.a} />} />
            ))}
          </div>
        </>,
      );
    case "mental":
      return wrap(
        <>
          <Head s={s} n={n} />
          {art && (
            <figure className="heyy-art mb-6 overflow-hidden rounded-[var(--lv2-r-lg)] border border-[var(--lv2-line)] bg-[var(--lv2-card)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={art} alt={`An illustration of the idea in “${s.title}”.`} loading="lazy" className="block aspect-[4/3] w-full object-cover" />
            </figure>
          )}
          <Markdown md={s.md} />
        </>,
      );
    default:
      return wrap(
        <>
          <Head s={s} n={n} />
          <Markdown md={s.md} />
        </>,
      );
  }
}

const ADVICE: Record<NonNullable<CourseDetail["advice_banner"]>, string> = {
  medical: "This course is for learning, not medical advice. For anything about your own health, talk to a qualified doctor.",
  legal: "This course is for learning, not legal advice. For your own situation, talk to a qualified lawyer.",
  financial: "This course is for learning, not financial advice. For your own money decisions, talk to a qualified adviser.",
};

export function AdviceBanner({ kind }: { kind: NonNullable<CourseDetail["advice_banner"]> }) {
  return (
    <p role="note" className="flex items-start gap-2 rounded-[var(--lv2-r-md)] border border-[var(--lv2-line-strong)] bg-[var(--lv2-paper)] px-4 py-3 text-[14px] text-[var(--lv2-ink-2)]">
      <AlertTriangle aria-hidden size={16} className="mt-0.5 shrink-0 text-[var(--lv2-ember)]" />
      {ADVICE[kind]}
    </p>
  );
}
