"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { AnimatePresence, m } from "motion/react";
import { ArrowLeft, ArrowRight, CalendarClock, Check, ChevronRight, Clock, CornerDownLeft, Flag, HeartHandshake, House, Loader2, PenLine, Play, Presentation, RotateCcw, Scissors, Smile, Sparkles, Volume2, VolumeX, X } from "lucide-react";
import { useCoachUser } from "@/lib/session";
import { LANGUAGES } from "@/lib/lang";
import type { CheckQuestion, CheckResult, CutPreview, GoalAnswers, GoalProfile, Journey, Plan } from "@/lib/courses/types";
import { cn } from "@/lib/utils";
import { Orb } from "@/components/v2/learn/tutor/orb";
import { STYLES, TUTOR_STYLE_KEY, readTutorStyle, saveTutorPref, type TutorStyle } from "@/lib/v2/learn/tutor-voice";
import { GoalApiError, journeyCall } from "./journey";

/* ── The questions ──────────────────────────────────────────────────── */

const LEVELS: { v: GoalProfile["level"]; label: string; hint: string }[] = [
  { v: 0, label: "New to it", hint: "Start from zero" },
  { v: 1, label: "Heard of it", hint: "I know the words" },
  { v: 2, label: "Used it a bit", hint: "I've tried it" },
  { v: 3, label: "Confident", hint: "I want the hard parts" },
];
const MINUTES: { v: GoalProfile["minutesPerDay"]; label: string }[] = [
  { v: 5, label: "Casual" },
  { v: 10, label: "Regular" },
  { v: 15, label: "Serious" },
  { v: 20, label: "Intense" },
];
const SLOTS: { v: GoalProfile["slot"]; label: string }[] = [
  { v: "morning", label: "Morning" },
  { v: "afternoon", label: "Afternoon" },
  { v: "evening", label: "Evening" },
  { v: "night", label: "Night" },
];
const MAX_TEXT = 140;
const QUESTIONS = 6;

type Draft = { do: string; by: string; why: string; know: GoalProfile["level"] | null; minutes: GoalProfile["minutesPerDay"] | null; slot: GoalProfile["slot"] | null; context: string };
const EMPTY: Draft = { do: "", by: "", why: "", know: null, minutes: null, slot: null, context: "" };

type Step =
  | { k: "age" }
  | { k: "minor" }
  | { k: "q"; i: number }
  | { k: "busy"; label: string }
  | { k: "heard"; profile: GoalProfile }
  | { k: "style"; profile: GoalProfile }
  | { k: "check"; i: number }
  | { k: "scored"; result: CheckResult }
  | { k: "plan" }
  | { k: "error"; message: string; retry: () => void; skip?: { label: string; go: () => void } };

const stepKey = (s: Step) => (s.k === "q" || s.k === "check" ? `${s.k}-${s.i}` : s.k === "busy" ? `busy-${s.label}` : s.k);

const errorText = (e: unknown) =>
  e instanceof GoalApiError
    ? e.status === 429
      ? e.message || "Too many tries in a row. Wait a minute, then try again."
      : e.status === 401 || e.status === 403
        ? "Your session ended. Reload the page, then try again."
        : e.message || "That didn't work. Try again."
    : "We couldn't reach heyy.coach. Check your connection, then try again.";

/**
 * The goal sheet: age check, six interview questions, "Here's what I heard", a five-question check and the plan. It
 * covers the whole screen, keeps focus inside, and moves focus to each new step's first control.
 *
 * AI calls: one to structure the answers (POST goal/heard) and one to write the plan (POST goal/plan). The check's
 * questions are shared by everyone on the course, and the server scores them.
 */
