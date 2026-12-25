"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { AudioLines, Check, PenLine, Play } from "lucide-react";

/**
 * The hero's motion graphic: a looping demo of what happens after you ask. A request types itself, the curriculum
 * assembles week by week, lessons are written, and lesson 1 opens. Decorative (aria-hidden); still for reduced motion.
 */
const DEMOS = [
  { ask: "Conversational Japanese for travel", weeks: ["Sounds and greetings", "Ordering food", "Getting around", "Hotels and help", "Real conversations"], lesson: "Japanese sounds and vowels" },
  { ask: "Product management from scratch", weeks: ["What a PM does", "Finding real problems", "Prioritising work", "Shipping with a team", "Measuring outcomes"], lesson: "What a product manager does" },
  { ask: "Personal finance in India", weeks: ["Budget basics", "Saving and emergency funds", "Tax essentials", "Investing 101", "Your long-term plan"], lesson: "Track every rupee" },
];
const STEPS = 9; // typing, 5 weeks, writing, ready, hold

export function HeroStage() {
  const reduce = useReducedMotion();
  const [demo, setDemo] = useState(0);
  const [step, setStep] = useState(reduce ? STEPS - 1 : 0);
  const [typed, setTyped] = useState(reduce ? DEMOS[0].ask.length : 0);
  const d = DEMOS[demo];

  useEffect(() => {
    if (reduce) return;
    if (step === 0) {
      if (typed < d.ask.length) {
        const t = setTimeout(() => setTyped((n) => n + 1), 38);
        return () => clearTimeout(t);
      }
      const t = setTimeout(() => setStep(1), 500);
      return () => clearTimeout(t);
    }
    const wait = step < 6 ? 520 : step === 6 ? 1400 : step === 7 ? 2600 : 600;
    const t = setTimeout(() => {
      if (step >= STEPS - 1) {
        setDemo((x) => (x + 1) % DEMOS.length);
        setTyped(0);
        setStep(0);
      } else setStep((s) => s + 1);
    }, wait);
    return () => clearTimeout(t);
  }, [step, typed, d.ask.length, reduce]);

  const weeks = Math.min(5, Math.max(0, step));
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 mx-auto hidden max-w-[1400px] xl:block">
      {/* Left: the request */}
      <m.div
        className="absolute left-6 top-48 w-72 rotate-[-4deg] rounded-[22px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-4 text-left shadow-2xl"
        animate={reduce ? undefined : { y: [0, -10, 0] }}
        transition={{ duration: 7, repeat: Infinity, ease: "easeInOut" }}
      >
        <p className="lv2-mono text-[10px] uppercase tracking-wide text-[var(--lv2-muted)]">You asked</p>
        <p className="mt-2 min-h-12 text-[16px] font-semibold leading-snug text-[var(--lv2-ink)]">
          {d.ask.slice(0, typed)}
          {step === 0 && <span className="heyy-caret-inline">|</span>}
        </p>
        <div className="mt-3 flex items-center gap-2 text-[12px] text-[var(--lv2-ink-2)]">
          <span className={`grid h-5 w-5 place-items-center rounded-full ${step > 0 ? "bg-[var(--lv2-volt)] text-[var(--lv2-ink)]" : "bg-[var(--lv2-paper-2)]"}`}>{step > 0 && <Check size={12} strokeWidth={3} />}</span>
          {step > 0 ? "Checked and matched" : "Typing"}
        </div>
      </m.div>

      {/* Right: the curriculum assembling */}
      <m.div
        className="absolute right-6 top-36 w-80 rotate-[3deg] rounded-[24px] bg-[var(--lv2-ink)] p-5 text-left text-[var(--lv2-paper)] shadow-2xl"
        animate={reduce ? undefined : { y: [0, -12, 0] }}
        transition={{ duration: 8, repeat: Infinity, ease: "easeInOut", delay: 1 }}
      >
        <p className="lv2-mono text-[10px] uppercase tracking-wide text-[var(--lv2-volt)]">{step >= 7 ? "Lesson 1 is ready" : step >= 6 ? "Writing lesson 1" : step > 0 ? "Designing the curriculum" : "Waiting for your request"}</p>
        <ol className="mt-3 space-y-1.5">
          <AnimatePresence initial={false}>
            {d.weeks.slice(0, weeks).map((w, i) => (
              <m.li
                key={`${demo}-${w}`}
                initial={{ opacity: 0, x: 18, scale: 0.96 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={{ type: "spring", stiffness: 320, damping: 24 }}
                className="flex items-center gap-2.5 rounded-xl bg-white/[0.06] px-3 py-2 text-[13px]"
              >
                <span className="lv2-mono w-7 text-[11px] text-[var(--lv2-volt)]">W{i + 1}</span>
                <span className="truncate">{w}</span>
                <span className={`lv2-mono ml-auto text-[9px] uppercase ${i < 2 ? "text-white/40" : i < 4 ? "text-[var(--lv2-lilac)]" : "text-[var(--lv2-ember)]"}`}>{i < 2 ? "Beg" : i < 4 ? "Int" : "Adv"}</span>
              </m.li>
            ))}
          </AnimatePresence>
        </ol>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
          <m.div className="h-full rounded-full bg-[var(--lv2-volt)]" animate={{ width: `${Math.min(100, (step / 7) * 100)}%` }} transition={{ type: "spring", stiffness: 80, damping: 20 }} />
        </div>
      </m.div>

      {/* Bottom right: lesson 1 opens */}
      <AnimatePresence>
        {step >= 6 && (
          <m.div
            key={`lesson-${demo}`}
            initial={{ opacity: 0, y: 30, rotate: -6, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, rotate: -3, scale: 1 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ type: "spring", stiffness: 200, damping: 20 }}
            className="absolute bottom-10 right-24 w-72 rounded-[22px] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] p-4 text-left shadow-[var(--lv2-elev-stamp)]"
          >
            <p className="lv2-mono text-[10px] uppercase tracking-wide text-[var(--lv2-ember)]">Week 1 · Lesson 1</p>
            <p className="mt-1.5 text-[15px] font-semibold text-[var(--lv2-ink)]">{d.lesson}</p>
            <div className="mt-3 flex items-center gap-2">
              {step >= 7 ? (
                <m.span initial={{ scale: 0.8 }} animate={{ scale: 1 }} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--lv2-ink)] px-3 py-1.5 text-[12px] font-semibold text-[var(--lv2-paper)]">
                  <Play size={12} /> Start learning
                </m.span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--lv2-ink-2)]">
                  <PenLine size={13} className="heyy-scribble" /> Writing
                </span>
              )}
            </div>
          </m.div>
        )}
      </AnimatePresence>

      {/* Bottom left: the coach */}
      <m.div
        className="absolute bottom-16 left-20 flex w-64 items-center gap-3 rounded-[20px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-3.5 shadow-xl"
        animate={reduce ? undefined : { y: [0, -8, 0] }}
        transition={{ duration: 6.5, repeat: Infinity, ease: "easeInOut", delay: 2 }}
      >
        <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--lv2-volt)] text-[var(--lv2-ink)]">
          <AudioLines size={18} />
          <span className="heyy-live-ring-soft absolute inset-0 rounded-full" />
        </span>
        <span className="text-left">
          <span className="block text-[13px] font-semibold text-[var(--lv2-ink)]">Hey Coach</span>
          <span className="block text-[12px] text-[var(--lv2-ink-2)]">“Let me show you on the page.”</span>
        </span>
      </m.div>
    </div>
  );
}
