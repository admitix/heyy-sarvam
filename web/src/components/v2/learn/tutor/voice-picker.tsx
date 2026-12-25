"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, m } from "motion/react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { TUTOR_VOICES, saveTutorVoice, type TutorVoice } from "@/lib/v2/learn/tutor-voice";

/**
 * The tutor's voice menu (two voices, named by the plan). A small chip in the
 * launcher pill's subline (`variant="inline"`) and a control in the playing dock (`variant="dock"`). Choosing saves
 * the voice for the learner (tutor-voice.ts), so every lesson and practise item uses it; a line being spoken
 * finishes in the old voice and the next starts in the new one.
 *
 * `confirm`: a lesson or practice item is being taught (the dock, mid-lesson). Picking the other voice
 * then asks first, in the menu itself, so a stray tap doesn't change who is teaching.
 */
export function VoicePicker({
  voice,
  variant,
  confirm = false,
  onChange,
  names = TUTOR_VOICES,
}: {
  voice: TutorVoice;
  variant: "inline" | "dock";
  confirm?: boolean;
  onChange?: (v: TutorVoice) => void;
  /** Who each voice is, when a plan names its own voices. */
  names?: Record<TutorVoice, { name: string; country: string }>;
}) {
  const [open, setOpen] = useState(false);
  /** The voice picked mid-lesson, waiting for the learner to confirm it. */
  const [pending, setPending] = useState<TutorVoice | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const dock = variant === "dock";
  const cur = names[voice];
  /** The inline chip sits in a pill that clips what overflows it: its menu is drawn over the page, above the chip. */
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null);
  useLayoutEffect(() => {
    if (!open || dock) return;
    const place = () => {
      const r = button.current?.getBoundingClientRect();
      if (!r) return;
      const w = Math.min(260, window.innerWidth - 32);
      setAt({ left: Math.max(16, Math.min(r.left - 8, window.innerWidth - w - 16)), bottom: window.innerHeight - r.top + 10 });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, dock]);

  useEffect(() => {
    if (!open) {
      setPending(null);
      return;
    }
    // Focus the chosen voice when the menu opens (the confirm button while asking), for the keyboard.
    requestAnimationFrame(() =>
      menu.current?.querySelector<HTMLElement>(pending ? "[data-confirm]" : '[aria-checked="true"]')?.focus(),
    );
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        // Asking: Esc keeps the current voice and goes back to the list.
        if (pending) setPending(null);
        else {
          setOpen(false);
          button.current?.focus();
        }
      }
      if (!pending && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];
        const at = items.indexOf(document.activeElement as HTMLElement);
        items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
        e.preventDefault();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open, pending]);

  const commit = (v: TutorVoice) => {
    setOpen(false);
    setPending(null);
    button.current?.focus();
    saveTutorVoice(v);
    onChange?.(v);
  };
  const choose = (v: TutorVoice) => {
    if (v === voice) {
      setOpen(false);
      button.current?.focus();
    } else if (confirm) setPending(v);
    else commit(v);
  };

  return (
    <span className={cn("relative shrink-0", !dock && "pointer-events-auto inline-flex")}>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`Tutor voice: ${cur.name}, ${cur.country}. Change voice`}
        className={cn(
          "flex items-center justify-center rounded-full transition-colors",
          dock
            ? cn("h-8 gap-1 px-1 text-[#c6c2b4] hover:bg-[rgb(255_255_255/0.08)] hover:text-white sm:h-10 sm:px-1.5", open && "bg-[rgb(255_255_255/0.1)] text-white")
            : cn(
              "-my-0.5 h-[22px] cursor-pointer gap-1 bg-[rgb(var(--lv2-ink-rgb)/0.06)] py-0 pl-0.5 pr-1 text-[13px] font-medium text-[var(--lv2-ink-2)] hover:bg-[rgb(var(--lv2-ink-rgb)/0.13)] hover:text-[var(--lv2-ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--lv2-ink)] sm:pr-1.5",
              open && "bg-[rgb(var(--lv2-ink-rgb)/0.13)] text-[var(--lv2-ink)]",
            ),
        )}
      >
        <Flag voice={voice} size={dock ? 22 : 16} />
        {/* Phones: the flag alone, so the pill's subline keeps to one row. */}
        {!dock && <span className="max-sm:hidden">{cur.name}</span>}
        <ChevronDown size={dock ? 14 : 12} aria-hidden className={cn("transition-transform", open && "rotate-180", dock && "max-sm:hidden")} />
      </button>
      {portal(
        <AnimatePresence>
          {open && (dock || at) && (
            <m.div
              ref={menu}
              id={id}
              role={pending ? "alertdialog" : "menu"}
              aria-label={pending ? "Change the tutor's voice?" : "Tutor voice"}
              initial={{ opacity: 0, y: 8, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
              style={dock || !at ? undefined : { left: at.left, bottom: at.bottom }}
              className={cn(
                "z-[70] w-[min(260px,calc(100vw-2rem))] rounded-[20px] border p-1.5 backdrop-blur-2xl",
                dock
                  ? "absolute bottom-full right-0 mb-3 origin-bottom-right border-[rgb(255_255_255/0.08)] bg-[#0a0a08] shadow-[0_30px_80px_-24px_rgba(0,0,0,0.7)]"
                  : "fixed origin-bottom-left border-[var(--lv2-line-strong)] bg-[rgb(var(--lv2-card-rgb))] shadow-[0_30px_70px_-28px_rgb(var(--lv2-shadow-rgb)/0.7)]",
              )}
            >
              {pending ? (
                <div className="p-2">
                  <div className="flex items-center gap-2.5">
                    <span className="flex -space-x-2">
                      <Flag voice={voice} size={28} />
                      <Flag voice={pending} size={28} />
                    </span>
                    <p className={cn("text-[15px] font-semibold leading-tight", dock ? "text-white" : "text-[var(--lv2-ink)]")}>
                      Switch to {names[pending].name}?
                    </p>
                  </div>
                  <p className={cn("mt-2 text-[13px] leading-snug", dock ? "text-[#c6c2b4]" : "text-[var(--lv2-ink-2)]")}>
                    {cur.name} finishes the line she&rsquo;s on, then {names[pending].name} ({names[pending].country}) teaches
                    from there, here and in every lesson. You can switch back any time.
                  </p>
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      data-confirm=""
                      onClick={() => commit(pending)}
                      className="flex-1 rounded-full bg-[var(--lv2-volt)] px-3 py-2 text-[13.5px] font-semibold text-[#0a0a08] transition-transform hover:scale-[1.02] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--lv2-volt)]"
                    >
                      Switch
                    </button>
                    <button
                      type="button"
                      onClick={() => setPending(null)}
                      className={cn(
                        "flex-1 rounded-full border px-3 py-2 text-[13.5px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2",
                        dock
                          ? "border-[rgb(255_255_255/0.16)] text-[#f3f0e4] hover:bg-[rgb(255_255_255/0.08)] focus-visible:outline-white"
                          : "border-[var(--lv2-line-strong)] text-[var(--lv2-ink)] hover:bg-[rgb(var(--lv2-ink-rgb)/0.06)] focus-visible:outline-[var(--lv2-ink)]",
                      )}
                    >
                      Keep {cur.name}
                    </button>
                  </div>
                </div>
              ) : (
                <>
              <p className={cn("lv2-mono px-3 pb-1.5 pt-2 text-[11px] uppercase", dock ? "text-[#8f8b80]" : "text-[var(--lv2-muted)]")}>Tutor voice</p>
              {(Object.keys(TUTOR_VOICES) as TutorVoice[]).map((v) => {
                const on = v === voice;
                return (
                  <button
                    key={v}
                    type="button"
                    role="menuitemradio"
                    aria-checked={on}
                    onClick={() => choose(v)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-[14px] px-2.5 py-2 text-left transition-colors focus-visible:outline-none",
                      dock
                        ? cn("hover:bg-[rgb(255_255_255/0.06)] focus-visible:bg-[rgb(255_255_255/0.08)]", on && "bg-[rgb(255_255_255/0.06)]")
                        : cn("hover:bg-[rgb(var(--lv2-ink-rgb)/0.06)] focus-visible:bg-[rgb(var(--lv2-ink-rgb)/0.08)]", on && "bg-[rgb(var(--lv2-ink-rgb)/0.06)]"),
                    )}
                  >
                    <Flag voice={v} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className={cn("block text-[15px] font-semibold leading-tight", dock ? "text-white" : "text-[var(--lv2-ink)]")}>{names[v].name}</span>
                      <span className={cn("block text-[12.5px] leading-tight", dock ? "text-[#8f8b80]" : "text-[var(--lv2-muted)]")}>{names[v].country}</span>
                    </span>
                    {on && <Check size={16} aria-hidden className={dock ? "text-[#d6ff2e]" : "text-[var(--lv2-ink)]"} />}
                  </button>
                );
              })}
                </>
              )}
            </m.div>
          )}
        </AnimatePresence>,
      )}
    </span>
  );

  /** The inline menu goes to the page's .lv2 root (which holds the theme's colours); the dock's stays in place. */
  function portal(node: React.ReactNode) {
    if (dock || typeof document === "undefined") return node;
    return createPortal(node, button.current?.closest(".lv2") ?? document.body);
  }
}