export function GoalFlow({
  slug,
  courseTitle,
  lang,
  journey,
  firstHref,
  onJourney,
  onClose,
}: {
  slug: string;
  courseTitle: string;
  lang: string;
  journey: Journey;
  firstHref: string | null;
  onJourney: (j: Journey) => void;
  onClose: () => void;
}) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  // Changing a goal starts from the saved answers.
  const [draft, setDraft] = useState<Draft>(() => {
    const p = journey.profile;
    return p ? { do: p.outcome, by: p.deadlineText, why: p.why, know: p.level, minutes: p.minutesPerDay, slot: p.slot, context: p.context } : EMPTY;
  });
  const [questions, setQuestions] = useState<CheckQuestion[]>([]);
  const [picks, setPicks] = useState<Record<string, number>>({});
  const [j, setJ] = useState<Journey>(journey);
  // Resume where the learner left off: a saved profile goes straight to the check, a scored check to the plan.
  const [step, setStep] = useState<Step>(() => (journey.plan ? { k: "age" } : journey.check ? { k: "busy", label: "plan" } : journey.profile ? { k: "busy", label: "check" } : { k: "age" }));
  const sheet = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const voice = useQuestionVoice();

  useEffect(() => {
    opener.current = document.activeElement;
    setHost(document.querySelector<HTMLElement>(".lv2") ?? document.body);
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = prev;
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, []);

  const update = useCallback(
    (next: Journey) => {
      setJ(next);
      onJourney(next);
    },
    [onJourney],
  );

  /* Each server step. Every one can fail and be retried from its error screen. */
  const loadCheck = useCallback(async () => {
    setStep({ k: "busy", label: "check" });
    try {
      const r = await journeyCall<{ questions: CheckQuestion[] }>(slug, `/goal/check?lang=${encodeURIComponent(lang)}`);
      // No lessons planned in week 1 yet: no quiz, straight to the plan.
      if (!r.questions?.length) return void writePlan();
      setQuestions(r.questions.slice(0, 5));
      setPicks({});
      setStep({ k: "check", i: 0 });
    } catch (e) {
      setStep({ k: "error", message: errorText(e), retry: () => void loadCheck(), skip: { label: "Skip the quiz", go: () => void writePlan() } });
    }
    // writePlan is declared below; both only change with `slug` and `lang`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, lang]);

  const writePlan = useCallback(async () => {
    setStep({ k: "busy", label: "plan" });
    try {
      const r = await journeyCall<{ journey: Journey }>(slug, "/goal/plan", { method: "POST" });
      update(r.journey);
      setStep({ k: "plan" });
    } catch (e) {
      setStep({ k: "error", message: errorText(e), retry: () => void writePlan() });
    }
  }, [slug, update]);

  const hear = useCallback(
    async (d: Draft) => {
      setStep({ k: "busy", label: "heard" });
      const answers: GoalAnswers = {
        do: d.do.trim(),
        by: d.by.trim(),
        why: d.why.trim(),
        know: d.know ?? 0,
        minutes: d.minutes ?? 10,
        slot: d.slot ?? "evening",
        context: d.context.trim(),
      };
      try {
        const r = await journeyCall<{ profile: GoalProfile }>(slug, "/goal/heard", { method: "POST", body: { adult: true, answers, lang } });
        setStep({ k: "heard", profile: r.profile });
      } catch (e) {
        setStep({ k: "error", message: errorText(e), retry: () => void hear(d) });
      }
    },
    [slug, lang],
  );

  const save = useCallback(
    async (profile: GoalProfile) => {
      setStep({ k: "busy", label: "save" });
      try {
        const r = await journeyCall<{ journey: Journey }>(slug, "/goal", { method: "PUT", body: { profile } });
        update(r.journey);
        await loadCheck();
      } catch (e) {
        setStep({ k: "error", message: errorText(e), retry: () => void save(profile) });
      }
    },
    [slug, update, loadCheck],
  );

  const score = useCallback(
    async (p: Record<string, number>) => {
      setStep({ k: "busy", label: "score" });
      try {
        const r = await journeyCall<{ journey: Journey }>(slug, "/goal/check", {
          method: "POST",
          body: { answers: Object.entries(p).map(([id, choice]) => ({ id, choice })) },
        });
        update(r.journey);
        setStep(r.journey.check ? { k: "scored", result: r.journey.check } : { k: "busy", label: "plan" });
        if (!r.journey.check) void writePlan();
      } catch (e) {
        setStep({ k: "error", message: errorText(e), retry: () => void score(p) });
      }
    },
    [slug, update, writePlan],
  );

  /** A new study time: saving a changed profile clears the plan on the server, so the plan is written again. */
  const replan = useCallback(
    async (profile: GoalProfile) => {
      const put = await journeyCall<{ journey: Journey }>(slug, "/goal", { method: "PUT", body: { profile } });
      const r = put.journey.plan ? put : await journeyCall<{ journey: Journey }>(slug, "/goal/plan", { method: "POST" });
      update(r.journey);
    },
    [slug, update],
  );

  // A resumed sheet starts its server step once.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    if (journey.plan) return;
    if (journey.check) void writePlan();
    else if (journey.profile) void loadCheck();
  }, [journey, writePlan, loadCheck]);

  // Escape closes; Tab stays inside the sheet.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab" || !sheet.current) return;
      const els = [...sheet.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),textarea,select,[tabindex]:not([tabindex="-1"])')].filter(
        (el) => el.offsetParent !== null,
      );
      if (!els.length) return;
      const first = els[0];
      const last = els[els.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const qNext = (i: number) => (i + 1 < QUESTIONS ? setStep({ k: "q", i: i + 1 }) : void hear(draft));

  const dots = step.k === "q" ? step.i : step.k === "age" || step.k === "minor" ? -1 : QUESTIONS;
  const announce =
    step.k === "q"
      ? `Question ${step.i + 1} of ${QUESTIONS}`
      : step.k === "check"
        ? `Quiz question ${step.i + 1} of ${questions.length}`
        : step.k === "busy"
          ? "Working"
          : step.k === "heard"
            ? "Here's what I heard"
            : step.k === "style"
              ? "Tutor style"
            : step.k === "scored"
              ? "Quiz result"
              : step.k === "plan"
                ? "Your plan"
                : step.k === "error"
                  ? "Something went wrong"
                  : "Age check";

  if (!host) return null;
  return createPortal(
    <m.div
      ref={sheet}
      role="dialog"
      aria-modal="true"
      aria-labelledby="goal-step-title"
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      className="fixed inset-0 z-[95] flex flex-col overflow-y-auto overscroll-contain bg-[var(--lv2-paper)] text-[var(--lv2-ink)]"
    >
      <div aria-hidden className="heyy-dots-bg pointer-events-none fixed inset-0 opacity-70" />
      <header className="relative z-10 flex items-center gap-4 px-5 pt-4 sm:px-8 sm:pt-6">
        <p className="lv2-mono min-w-0 flex-1 truncate text-[11px] uppercase tracking-[0.14em] text-[var(--lv2-muted)]">
          Your goal · <span className="text-[var(--lv2-ink-2)]">{courseTitle}</span>
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--lv2-line-strong)] bg-[var(--lv2-card)] text-[var(--lv2-ink)] hover:border-[var(--lv2-ink)]"
        >
          <X aria-hidden size={18} />
        </button>
      </header>
      {dots >= 0 && dots < QUESTIONS && (
        <ol aria-hidden className="relative z-10 mx-auto mt-4 flex w-full max-w-2xl gap-1.5 px-5 sm:px-8">
          {Array.from({ length: QUESTIONS }, (_, i) => (
            <li key={i} className={cn("h-2 flex-1 rounded-full transition-colors duration-300", i < dots ? "bg-[var(--lv2-ink)]" : i === dots ? "bg-[var(--lv2-ember)]" : "bg-[var(--lv2-line)]")} />
          ))}
        </ol>
      )}
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>
      <div className={cn("relative z-10 mx-auto flex w-full flex-1 flex-col px-5 pb-10 pt-8 sm:px-8 sm:pt-12", step.k === "plan" ? "max-w-5xl" : "max-w-2xl")}>
        <AnimatePresence mode="wait" initial={false}>
          <m.div
            key={stepKey(step)}
            initial={{ opacity: 0, x: 28 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -28 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="flex flex-1 flex-col"
          >
            {step.k === "age" && (
              <Frame
                kicker="Before we start"
                title="Are you 18 or older?"
                help="We ask everyone. The answer decides what we may store."
                foot={<SkipLink href={firstHref} onClose={onClose} />}
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <Choice big onClick={() => setStep({ k: "q", i: 0 })} label="Yes, I'm 18 or older" autoFocus />
                  <Choice big onClick={() => setStep({ k: "minor" })} label="No, I'm under 18" />
                </div>
                <p className="mt-6 inline-flex items-center gap-2 text-[14px] text-[var(--lv2-muted)]">
                  <Clock aria-hidden size={15} /> Six questions, about 90 seconds. Then a 2-minute quiz.
                </p>
              </Frame>
            )}
            {step.k === "minor" && (
              <Frame kicker="Thanks for being honest" title="Come back with a parent." help="Under 18, a parent sets up your goal with you. We stored nothing you told us.">
                <p className="text-[16px] leading-relaxed text-[var(--lv2-ink-2)]">You can still open the free lessons. They work without a goal.</p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <button type="button" onClick={onClose} className={cn(BTN, BTN_INK)} data-autofocus>
                    Back to the course
                  </button>
                </div>
              </Frame>
            )}
            {step.k === "q" && (
              <Question
                i={step.i}
                draft={draft}
                set={set}
                courseTitle={courseTitle}
                onBack={() => setStep(step.i ? { k: "q", i: step.i - 1 } : { k: "age" })}
                onNext={() => qNext(step.i)}
                foot={<SkipLink href={firstHref} onClose={onClose} />}
              />
            )}
            {step.k === "busy" && <Busy label={step.label} />}
            {step.k === "heard" && <Heard profile={step.profile} lang={lang} onBack={() => setStep({ k: "q", i: QUESTIONS - 1 })} onConfirm={(p) => setStep({ k: "style", profile: p })} />}
            {step.k === "style" && <StyleStep onBack={() => setStep({ k: "heard", profile: step.profile })} onNext={() => void save(step.profile)} />}
            {step.k === "check" && questions[step.i] && (
              <CheckStep
                q={questions[step.i]}
                next={questions[step.i + 1]?.audio?.src ?? null}
                voice={voice}
                i={step.i}
                n={questions.length}
                picked={picks[questions[step.i].id]}
                onPick={(choice) => {
                  const p = { ...picks, [questions[step.i].id]: choice };
                  setPicks(p);
                  // A short beat so the learner sees their tap land, then the next question.
                  window.setTimeout(() => (step.i + 1 < questions.length ? setStep({ k: "check", i: step.i + 1 }) : void score(p)), 320);
                }}
                onBack={step.i ? () => setStep({ k: "check", i: step.i - 1 }) : undefined}
                onSkip={() => void writePlan()}
              />
            )}
            {step.k === "scored" && <Scored result={step.result} j={j} onNext={() => void writePlan()} />}
            {step.k === "plan" && j.plan && <PlanReveal j={j} plan={j.plan} slug={slug} onClose={onClose} onWhen={replan} onJourney={update} />}
            {step.k === "plan" && !j.plan && <Busy label="plan" />}
            {step.k === "error" && (
              <Frame kicker="Hmm" title="That didn't work." help={step.message}>
                <div className="flex flex-wrap gap-3">
                  <button type="button" onClick={step.retry} className={cn(BTN, BTN_INK)} data-autofocus>
                    Try again
                  </button>
                  {step.skip && (
                    <button type="button" onClick={step.skip.go} className={cn(BTN, BTN_GHOST)}>
                      {step.skip.label}
                    </button>
                  )}
                  <button type="button" onClick={onClose} className={cn(BTN, BTN_GHOST)}>
                    Close
                  </button>
                </div>
              </Frame>
            )}
          </m.div>
        </AnimatePresence>
      </div>
    </m.div>,
    host,
  );
}

/* ── Building blocks ────────────────────────────────────────────────── */

const BTN =
  "inline-flex h-12 items-center justify-center gap-2 rounded-[14px] px-5 text-[16px] font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--lv2-ink)] disabled:cursor-not-allowed disabled:opacity-40";
const BTN_INK = "bg-[var(--lv2-ink)] text-[var(--lv2-paper)] hover:bg-[var(--lv2-ember)] hover:text-white";
const BTN_GHOST = "border border-[var(--lv2-line-strong)] bg-[var(--lv2-card)] text-[var(--lv2-ink)] hover:border-[var(--lv2-ink)]";
const INPUT =
  "w-full rounded-[18px] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] px-5 py-4 text-[19px] text-[var(--lv2-ink)] shadow-[0_4px_0_var(--lv2-ink)] placeholder:text-[var(--lv2-muted)] focus:outline-none focus-visible:ring-4 focus-visible:ring-[rgb(var(--lv2-volt-rgb)/0.6)]";

/** One step's layout: kicker, big title, help line, body, and an optional foot. Focuses its first control on mount. */
function Frame({ kicker, title, help, aside, children, foot }: { kicker: string; title: string; help?: string; aside?: string; children: ReactNode; foot?: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el =
      root.current?.querySelector<HTMLElement>("[data-autofocus]") ??
      root.current?.querySelector<HTMLElement>("input,textarea") ??
      root.current?.querySelector<HTMLElement>("h2");
    el?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={root} className="flex flex-1 flex-col">
      <p className="lv2-mono text-[12px] uppercase tracking-[0.14em] text-[var(--lv2-ember)]">{kicker}</p>
      <h2 id="goal-step-title" tabIndex={-1} className="heyy-display mt-3 text-[clamp(2.5rem,9vw,4.6rem)] leading-[1.02] text-[var(--lv2-ink)] focus:outline-none">
        {title}
      </h2>
      {help && <p className="mt-4 max-w-xl text-[17px] leading-relaxed text-[var(--lv2-ink-2)]">{help}</p>}
      {aside && <p className="mt-1 text-[14px] italic text-[var(--lv2-muted)]">{aside}</p>}
      <div className="mt-8">{children}</div>
      {foot && <div className="mt-auto pt-10">{foot}</div>}
    </div>
  );
}

