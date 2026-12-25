"use client";
import { useId, useState, type ReactNode } from "react";
import { m, AnimatePresence } from "motion/react";
import {
  Ban,
  BookOpen,
  Brain,
  Briefcase,
  CircleHelp,
  Eye,
  FlaskConical,
  GitFork,
  GraduationCap,
  Layers,
  ListChecks,
  Network,
  RotateCcw,
  Siren,
  Target,
  Terminal,
  Zap,
} from "lucide-react";
import type { SectionKind } from "@/lib/v2/learn/section-kind";
import { cn } from "@/lib/utils";
import { spring } from "@/lib/v2/motion";
import { useReducedMotionSafe } from "@/lib/v2/use-reduced-motion";
import { CheckDraw } from "@/components/v2/motion/check-draw";
export const KIND_ICON: Record<SectionKind, typeof Zap> = {
  objectives: Target,
  prereqs: ListChecks,
  short: Zap,
  mental: Brain,
  concepts: Layers,
  worked: FlaskConical,
  field: Briefcase,
  decision: GitFork,
  myths: Ban,
  failures: Siren,
  exercise: Terminal,
  check: CircleHelp,
  teaching: GraduationCap,
  connections: Network,
  reading: BookOpen,
  other: BookOpen,
};

export function KindIcon({ kind, size = 14 }: { kind: SectionKind; size?: number }) {
  const Icon = KIND_ICON[kind];
  return <Icon size={size} aria-hidden />;
}

/** Remembers this lesson for the "pick up where you left off" card (and, on the core path, for "Back to the path"). */
export function QuizCard({ n, question, answer }: { n: number; question: ReactNode; answer: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className={cn(
        "rounded-[var(--lv2-r-md)] border p-[var(--lv2-pad-card)] transition-colors duration-300",
        open ? "border-[var(--lv2-ink-2)] bg-[var(--lv2-card)]" : "border-[var(--lv2-line)] bg-[var(--lv2-paper)]",
      )}
    >
      <div className="flex gap-3">
        <span className="lv2-t-micro flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--lv2-chip)] text-[var(--lv2-volt)]">
          {n}
        </span>
        <div className="min-w-0 flex-1 [&_.lv2-prose]:text-lv2-lead [&_.lv2-prose]:font-medium [&_.lv2-prose]:text-[var(--lv2-ink)]">
          {question}
        </div>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <m.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={spring.gentle}
            className="overflow-hidden"
          >
            <div className="ml-9 mt-3 border-l-2 border-[var(--lv2-volt)] pl-4 [&_.lv2-prose]:text-lv2-body">{answer}</div>
          </m.div>
        )}
      </AnimatePresence>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="lv2-t-micro ml-9 mt-3 inline-flex min-h-8 items-center gap-1.5 rounded-[var(--lv2-r-sm)] border border-[var(--lv2-line-strong)] px-2.5 py-1 uppercase text-[var(--lv2-ink-2)] transition-colors hover:border-[var(--lv2-ink-2)] hover:text-[var(--lv2-ink)]"
      >
        {open ? <RotateCcw size={11} /> : <Eye size={11} />}
        {open ? "Hide answer" : "Reveal answer"}
      </button>
    </div>
  );
}

/** The end-of-lesson sign-off. Ticks the lesson in every progress view; the tick draws itself as it lands (L3). */