/** Two decimals: the server and the browser must print the same number (hydration). */
const round = (n: number) => Math.round(n * 100) / 100;

/** A round country flag (drawn, not an emoji: Windows has no flag emoji). */
export function Flag({ voice, size = 24 }: { voice: TutorVoice; size?: number }) {
  const clip = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0 rounded-full shadow-[0_0_0_1px_rgb(0_0_0/0.12)]">
      <defs>
        <clipPath id={clip}>
          <circle cx="16" cy="16" r="16" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        {voice === "us" ? (
          <>
            <rect width="32" height="32" fill="#fff" />
            {[0, 2, 4, 6, 8, 10, 12].map((i) => (
              <rect key={i} y={(i * 32) / 13} width="32" height={32 / 13} fill="#B22234" />
            ))}
            <rect width="15" height={(32 / 13) * 7} fill="#3C3B6E" />
            {[
              [3, 3], [7, 3], [11, 3], [5, 6.5], [9, 6.5], [3, 10], [7, 10], [11, 10], [5, 13.5], [9, 13.5],
            ].map(([x, y]) => (
              <circle key={`${x}-${y}`} cx={x} cy={y} r="0.9" fill="#fff" />
            ))}
          </>
        ) : (
          <>
            <rect width="32" height="10.67" fill="#FF9933" />
            <rect y="10.67" width="32" height="10.67" fill="#fff" />
            <rect y="21.33" width="32" height="10.67" fill="#138808" />
            <circle cx="16" cy="16" r="3.6" fill="none" stroke="#000080" strokeWidth="0.8" />
            {Array.from({ length: 12 }, (_, i) => {
              const a = (i * Math.PI) / 6;
              return <line key={i} x1="16" y1="16" x2={round(16 + 3.4 * Math.cos(a))} y2={round(16 + 3.4 * Math.sin(a))} stroke="#000080" strokeWidth="0.45" />;
            })}
            <circle cx="16" cy="16" r="0.8" fill="#000080" />
          </>
        )}
      </g>
    </svg>
  );
}