function SkipLink({ href, onClose }: { href: string | null; onClose: () => void }) {
  return href ? (
    <Link href={href} onClick={onClose} className="text-[14px] text-[var(--lv2-muted)] underline underline-offset-4 hover:text-[var(--lv2-ink)]">
      Skip, just start lesson 1
    </Link>
  ) : (
    <button type="button" onClick={onClose} className="text-[14px] text-[var(--lv2-muted)] underline underline-offset-4 hover:text-[var(--lv2-ink)]">
      Skip for now
    </button>
  );
}

function Choice({ label, hint, on, onClick, big, autoFocus }: { label: string; hint?: string; on?: boolean; onClick: () => void; big?: boolean; autoFocus?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      data-autofocus={autoFocus ? "" : undefined}
      className={cn(
        "rounded-[18px] border-2 border-[var(--lv2-ink)] px-4 text-left font-semibold transition active:translate-y-[3px] active:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--lv2-ink)]",
        big ? "py-5 text-[18px]" : "py-3.5 text-[16px]",
        on ? "bg-[var(--lv2-volt)] text-[#0a0a08] shadow-[0_4px_0_var(--lv2-ink)]" : "bg-[var(--lv2-card)] text-[var(--lv2-ink)] shadow-[0_4px_0_var(--lv2-ink)] hover:bg-[var(--lv2-paper-2)]",
      )}
    >
      <span className="flex items-center justify-between gap-2">
        {label}
        {on && <Check aria-hidden size={18} strokeWidth={3} />}
      </span>
      {hint && <span className="mt-0.5 block text-[13px] font-normal text-current opacity-70">{hint}</span>}
    </button>
  );
}

/** Quick fills under a text question: a tap writes the phrase into the box. */
function Fills({ items, onPick }: { items: string[]; onPick: (v: string) => void }) {
  return (
    <div className="mt-4 flex flex-wrap gap-2">
      {items.map((t) => (
        <button
          key={t}
          type="button"
          onClick={() => onPick(t)}
          className="rounded-full border border-[var(--lv2-line-strong)] bg-[var(--lv2-card)] px-3.5 py-2 text-[14px] text-[var(--lv2-ink-2)] hover:border-[var(--lv2-ink)] hover:text-[var(--lv2-ink)]"
        >
          {t}
        </button>
      ))}
    </div>
  );
}

function Nav({ onBack, next, canNext, nextLabel = "Next" }: { onBack?: () => void; next: () => void; canNext: boolean; nextLabel?: string }) {
  return (
    <div className="mt-8 flex items-center gap-3">
      {onBack && (
        <button type="button" onClick={onBack} className={cn(BTN, BTN_GHOST, "px-4")} aria-label="Back">
          <ArrowLeft aria-hidden size={17} />
        </button>
      )}
      <button type="button" onClick={next} disabled={!canNext} className={cn(BTN, BTN_INK, "flex-1 sm:flex-none sm:px-8")}>
        {nextLabel} <ArrowRight aria-hidden size={17} />
      </button>
      <span className="lv2-mono hidden items-center gap-1 text-[11px] uppercase text-[var(--lv2-muted)] sm:inline-flex">
        or press Enter <CornerDownLeft aria-hidden size={12} />
      </span>
    </div>
  );
}

/* ── "How should your tutor talk?" ──────────────────────────────────── */

const S_EASE = [0.2, 0.8, 0.2, 1] as const;
const S_POP = { type: "spring", stiffness: 520, damping: 22, mass: 0.7 } as const;
const STYLE_META: Record<TutorStyle | "parent", { name: string; line: string; sample: string; tile: string; Icon: typeof Smile }> = {
  teacher: { name: "Teacher", line: "Clear, calm, one step at a time.", sample: "Pehle definition samjhte hain, phir ek example.", tile: "bg-[var(--lv2-peach)]", Icon: Presentation },
  didi: { name: "Didi", line: "Warm elder sister. Everyday examples.", sample: "Dekha? Tumhe aata tha. Ab ghar ka ek example lete hain.", tile: "bg-[var(--lv2-lilac)]", Icon: HeartHandshake },
  dost: { name: "Dost", line: "Casual friend. Keeps you going.", sample: "Scene simple hai. Apne words mein ek baar bol de?", tile: "bg-[var(--lv2-volt)]", Icon: Smile },
  parent: { name: "Papa / Mummy", line: "Patient, proud, a little strict.", sample: "", tile: "bg-[var(--lv2-paper-2)]", Icon: House },
};

/** One style as a radio. Selected: volt, lifted, the tile tilts and a check badge pops in. The parent card is disabled. */
function StyleCard({
  style,
  checked,
  disabled,
  onSelect,
  tabIndex,
  cardRef,
}: {
  style: TutorStyle | "parent";
  checked: boolean;
  disabled?: boolean;
  onSelect?: () => void;
  tabIndex?: number;
  cardRef?: (el: HTMLButtonElement | null) => void;
}) {
  const s = STYLE_META[style];
  const Icon = s.Icon;
  return (
    <m.button
      ref={cardRef}
      type="button"
      role="radio"
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      aria-label={disabled ? `${s.name}, coming soon, unavailable` : `${s.name}. ${s.line} ${s.sample}`}
      tabIndex={disabled ? -1 : tabIndex}
      data-autofocus={checked ? "" : undefined}
      onClick={disabled ? undefined : onSelect}
      animate={disabled ? undefined : { y: checked ? -2 : 0, boxShadow: checked ? "0 6px 0 var(--lv2-ink)" : "0 4px 0 var(--lv2-ink)" }}
      whileTap={disabled ? undefined : { y: 2, boxShadow: "0 1px 0 var(--lv2-ink)" }}
      transition={{ duration: 0.2, ease: S_EASE }}
      className={cn(
        "relative flex w-full flex-col gap-3 rounded-[20px] border-2 p-4 text-left transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--lv2-ink)] sm:p-5",
        disabled
          ? "cursor-not-allowed border-dashed border-[var(--lv2-line-strong)] bg-transparent text-[var(--lv2-muted)]"
          : checked
            ? "border-[var(--lv2-ink)] bg-[var(--lv2-volt)] text-[#0a0a08]"
            : "border-[var(--lv2-ink)] bg-[var(--lv2-card)] text-[var(--lv2-ink)] hover:bg-[var(--lv2-paper-2)]",
      )}
    >
      <span className="flex items-center gap-3">
        <m.span
          aria-hidden
          animate={checked ? { rotate: [0, -6, 0] } : { rotate: 0 }}
          transition={S_POP}
          className={cn(
            "grid size-12 shrink-0 place-items-center rounded-[14px] border-2 border-[var(--lv2-ink)] text-[#0a0a08]",
            s.tile,
            disabled && "border-[var(--lv2-line-strong)] text-[var(--lv2-muted)]",
          )}
        >
          <Icon size={22} strokeWidth={2.2} />
        </m.span>
        <span className="min-w-0 flex-1">
          <span className="block text-[18px] font-semibold leading-tight">{s.name}</span>
          <span className={cn("block text-[13.5px] leading-snug", checked ? "text-[#0a0a08]/75" : "text-[var(--lv2-muted)]")}>{s.line}</span>
        </span>
        {disabled && <span className="lv2-mono shrink-0 rounded-md bg-[var(--lv2-lilac)] px-1.5 py-0.5 text-[10px] uppercase text-[#0a0a08]">Coming soon</span>}
        <AnimatePresence>
          {checked && (
            <m.span
              key="tick"
              aria-hidden
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.6, opacity: 0, transition: { duration: 0.12 } }}
              transition={S_POP}
              className="grid size-7 shrink-0 place-items-center rounded-full bg-[#0a0a08] text-[#d6ff2e]"
            >
              <Check size={15} strokeWidth={3} />
            </m.span>
          )}
        </AnimatePresence>
      </span>
      {s.sample ? (
        <span className={cn("lv2-serif block text-[19px] leading-snug", checked ? "text-[#0a0a08]" : "text-[var(--lv2-ink-2)]")}>&ldquo;{s.sample}&rdquo;</span>
      ) : (
        <span className="block text-[14px]">We are still writing this one.</span>
      )}
    </m.button>
  );
}

/** The goal-flow step after "Here's what I heard". Saved in this browser only (heyy-tutor-style), not in the goal. */
function StyleStep({ onBack, onNext }: { onBack: () => void; onNext: () => void }) {
  const [pick, setPick] = useState<TutorStyle>(() => readTutorStyle());
  const cards = useRef(new Map<TutorStyle, HTMLButtonElement>());
  const next = () => {
    saveTutorPref(TUTOR_STYLE_KEY, pick);
    onNext();
  };
  const onKey = (e: React.KeyboardEvent) => {
    const order = STYLES;
    const i = order.indexOf(pick);
    let n = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") n = (i + 1) % order.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") n = (i - 1 + order.length) % order.length;
    else if (e.key === "Enter") {
      e.preventDefault();
      return next();
    }
    if (n < 0) return;
    e.preventDefault();
    setPick(order[n]);
    cards.current.get(order[n])?.focus();
  };
  return (
    <Frame
      kicker="One more thing"
      title="How should your tutor talk?"
      help="This changes how the tutor replies to you. The lesson voice stays the same."
      aside="Change it any time from the lesson menu."
      foot={<Nav onBack={onBack} next={next} canNext />}
    >
      <div role="radiogroup" aria-label="Tutor style" onKeyDown={onKey} className="grid gap-3 sm:grid-cols-2">
        {STYLES.map((st) => (
          <StyleCard
            key={st}
            style={st}
            checked={pick === st}
            tabIndex={pick === st ? 0 : -1}
            onSelect={() => setPick(st)}
            cardRef={(el) => {
              if (el) cards.current.set(st, el);
              else cards.current.delete(st);
            }}
          />
        ))}
        <StyleCard style="parent" checked={false} disabled />
      </div>
    </Frame>
  );
}

