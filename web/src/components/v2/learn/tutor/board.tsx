"use client";

import { AnimatePresence, m } from "motion/react";
import { ChevronDown, ChevronUp, PenLine } from "lucide-react";
import { wordIndexOf, type Visual } from "@/lib/v2/learn/tutor-plan";
import { cn } from "@/lib/utils";
import { hand } from "./fonts";
import { VisualView } from "./visuals";

/**
 * The tutor's board: a panel beside the lesson where each point is drawn as
 * a diagram while it is spoken. On wide screens it sits in the right-hand
 * margin (over the lesson spine, which isn't needed while the tutor drives);
 * on narrower ones it stacks above the dock.
 *
 * A diagram's parts appear as the voice reaches the words that mention them:
 * `spoken` is how many words of `say` have started, and a part with `at`
 * shows once the first word of `at` has.
 */

export type BoardLayout =
  | { mode: "side"; left: number; top: number; width: number; maxHeight: number }
  | { mode: "stack"; bottom: number; width: number; maxHeight: number };

export function Board({
  layout,
  visual,
  vkey,
  say,
  spoken,
  kicker,
  note,
  collapsed,
  onToggle,
  ref,
}: {
  layout: BoardLayout;
  visual: Visual | null;
  /** Changes when a new diagram replaces the old one. */
  vkey: string;
  /** The line the diagram's cues refer to. */
  say: string;
  spoken: number;
  /** Section name above the title. */
  kicker: string;
  /** A margin note that had no room on the page. */
  note: string | null;
  collapsed: boolean;
  onToggle: () => void;
  ref?: React.Ref<HTMLDivElement>;
}) {
  const shown = (at?: string) => {
    if (!at) return true;
    const i = wordIndexOf(say, at);
    return i < 0 || spoken > i;
  };
  const pos: React.CSSProperties =
    layout.mode === "side"
      ? { left: layout.left, top: layout.top, width: layout.width, maxHeight: layout.maxHeight }
      : { left: "50%", bottom: layout.bottom, width: layout.width, maxHeight: layout.maxHeight, translate: "-50% 0" };

  return (
    <m.aside
      ref={ref}
      aria-label="Tutor board"
      initial={{ opacity: 0, x: layout.mode === "side" ? 24 : 0, y: layout.mode === "stack" ? 16 : 0 }}
      animate={{ opacity: 1, x: 0, y: 0 }}
      exit={{ opacity: 0, x: layout.mode === "side" ? 24 : 0, y: layout.mode === "stack" ? 12 : 0 }}
      transition={{ type: "spring", stiffness: 320, damping: 32 }}
      className="pointer-events-auto fixed z-[58] flex flex-col overflow-hidden rounded-[24px] border border-[rgb(255_255_255/0.08)] bg-[rgb(10_10_8/0.9)] text-[#f3f0e4] shadow-[0_30px_80px_-24px_rgba(0,0,0,0.7)] backdrop-blur-2xl"
      style={pos}
    >
      <div className="flex items-center gap-2 px-4 pb-1 pt-3">
        <span className="lv2-mono min-w-0 flex-1 truncate text-[10px] uppercase text-[#8f8b80]">{kicker}</span>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Show the board" : "Hide the board"}
          title={collapsed ? "Show the board" : "Hide the board"}
          className="-mr-1.5 flex h-7 w-7 items-center justify-center rounded-full text-[#c6c2b4] transition-colors hover:bg-[rgb(255_255_255/0.08)] hover:text-white"
        >
          {collapsed !== (layout.mode === "stack") ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
      </div>
      {collapsed ? (
        <p className="truncate px-4 pb-3 text-[13.5px] font-semibold">{visual?.title ?? "Board"}</p>
      ) : (
        // Its own height cap (the board's, less the 44px header): iOS Safari doesn't shrink a flex child to a
        // container that has only a max-height, so without it the body overflowed the card and never scrolled.
        <div
          className="lv2-board-scroll @container min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-4 pb-4"
          style={{ maxHeight: layout.maxHeight - 44 }}
        >
          <AnimatePresence mode="wait" initial={false}>
            {visual && (
              <m.div
                key={vkey}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.28, ease: [0.2, 0.8, 0.2, 1] }}
              >
                <h3 className="mb-3 text-[15.5px] font-semibold leading-snug tracking-[-0.02em]">{visual.title}</h3>
                <VisualView v={visual} shown={shown} />
                {visual.caption && (
                  <m.p
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ delay: 0.6 }}
                    className={cn(hand.className, "mt-3 text-[20px] leading-[1.05] text-[#d6ff2e]")}
                  >
                    {visual.caption}
                  </m.p>
                )}
              </m.div>
            )}
          </AnimatePresence>
          <AnimatePresence>
            {note && (
              <m.p
                key={note}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className={cn(hand.className, "mt-3 flex items-center gap-2 border-t border-dashed border-[rgb(255_255_255/0.12)] pt-2.5 text-[21px] leading-none text-[#ff7a4f]")}
              >
                <PenLine size={14} className="shrink-0" aria-hidden />
                {note}
              </m.p>
            )}
          </AnimatePresence>
        </div>
      )}
    </m.aside>
  );
}
