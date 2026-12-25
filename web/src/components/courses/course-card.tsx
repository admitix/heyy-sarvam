import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { CatalogueCourse } from "@/lib/courses/types";
import { cn } from "@/lib/utils";

/** Colour per stream, so the catalogue reads as a set of shelves. */
const TONE: Record<string, string> = {
  Technology: "var(--lv2-volt)",
  "Data & AI": "var(--lv2-volt)",
  Business: "var(--lv2-lilac)",
  Finance: "var(--lv2-lilac)",
  Design: "var(--lv2-ember)",
  "Creative Arts": "var(--lv2-ember)",
  Music: "var(--lv2-ember)",
  Science: "var(--lv2-moss)",
  Mathematics: "var(--lv2-moss)",
  "Health & Wellbeing": "var(--lv2-moss)",
};
export const toneOf = (stream: string) => TONE[stream] ?? "var(--lv2-line-strong)";


export function CourseCard({
  href,
  title,
  stream,
  domain,
  summary,
  meta,
  featured = false,
  cover,
}: {
  href: string;
  title: string;
  stream: string;
  domain: string;
  summary: string;
  meta: string;
  featured?: boolean;
  /** The course's cover image, when there is one. */
  cover?: string | null;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "heyy-card group relative flex h-full flex-col overflow-hidden rounded-[22px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-5 transition hover:-translate-y-1 hover:border-[var(--lv2-ink)] hover:shadow-[var(--lv2-elev-stamp)]",
        featured && "border-2 border-[var(--lv2-ink)]",
      )}
    >
      {cover && (
        <span className="-mx-5 -mt-5 mb-3 block overflow-hidden border-b border-[var(--lv2-line)]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={cover} alt="" loading="lazy" className="heyy-cover block w-full" />
        </span>
      )}
      {/* the folder tab */}
      <span aria-hidden className="absolute -top-px left-5 z-10 h-2 w-16 rounded-b-md" style={{ background: toneOf(stream) }} />
      <span className="lv2-mono mt-2 text-[11px] uppercase tracking-[0.1em] text-[var(--lv2-muted)]">
        {stream} · {domain}
      </span>
      <span className="mt-2 flex items-start justify-between gap-3">
        <span className="text-[19px] font-semibold leading-snug tracking-[-0.01em] text-[var(--lv2-ink)]">{title}</span>
        <ArrowUpRight aria-hidden size={18} className="mt-1 shrink-0 text-[var(--lv2-muted)] transition group-hover:rotate-45 group-hover:text-[var(--lv2-ink)]" />
      </span>
      <span className="mt-2 line-clamp-3 text-[14px] leading-relaxed text-[var(--lv2-ink-2)]">{summary}</span>
      <span className="lv2-mono mt-auto pt-4 text-[11px] uppercase text-[var(--lv2-muted)]">{meta}</span>
    </Link>
  );
}

export function catalogueMeta(c: CatalogueCourse) {
  const parts = [`${c.weeks_planned} weeks`, `${c.lessons_ready} lessons ready`, "beginner to advanced"];
  return parts.join(" · ");
}