/* ── The interview ──────────────────────────────────────────────────── */

function Question({
  i,
  draft,
  set,
  courseTitle,
  onBack,
  onNext,
  foot,
}: {
  i: number;
  draft: Draft;
  set: <K extends keyof Draft>(k: K, v: Draft[K]) => void;
  courseTitle: string;
  onBack: () => void;
  onNext: () => void;
  foot: ReactNode;
}) {
  const kicker = `Question ${i + 1} of ${QUESTIONS}`;
  const submit = (ok: boolean) => (e: React.FormEvent) => {
    e.preventDefault();
    if (ok) onNext();
  };
  const text = (k: "do" | "by" | "why" | "context", o: { title: string; help: string; aside?: string; placeholder: string; fills: string[]; max?: number; label: string }) => {
    const ok = draft[k].trim().length >= 2;
    return (
      <Frame kicker={kicker} title={o.title} help={o.help} aside={o.aside} foot={foot}>
        <form onSubmit={submit(ok)}>
          <label htmlFor={`goal-${k}`} className="sr-only">
            {o.label}
          </label>
          <input
            id={`goal-${k}`}
            value={draft[k]}
            onChange={(e) => set(k, e.target.value.slice(0, o.max ?? 300))}
            maxLength={o.max ?? 300}
            placeholder={o.placeholder}
            autoComplete="off"
            enterKeyHint="next"
            className={INPUT}
          />
          <Fills items={o.fills} onPick={(v) => set(k, v)} />
          <Nav onBack={onBack} next={onNext} canNext={ok} />
        </form>
      </Frame>
    );
  };
  if (i === 0)
    return text("do", {
      title: "What do you want to be able to do?",
      help: "Not a topic. A thing you can do at the end.",
      placeholder: "Pass a technical interview",
      label: "What you want to be able to do",
      fills: [`Use ${courseTitle.toLowerCase()} at work`, "Pass an interview", "Build my first project", "Switch careers"],
    });
  if (i === 1)
    return text("by", {
      title: "By when?",
      help: "A date or an event. We plan each week back from it.",
      aside: "\"Someday\" is also a date. Just not a useful one.",
      placeholder: "By 15 March",
      label: "By when",
      fills: ["In 2 weeks", "In a month", "In 3 months", "No fixed date"],
    });
  if (i === 2)
    return text("why", {
      title: "Why does it matter to you?",
      help: "One line. We show it to you on slow days.",
      placeholder: "I want a better job",
      label: "Why it matters",
      max: MAX_TEXT,
      fills: ["For a new job", "For my current work", "For my exams", "Just curious"],
    });
  if (i === 3)
    return (
      <Frame kicker={kicker} title="How much do you know already?" help="This sets where you start." aside="Be honest. The quiz can tell." foot={foot}>
        <div className="grid gap-3 sm:grid-cols-2">
          {LEVELS.map((l, k) => (
            <Choice
              key={l.v}
              label={l.label}
              hint={l.hint}
              on={draft.know === l.v}
              autoFocus={draft.know === null ? k === 0 : draft.know === l.v}
              onClick={() => {
                set("know", l.v);
                window.setTimeout(onNext, 260);
              }}
            />
          ))}
        </div>
        <Nav onBack={onBack} next={onNext} canNext={draft.know !== null} />
      </Frame>
    );
  if (i === 4) {
    const ok = draft.minutes !== null && draft.slot !== null;
    return (
      <Frame kicker={kicker} title="How much time a day, and when?" help="Short and daily beats long and rare." foot={foot}>
        <form onSubmit={submit(ok)}>
          <fieldset>
            <legend className="lv2-mono mb-3 text-[12px] uppercase tracking-[0.12em] text-[var(--lv2-muted)]">Minutes a day</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {MINUTES.map((x, k) => (
                <Choice key={x.v} label={`${x.v} min`} hint={x.label} on={draft.minutes === x.v} autoFocus={k === 0} onClick={() => set("minutes", x.v)} />
              ))}
            </div>
          </fieldset>
          <fieldset className="mt-6">
            <legend className="lv2-mono mb-3 text-[12px] uppercase tracking-[0.12em] text-[var(--lv2-muted)]">Best time</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {SLOTS.map((x) => (
                <Choice key={x.v} label={x.label} on={draft.slot === x.v} onClick={() => set("slot", x.v)} />
              ))}
            </div>
          </fieldset>
          <Nav onBack={onBack} next={onNext} canNext={ok} />
        </form>
      </Frame>
    );
  }
  return text("context", {
    title: "Tell us about your work or interests.",
    help: "We use it for the examples in your lessons.",
    aside: "Cricket scores beat made-up widgets.",
    placeholder: "I run a small shop in Pune",
    label: "Your work or interests",
    max: MAX_TEXT,
    fills: ["I'm a student", "I work in an office", "I run a business", "I build software"],
  });
}

function Busy({ label }: { label: string }) {
  const copy: Record<string, [string, string]> = {
    heard: ["Listening back", "We turn your answers into a goal. This takes a few seconds."],
    save: ["Saving your goal", "One moment."],
    check: ["Getting your quiz", "Five questions from this course."],
    score: ["Checking your answers", "No red pen. Only a starting point."],
    plan: ["Writing your plan", "Shorter than a textbook. More useful, too."],
  };
  const [title, help] = copy[label] ?? ["One moment", ""];
  return (
    <div role="status" className="flex flex-1 flex-col items-start justify-center py-16">
      <span className="grid h-16 w-16 place-items-center rounded-full bg-[var(--lv2-volt)] text-[#0a0a08]">
        <Loader2 aria-hidden size={28} className="animate-spin motion-reduce:animate-none" />
      </span>
      <h2 id="goal-step-title" className="heyy-display mt-6 text-[clamp(2.2rem,7vw,3.6rem)]">
        {title}
        <span className="heyy-dots" aria-hidden />
      </h2>
      {help && <p className="mt-3 text-[17px] text-[var(--lv2-ink-2)]">{help}</p>}
    </div>
  );
}

/* ── "Here's what I heard" ──────────────────────────────────────────── */

function Heard({ profile, lang, onBack, onConfirm }: { profile: GoalProfile; lang: string; onBack: () => void; onConfirm: (p: GoalProfile) => void }) {
  const [p, setP] = useState<GoalProfile>(profile);
  const form = useRef<HTMLFormElement>(null);
  const put = <K extends keyof GoalProfile>(k: K, v: GoalProfile[K]) => setP((x) => ({ ...x, [k]: v }));
  const langName = LANGUAGES.find((l) => l.code === (p.language || lang))?.mix ?? "English";
  const ok = p.outcome.trim().length >= 2;
  return (
    <Frame kicker="Here's what I heard" title="Did I get it right?" help="Tap any line to fix it. Then we check what you know.">
      <form
        ref={form}
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onConfirm({ ...p, outcome: p.outcome.trim(), why: p.why.trim().slice(0, MAX_TEXT), context: p.context.trim().slice(0, MAX_TEXT), deadlineText: p.deadlineText.trim() });
        }}
      >
        <dl className="overflow-hidden rounded-[24px] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] shadow-[var(--lv2-elev-stamp)]">
          <Field label="Goal" htmlFor="heard-outcome">
            <input id="heard-outcome" value={p.outcome} maxLength={300} onChange={(e) => put("outcome", e.target.value)} className={FIELD} data-autofocus />
          </Field>
          <Field label="By" htmlFor="heard-by">
            <div className="flex flex-wrap items-center gap-2">
              <input id="heard-by" value={p.deadlineText} maxLength={300} onChange={(e) => put("deadlineText", e.target.value)} className={cn(FIELD, "min-w-0 flex-1")} />
              <label className="sr-only" htmlFor="heard-date">
                Goal date
              </label>
              <input
                id="heard-date"
                type="date"
                value={p.deadline ?? ""}
                onChange={(e) => put("deadline", e.target.value || null)}
                className="lv2-mono rounded-lg border border-[var(--lv2-line-strong)] bg-[var(--lv2-paper)] px-2 py-1 text-[13px] text-[var(--lv2-ink)]"
              />
            </div>
          </Field>
          <Field label="Why" htmlFor="heard-why">
            <input id="heard-why" value={p.why} maxLength={MAX_TEXT} onChange={(e) => put("why", e.target.value)} className={FIELD} />
          </Field>
          <Field label="You know" htmlFor="heard-level-0">
            <div role="radiogroup" aria-label="What you know already" className="flex flex-wrap gap-1.5">
              {LEVELS.map((l) => (
                <Pill key={l.v} id={`heard-level-${l.v}`} on={p.level === l.v} onClick={() => put("level", l.v)}>
                  {l.label}
                </Pill>
              ))}
            </div>
          </Field>
          <Field label="Time" htmlFor="heard-min-5">
            <div className="flex flex-col gap-1.5">
              <div role="radiogroup" aria-label="Minutes a day" className="flex flex-wrap gap-1.5">
                {MINUTES.map((x) => (
                  <Pill key={x.v} id={`heard-min-${x.v}`} on={p.minutesPerDay === x.v} onClick={() => put("minutesPerDay", x.v)}>
                    {x.v} min
                  </Pill>
                ))}
              </div>
              <div role="radiogroup" aria-label="Best time" className="flex flex-wrap gap-1.5">
                {SLOTS.map((x) => (
                  <Pill key={x.v} on={p.slot === x.v} onClick={() => put("slot", x.v)}>
                    {x.label}
                  </Pill>
                ))}
              </div>
            </div>
          </Field>
          <Field label="Examples from" htmlFor="heard-context">
            <input id="heard-context" value={p.context} maxLength={MAX_TEXT} onChange={(e) => put("context", e.target.value)} className={FIELD} />
          </Field>
          <Field label="Language">
            <p className="py-1 text-[16px] text-[var(--lv2-ink-2)]">
              {langName} <span className="text-[13px] text-[var(--lv2-muted)]">· change it with the site&rsquo;s language menu</span>
            </p>
          </Field>
        </dl>
        <Nav onBack={onBack} next={() => form.current?.requestSubmit()} canNext={ok} nextLabel="That's me" />
      </form>
    </Frame>
  );
}

const FIELD =
  "w-full rounded-lg border border-transparent bg-transparent px-2 py-1 -mx-2 text-[17px] font-medium text-[var(--lv2-ink)] hover:border-[var(--lv2-line-strong)] focus:border-[var(--lv2-ink)] focus:bg-[var(--lv2-paper)] focus:outline-none";

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-[var(--lv2-line)] px-5 py-3.5 last:border-b-0 sm:grid-cols-[130px_1fr] sm:items-center sm:gap-4">
      <dt className="lv2-mono flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] text-[var(--lv2-muted)]">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : label}
        {htmlFor && <PenLine aria-hidden size={11} className="opacity-60" />}
      </dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function Pill({ id, on, onClick, children }: { id?: string; on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      id={id}
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={cn(
        "rounded-full border px-3 py-1.5 text-[14px] font-medium transition",
        on ? "border-[var(--lv2-ink)] bg-[var(--lv2-ink)] text-[var(--lv2-paper)]" : "border-[var(--lv2-line-strong)] text-[var(--lv2-ink-2)] hover:border-[var(--lv2-ink)]",
      )}
    >
      {children}
    </button>
  );
}

/* ── The quick check ────────────────────────────────────────────────── */

function CheckStep({
  q,
  next,
  voice,
  i,
  n,
  picked,
  onPick,
  onBack,
  onSkip,
}: {
  q: CheckQuestion;
  /** The next question's clip, fetched once this one starts speaking. */
  next: string | null;
  voice: QuestionVoice;
  i: number;
  n: number;
  picked?: number;
  onPick: (c: number) => void;
  onBack?: () => void;
  onSkip: () => void;
}) {
  const src = q.audio?.src ?? null;
  const { on, state, play, stop, preload } = voice;
  // The voice asks the question when it appears; leaving the question (answer, back, skip, close) stops it.
  useEffect(() => {
    if (!on || !src) return;
    play(src);
    return stop;
  }, [src, on, play, stop]);
  useEffect(() => {
    if (on && state === "speaking") preload(next);
  }, [on, state, next, preload]);
  const pick = useCallback(
    (k: number) => {
      stop();
      onPick(k);
    },
    [stop, onPick],
  );
  // Number keys pick an option; R asks the question again.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      if ((e.key === "r" || e.key === "R") && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (on && src) {
          e.preventDefault();
          play(src);
        }
        return;
      }
      const k = Number(e.key);
      if (Number.isInteger(k) && k >= 1 && k <= q.options.length) pick(k - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [q, pick, on, src, play]);
  return (
    <div className="flex flex-1 flex-col">
      <QuickFocus />
      <div className="flex items-center justify-between gap-3">
        <p className="lv2-mono text-[12px] uppercase tracking-[0.14em] text-[var(--lv2-ember)]">
          Quick check · {i + 1} of {n}
        </p>
        <ol aria-hidden className="flex gap-1">
          {Array.from({ length: n }, (_, k) => (
            <li key={k} className={cn("h-2 w-6 rounded-full", k < i ? "bg-[var(--lv2-ink)]" : k === i ? "bg-[var(--lv2-ember)]" : "bg-[var(--lv2-line)]")} />
          ))}
        </ol>
      </div>
      {src && <VoiceBar voice={voice} src={src} />}
      <h2 id="goal-step-title" tabIndex={-1} className="mt-5 text-[clamp(1.6rem,4.6vw,2.4rem)] font-semibold leading-[1.15] tracking-[-0.02em] focus:outline-none">
        {q.q}
      </h2>
      {i === 0 && <p className="mt-2 text-[14px] italic text-[var(--lv2-muted)]">Guess if you must. A wrong answer only means we teach it.</p>}
      <div className="mt-7 grid gap-3">
        {q.options.map((o, k) => (
          <button
            key={k}
            type="button"
            onClick={() => pick(k)}
            aria-pressed={picked === k}
            className={cn(
              "flex items-start gap-3 rounded-[18px] border-2 border-[var(--lv2-ink)] px-4 py-4 text-left text-[17px] font-medium shadow-[0_4px_0_var(--lv2-ink)] transition active:translate-y-[3px] active:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--lv2-ink)]",
              picked === k ? "bg-[var(--lv2-volt)] text-[#0a0a08]" : "bg-[var(--lv2-card)] text-[var(--lv2-ink)] hover:bg-[var(--lv2-paper-2)]",
            )}
          >
            <span className="lv2-mono grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-current text-[13px]">{k + 1}</span>
            <span className="pt-0.5">{o}</span>
          </button>
        ))}
      </div>
      <div className="mt-8 flex flex-wrap items-center gap-4">
        {onBack && (
          <button
            type="button"
            onClick={() => {
              stop();
              onBack();
            }}
            className={cn(BTN, BTN_GHOST, "px-4")}
            aria-label="Previous question"
          >
            <ArrowLeft aria-hidden size={17} />
          </button>
        )}
        <button type="button" onClick={onSkip} className="text-[14px] text-[var(--lv2-muted)] underline underline-offset-4 hover:text-[var(--lv2-ink)]">
          Skip the quiz
        </button>
      </div>
    </div>
  );
}

/* ── The tutor voice asking the quick check ─────────────────────────── */

const VOICE_KEY = "heyy-voice-questions";
type VoiceState = "idle" | "loading" | "speaking" | "blocked" | "failed";
type QuestionVoice = {
  /** The learner wants questions read aloud (remembered in localStorage). */
  on: boolean;
  state: VoiceState;
  /** 0-1 loudness for the orb while speaking. */
  level: RefObject<number>;
  play: (src: string) => void;
  stop: () => void;
  toggle: () => void;
  /** Fetches one clip ahead (only the latest one asked for). */
  preload: (src: string | null) => void;
};

const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/* The audio elements are changed only here, outside the hook. */
type Handlers = { playing: () => void; ended: () => void; pause: () => void; error: () => void };
function listen(a: HTMLAudioElement, h: Handlers | null) {
  a.onplaying = h?.playing ?? null;
  a.onended = h?.ended ?? null;
  a.onpause = h?.pause ?? null;
  a.onerror = h?.error ?? null;
}
/** Starts `src` from the beginning (the same clip again is not fetched again). */
function cue(a: HTMLAudioElement, src: string) {
  if (a.getAttribute("src") !== src) a.src = src;
  else a.currentTime = 0;
  return a.play();
}
function fetchAhead(a: HTMLAudioElement, src: string) {
  if (a.getAttribute("src") === src) return;
  a.preload = "auto";
  a.src = src;
  a.load();
}
function release(a: HTMLAudioElement | null) {
  if (!a) return;
  listen(a, null);
  a.pause();
  a.removeAttribute("src");
  a.load();
}

/**
 * One audio element for the whole check (reused, so a browser that allowed the first clip allows the next) and one
 * for the clip ahead. A play() the browser refuses leaves the state "blocked": the step then offers a button. The
 * options never wait for the voice. Everything stops when the sheet closes.
 */
function useQuestionVoice(): QuestionVoice {
  const player = useRef<HTMLAudioElement | null>(null);
  const ahead = useRef<HTMLAudioElement | null>(null);
  const level = useRef(0);
  const pulse = useRef(0);
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(VOICE_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const [state, setState] = useState<VoiceState>("idle");

  const quiet = useCallback(() => {
    window.clearInterval(pulse.current);
    pulse.current = 0;
    level.current = 0;
  }, []);

  const stop = useCallback(() => {
    const a = player.current;
    if (a) {
      listen(a, null);
      a.pause();
    }
    quiet();
    setState("idle");
  }, [quiet]);

  const play = useCallback(
    (src: string) => {
      if (!player.current) player.current = new Audio();
      const a = player.current;
      a.pause();
      quiet();
      setState("loading");
      listen(a, {
        playing: () => {
          quiet();
          setState("speaking");
          // No analyser on the clip (it may come from the media bucket): the orb pulses while the voice speaks.
          pulse.current = window.setInterval(() => (level.current = 0.35 + Math.random() * 0.4), 90);
        },
        ended: () => {
          quiet();
          setState("idle");
        },
        pause: () => {
          quiet();
          setState((s) => (s === "speaking" ? "idle" : s));
        },
        error: () => {
          quiet();
          setState("failed");
        },
      });
      cue(a, src).catch((e: unknown) => {
        if (player.current !== a || a.getAttribute("src") !== src) return;
        const name = (e as { name?: string } | null)?.name;
        // AbortError: stopped or replaced before it started, nothing to show.
        if (name === "NotAllowedError") setState("blocked");
        else if (name !== "AbortError") setState("failed");
      });
    },
    [quiet],
  );

  const preload = useCallback((src: string | null) => {
    if (!src) return;
    if (!ahead.current) ahead.current = new Audio();
    fetchAhead(ahead.current, src);
  }, []);

  const toggle = useCallback(() => {
    const next = !on;
    try {
      localStorage.setItem(VOICE_KEY, next ? "1" : "0");
    } catch {
      // Storage blocked (private mode): the choice lasts for this sheet only.
    }
    if (!next) stop();
    setOn(next);
  }, [on, stop]);

  useEffect(
    () => () => {
      window.clearInterval(pulse.current);
      release(player.current);
      release(ahead.current);
    },
    [],
  );

  return { on, state, level, play, stop, toggle, preload };
}

/** The voice controls above a check question: the speaking orb, hear it again (or hear it, when blocked), voice on/off. */
function VoiceBar({ voice, src }: { voice: QuestionVoice; src: string }) {
  const { on, state, level, play, toggle } = voice;
  const [still] = useState(reducedMotion);
  const speaking = on && state === "speaking";
  const SMALL = "inline-flex h-10 items-center gap-2 rounded-full border px-3.5 text-[14px] font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--lv2-ink)]";
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2.5">
      {on && (
        <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center">
          {still ? (
            <span className={cn("grid h-9 w-9 place-items-center rounded-full", speaking ? "bg-[var(--lv2-ember)] text-white" : "bg-[var(--lv2-paper-2)] text-[var(--lv2-muted)]")}>
              <Volume2 size={17} />
            </span>
          ) : (
            <Orb size={40} level={level} mode={speaking ? "speaking" : state === "loading" ? "thinking" : "idle"} />
          )}
        </span>
      )}
      {on && state === "blocked" ? (
        <button type="button" onClick={() => play(src)} className={cn(SMALL, "border-[var(--lv2-ink)] bg-[var(--lv2-ink)] text-[var(--lv2-paper)] hover:bg-[var(--lv2-ember)]")}>
          <Play aria-hidden size={15} /> Hear the question
        </button>
      ) : on ? (
        <button
          type="button"
          onClick={() => play(src)}
          aria-keyshortcuts="R"
          className={cn(SMALL, "border-[var(--lv2-line-strong)] bg-[var(--lv2-card)] text-[var(--lv2-ink)] hover:border-[var(--lv2-ink)]")}
        >
          <RotateCcw aria-hidden size={15} /> Hear it again
          <kbd className="lv2-mono hidden rounded border border-[var(--lv2-line-strong)] px-1 text-[11px] text-[var(--lv2-muted)] sm:inline">R</kbd>
        </button>
      ) : null}
      <button
        type="button"
        onClick={toggle}
        aria-pressed={on}
        title={on ? "Turn the voice off" : "Turn the voice on"}
        className={cn(SMALL, "border-transparent px-2 hover:text-[var(--lv2-ink)]", on ? "text-[var(--lv2-ink-2)]" : "text-[var(--lv2-muted)]")}
      >
        {on ? <Volume2 aria-hidden size={15} /> : <VolumeX aria-hidden size={15} />}
        <span>
          Read aloud<span aria-hidden>{on ? ": on" : ": off"}</span>
        </span>
      </button>
      {on && state === "failed" && <span className="text-[13px] text-[var(--lv2-muted)]">The voice isn&rsquo;t available right now. Read on.</span>}
      <span role="status" className="sr-only">
        {speaking ? "The tutor is reading the question" : ""}
      </span>
    </div>
  );
}

/** Moves focus to the step's heading when a step without a Frame mounts. */
function QuickFocus() {
  useEffect(() => {
    document.getElementById("goal-step-title")?.focus({ preventScroll: true });
  }, []);
  return null;
}

const lessonTitle = (j: Journey, key: string) => j.weeks.flatMap((w) => w.lessons).find((l) => l.key === key);

function Scored({ result, j, onNext }: { result: CheckResult; j: Journey; onNext: () => void }) {
  const skipped = result.known.map((k) => lessonTitle(j, k)).filter(Boolean);
  const start = lessonTitle(j, result.startLesson);
  const label = (k: string) => k.replace("-", ".");
  const list = (ks: string[]) => (ks.length < 2 ? ks.map(label).join("") : `${ks.slice(0, -1).map(label).join(", ")} and ${label(ks[ks.length - 1])}`);
  return (
    <Frame
      kicker="Quick check done"
      title={`You know ${result.score} of ${result.total}.`}
      help={
        skipped.length
          ? `We skip ${skipped.length === 1 ? "lesson" : "lessons"} ${list(result.known)}. You start at lesson ${label(result.startLesson)}.`
          : `We skip nothing. You start at lesson ${label(result.startLesson)}.`
      }
      aside={result.score === result.total ? "Show-off. We like it." : result.score === 0 ? "A clean slate. The best kind." : undefined}
    >
      {skipped.length > 0 && (
        <ul className="space-y-2">
          {skipped.map((l) => (
            <li key={l!.key} className="flex items-center gap-3 rounded-2xl border border-dashed border-[var(--lv2-ink-2)] bg-[rgb(var(--lv2-volt-rgb)/0.3)] px-4 py-3 text-[15px]">
              <Check aria-hidden size={16} strokeWidth={3} />
              <span className="flex-1 font-medium">{l!.title}</span>
              <span className="lv2-mono text-[11px] uppercase text-[var(--lv2-muted)]">Skipped</span>
            </li>
          ))}
        </ul>
      )}
      {start && (
        <p className="mt-4 flex items-center gap-3 rounded-2xl border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] px-4 py-3 text-[15px]">
          <Play aria-hidden size={16} className="text-[var(--lv2-ember)]" />
          <span className="flex-1 font-semibold">{start.title}</span>
          <span className="lv2-mono text-[11px] uppercase text-[var(--lv2-ember)]">You start here</span>
        </p>
      )}
      <Nav next={onNext} canNext nextLabel="See my plan" />
    </Frame>
  );
}

/* ── The plan ───────────────────────────────────────────────────────── */

const whenOf = (p: GoalProfile) => `${SLOTS.find((s) => s.v === p.slot)?.label ?? "Evening"}s, ${p.minutesPerDay} minutes a day`;

function PlanReveal({
  j,
  plan,
  slug,
  onClose,
  onWhen,
  onJourney,
}: {
  j: Journey;
  plan: Plan;
  slug: string;
  onClose: () => void;
  onWhen: (p: GoalProfile) => Promise<void>;
  onJourney: (j: Journey) => void;
}) {
  const user = useCoachUser();
  const [editWhen, setEditWhen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [profile, setProfile] = useState(j.profile);
  const [saving, setSaving] = useState<"idle" | "saving" | "failed">("idle");
  // The next lesson needs a free account: the button signs in first, then opens it.
  const nextLesson = j.weeks.flatMap((w) => w.lessons).find((l) => l.href === j.next?.href);
  const needsAccount = user === null && nextLesson?.lock === "signin";
  const goal = new Date(`${plan.goalDate.slice(0, 10)}T12:00:00`);
  const goalText = Number.isNaN(goal.getTime()) ? "" : goal.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  const changeWhen = (patch: Partial<GoalProfile>) => profile && setProfile({ ...profile, ...patch });
  // A new journey from the deadline choice: the profile's date may have moved.
  const onDeadline = (next: Journey) => {
    if (next.profile) setProfile(next.profile);
    onJourney(next);
  };
  const doneWhen = async () => {
    setEditWhen(false);
    setConfirmed(true);
    const before = j.profile;
    if (!profile || !before || (profile.slot === before.slot && profile.minutesPerDay === before.minutesPerDay)) return;
    setSaving("saving");
    try {
      await onWhen(profile);
      setSaving("idle");
    } catch {
      setSaving("failed");
    }
  };
  return (
    <div className="flex flex-1 flex-col">
      <QuickFocus />
      {/* Phones read top to bottom: goal, what changed, the start button, then the weeks. Desktop: two columns. */}
      <div className="grid gap-7 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-x-12">
        <div className="lg:col-start-1 lg:row-start-1">
          <p className="lv2-mono inline-flex items-center gap-1.5 text-[12px] uppercase tracking-[0.14em] text-[var(--lv2-ember)]">
            <Sparkles aria-hidden size={13} /> Your plan
          </p>
          <h2 id="goal-step-title" tabIndex={-1} className="heyy-display mt-3 text-balance text-[clamp(2.4rem,7.4vw,4.4rem)] leading-[1.04] focus:outline-none">
            {plan.headline}
          </h2>
          {goalText && (
            <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-[var(--lv2-ember)] px-3.5 py-1.5 text-[14px] font-semibold text-white">
              <Flag aria-hidden size={14} /> Goal date: {goalText}
            </p>
          )}
          {plan.tight && profile?.deadline && plan.finishDate && !plan.trim ? (
            <TightChoice slug={slug} deadline={profile.deadline} finish={plan.finishDate} minutes={profile.minutesPerDay} onJourney={onDeadline} />
          ) : plan.trim ? (
            <section aria-label="Your short path" className="mt-6 rounded-[22px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-5">
              <p className="lv2-mono inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.14em] text-[var(--lv2-ember)]">
                <Scissors aria-hidden size={13} /> Short path
              </p>
              <p className="mt-2 text-[17px] font-semibold leading-snug">{plan.trim.summary}</p>
              {plan.trim.means && <p className="mt-1 text-[15px] leading-relaxed text-[var(--lv2-ink-2)]">{plan.trim.means}</p>}
              <p className="mt-2 text-[13.5px] text-[var(--lv2-muted)]">Cut lessons stay open as optional. You can restore the full course from the course page.</p>
            </section>
          ) : null}
        </div>

        {plan.because.length > 0 && (
          <section aria-labelledby="plan-because" className="lg:col-start-2 lg:row-start-1">
              <h3 id="plan-because" className="lv2-mono text-[12px] uppercase tracking-[0.14em] text-[var(--lv2-muted)]">
                Your answers changed the course
              </h3>
              <ul className="mt-3 space-y-2.5">
                {plan.because.map((b, k) => (
                  <m.li
                    key={k}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.25 + k * 0.12 }}
                    className="rounded-[18px] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] p-4"
                  >
                    <p className="text-[14px] text-[var(--lv2-muted)]">Because you said &ldquo;{b.said}&rdquo;</p>
                    <p className="mt-1 flex items-start gap-2 text-[16.5px] font-semibold leading-snug">
                      <ArrowRight aria-hidden size={17} className="mt-0.5 shrink-0 text-[var(--lv2-ember)]" /> {b.so}
                    </p>
                  </m.li>
                ))}
              </ul>
            </section>
          )}

        <div className="lg:col-start-1 lg:row-span-2 lg:row-start-2">
          <div className="rounded-[22px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-5">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-[15px] font-semibold">Head start</p>
              <p className="lv2-mono text-[13px] text-[var(--lv2-ink-2)]">{plan.headStartPct}% done</p>
            </div>
            <div role="progressbar" aria-label="Head start" aria-valuemin={0} aria-valuemax={100} aria-valuenow={plan.headStartPct} className="mt-3 h-4 overflow-hidden rounded-full bg-[var(--lv2-paper-2)]">
              <m.span
                className="block h-full rounded-full bg-[var(--lv2-volt)] shadow-[inset_0_-3px_0_rgb(0_0_0/0.12)]"
                initial={{ width: "0%" }}
                animate={{ width: `${Math.max(3, Math.min(100, plan.headStartPct))}%` }}
                transition={{ delay: 0.5, duration: 1.2, ease: [0.22, 1, 0.36, 1] }}
              />
            </div>
            <p className="mt-2 text-[13.5px] text-[var(--lv2-muted)]">The interview and the quiz count. You&rsquo;re not at zero.</p>
          </div>

          <div className="mt-4 rounded-[22px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-5">
            <p className="text-[15px] font-semibold">When will you study?</p>
            <p className="mt-1 text-[17px] text-[var(--lv2-ink-2)]">{profile ? whenOf(profile) : plan.when}</p>
            {editWhen && profile ? (
              <div className="mt-3 space-y-2">
                <div role="radiogroup" aria-label="Minutes a day" className="flex flex-wrap gap-1.5">
                  {MINUTES.map((x) => (
                    <Pill key={x.v} on={profile.minutesPerDay === x.v} onClick={() => changeWhen({ minutesPerDay: x.v })}>
                      {x.v} min
                    </Pill>
                  ))}
                </div>
                <div role="radiogroup" aria-label="Best time" className="flex flex-wrap gap-1.5">
                  {SLOTS.map((x) => (
                    <Pill key={x.v} on={profile.slot === x.v} onClick={() => changeWhen({ slot: x.v })}>
                      {x.label}
                    </Pill>
                  ))}
                </div>
                <button type="button" onClick={() => void doneWhen()} className="lv2-mono mt-1 text-[11px] uppercase underline underline-offset-4">
                  Done
                </button>
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmed(true)}
                  aria-pressed={confirmed}
                  className={cn("inline-flex items-center gap-1.5 rounded-full border-2 border-[var(--lv2-ink)] px-3.5 py-1.5 text-[14px] font-semibold", confirmed ? "bg-[var(--lv2-volt)] text-[#0a0a08]" : "bg-[var(--lv2-card)]")}
                >
                  {confirmed && <Check aria-hidden size={14} strokeWidth={3} />} {confirmed ? "It's a date" : "Yes, that works"}
                </button>
                {profile && (
                  <button type="button" onClick={() => setEditWhen(true)} disabled={saving === "saving"} className="rounded-full border border-[var(--lv2-line-strong)] px-3.5 py-1.5 text-[14px] hover:border-[var(--lv2-ink)]">
                    Change it
                  </button>
                )}
              </div>
            )}
            <p aria-live="polite" className="mt-2 text-[13px] text-[var(--lv2-muted)]">
              {saving === "saving" ? "Updating your plan for the new time…" : saving === "failed" ? "We couldn't save the new time. Your plan still uses the old one." : ""}
            </p>
          </div>

          <div className="mt-7">
            {j.next ? (
              <Link
                href={needsAccount ? `/login?redirect=${encodeURIComponent(j.next.href)}` : j.next.href}
                onClick={onClose}
                className="flex h-16 w-full items-center justify-center gap-2 rounded-[20px] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-ember)] text-[19px] font-semibold text-white shadow-[0_6px_0_var(--lv2-ink)] transition active:translate-y-[4px] active:shadow-[0_2px_0_var(--lv2-ink)]"
              >
                <Play aria-hidden size={18} fill="currentColor" /> {j.next.label}
              </Link>
            ) : (
              <button type="button" onClick={onClose} className={cn(BTN, BTN_INK, "h-16 w-full")}>
                Back to the map
              </button>
            )}
            {needsAccount ? (
              <p className="mt-3 text-center text-[14px] text-[var(--lv2-ink-2)]">This lesson needs a free account. Sign in once: it saves your plan, too.</p>
            ) : user === null && (
              <p className="mt-3 text-center text-[14px] text-[var(--lv2-ink-2)]">
                <Link href={`/login?redirect=${encodeURIComponent(`/c/${slug}`)}`} className="font-semibold text-[var(--lv2-ink)] underline underline-offset-4">
                  Save your plan
                </Link>{" "}
                to keep it on every device. Week 1 works without an account.
              </p>
            )}
            <button type="button" onClick={onClose} className="mx-auto mt-3 block text-[14px] text-[var(--lv2-muted)] underline underline-offset-4 hover:text-[var(--lv2-ink)]">
              See the whole map
            </button>
          </div>
        </div>

        <div className="space-y-6 lg:col-start-2 lg:row-span-2 lg:row-start-2">
          {plan.milestones.length > 0 && (
            <section aria-labelledby="plan-weeks">
              <h3 id="plan-weeks" className="lv2-mono text-[12px] uppercase tracking-[0.14em] text-[var(--lv2-muted)]">
                Week by week
              </h3>
              <ol className="relative mt-3 space-y-0">
                {plan.milestones.map((ms, k) => {
                  const by = new Date(`${ms.by.slice(0, 10)}T12:00:00`);
                  return (
                    <li key={ms.week} className={cn("relative flex gap-4 pb-4 last:pb-0", ms.optional && "opacity-60")}>
                      {k < plan.milestones.length - 1 && <span aria-hidden className="absolute left-[15px] top-8 h-[calc(100%-24px)] w-[2px] bg-[var(--lv2-line-strong)]" />}
                      <span className={cn("lv2-mono relative grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 border-[var(--lv2-ink)] text-[12px] font-semibold", k === 0 ? "bg-[var(--lv2-ember)] text-white" : "bg-[var(--lv2-card)]")}>
                        {ms.week}
                      </span>
                      <span className="min-w-0 pt-1">
                        <span className="block text-[15.5px] font-semibold leading-snug">{ms.title}</span>
                        <span className="lv2-mono block text-[11px] uppercase text-[var(--lv2-muted)]">
                          Week {ms.week}
                          {ms.optional ? " · Optional · cut for your deadline" : Number.isNaN(by.getTime()) ? "" : ` · by ${by.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          <section aria-label="Finish line" className="relative overflow-hidden rounded-[24px] bg-[#0a0a08] p-6 text-[#f3f0e4]">
            <div aria-hidden className="heyy-grid-dark absolute inset-0" />
            <p className="lv2-mono relative inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.14em] text-[#d6ff2e]">
              <Flag aria-hidden size={13} /> Finish line
            </p>
            <p className="relative mt-2 text-[19px] font-semibold leading-snug">{plan.capstone}</p>
          </section>
        </div>
      </div>
    </div>
  );
}

/* ── A tight date: move the goal, or keep the date with a short path ── */

const shortDay = (iso: string | null | undefined) => {
  const d = iso ? new Date(`${iso.slice(0, 10)}T12:00:00`) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "";
};
type CutStep = { k: "idle" } | { k: "busy"; what: "move" | "preview" | "confirm"; cut?: CutPreview } | { k: "preview"; cut: CutPreview } | { k: "error"; message: string; cut?: CutPreview };
const BUSY_WORDS = { move: "Moving your goal…", preview: "Working out what to cut…", confirm: "Cutting your path down…" } as const;

/**
 * The tight callout above the two choices. "Move my goal" sets the date to the finish date. "Keep" shows what a short
 * path keeps and cuts; only "Cut it down for me" stores it, for this learner only.
 */
function TightChoice({ slug, deadline, finish, minutes, onJourney }: { slug: string; deadline: string; finish: string; minutes: number; onJourney: (j: Journey) => void }) {
  const [s, setS] = useState<CutStep>({ k: "idle" });
  const panel = useRef<HTMLDivElement>(null);
  const cut = s.k === "preview" ? s.cut : s.k === "busy" || s.k === "error" ? s.cut : undefined;
  useEffect(() => {
    if (s.k === "preview") panel.current?.focus();
  }, [s.k]);
  const post = (body: object) => journeyCall<{ journey?: Journey; cut?: CutPreview }>(slug, "/goal/plan/deadline", { method: "POST", body });
  const move = async () => {
    setS({ k: "busy", what: "move", cut });
    try {
      const r = await post({ choice: "move" });
      if (r.journey) onJourney(r.journey);
    } catch (e) {
      setS({ k: "error", message: errorText(e), cut });
    }
  };
  const preview = async () => {
    setS({ k: "busy", what: "preview" });
    try {
      const r = await post({ choice: "keep", preview: true });
      setS(r.cut ? { k: "preview", cut: r.cut } : { k: "error", message: "We could not work out a short path. Try again." });
    } catch (e) {
      setS({ k: "error", message: errorText(e) });
    }
  };
  const confirm = async (c: CutPreview) => {
    setS({ k: "busy", what: "confirm", cut: c });
    try {
      const r = await post({ choice: "keep", confirm: true, key: c.key });
      if (r.journey) onJourney(r.journey);
    } catch (e) {
      setS({ k: "error", message: errorText(e), cut: c });
    }
  };
  const busy = s.k === "busy";
  const moveBtn = (
    <button type="button" onClick={() => void move()} disabled={busy} className={cn(BTN, "h-auto min-h-12 bg-[var(--lv2-ember)] py-2.5 text-white hover:bg-[var(--lv2-ink)] hover:text-[var(--lv2-paper)]")}>
      {busy && s.what === "move" ? <Loader2 aria-hidden size={17} className="animate-spin" /> : <CalendarClock aria-hidden size={17} />} Move my goal to {shortDay(cut?.fullFinish ?? finish)}
    </button>
  );
  return (
    <section aria-labelledby="tight-title" className="mt-6 rounded-[22px] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] p-5 shadow-[0_5px_0_var(--lv2-ink)]">
      <p className="lv2-mono inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.14em] text-[var(--lv2-ember)]">
        <Clock aria-hidden size={13} /> Your date
      </p>
      <h3 id="tight-title" className="mt-2 text-[19px] font-semibold leading-snug text-[var(--lv2-ink)]">
        {shortDay(deadline)} is tight. At {minutes} minutes a day you finish on {shortDay(finish)}.
      </h3>
      <p className="mt-1 text-[13.5px] text-[var(--lv2-muted)]">Ambitious. We respect that. Pick one:</p>

      {cut ? (
        <div ref={panel} tabIndex={-1} role="region" aria-label="What a short path keeps" className="mt-4 rounded-[18px] border border-[var(--lv2-line)] bg-[var(--lv2-paper-2)] p-4 focus:outline-none">
          <p className="text-[16.5px] font-semibold leading-snug text-[var(--lv2-ink)]">{cut.summary}</p>
          {cut.fits ? (
            <>
              <SkipLine cut={cut} />
              {cut.means && <p className="mt-2 text-[15px] leading-relaxed text-[var(--lv2-ink)]">{cut.means}</p>}
              <p className="mt-2 text-[13.5px] text-[var(--lv2-muted)]">
                You finish on {shortDay(cut.finishDate)}. Cut lessons stay open as optional. You can restore the full course later.
              </p>
              <details className="group mt-3">
                <summary className="lv2-mono inline-flex cursor-pointer list-none items-center gap-1 text-[11px] uppercase tracking-wide text-[var(--lv2-ink-2)] hover:text-[var(--lv2-ink)]">
                  <ChevronRight aria-hidden size={13} className="transition group-open:rotate-90" /> See it week by week
                </summary>
                <ul className="mt-2 space-y-2">
                  {cut.weeks.map((w) => (
                    <li key={w.n} className={cn("rounded-[14px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-3", w.mode === "drop" && "opacity-75")}>
                      <p className="flex items-baseline justify-between gap-3 text-[14.5px] font-semibold leading-snug text-[var(--lv2-ink)]">
                        <span className="min-w-0">
                          Week {w.n} · {w.title}
                        </span>
                        <span className="lv2-mono shrink-0 text-[10.5px] uppercase text-[var(--lv2-muted)]">
                          {w.mode === "drop" ? "Optional" : w.mode === "keep" ? "Keep all" : `Keep ${w.kept} of ${w.total}`}
                        </span>
                      </p>
                      {w.cut.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-[13.5px] text-[var(--lv2-ink-2)]">
                          {w.cut.map((c) => (
                            <li key={c}>Skip {c}</li>
                          ))}
                        </ul>
                      )}
                      {!w.planned && w.mode !== "keep" && (
                        <p className="mt-1 text-[13.5px] text-[var(--lv2-ink-2)]">{w.mode === "drop" ? `About ${w.total} lessons. Not written yet.` : `The first ${w.kept} lessons, when they are written.`}</p>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                <button type="button" onClick={() => void confirm(cut)} disabled={busy} className={cn(BTN, BTN_INK)}>
                  {busy && s.what === "confirm" ? <Loader2 aria-hidden size={17} className="animate-spin" /> : <Scissors aria-hidden size={17} />} Cut it down for me
                </button>
                <button type="button" onClick={() => setS({ k: "idle" })} disabled={busy} className={cn(BTN, BTN_GHOST)}>
                  Back
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="mt-1 text-[14.5px] leading-relaxed text-[var(--lv2-ink-2)]">The first lessons and the capstone alone need more time than that. Move your goal instead.</p>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {moveBtn}
                <button type="button" onClick={() => setS({ k: "idle" })} disabled={busy} className={cn(BTN, BTN_GHOST)}>
                  Back
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {moveBtn}
          <button type="button" onClick={() => void preview()} disabled={busy} className={cn(BTN, BTN_GHOST, "h-auto min-h-12 py-2.5")}>
            {busy && s.what === "preview" ? <Loader2 aria-hidden size={17} className="animate-spin" /> : <Scissors aria-hidden size={17} />} Keep {shortDay(deadline)}
          </button>
        </div>
      )}
      <p aria-live="polite" className={cn("mt-2 min-h-[1.25rem] text-[13.5px]", s.k === "error" ? "text-[var(--lv2-ember)]" : "text-[var(--lv2-muted)]")}>
        {s.k === "busy" ? BUSY_WORDS[s.what] : s.k === "error" ? s.message : ""}
      </p>
    </section>
  );
}

/** "We skip: week 4 (Prioritisation), week 5 (Agile) and 2 lessons of week 1." */
function SkipLine({ cut }: { cut: CutPreview }) {
  const parts = [
    ...cut.weeks.filter((w) => w.mode === "drop").map((w) => `week ${w.n} (${w.title})`),
    ...cut.weeks.filter((w) => w.mode === "trim").map((w) => `${w.total - w.kept} ${w.total - w.kept === 1 ? "lesson" : "lessons"} of week ${w.n}`),
  ];
  if (!parts.length) return null;
  const text = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return <p className="mt-1 text-[14.5px] leading-relaxed text-[var(--lv2-ink-2)]">We skip: {text}.</p>;
}

