"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { AnimatePresence, m } from "motion/react";
import { Check, ListOrdered, MessageCircleQuestion, Mic, MicOff, Pause, Play, RotateCcw, SkipForward, Volume2, X } from "lucide-react";
import { clarify, micOn, useClarify } from "@/lib/v2/clarify/bus";
import { MicPrompt } from "../clarify/mic-prompt";
import {
  wordIndexOf,
  type MarkKind,
  type StepAudio,
  type Target,
  type TutorPlan,
  type TutorStep,
  type Visual,
} from "@/lib/v2/learn/tutor-plan";
import { readTutorPosition, saveTutorPosition, useTutorPositions } from "@/lib/v2/learn/progress";
import { clearCoachAuth, useCoachUser } from "@/lib/session";
import { AccountGate, type AccountGateReason } from "@/components/v2/account";
import { cn } from "@/lib/utils";
import { TUTOR_VOICES, useTutorVoice, type TutorVoice } from "@/lib/v2/learn/tutor-voice";
import { VoicePicker } from "./voice-picker";
import { Board, type BoardLayout } from "./board";
import { hand } from "./fonts";
import {
  arrowPath,
  boxPath,
  circlePath,
  findRange,
  highlightPath,
  lineBoxes,
  nearestOn,
  openAround,
  pageObstacles,
  placeNote,
  searchAnchor,
  underlinePath,
  type Box,
} from "./ink";
import { clipAncestors, clipRect, insetFor, topReserve, unionBox, visibleFraction } from "./anchor-geom.mjs";
import { Orb, type OrbMode } from "./orb";
import { requestReveal } from "./reveal";
import {
  TUTOR_CONTROL_EVENT,
  TUTOR_STATE_EVENT,
  type TutorControlDetail,
  type TutorStateDetail,
} from "@/lib/v2/learn/tutor-control";

/**
 * A teacher that lives on the lesson page and walks the lesson's teaching
 * plan (from the courses API) top to bottom, one chapter
 * per page section.
 *
 * For each point it scrolls to the passage and plays the line's pre-rendered
 * clip (Bulbul, made on first play by the API; the
 * browser's own voice if a clip is missing). A pen glides over and draws on
 * the page: first the point's own target, then each cue at the moment the
 * voice reaches the words that mention it, using the clip's word timings. The
 * board beside the lesson draws the point as a diagram, its parts appearing
 * as they are mentioned.
 *
 * Margin notes go only where they cover nothing (text, code, diagrams); when
 * there's no room they're written on the board instead. Marks build up within
 * a chapter and are wiped at the next one. Chapters can be skipped or replayed
 * from the dock, and the last chapter started is remembered per lesson.
 *
 * The ink lives in an absolutely positioned layer over the whole document, so
 * it scrolls with the text. It never takes pointer events.
 *
 * Practise items (plans keyed "practise/…", src/lib/v2/learn/tutor-plan.ts)
 * use the same tutor as the "Teach me" overview of their workspace
 * (./teach-slot.tsx): it starts when mounted (`autoStart`), has no launcher of
 * its own (`launcher="none"`), lays the board out against the workspace's task
 * pane (`anchor`) and tells the page when it closes (`onClose`; Esc closes it).
 * Before each practise target it asks the page to reveal it (./reveal.ts: a
 * closed tab, a folded pane or Disclosure) and scrolls the pane that holds it;
 * under reduced motion its marks appear already drawn. Lessons pass none of
 * these props, so they behave as before.
 */

/** Speaking pace for estimates when a line has no clip. Matches scripts/tutor/lib.mjs. */
const WPM = 150;

type Mark = {
  id: number;
  kind: Exclude<MarkKind, "none">;
  d: string;
  /** Highlighter stroke width, matched to the line height. */
  width?: number;
  /** The area the stroke covers, so notes can avoid it. */
  bbox: Box;
  note?: { text: string; x: number; y: number; w: number; h: number; arrow: string | null };
  /** A note that had no room on the page; written on the board. */
  boardNote?: string;
  /** What the mark is drawn on, so a practise page can keep it there as panes scroll and reflow. */
  anchor?: Anchor;
  /** The anchor's box (layer coordinates) the stroke `d` was built from. */
  at?: Box;
  /** The anchor's box when the mark was drawn: the note and its arrow were placed against it. */
  at0?: Box;
  seed?: number;
};

/**
 * A mark's target: the phrase's live Range (or the element's contents), the element it was found in, whether the
 * stroke goes round the element itself, and which occurrence of the phrase it was (to find it again once a tab that
 * unmounted it shows again).
 */
type Anchor = { range: Range; el: Element; whole: boolean; target: Target; nth: number };

/**
 * Where a practise mark is now relative to where it was drawn: its stroke's offset, its note's offset, the clip of
 * the pane that holds its target, and whether it is hidden (its target scrolled out of view or went with a tab).
 */
type Live = { dx: number; dy: number; nx: number; ny: number; gone: boolean; clipEls: Element[] | null; noteInPane?: boolean };

type Phase = "idle" | "loading" | "chapter" | "playing" | "paused" | "done";
/** Which line of the step is being spoken: the point, the margin note, or the board. */
type Beat = "main" | "note" | "board";
/** One spoken line and its clip. */
type Line = { say: string; audio?: StepAudio };
/** The caption for a line: what the clip says (its own language), else the English line. */
const shownOf = (l: Line) => l.audio?.text?.trim() || l.say;
/** A clip that fails to load in a non-English lesson is fetched again after these waits, then skipped. */
const CLIP_RETRY_MS = [1000, 3000];
/** A clip as a blob URL, or why the API would not give it: 401 signed out, 429 allowance used, 503 voice budget. */
type ClipError = { error: 401 | 429 | 503 | "other"; message: string };
type Clip = { url: string } | ClipError;
/** A line not recorded yet points at the API's narration endpoint, which needs an account; recorded clips are public media. */
const isNarrationEndpoint = (src: string) => src.includes("/courses/narration/");
/** sessionStorage flags: "Read without voice" was chosen; the mid-lesson voice modal was shown. */
const VOICE_OFF_KEY = "heyy-tutor-voice-off";
const VOICE_ASKED_KEY = "heyy-tutor-voice-asked";
const sessionFlag = (k: string) => {
  try {
    return sessionStorage.getItem(k) === "1";
  } catch {
    return false;
  }
};
const setSessionFlag = (k: string) => {
  try {
    sessionStorage.setItem(k, "1");
  } catch { }
};
type Step = TutorStep & {
  chapter: number;
  inChapter: number;
  /** What the board shows during this step: its own diagram or one kept from earlier. */
  board: { v: Visual; say: string; key: string } | null;
  ownBoard: boolean;
};
type ChapterMeta = { id: string; title: string; start: number; count: number; min: number };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const frames = (n = 2) =>
  new Promise<void>((r) => {
    const go = (k: number) => (k ? requestAnimationFrame(() => go(k - 1)) : r());
    go(n);
  });
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const DRAW_MS: Record<Mark["kind"], number> = { circle: 1150, underline: 850, highlight: 900, box: 1400 };
/** How long the chapter title card holds before the first point. */
const CARD_MS = 1500;
/** Scroll, settle and the pause after each point, for time estimates. */
const STEP_OVERHEAD_S = 1.5;
/** The pen sets off this long before a cue's words, so the stroke lands on them. */
const CUE_LEAD_MS = 450;
const NOTE_PX = 24;
/** Fixed top bar height. */
const TOP_BAR = 64;
/** Below this width (Tailwind's `sm`) the tutor uses its phone layout: compact dock, board folded at the foot. */
const PHONE = 640;

/** An empty WAV, played on the start tap to unlock the shared audio element on iOS. */
const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

/**
 * Start times (ms) of each word when a clip has no recorded timings: spread
 * the duration by characters, with pauses after commas and full stops.
 */


function estimateTimes(parts: string[], durationMs: number): number[] {
  const weight = parts.map((w) => w.length + 2 + (/[,;:]$/.test(w) ? 4 : /[.!?]$/.test(w) ? 9 : 0));
  const total = weight.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  return weight.map((wt) => {
    const t = (acc / total) * durationMs;
    acc += wt;
    return Math.round(t);
  });
}

/** Does the step write any margin note: its own (beside a mark) or one on a cue? */
const hasNotes = (s: TutorStep) => (!!s.note && s.mark !== "none") || !!s.cues?.some((c) => c.note);

/**
 * Browser voices close to the recorded one (a female voice), best first,
 * for lines that aren't recorded yet. Names differ by platform: macOS and iOS, Chrome, then Windows and Edge.
 */
const FALLBACK_VOICES = [
  "Samantha", "Ava", "Allison", "Susan", "Zoe", "Nicky",
  "Google US English", "Google UK English Female",
  "Microsoft Aria", "Microsoft Jenny", "Microsoft Ava", "Microsoft Emma", "Microsoft Zira",
  "Serena", "Karen", "Moira", "Tessa", "Victoria",
];

/** The best available browser voice for unrecorded lines, or null to use the default. */
function fallbackVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const voices = speechSynthesis.getVoices().filter((v) => /^en([-_]|$)/i.test(v.lang));
  for (const name of FALLBACK_VOICES) {
    const v = voices.find((x) => x.name === name || x.name.startsWith(`${name} `) || x.name.startsWith(`${name} (`));
    if (v) return v;
  }
  return voices.find((v) => /female/i.test(v.name)) ?? null;
}

/**
 * A step's spoken lines in teaching order: the point, then its notes, then its board, each with its clip in the
 * chosen voice (the Indian clip where the line has one, else the plan's own).
 */
/** Audio lines fetched ahead of the one playing. */
const PREFETCH_AHEAD = 2;

function linesOf(s: TutorStep, voice: TutorVoice = "us"): (Line & { beat: Beat })[] {
  const pick = (a?: StepAudio, inA?: StepAudio) => (voice === "in" ? (inA ?? a) : a);
  const out: (Line & { beat: Beat })[] = [{ beat: "main", say: s.say, audio: pick(s.audio, s.audioIn) }];
  if (s.noteSay?.trim() && hasNotes(s)) out.push({ beat: "note", say: s.noteSay, audio: pick(s.noteAudio, s.noteAudioIn) });
  if (s.boardSay?.trim() && s.visual !== "keep") out.push({ beat: "board", say: s.boardSay, audio: pick(s.boardAudio, s.boardAudioIn) });
  return out;
}

/** Is the element rendered (not display:none or visibility:hidden, e.g. a pane hidden with CSS on a phone)? */
const isShown = (el: Element) =>
  typeof el.checkVisibility !== "function" || el.checkVisibility({ checkVisibilityCSS: true });

/** The visitor asked for reduced motion (practise plans jump instead of gliding, and marks appear drawn). */
const reducedMotion = () =>
  typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** The nearest ancestor that scrolls on its own (a workspace pane), or null when the document scrolls. */
function scrollBoxOf(el: Element): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return null;
}

/** Wait until `el` stops moving or resizing (a tab switching in, a Disclosure opening), up to ~1 s. */
async function settle(get: () => Element | null) {
  let last = "";
  let still = 0;
  for (let i = 0; i < 60 && still < 3; i++) {
    await frames(1);
    const r = get()?.getBoundingClientRect();
    const k = r ? `${Math.round(r.top)}:${Math.round(r.height)}` : "none";
    still = k === last ? still + 1 : 0;
    last = k;
  }
}

/**
 * Wait for a pane's smooth scroll to finish: its `scrollend`, or its scrollTop reaching `want`, then still for 2
 * frames (up to ~1.25 s). Measuring before then puts a mark where the text was mid-scroll.
 */
async function scrollSettled(box: HTMLElement, want: number) {
  let ended = false;
  const onEnd = () => (ended = true);
  box.addEventListener("scrollend", onEnd, { once: true });
  let last = Number.NaN;
  let still = 0;
  for (let i = 0; i < 75 && still < 2; i++) {
    await frames(1);
    const y = box.scrollTop;
    const there = ended || Math.abs(y - want) < 1.5;
    still = there && Math.abs(y - last) < 0.5 ? still + 1 : 0;
    last = y;
  }
  box.removeEventListener("scrollend", onEnd);
}

const GROW: Record<Mark["kind"], [number, number]> = { circle: [22, 16], box: [18, 16], underline: [8, 10], highlight: [4, 2] };

/** A mark's stroke over its target's line boxes (layer coordinates): the path, the area it covers, its width. */
function strokeOf(kind: Mark["kind"], lines: Box[], seed: number) {
  const all = unionBox(lines) as Box;
  const d =
    kind === "circle"
      ? circlePath(all, seed)
      : kind === "underline"
        ? underlinePath(lines, seed)
        : kind === "highlight"
          ? highlightPath(lines, seed)
          : boxPath(all, seed);
  const grow = GROW[kind];
  const bbox = { x: all.x - grow[0], y: all.y - grow[1], w: all.w + 2 * grow[0], h: all.h + 2 * grow[1] };
  return { all, d, bbox, width: kind === "highlight" ? Math.max(14, lines[0].h * 0.8) : undefined };
}

/** The arrow from a margin note to its mark, when the note sits far enough off to need one. */
function noteArrow(bbox: Box, nb: Box): string | null {
  const [mx, my] = nearestOn(bbox, nb.x + nb.w / 2, nb.y + nb.h / 2);
  const [nx, ny] = nearestOn(nb, mx, my);
  return Math.hypot(mx - nx, my - ny) > 16 ? arrowPath([nx, ny], [mx, my]) : null;
}

const queryOrNull = (sel: string) => {
  try {
    return document.querySelector(sel);
  } catch {
    return null;
  }
};

/** The `n`th occurrence (0-based) of `text` in `scope`, as findRange matches it. */
function nthRange(scope: Element, text: string, n: number): Range | null {
  let r = findRange(scope, text);
  for (let k = 0; r && k < n; k++) {
    const from = document.createRange();
    from.setStart(r.endContainer, r.endOffset);
    const next = findRange(scope, text, from);
    // findRange starts over from the top when nothing follows: there is no further occurrence.
    if (!next || next.compareBoundaryPoints(Range.START_TO_START, r) <= 0) return null;
    r = next;
  }
  return r;
}

/** Which occurrence of `text` in `scope` `range` is (0 when it can't tell). */
function nthOf(scope: Element, text: string, range: Range): number {
  let r = findRange(scope, text);
  for (let n = 0; r && n < 50; n++) {
    if (r.compareBoundaryPoints(Range.START_TO_START, range) === 0) return n;
    const from = document.createRange();
    from.setStart(r.endContainer, r.endOffset);
    const next = findRange(scope, text, from);
    if (!next || next.compareBoundaryPoints(Range.START_TO_START, r) <= 0) break;
    r = next;
  }
  return 0;
}

/** Is the anchor's text still in the page (a tab switch unmounts it; its Range then collapses or detaches)? */
const anchorAttached = (a: Anchor) =>
  a.el.isConnected && a.range.startContainer.isConnected && a.range.endContainer.isConnected && (a.whole || !a.range.collapsed);

/** Find a detached anchor's target again (the tab that held it shows again). False when it isn't there. */
function reattach(a: Anchor): boolean {
  const scope = queryOrNull(a.target.in);
  if (!scope) return false;
  let range: Range | null;
  if (a.target.text) range = nthRange(scope, a.target.text, a.nth);
  else {
    range = document.createRange();
    range.selectNodeContents(scope);
  }
  if (!range) return false;
  a.el = scope;
  a.range = range;
  return true;
}

/** The anchor's box now (client coordinates), or null when it is hidden or has no size. */
function anchorRects(a: Anchor): DOMRect[] | null {
  if (!anchorAttached(a) || a.el.closest("[hidden]") || !isShown(a.el)) return null;
  const textEl = a.whole ? a.el : a.range.startContainer.parentElement;
  if (textEl && textEl !== a.el && !isShown(textEl)) return null;
  const rects = a.whole ? [a.el.getBoundingClientRect()] : lineBoxes(a.range);
  return rects.length && rects.some((r) => r.width > 0 && r.height > 0) ? rects : null;
}

/** The sticky or fixed top bars that cover the top of the screen (a workspace's header on a phone). */
const headerReserve = () =>
  topReserve(
    [...document.querySelectorAll("header")].map((h) => ({ rect: h.getBoundingClientRect(), position: getComputedStyle(h).position })),
  );

/** The recorded voice's volume while the learner talks over it (Hey Coach ducking). */
const DUCK_VOLUME = 0.2;

export function LessonTutor({
  plan,
  lessonKey,
  anchor = "article",
  autoStart = false,
  launcher: launcherMode = "pill",
  onClose,
  lang,
}: {
  plan: TutorPlan;
  lessonKey: string;
  /** Selector of the box the board and margin notes are laid out against (a lesson's <article>). */
  anchor?: string;
  /** Start as soon as it mounts, at chapter 0 or the saved resume point (the page's own button was the click). */
  autoStart?: boolean;
  /** "none": no launcher pill; the page has its own button (./teach-slot.tsx). */
  launcher?: "pill" | "none";
  /** Told when the learner stops the tutor (the dock's ✕, or Esc on a practise page). */
  onClose?: () => void;
  /** The lesson's language ("mr-IN"). Not English: a clip that won't load is skipped, never read in an English voice. */
  lang?: string;
}) {
  const english = !lang || /^en/i.test(lang);
  /** null when signed out: unrecorded lines need an account (the "needs an account" modal, ../../account.tsx). */
  const account = useCoachUser();
  /** The modal on screen. `later`: what "Read without voice" / OK does when it means more than resuming. */
  const [gate, setGate] = useState<{ reason: AccountGateReason; message?: string; later?: () => void } | null>(null);
  /** The voice budget ran out (503): a short note above the dock, not a modal. */
  const [resting, setResting] = useState(false);
  /** Captions only for this run: the API said no to a clip (401, 429) or the learner chose to read without voice. */
  const muted = useRef(false);
  /** The modal paused the lesson, so closing it resumes it. */
  const gatePaused = useRef(false);
  const allowanceShown = useRef(false);
  const restingShown = useRef(false);
  const practise = plan.lesson.startsWith("practise/");
  /** The learner's voice (tutor-voice.ts); the plan's default until they choose. Only offered with an Indian recording. */
  const pickedVoice = useTutorVoice(plan.defaultVoice ?? "us");
  const tutorVoice: TutorVoice = plan.voiceIn ? pickedVoice : "us";
  const voiceNames = plan.voiceNames ? { ...TUTOR_VOICES, ...plan.voiceNames } : undefined;
  /** The voice for the running loop: a switch mid-lesson takes effect from the next line. */
  const voiceRef = useRef(tutorVoice);
  useEffect(() => {
    voiceRef.current = tutorVoice;
  }, [tutorVoice]);
  const { steps, chapters, totalMin, allRecorded } = useMemo(() => {
    const steps: Step[] = [];
    let board: Step["board"] = null;
    const chapters: ChapterMeta[] = plan.chapters.map((c, ci) => {
      const start = steps.length;
      let sec = CARD_MS / 1000;
      c.steps.forEach((s, si) => {
        const own = s.visual !== "keep";
        // A board with its own line reveals as that line names its parts.
        if (s.visual !== "keep") board = { v: s.visual, say: s.boardSay ?? s.say, key: `${ci}-${si}` };
        steps.push({ ...s, chapter: ci, inChapter: si, board, ownBoard: own });
        for (const l of linesOf(s, tutorVoice)) {
          const words = l.say.split(/\s+/).filter(Boolean).length;
          sec += l.audio ? l.audio.ms / 1000 : (words / WPM) * 60;
        }
        sec += STEP_OVERHEAD_S;
      });
      return { id: c.id, title: c.title, start, count: c.steps.length, min: Math.max(1, Math.round(sec / 60)) };
    });
    // Sum of the rounded chapter times, so the menu and launcher agree.
    const totalMin = chapters.reduce((n, c) => n + c.min, 0);
    return { steps, chapters, totalMin, allRecorded: steps.every((s) => linesOf(s, tutorVoice).every((l) => l.audio)) };
  }, [plan, tutorVoice]);

  const saved = readTutorPosition(useTutorPositions(), lessonKey, plan.version);
  const resumeAt = saved && !saved.done && saved.chapter > 0 && saved.chapter < chapters.length ? saved.chapter : 0;
  const startTitle =
    resumeAt > 0
      ? `Pick up at chapter ${resumeAt + 1}`
      : saved?.done
        ? "Teach me again"
        : plan.preview
          ? "Teach me the opening"
          : "Teach me this lesson";

  const [phase, setPhase] = useState<Phase>("idle");
  /** Hey Coach (../clarify): mic and Ask live on this pill and dock when the lesson has it. */
  const hc = useClarify();
  const hcMic = micOn(hc.mic);
  const [index, setIndex] = useState(0);
  const [beat, setBeat] = useState<Beat>("main");
  /** The marks whose margin notes are being explained, so the page can show which ones. */
  const [noteFocus, setNoteFocus] = useState<number[]>([]);
  const [words, setWords] = useState(0);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [fading, setFading] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [layerH, setLayerH] = useState(0);
  const [pen, setPen] = useState({ x: 0, y: 0, on: false, drawing: false });
  const [voice, setVoice] = useState<"recorded" | "browser" | "captions" | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [boardNote, setBoardNote] = useState<string | null>(null);
  const [boardCollapsed, setBoardCollapsed] = useState(false);
  const [layout, setLayout] = useState<BoardLayout | null>(null);
  /** On phones the board sits at the screen's foot and the dock rides just above it: the dock's `bottom`, in px. */
  const [dockBottom, setDockBottom] = useState<number | null>(null);
  /** The chapter menu's height cap: the room between the top bar and the dock. */
  const [menuMax, setMenuMax] = useState<number | null>(null);
  const captionBox = useRef<HTMLDivElement | null>(null);
  const [dockEl, setDockEl] = useState<HTMLDivElement | null>(null);
  const [boardEl, setBoardEl] = useState<HTMLDivElement | null>(null);

  const level = useRef(0);
  const audioCtx = useRef<AudioContext | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const current = useRef<HTMLAudioElement | null>(null);
  /**
   * One audio element for every line. iOS (every browser there is WebKit) only lets an element play without a new
   * tap if that same element was started by a tap, so a fresh `new Audio()` per line is refused after the first few
   * seconds. It is unlocked in ensureAudio (inside the tap) and reused, with its src swapped per line.
   */
  const player = useRef<HTMLAudioElement | null>(null);
  const playerWired = useRef(false);
  const clips = useRef(new Map<string, Promise<Clip>>());
  const pathEls = useRef(new Map<number, SVGPathElement>());
  const layer = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const run = useRef(0); // bumps on stop or jump, so stale loops exit
  const skip = useRef<(() => void) | null>(null);
  const skipRequested = useRef(false);
  const paused = useRef(false);
  const resumeWaiters = useRef<(() => void)[]>([]);
  const markSeq = useRef(0);
  /** The last phrase found in each scope this chapter, for searchAnchor. */
  const lastMark = useRef(new Map<Element, Range>());
  const marksRef = useRef<Mark[]>([]);
  /** Practise pages: where each mark is now relative to where it was drawn (see the anchor tracker below). */
  const live = useRef(new Map<number, Live>());
  /** The mark the pen is on, and whether at its stroke or its note, so the pen moves with it. */
  const penFollow = useRef<{ id: number; part: "stroke" | "note" } | null>(null);
  /** The mark being drawn now: its stroke is never rebuilt mid-stroke. */
  const drawingId = useRef(0);
  /** Asks the anchor tracker to re-place the marks on the next frame (a no-op on lessons). */
  const scheduleAnchor = useRef<() => void>(() => { });
  /** Screen geometry the pen works within: where targets scroll to, what the dock and board cover. */
  const geo = useRef({ scrollTo: 260, bottomReserve: 180, noteRight: Infinity });

  useEffect(() => setHost(document.querySelector<HTMLElement>(".lv2")), []);

  const active = phase !== "idle";

  // Phones show the captions in a two-line window: keep the word being spoken on its lower line (or the top line,
  // at the start), sliding up a line as the voice moves on. Wider screens show the whole line, so this is a no-op.
  useLayoutEffect(() => {
    const box = captionBox.current;
    if (!box || box.scrollHeight <= box.clientHeight + 1) {
      if (box) box.scrollTop = 0;
      return;
    }
    // The last word spoken so far (the caption marks spoken words with data-on).
    const spoken = box.querySelectorAll<HTMLElement>("[data-on]");
    const w = spoken[spoken.length - 1];
    const line = parseFloat(getComputedStyle(box).lineHeight) || 20;
    const top = w ? w.offsetTop : 0; // the box is `relative`, so this is from its top
    const want = Math.max(0, Math.min(top - line, box.scrollHeight - box.clientHeight));
    if (Math.abs(want - box.scrollTop) > 1) box.scrollTo({ top: want, behavior: reducedMotion() ? "auto" : "smooth" });
  }, [words, index, beat, phase]);

  // On a phone each run starts with the board folded to its title, so it doesn't cover the lesson; a tap opens it.
  useEffect(() => {
    if (active && window.innerWidth < PHONE) setBoardCollapsed(true);
  }, [active]);

  // The ink layer spans the document; keep it as tall as the page as quiz
  // answers open and diagrams render.
  useEffect(() => {
    if (!active) return;
    const ro = new ResizeObserver(() => setLayerH(document.documentElement.scrollHeight));
    ro.observe(document.body);
    return () => ro.disconnect();
  }, [active]);

  /* ── Board placement ────────────────────────────────────────────────── */

  // Beside the article when the right margin has room; otherwise above the dock.
  const relayout = useCallback(() => {
    const art = document.querySelector(anchor)?.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dockH = dockEl?.offsetHeight ?? 120;
    const dockW = dockEl?.offsetWidth ?? Math.min(740, vw - 32);
    const dockTop = vh - (vw >= 640 ? 28 : 20) - dockH;
    const dockRight = (vw + dockW) / 2;
    const avail = art ? vw - art.right - 16 - 20 : 0;
    if (art && avail >= 260) {
      const width = Math.min(420, avail);
      const left = vw - 16 - width;
      const top = 72;
      const bottom = left >= dockRight + 8 ? vh - 16 : dockTop - 12;
      setLayout({ mode: "side", left, top, width, maxHeight: Math.max(200, bottom - top) });
      setDockBottom(null);
      setMenuMax(null);
      geo.current = { scrollTo: vh * 0.3, bottomReserve: vh - dockTop + 12, noteRight: left - 14 };
    } else if (vw < PHONE) {
      // Phone: the board is a strip at the very foot (folded to its title by default), the compact dock just above
      // it, so the lesson keeps the rest of the screen. Opening the board lifts the dock with it.
      const width = vw - 24;
      const bottom = 12;
      const maxHeight = Math.round(Math.max(150, Math.min(vh * 0.4, 320)));
      setLayout({ mode: "stack", bottom, width, maxHeight });
      const boardH = boardEl?.offsetHeight ?? (boardCollapsed ? 64 : maxHeight);
      const lift = bottom + boardH + 8;
      setDockBottom(lift);
      // Room above the dock, under the top bar, less the menu's 12px gap.
      setMenuMax(Math.max(160, Math.min(560, vh - lift - dockH - 12 - TOP_BAR - 8)));
      geo.current = { scrollTo: TOP_BAR + 20, bottomReserve: lift + dockH + 12, noteRight: Infinity };
    } else {
      setDockBottom(null);
      setMenuMax(null);
      const width = Math.min(740, vw - 24);
      const bottom = vh - dockTop + 8;
      const maxHeight = Math.round(Math.max(150, Math.min(vh * 0.36, 320)));
      setLayout({ mode: "stack", bottom, width, maxHeight });
      const boardH = boardEl?.offsetHeight ?? (boardCollapsed ? 64 : maxHeight);
      geo.current = { scrollTo: TOP_BAR + 20, bottomReserve: bottom + boardH + 12, noteRight: Infinity };
    }
  }, [dockEl, boardEl, boardCollapsed, anchor]);

  // While active, the page gives the board the rail's column (see v2.css).
  useLayoutEffect(() => {
    if (!active || !host) return;
    host.setAttribute("data-tutoring", "");
    return () => host.removeAttribute("data-tutoring");
  }, [active, host]);

  useLayoutEffect(() => {
    if (!active) return;
    // After the data-tutoring effect above, so the widened rail is measured.
    relayout();
    const ro = new ResizeObserver(relayout);
    if (dockEl) ro.observe(dockEl);
    if (boardEl) ro.observe(boardEl);
    const article = document.querySelector(anchor);
    if (article) ro.observe(article);
    window.addEventListener("resize", relayout);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", relayout);
    };
  }, [active, relayout, dockEl, boardEl, anchor]);

  // A practise page: Esc stops the tutor (the chapter menu, when open, takes Esc first).
  const stopRef = useRef<() => void>(() => { });
  useEffect(() => {
    if (!active || !practise) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || menuOpen || e.defaultPrevented) return;
      e.preventDefault();
      stopRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, practise, menuOpen]);

  // Chapter menu: close on Escape or a click outside it.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        menuButton.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !menuButton.current?.contains(t)) setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [menuOpen]);

  /* ── Audio ──────────────────────────────────────────────────────────── */

  /** A pre-rendered clip as a blob URL (fetched once, kept for replays). */
  const fetchClip = useCallback((src: string) => {
    let p = clips.current.get(src);
    if (!p) {
      p = fetch(src)
        .then(async (r): Promise<Clip> => {
          if (r.ok) return { url: URL.createObjectURL(await r.blob()) };
          const j = (await r.json().catch(() => null)) as { message?: unknown } | null;
          const st = r.status;
          return {
            error: st === 401 ? 401 : st === 429 ? 429 : st === 503 ? 503 : "other",
            message: typeof j?.message === "string" ? j.message : "",
          };
        })
        .catch((): Clip => ({ error: "other", message: "" }));
      clips.current.set(src, p);
    }
    return p;
  }, []);

  /**
   * A clip the API refused. 401 (signed out) and 429 (allowance used) switch this run to captions only and, the first
   * time, pause on the modal; 503 (voice budget) shows a note and the lesson goes on (English falls back to the
   * browser's voice). Anything else is treated like a network error.
   */
  const clipRefused = useCallback((c: ClipError) => {
    if (c.error === 503) {
      if (!restingShown.current) {
        restingShown.current = true;
        setResting(true);
      }
      return;
    }
    if (c.error !== 401 && c.error !== 429) return;
    muted.current = true;
    if (c.error === 401) {
      clearCoachAuth();
      if (sessionFlag(VOICE_OFF_KEY) || sessionFlag(VOICE_ASKED_KEY)) return;
      setSessionFlag(VOICE_ASKED_KEY);
    } else {
      if (allowanceShown.current) return;
      allowanceShown.current = true;
    }
    gatePaused.current = true;
    paused.current = true;
    level.current = 0;
    setPhase("paused");
    setGate({ reason: c.error === 401 ? "voice" : "allowance", message: c.message || undefined });
  }, []);

  useEffect(() => {
    if (!resting) return;
    const t = window.setTimeout(() => setResting(false), 6000);
    return () => window.clearTimeout(t);
  }, [resting]);

  /**
   * Fetches the clip of step `from`'s first line and at most PREFETCH_AHEAD lines after it, never the whole lesson:
   * a clip is made (and paid for) the first time anyone fetches it.
   */
  const prefetch = useCallback(
    (from: number) => {
      if (muted.current) return;
      let left = 1 + PREFETCH_AHEAD;
      for (let k = from; k < steps.length && left > 0; k++)
        for (const l of linesOf(steps[k], voiceRef.current)) {
          if (left-- <= 0) break;
          if (l.audio?.src) fetchClip(l.audio.src);
        }
    },
    [steps, fetchClip],
  );

  /**
   * Speak one line and resolve when it ends (or is skipped). Reports progress
   * as (ms into the line, start time of every word), which drives captions,
   * cues and the board.
   */
  const speak = useCallback(
    async (s: Line, token: number, onStart: () => void, onTime: (ms: number, times: number[]) => void) => {
      // Captions follow what the voice says (`shownOf`); cues and the board count the words of `say`, so a clip in
      // another language reports its timings to them in proportion.
      const parts = shownOf(s).trim().split(/\s+/);
      const total = parts.length;
      const sayTotal = s.say.trim().split(/\s+/).length;
      const toSay = (t: number[]) =>
        sayTotal === total ? t : Array.from({ length: sayTotal }, (_, i) => t[Math.min(total - 1, Math.floor((i * total) / sayTotal))]);
      // Another language: a clip that fails is fetched again (1 s, then 3 s), never read out in an English voice.
      const local = !english || Boolean(s.audio?.text);
      let clip: Clip | null = s.audio && !muted.current ? await fetchClip(s.audio.src) : null;
      // 401 and 429 are answers, not glitches: never retried.
      if (s.audio && clip && "error" in clip && clip.error !== 401 && clip.error !== 429 && local)
        for (const wait of CLIP_RETRY_MS) {
          await sleep(wait);
          if (run.current !== token) return;
          clips.current.delete(s.audio.src);
          clip = await fetchClip(s.audio.src);
          if ("url" in clip) break;
        }
      if (run.current !== token) return;
      if (clip && "error" in clip) {
        clipRefused(clip);
        // The modal (if it opened) holds the lesson here until it closes.
        await waitWhilePaused();
        if (run.current !== token) return;
      }
      const url = clip && "url" in clip ? clip.url : null;

      if (url) {
        setVoice("recorded");
        const audio = player.current ?? new Audio();
        audio.src = url;
        audio.volume = ducked.current ? DUCK_VOLUME : 1;
        current.current = audio;
        const ctx = audioCtx.current;
        if (ctx && analyser.current && !playerWired.current) {
          try {
            ctx.createMediaElementSource(audio).connect(analyser.current);
          } catch { }
          if (audio === player.current) playerWired.current = true;
        }
        // iOS suspends the context after interruptions (lock screen, calls); a suspended graph plays silence.
        if (ctx && ctx.state !== "running") await ctx.resume().catch(() => { });
        if (run.current !== token) return;
        let times = s.audio?.w && s.audio.w.length === total ? s.audio.w : null;
        let sayTimes: number[] | null = null;
        await new Promise<void>((resolve) => {
          let raf = 0;
          const done = () => {
            cancelAnimationFrame(raf);
            resolve();
          };
          const tick = () => {
            const ms = audio.currentTime * 1000;
            if (!times && audio.duration > 0) times = estimateTimes(parts, audio.duration * 1000);
            if (times) {
              let n = 0;
              while (n < total && times[n] <= ms + 40) n++;
              setWords(n);
              sayTimes ??= toSay(times);
              onTime(ms, sayTimes);
            }
            raf = requestAnimationFrame(tick);
          };
          audio.onended = done;
          audio.onerror = done;
          skip.current = () => {
            audio.pause();
            done();
          };
          audio
            .play()
            .then(() => {
              onStart();
              tick();
            })
            .catch(done);
        });
        if (current.current === audio) current.current = null;
        if (run.current === token) setWords(total);
        return;
      }

      if (muted.current || (s.audio && local)) {
        // Captions only (no account, allowance used), or the clip still won't load: the caption runs word by word at
        // speaking pace (so cues and the board follow it), holding while paused, then the lesson goes on.
        setVoice("captions");
        const times = estimateTimes(parts, (total / WPM) * 60_000);
        const sayTimes = toSay(times);
        const end = times[total - 1] + 900;
        onStart();
        await new Promise<void>((resolve) => {
          let ms = 0;
          const iv = setInterval(() => {
            if (paused.current) return;
            ms += 100;
            let n = 0;
            while (n < total && times[n] <= ms) n++;
            setWords(n);
            onTime(ms, sayTimes);
            if (ms >= end) done();
          }, 100);
          const done = () => {
            clearInterval(iv);
            resolve();
          };
          skip.current = done;
        });
        if (run.current === token) setWords(total);
        return;
      }
      // Fallback: the browser's own voice, with a fake loudness for the orb.
      setVoice("browser");
      const times = estimateTimes(parts, (total / (WPM * 1.02)) * 60_000);
      await new Promise<void>((resolve) => {
        if (!("speechSynthesis" in window)) {
          onStart();
          const t = setTimeout(resolve, times[total - 1] + 600);
          skip.current = () => {
            clearTimeout(t);
            resolve();
          };
          return;
        }
        const u = new SpeechSynthesisUtterance(s.say);
        u.rate = 1.02;
        // Keep the tutor sounding like itself: a voice close to the recorded one, not the system default.
        const fv = fallbackVoice();
        if (fv) {
          u.voice = fv;
          u.lang = fv.lang;
        }
        const pulse = setInterval(() => (level.current = 0.35 + Math.random() * 0.4), 90);
        u.onstart = onStart;
        u.onboundary = (e) => {
          if (e.name !== "word") return;
          const n = s.say.slice(0, e.charIndex).trim() ? s.say.slice(0, e.charIndex).trim().split(/\s+/).length : 0;
          setWords(n + 1);
          onTime(times[Math.min(n, total - 1)], times);
        };
        const done = () => {
          clearInterval(pulse);
          level.current = 0;
          resolve();
        };
        u.onend = done;
        u.onerror = done;
        skip.current = () => {
          speechSynthesis.cancel();
          done();
        };
        speechSynthesis.speak(u);
      });
      if (run.current === token) setWords(total);
    },
    [fetchClip, english, clipRefused],
  );

  /* ── Ink ────────────────────────────────────────────────────────────── */

  const toLayer = useCallback((r: DOMRect | Box): Box => {
    const base = layer.current?.getBoundingClientRect() ?? new DOMRect();
    const x = "left" in r ? r.left : r.x;
    const y = "top" in r ? r.top : r.y;
    const w = "width" in r ? r.width : r.w;
    const h = "height" in r ? r.height : r.h;
    return { x: x - base.left, y: y - base.top, w, h };
  }, []);

  const waitWhilePaused = () =>
    paused.current ? new Promise<void>((r) => resumeWaiters.current.push(r)) : Promise.resolve();

  /** A pause that "Next point" can cut short. */
  const hold = (ms: number) =>
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      skip.current = () => {
        clearTimeout(t);
        resolve();
      };
    });

  /** Animate one mark's stroke with the pen riding its tip. */
  const draw = useCallback(async (mark: Mark, token: number) => {
    if (run.current !== token) return;
    marksRef.current = [...marksRef.current, mark];
    setMarks(marksRef.current);
    drawingId.current = mark.id;
    penFollow.current = { id: mark.id, part: "stroke" };
    await frames();
    // Its clip and position, from its first frame on.
    scheduleAnchor.current();
    const el = pathEls.current.get(mark.id);
    if (!el || run.current !== token) {
      drawingId.current = 0;
      return;
    }
    const len = el.getTotalLength();
    el.style.strokeDasharray = `${len}`;
    // Reduced motion on a practise page: the mark is there, drawn, with no pen gliding over it.
    if (practise && reducedMotion()) {
      el.style.strokeDashoffset = "0";
      drawingId.current = 0;
      setPen((p) => ({ ...p, on: false, drawing: false }));
      if (mark.boardNote && run.current === token) setBoardNote(mark.boardNote);
      return;
    }
    el.style.strokeDashoffset = `${len}`;

    // Glide to the start point, then draw.
    const p0 = el.getPointAtLength(0);
    setPen({ x: p0.x, y: p0.y, on: true, drawing: false });
    await sleep(420);
    const dur = DRAW_MS[mark.kind];
    const t0 = performance.now();
    await new Promise<void>((resolve) => {
      const step = (now: number) => {
        if (run.current !== token) return resolve();
        const t = Math.min(1, (now - t0) / dur);
        const k = ease(t);
        el.style.strokeDashoffset = `${len * (1 - k)}`;
        const p = el.getPointAtLength(len * k);
        setPen({ x: p.x, y: p.y, on: true, drawing: true });
        if (t < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
    if (drawingId.current === mark.id) drawingId.current = 0;
    // A stroke whose target re-wrapped while it was drawn is rebuilt now.
    scheduleAnchor.current();
    setPen((p) => ({ ...p, drawing: false }));
    if (mark.boardNote && run.current === token) setBoardNote(mark.boardNote);
  }, [practise]);

  /** Fade the chapter's marks out, then drop them. */
  const clearInk = useCallback(async (token: number) => {
    setFading(true);
    setPen((p) => ({ ...p, on: false }));
    await sleep(450);
    if (run.current !== token) return;
    marksRef.current = [];
    live.current.clear();
    penFollow.current = null;
    setMarks([]);
    setBoardNote(null);
    setFading(false);
  }, []);

  /** Width of a margin note in the pen's handwriting. */
  const measureNote = useCallback((text: string) => {
    const c = document.createElement("canvas").getContext("2d");
    const family = layer.current ? getComputedStyle(layer.current).fontFamily : "cursive";
    if (!c) return { w: text.length * 11 + 12, h: NOTE_PX + 8 };
    c.font = `600 ${NOTE_PX}px ${family}`;
    return { w: Math.ceil(c.measureText(text).width) + 14, h: NOTE_PX + 10 };
  }, []);

  /**
   * Find a target on the page, bring it into view, and turn it into a mark
   * (or nothing). `scroll: "if-needed"` (for cues) only scrolls when the target
   * is off screen, so a list being marked item by item doesn't jump around.
   */
  const locate = useCallback(
    async (
      target: Target,
      kind: MarkKind,
      noteText: string | undefined,
      token: number,
      scroll: "always" | "if-needed",
      units?: readonly string[],
    ): Promise<Mark | null> => {
      let scope: Element | null = null;
      const query = () => {
        try {
          return document.querySelector(target.in);
        } catch {
          return null;
        }
      };
      scope = query();
      // A practise page keeps sections in tabs, folded panes and Disclosures: ask it to show the one that holds the
      // target (a no-op when it already shows), let it settle, then look again.
      if (practise) {
        const before = !scope || scope.closest("[hidden]") || !isShown(scope);
        requestReveal(target.in);
        await frames(before ? 3 : 1);
        if (run.current !== token) return null;
        await settle(query);
        if (run.current !== token) return null;
        scope = query();
      }
      if (!scope) {
        return null;
      }
      let range: Range | null = null;
      if (target.text) {
        range = findRange(scope, target.text, searchAnchor(scope, units, lastMark.current.get(scope)));
        if (range) lastMark.current.set(scope, range);
      } else {
        range = document.createRange();
        range.selectNodeContents(scope);
      }
      // Text in a collapsed <details> is opened first.
      let opened = openAround(range && target.text ? range.startContainer.parentElement : scope);
      if (!target.text)
        scope.querySelectorAll("details").forEach((d) => {
          if (!d.open) {
            d.open = true;
            opened = true;
          }
        });
      if (opened) await frames(3);

      const first = (range && target.text ? range : scope).getBoundingClientRect();
      const g = geo.current;
      const vh = window.innerHeight;
      const offscreen = first.top < TOP_BAR + 8 || first.top > vh - g.bottomReserve - 24;
      // A workspace pane scrolls on its own (the document doesn't): scroll the pane that holds the target instead.
      const box = practise ? scrollBoxOf(range && target.text ? (range.startContainer.parentElement ?? scope) : scope) : null;
      if (box) {
        const br = box.getBoundingClientRect();
        const top = Math.max(br.top + 12, g.scrollTo);
        const off = first.top < Math.max(br.top, TOP_BAR) + 8 || first.top > Math.min(br.bottom, vh - g.bottomReserve) - 24;
        if (scroll === "always" || off) {
          const want = Math.min(Math.max(0, box.scrollTop + first.top - top), box.scrollHeight - box.clientHeight);
          box.scrollBy({ top: first.top - top, behavior: reducedMotion() ? "auto" : "smooth" });
          if (Math.abs(want - box.scrollTop) >= 1) await scrollSettled(box, want);
          await settle(() => scope);
        }
      } else if (scroll === "always" || offscreen) {
        window.scrollTo({
          top: first.top + window.scrollY - g.scrollTo,
          // Chrome smooth-scrolls a script's scroll even under reduced motion; practise plans jump instead.
          behavior: practise && reducedMotion() ? "auto" : "smooth",
        });
        // Wait for the smooth scroll to settle.
        let lastY = -1;
        for (let i = 0; i < 40; i++) {
          await sleep(50);
          if (Math.abs(window.scrollY - lastY) < 1) break;
          lastY = window.scrollY;
        }
      }
      // A missing phrase points at the section but marks nothing, rather than
      // drawing around the whole of it.
      if (run.current !== token || kind === "none" || !range) return null;

      // Whole-element targets (no phrase) circle or box the element itself, so
      // screen-reader-only text inside it doesn't skew the shape.
      const whole = !target.text;
      const round = whole && (kind === "box" || kind === "circle");
      const lines = (round ? [scope.getBoundingClientRect()] : lineBoxes(range)).map(toLayer);
      if (!lines.length) return null;
      const id = ++markSeq.current;
      const seed = id * 977;
      const { all, d, bbox, width } = strokeOf(kind, lines, seed);

      const mark: Mark = { id, kind, d, bbox, width };
      mark.anchor = { range, el: scope, whole: round, target, nth: target.text ? nthOf(scope, target.text, range) : 0 };
      mark.at = all;
      mark.at0 = all;
      mark.seed = seed;
      if (noteText) {
        // Only where it covers nothing: text, code, diagrams, other marks and
        // notes, and nothing under the top bar, the dock or the board.
        const article = document.querySelector(anchor);
        const art = article?.getBoundingClientRect();
        const base = layer.current?.getBoundingClientRect();
        if (article && art && base) {
          const size = measureNote(noteText);
          const obstacles: Box[] = pageObstacles(article, first).map(toLayer);
          for (const mk of marksRef.current) {
            // Where earlier marks are now (on a practise page they follow their targets); hidden ones cover nothing.
            const lv = live.current.get(mk.id);
            if (lv?.gone) continue;
            const o = lv ?? { dx: 0, dy: 0, nx: 0, ny: 0 };
            obstacles.push(o.dx || o.dy ? { ...mk.bbox, x: mk.bbox.x + o.dx, y: mk.bbox.y + o.dy } : mk.bbox);
            if (mk.note) obstacles.push({ x: mk.note.x + o.nx, y: mk.note.y + o.ny, w: mk.note.w, h: mk.note.h });
          }
          obstacles.push(bbox);
          const left = art.left - 8;
          const right = Math.min(g.noteRight, art.right + 24, window.innerWidth - 8);
          const bounds: Box = { x: left - base.left, y: TOP_BAR + 4 - base.top, w: right - left, h: vh - g.bottomReserve - TOP_BAR - 4 };
          const spot = placeNote(bbox, size, obstacles, bounds);
          if (spot) {
            const nb = { x: spot.x, y: spot.y, w: size.w, h: size.h };
            mark.note = { text: noteText, ...nb, arrow: noteArrow(bbox, nb) };
          } else mark.boardNote = noteText;
        } else mark.boardNote = noteText;
      }
      return mark;
    },
    [toLayer, measureNote, practise, anchor],
  );

  /* ── Practise pages: marks stay on their targets ────────────────────── */

  // A workspace scrolls its panes, not the document, and its panes resize, fold and switch tabs. So on a practise page
  // each mark follows its target: on the frame after anything moves, every stroke and note is translated by how far
  // its target has moved, clipped to the pane that holds it, and faded out while its target is out of view or gone (a
  // closed tab, a folded pane). A target that re-wraps (a pane resized) gets its stroke rebuilt. Transforms and clips
  // are written straight to the DOM; React renders only for a rebuild. A lesson scrolls the document, and the ink
  // layer with it, so none of this runs there.
  const anchorRO = useRef<ResizeObserver | null>(null);
  const reanchor = useCallback(() => {
    const lay = layer.current;
    if (!lay) return;
    const base = lay.getBoundingClientRect();
    const toL = (b: Box): Box => ({ x: b.x - base.left, y: b.y - base.top, w: b.w, h: b.h });
    const fromRect = (r: DOMRect): Box => ({ x: r.left, y: r.top, w: r.width, h: r.height });
    const view = { w: window.innerWidth, h: window.innerHeight, top: headerReserve() };
    const viewClip = toL({ x: 0, y: view.top, w: view.w, h: view.h - view.top });
    let rebuilt = false;
    const next = marksRef.current.map((mk) => {
      const a = mk.anchor;
      if (!a || !mk.at || !mk.at0) return mk;
      let st = live.current.get(mk.id);
      if (!st) {
        st = { dx: 0, dy: 0, nx: 0, ny: 0, gone: false, clipEls: null };
        live.current.set(mk.id, st);
      }
      if (!anchorAttached(a) && reattach(a)) st.clipEls = null;
      const rects = anchorRects(a);
      let out = mk;
      let clip: Box | null = null;
      if (rects) {
        if (!st.clipEls) {
          st.clipEls = clipAncestors(a.whole ? a.el : (a.range.startContainer.parentElement ?? a.el), getComputedStyle);
          anchorRO.current?.observe(a.el);
          if (st.clipEls[0]) anchorRO.current?.observe(st.clipEls[0]);
        }
        const client = clipRect(st.clipEls as HTMLElement[], view);
        const union = unionBox(rects.map(fromRect)) as Box;
        if (client && visibleFraction(union, client) >= 0.3) clip = toL(client);
        const now = toL(union);
        const at = mk.at;
        if (clip && (Math.abs(now.w - at.w) > 2 || Math.abs(now.h - at.h) > 2) && drawingId.current !== mk.id) {
          // Re-wrapped (a pane resized, a font swapped): the stroke is drawn again over the new lines, at once.
          const s = strokeOf(mk.kind, rects.map((r) => toL(fromRect(r))), mk.seed ?? mk.id * 977);
          out = { ...mk, d: s.d, bbox: s.bbox, width: s.width, at: s.all };
          if (mk.note) {
            // The note keeps its place against the target's corner; its arrow points at the new stroke.
            const bb = { ...s.bbox, x: s.bbox.x - (s.all.x - mk.at0.x), y: s.bbox.y - (s.all.y - mk.at0.y) };
            out.note = { ...mk.note, arrow: noteArrow(bb, mk.note) };
          }
          const p = pathEls.current.get(mk.id);
          if (p) {
            p.setAttribute("d", s.d);
            if (s.width) p.setAttribute("stroke-width", String(s.width));
            p.style.strokeDasharray = `${p.getTotalLength()}`;
            p.style.strokeDashoffset = "0";
          }
          rebuilt = true;
        }
        if (clip) {
          st.dx = now.x - (out.at as Box).x;
          st.dy = now.y - (out.at as Box).y;
          st.nx = now.x - mk.at0.x;
          st.ny = now.y - mk.at0.y;
        }
      }
      st.gone = !clip;
      const g = lay.querySelector(`g[data-mark-id="${mk.id}"]`);
      if (g) {
        g.toggleAttribute("data-gone", st.gone);
        g.querySelector("[data-mark-stroke]")?.setAttribute("transform", `translate(${st.dx} ${st.dy})`);
        g.querySelector("[data-mark-arrow]")?.setAttribute("transform", `translate(${st.nx} ${st.ny})`);
        const r = g.querySelector("clipPath rect");
        if (r && clip) {
          r.setAttribute("x", String(clip.x));
          r.setAttribute("y", String(clip.y));
          r.setAttribute("width", String(clip.w));
          r.setAttribute("height", String(clip.h));
        }
      }
      const n = lay.querySelector<HTMLElement>(`[data-mark-note="${mk.id}"]`);
      if (n && out.note) {
        n.toggleAttribute("data-gone", st.gone);
        n.style.transform = `translate3d(${st.nx}px, ${st.ny}px, 0)`;
        if (clip) {
          const nb = { x: out.note.x + st.nx, y: out.note.y + st.ny, w: out.note.w, h: out.note.h };
          // A note written inside the target's pane is cut at the pane's edges with its mark; one in the margin
          // beside it only at the screen's.
          st.noteInPane ??= visibleFraction(nb, clip) > 0.9;
          n.style.clipPath = insetFor(nb.x, nb.y, st.noteInPane ? clip : viewClip);
        }
      }
      return out;
    });
    if (rebuilt) {
      marksRef.current = next;
      setMarks(next);
    }
    // The pen rides the mark it is drawing (or the note it points at), and hides with it.
    const po = lay.querySelector<HTMLElement>("[data-pen-offset]");
    if (po) {
      const pf = penFollow.current;
      const st = pf ? live.current.get(pf.id) : undefined;
      const x = st && pf ? (pf.part === "note" ? st.nx : st.dx) : 0;
      const y = st && pf ? (pf.part === "note" ? st.ny : st.dy) : 0;
      po.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      po.toggleAttribute("data-gone", !!st?.gone);
    }
  }, []);

  const reanchorRef = useRef(reanchor);
  useEffect(() => {
    reanchorRef.current = reanchor;
  });

  useLayoutEffect(() => {
    if (!active || !practise) return;
    let raf = 0;
    const schedule = () => {
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          reanchorRef.current();
        });
    };
    // The panes' overflow can change with the layout (a breakpoint, a fold): look for the clipping panes again.
    const relook = () => {
      live.current.forEach((st) => (st.clipEls = null));
      schedule();
    };
    // The tutor's own dock, board and ink change every frame while it talks; they never move a target.
    const mine = (t: Node | EventTarget | null) => {
      const el = t instanceof Element ? t : t instanceof Node ? t.parentElement : null;
      return !!el?.closest('[data-tutor-ink], [role="region"][aria-label="Task tutor"], aside[aria-label="Tutor board"]');
    };
    const onEvent = (e: Event) => {
      if (!mine(e.target)) schedule();
    };
    scheduleAnchor.current = schedule;
    const ro = new ResizeObserver(schedule);
    anchorRO.current = ro;
    const box = document.querySelector(anchor);
    if (box) ro.observe(box);
    const main = document.getElementById("main");
    if (main) ro.observe(main);
    // Tab switches, Disclosures, streamed messages and anything else that adds, removes or restyles content.
    const mo = new MutationObserver((recs) => {
      if (recs.some((r) => !mine(r.target))) schedule();
    });
    mo.observe(main ?? document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["hidden", "open", "class", "style", "aria-selected", "data-state"],
    });
    // Folding a pane and the splitters' widths live on <html>.
    const root = new MutationObserver(relook);
    root.observe(document.documentElement, { attributes: true, attributeFilter: ["data-lab-left", "data-lab-right", "data-lab-anim", "style", "class"] });
    document.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", relook);
    document.fonts?.addEventListener?.("loadingdone", schedule);
    document.addEventListener("transitionend", onEvent, true);
    document.addEventListener("animationend", onEvent, true);
    schedule();
    return () => {
      cancelAnimationFrame(raf);
      scheduleAnchor.current = () => { };
      anchorRO.current = null;
      ro.disconnect();
      mo.disconnect();
      root.disconnect();
      document.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", relook);
      document.fonts?.removeEventListener?.("loadingdone", schedule);
      document.removeEventListener("transitionend", onEvent, true);
      document.removeEventListener("animationend", onEvent, true);
    };
  }, [active, practise, anchor]);

  /* ── The lesson loop ────────────────────────────────────────────────── */

  const play = useCallback(
    async (from: number, token: number, clearFirst: boolean) => {
      const stale = () => run.current !== token;
      for (let i = from; i < steps.length; i++) {
        if (stale()) return;
        await waitWhilePaused();
        if (stale()) return;
        const s = steps[i];

        if (i === from || s.chapter !== steps[i - 1].chapter) {
          // Repeated phrases are searched for from the last mark; a chapter
          // starts afresh (Core concepts chapters anchor on their H3s).
          lastMark.current.clear();
          saveTutorPosition(lessonKey, { v: plan.version, chapter: s.chapter, done: false });
          if (i !== from || clearFirst) await clearInk(token);
          if (stale()) return;
          if (s.inChapter === 0) {
            setIndex(i);
            setBeat("main");
            setNoteFocus([]);
            setWords(0);
            setBoardNote(null);
            setPhase("chapter");
            prefetch(i);
            await hold(CARD_MS);
            if (stale()) return;
            await waitWhilePaused();
            if (stale()) return;
          }
        }

        setIndex(i);
        setBeat("main");
        setNoteFocus([]);
        setWords(0);
        setBoardNote(null);
        prefetch(i);
        setPhase("loading");
        const mark = await locate(s.find, s.mark, s.note, token, "always", s.covers?.units);
        if (stale()) return;
        await waitWhilePaused();
        if (stale()) return;

        // Marks draw one after another; cues join the queue as their words come up.
        const cues = (s.cues ?? []).map((c) => ({ c, w: wordIndexOf(s.say, c.at) })).filter((x) => x.w >= 0);
        let fired = 0;
        const live = { skipped: false };
        let chain: Promise<void> = Promise.resolve();
        const enqueue = (fn: () => Promise<void>) => {
          chain = chain.then(() => (stale() || live.skipped ? undefined : fn())).catch(() => { });
        };
        // Every mark of this step that wrote a margin note, for the note beat.
        const noted: Mark[] = mark && (mark.note || mark.boardNote) ? [mark] : [];
        const fire = (k: number) => {
          const { c } = cues[k];
          enqueue(async () => {
            const mk = await locate(c.find, c.mark, c.note, token, "if-needed", s.covers?.units);
            if (mk && !stale() && !live.skipped) {
              await draw(mk, token);
              if (mk.note || mk.boardNote) noted.push(mk);
            }
          });
        };
        skipRequested.current = false;
        await speak(
          linesOf(s, voiceRef.current)[0],
          token,
          () => {
            setPhase(paused.current ? "paused" : "playing");
            if (mark) enqueue(() => sleep(450).then(() => draw(mark, token)));
          },
          (ms, times) => {
            while (fired < cues.length && ms >= times[cues[fired].w] - CUE_LEAD_MS) fire(fired++);
          },
        );
        if (stale()) return;
        if (skipRequested.current) live.skipped = true;
        // Any cue at the very end of the line still gets drawn.
        while (!live.skipped && fired < cues.length) fire(fired++);
        await chain;
        if (stale()) return;

        // Then the step's other beats: what its margin notes mean, then a walk
        // through the board. Notes are only explained if at least one was
        // actually written (on the page or, without room, on the board).
        // "Next" skips whatever is left of the step.
        if (!live.skipped) {
          for (const l of linesOf(s, voiceRef.current).slice(1)) {
            if (l.beat === "note" && !noted.length) continue;
            await sleep(350);
            if (stale()) return;
            await waitWhilePaused();
            if (stale()) return;
            setBeat(l.beat);
            setWords(0);
            if (l.beat === "note") {
              setNoteFocus(noted.map((mk) => mk.id));
              // The pen points at the first note on the page while the notes are explained.
              const withNote = noted.find((mk) => mk.note);
              const nt = withNote?.note;
              if (withNote && nt) {
                penFollow.current = { id: withNote.id, part: "note" };
                scheduleAnchor.current();
                setPen((p) => ({ ...p, x: nt.x + 10, y: nt.y + nt.h + 2, on: true, drawing: false }));
              }
            } else setNoteFocus([]);
            skipRequested.current = false;
            await speak(l, token, () => setPhase(paused.current ? "paused" : "playing"), () => { });
            if (stale()) return;
            if (skipRequested.current) break;
          }
          setNoteFocus([]);
        }
        await sleep(300);
      }
      if (stale()) return;
      setPhase("done");
      setPen((p) => ({ ...p, on: false }));
      saveTutorPosition(lessonKey, { v: plan.version, chapter: 0, done: true });
    },
    [steps, lessonKey, plan.version, prefetch, locate, speak, draw, clearInk],
  );

  /** The audio graph must be created inside a click, for autoplay rules. */
  const ensureAudio = async () => {
    // Unlock the shared element synchronously, while the tap still counts as a user gesture.
    if (!player.current) {
      const a = new Audio();
      a.setAttribute("playsinline", "");
      a.preload = "auto";
      player.current = a;
    }
    if (player.current.paused && !current.current) {
      player.current.src = SILENT_WAV;
      player.current.play().catch(() => { });
    }
    // Browsers load their voice list lazily; asking now means it's ready by the first unrecorded line.
    if ("speechSynthesis" in window) speechSynthesis.getVoices();
    if (!audioCtx.current) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      const an = ctx.createAnalyser();
      an.fftSize = 256;
      an.smoothingTimeConstant = 0.6;
      an.connect(ctx.destination);
      audioCtx.current = ctx;
      analyser.current = an;
      const buf = new Uint8Array(an.frequencyBinCount);
      const loop = () => {
        an.getByteFrequencyData(buf);
        let sum = 0;
        for (let i = 2; i < 48; i++) sum += buf[i];
        if (current.current) level.current = sum / (46 * 255);
        requestAnimationFrame(loop);
      };
      loop();
    }
    await audioCtx.current.resume();
  };

  /** Silence whatever is speaking and release anything waiting on pause. */
  const halt = () => {
    skip.current?.();
    skip.current = null;
    current.current?.pause();
    current.current = null;
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    paused.current = false;
    resumeWaiters.current.splice(0).forEach((r) => r());
    level.current = 0;
  };

  const start = async (chapter: number) => {
    // Captions only needs no audio: don't wait on an audio context the browser may keep suspended.
    if (muted.current) void ensureAudio().catch(() => { });
    else await ensureAudio();
    setLayerH(document.documentElement.scrollHeight);
    marksRef.current = [];
    live.current.clear();
    penFollow.current = null;
    setMarks([]);
    setFading(false);
    setBoardNote(null);
    paused.current = false;
    const token = ++run.current;
    setIndex(chapters[chapter]?.start ?? 0);
    setPhase("loading");
    // Let the dock and board mount and measure before the first scroll.
    await frames(3);
    if (run.current === token) play(chapters[chapter]?.start ?? 0, token, false);
  };

  /**
   * Play pressed. A signed-out visitor whose first line is not recorded yet gets the "needs an account" modal first,
   * instead of a silent start; "Read without voice" then starts captions-only (and is remembered for this session).
   */
  const begin = (chapter: number) => {
    const first = steps[chapters[chapter]?.start ?? 0];
    const src = first ? linesOf(first, voiceRef.current)[0]?.audio?.src : undefined;
    const signedOut = account === null;
    const voiceOff = signedOut && sessionFlag(VOICE_OFF_KEY);
    muted.current = voiceOff;
    allowanceShown.current = false;
    if (signedOut && !voiceOff && src && isNarrationEndpoint(src)) {
      // Unlock audio inside this tap, so "Read without voice" or a later sign-in still has it.
      void ensureAudio().catch(() => { });
      setGate({
        reason: "voice",
        later: () => {
          setSessionFlag(VOICE_OFF_KEY);
          muted.current = true;
          void start(chapter);
        },
      });
      return;
    }
    void start(chapter);
  };

  const closeGate = (later: boolean) => {
    const g = gate;
    setGate(null);
    if (later && g?.later) return g.later();
    if (g?.reason === "voice" && gatePaused.current) setSessionFlag(VOICE_OFF_KEY);
    if (gatePaused.current) {
      gatePaused.current = false;
      paused.current = false;
      resumeWaiters.current.splice(0).forEach((r) => r());
      setPhase("playing");
    }
  };

  const jumpTo = (chapter: number) => {
    setMenuOpen(false);
    const token = ++run.current;
    halt();
    setPen((p) => ({ ...p, on: false }));
    setPhase("loading");
    play(chapters[chapter].start, token, true);
  };

  const stop = () => {
    run.current++;
    halt();
    setMenuOpen(false);
    setPhase("idle");
    setPen((p) => ({ ...p, on: false }));
    setTimeout(() => {
      marksRef.current = [];
      live.current.clear();
      penFollow.current = null;
      setMarks([]);
      setFading(false);
      setBoardNote(null);
    }, 400);
    onClose?.();
  };

  // Started by the page's own button (./teach-slot.tsx): play from the resume point straight away, once per mount.
  // A timer, so a development double mount starts it once.
  const startRef = useRef<(chapter: number) => void>(() => { });
  const resumeRef = useRef(resumeAt);
  useEffect(() => {
    stopRef.current = stop;
    startRef.current = begin;
    resumeRef.current = resumeAt;
  });
  useEffect(() => {
    if (!autoStart) return;
    const t = window.setTimeout(() => startRef.current(resumeRef.current), 0);
    return () => window.clearTimeout(t);
  }, [autoStart]);

  const togglePause = () => {
    if (paused.current) {
      paused.current = false;
      current.current?.play();
      if ("speechSynthesis" in window) speechSynthesis.resume();
      resumeWaiters.current.splice(0).forEach((r) => r());
      setPhase("playing");
    } else {
      paused.current = true;
      current.current?.pause();
      if ("speechSynthesis" in window) speechSynthesis.pause();
      level.current = 0;
      setPhase("paused");
    }
  };

  const next = () => {
    skipRequested.current = true;
    skip.current?.();
  };

  // "Hey Coach" (../clarify) pauses the lesson while it answers a question, then resumes it. It only ever resumes a
  // lesson it paused itself (`handled`), so a learner's own pause is never undone.
  const playingChapter = phase === "idle" ? null : (chapters[steps[index]?.chapter ?? -1]?.id ?? null);
  const control = useRef({ phase, togglePause });
  /** Lowered while the learner talks over the tutor (Hey Coach's mic heard speech). */
  const ducked = useRef(false);
  useEffect(() => {
    control.current = { phase, togglePause };
  });
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<TutorControlDetail>).detail;
      if (!d) return;
      const c = control.current;
      if (d.action === "duck" || d.action === "unduck") {
        ducked.current = d.action === "duck";
        const a = current.current ?? player.current;
        if (a) a.volume = ducked.current ? DUCK_VOLUME : 1;
        d.handled = true;
        return;
      }
      if (d.action === "pause" && c.phase === "playing" && !paused.current) {
        c.togglePause();
        d.handled = true;
      } else if (d.action === "resume" && c.phase === "paused" && paused.current) {
        c.togglePause();
        d.handled = true;
      }
    };
    window.addEventListener(TUTOR_CONTROL_EVENT, on);
    return () => window.removeEventListener(TUTOR_CONTROL_EVENT, on);
  }, []);
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent<TutorStateDetail>(TUTOR_STATE_EVENT, { detail: { phase, chapterId: playingChapter } }),
    );
  }, [phase, playingChapter]);

  // On unmount (navigating away): stop talking, end any loop, free the clips.
  useEffect(() => {
    const urls = clips.current;
    const loop = run;
    const audio = current;
    return () => {
      loop.current++;
      audio.current?.pause();
      if ("speechSynthesis" in window) speechSynthesis.cancel();
      urls.forEach((p) => p.then((c) => "url" in c && URL.revokeObjectURL(c.url)));
    };
  }, []);

  /* ── Render ─────────────────────────────────────────────────────────── */

  const step = steps[index];
  const cur = step?.chapter ?? 0;
  const chapter = chapters[cur];
  // The line being spoken now: the point, its note, or its board.
  const lines = step ? linesOf(step, tutorVoice) : [];
  const lineAt = Math.max(0, lines.findIndex((l) => l.beat === beat));
  const lineSay = lines[lineAt]?.say ?? "";
  // The caption is what the voice says (a Hindi clip's own words); `words` counts those words.
  const lineShown = lines[lineAt] ? shownOf(lines[lineAt]) : "";
  const sayN = lineSay.split(/\s+/).filter(Boolean).length;
  const shownN = lineShown.split(/\s+/).filter(Boolean).length;
  /** `words` in words of `say`, which the progress bar and the board count. */
  const sayWords = shownN && sayN !== shownN ? Math.round((words * sayN) / shownN) : words;
  // Captions show only the sentence being spoken, karaoke-style, so the
  // current word never scrolls out of the dock.
  const sentences = lineShown.split(/(?<=[.!?।])\s+/);
  let before = 0;
  let sentence: string[] = [];
  let offset = 0;
  for (const s of sentences) {
    const w = s.split(/\s+/);
    sentence = w;
    offset = before;
    if (words < before + w.length) break;
    before += w.length;
  }
  // Progress through the step counts every beat, so the bar never runs backwards between them.
  const lineWords = lines.map((l) => l.say.split(/\s+/).filter(Boolean).length);
  const stepWords = Math.max(1, lineWords.reduce((a, b) => a + b, 0));
  const doneWords = lineWords.slice(0, lineAt).reduce((a, b) => a + b, 0) + sayWords;
  const stepFrac = phase === "playing" || phase === "paused" ? Math.min(1, doneWords / stepWords) : 0;
  const orbMode: OrbMode =
    phase === "loading" || phase === "chapter" ? "thinking" : phase === "playing" ? "speaking" : "idle";
  const status =
    phase === "done"
      ? "Done"
      : phase === "loading"
        ? "Finding the spot"
        : phase === "chapter"
          ? "New chapter"
          : phase === "paused"
            ? "Paused"
            : beat === "note"
              ? "The note"
              : beat === "board"
                ? "The board"
                : "Teaching";
  const board = step?.board ?? null;
  // A kept diagram is already fully drawn. An own one reveals with the voice:
  // with the board's own line, as that line names its parts (until then only
  // parts without a cue show); otherwise with the point's line.
  const boardSpoken = !step?.ownBoard || phase === "done"
    ? Infinity
    : step.boardSay?.trim()
      ? beat === "board"
        ? sayWords
        : 0
      : beat === "main"
        ? sayWords
        : Infinity;

  return (
    <>
      {/* Ink layer, over the whole document. */}
      {host &&
        active &&
        createPortal(
          <div
            ref={layer}
            aria-hidden
            data-tutor-ink
            // Clipped to the page: the pen's 96px box reaches ~84px right of its nib, and notes and stroke overshoot
            // can pass the right edge. Unclipped, that widens the document and iOS Safari zooms out and back while
            // the tutor draws near the edge.
            className={cn("pointer-events-none absolute left-0 top-0 z-40 w-full overflow-hidden", hand.className)}
            style={{ height: layerH }}
          >
            <div className="absolute inset-0 transition-opacity duration-[400ms]" style={{ opacity: fading ? 0 : 1 }}>
              <svg className="absolute inset-0 h-full w-full overflow-visible">
                {/* One group per mark: its stroke, then its note's arrow. On a practise page the anchor tracker moves
                    both and clips them to their target's pane (the clipPath's rect). The data attributes name the
                    target, for the anchor regression suite. */}
                {marks.map((mk) => (
                  <g
                    key={mk.id}
                    data-mark-id={mk.id}
                    data-tutor-target={mk.anchor?.target.in}
                    data-tutor-phrase={mk.anchor?.target.text ?? ""}
                    data-tutor-nth={mk.anchor?.nth}
                    data-tutor-whole={mk.anchor?.whole ? "" : undefined}
                    clipPath={practise ? `url(#tutor-clip-${mk.id})` : undefined}
                  >
                    <g data-mark-stroke>
                      <path
                        ref={(el) => {
                          if (el) pathEls.current.set(mk.id, el);
                          else pathEls.current.delete(mk.id);
                        }}
                        d={mk.d}
                        fill="none"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className={mk.kind === "highlight" ? "lv2-hl" : undefined}
                        stroke={mk.kind === "highlight" ? "var(--lv2-volt)" : "var(--lv2-ember)"}
                        strokeWidth={mk.kind === "highlight" ? mk.width : 3.2}
                        opacity={mk.kind === "highlight" ? 0.55 : 0.92}
                      />
                    </g>
                    {mk.note?.arrow && (
                      <g data-mark-arrow>
                        <path
                          d={mk.note.arrow}
                          fill="none"
                          stroke="var(--lv2-ember)"
                          strokeWidth={2.4}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="lv2-ink-arrow"
                          style={{ animationDelay: `${420 + DRAW_MS[mk.kind] + 500}ms` }}
                        />
                      </g>
                    )}
                    {practise && (
                      <clipPath id={`tutor-clip-${mk.id}`} clipPathUnits="userSpaceOnUse">
                        <rect x={-1e5} y={-1e5} width={2e5} height={2e5} />
                      </clipPath>
                    )}
                  </g>
                ))}
              </svg>
              {marks.map(
                (mk) =>
                  mk.note && (
                    // A zero-size corner at the note's spot: the anchor tracker moves and clips it on a practise
                    // page, leaving the note's own write-on clip and tilt alone.
                    <span key={`n${mk.id}`} data-mark-note={mk.id} className="absolute" style={{ left: mk.note.x, top: mk.note.y }}>
                      <span
                        className={cn(
                          "lv2-ink-note absolute left-0 top-0 flex w-max items-center whitespace-nowrap rounded-md px-[7px] leading-none text-[var(--lv2-ember-deep)] transition-[background-color,box-shadow] duration-300",
                          // The note being explained gets a soft ground, so it's clear which one the voice means.
                          noteFocus.includes(mk.id) && "bg-[rgb(var(--lv2-ember-rgb)/0.12)] shadow-[0_0_0_2px_rgb(var(--lv2-ember-rgb)/0.35)]",
                        )}
                        style={{
                          height: mk.note.h,
                          fontSize: NOTE_PX,
                          animationDelay: `${420 + DRAW_MS[mk.kind] + 100}ms`,
                        }}
                      >
                        {mk.note.text}
                      </span>
                    </span>
                  ),
              )}
            </div>

            {/* The pen. Its nib sits at (12, 88) of the 96px box, so the box is
                offset by that much to put the nib on the stroke. */}
            <div
              className="absolute left-0 top-0"
              style={{
                transform: `translate(${pen.x - 12}px, ${pen.y - 88}px)`,
                opacity: pen.on ? 1 : 0,
                transition: pen.drawing
                  ? "opacity 0.3s"
                  : "transform 420ms cubic-bezier(0.45,0,0.2,1), opacity 0.3s",
              }}
            >
              {/* On a practise page the anchor tracker offsets this by how far the pen's mark has moved. */}
              <div data-pen-offset>
                <svg width="96" height="96" viewBox="0 0 96 96" className="drop-shadow-[0_12px_14px_rgba(0,0,0,0.28)]">
                  <g
                    transform={`translate(12 88) rotate(${pen.drawing ? 36 : 28})`}
                    style={{ transition: "transform 0.35s" }}
                  >
                    {/* Drawn pointing down from the nib at the origin. */}
                    <path d="M0,0 L-5.5,-13 L5.5,-13 Z" fill="var(--lv2-ember)" />
                    <path d="M-5.5,-13 L5.5,-13 L6.5,-17 L-6.5,-17 Z" fill="#3a3934" />
                    <rect x="-6.5" y="-62" width="13" height="46" rx="3" fill="#141412" />
                    <rect x="-4" y="-58" width="2.5" height="36" rx="1.2" fill="rgba(255,255,255,0.22)" />
                    <rect x="-7" y="-76" width="14" height="16" rx="4" fill="var(--lv2-ember)" />
                    <rect x="4.5" y="-72" width="3" height="20" rx="1.5" fill="#d6ff2e" />
                  </g>
                </svg>
              </div>
            </div>
          </div>,
          host,
        )}

      {/* Edge glow while the tutor talks. */}
      <AnimatePresence>
        {active && (
          <m.div
            key="glow"
            aria-hidden
            initial={{ opacity: 0 }}
            animate={{ opacity: phase === "playing" ? 1 : 0.45 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.6 }}
            className="lv2-edge-glow pointer-events-none fixed inset-0 z-[45]"
          >
            <span className="lv2-glow-halo">
              <span className="lv2-glow-ring lv2-glow-wide" />
            </span>
            <span className="lv2-glow-ring" />
          </m.div>
        )}
      </AnimatePresence>

      {/* The board: this point, drawn. */}
      <AnimatePresence>
        {active && layout && (
          <Board
            key={layout.mode}
            ref={setBoardEl}
            layout={layout}
            visual={board?.v ?? null}
            vkey={board?.key ?? "none"}
            say={board?.say ?? ""}
            spoken={boardSpoken}
            kicker={`${chapter.title} · point ${Math.min((step?.inChapter ?? 0) + 1, chapter.count)} of ${chapter.count}`}
            note={boardNote}
            collapsed={boardCollapsed}
            onToggle={() => setBoardCollapsed((c) => !c)}
          />
        )}
      </AnimatePresence>

      {/* Launcher, then the dock. */}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-5 z-[60] flex flex-col items-center px-4 transition-[bottom] duration-300 ease-out sm:bottom-7"
        style={active && dockBottom != null ? { bottom: dockBottom } : undefined}
      >
        {!practise && (launcherMode !== "none" || active) && <MicPrompt />}
        {resting && active && (
          <p
            role="status"
            className="mb-2 rounded-full border border-[var(--lv2-line-strong)] bg-[rgb(var(--lv2-card-rgb)/0.96)] px-4 py-2 text-[13.5px] font-medium text-[var(--lv2-ink-2)] shadow-[0_16px_40px_-20px_rgb(var(--lv2-shadow-rgb)/0.6)] backdrop-blur-xl"
          >
            The voice is resting. Captions keep going.
          </p>
        )}
        <AnimatePresence mode="wait" initial={false}>
          {!active && launcherMode === "none" ? null : !active ? (
            <m.div
              key="launch"
              initial={{ opacity: 0, y: 20, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.92 }}
              transition={{ type: "spring", stiffness: 380, damping: 28 }}
              // Never wider than the screen: a long "pick up" line truncates instead of pushing the orb and the
              // start-over button off either edge.
              className="pointer-events-auto flex min-w-0 max-w-full items-center gap-1.5 sm:gap-2"
            >
              {/*
                The launcher. Motion, all CSS (v2.css, "Tutor launcher"): the tutor's colours turn slowly round the
                border, a light passes across now and then, rings leave the orb like a voice and a small wave moves
                beside the title. Hover brightens it all. With reduced motion everything rests on a still frame.
              */}
              <div className="lv2-tutor-cta group relative isolate min-w-0 rounded-full p-[1.5px] shadow-[0_24px_60px_-24px_rgb(var(--lv2-shadow-rgb)/0.7)] transition-transform duration-300 hover:-translate-y-0.5 has-[[data-start]:focus-visible]:outline has-[[data-start]:focus-visible]:outline-2 has-[[data-start]:focus-visible]:outline-offset-4 has-[[data-start]:focus-visible]:outline-[var(--lv2-ink)]">
                {/* The whole pill starts the tutor; the voice chip in its subline sits above this. */}
                <button
                  type="button"
                  data-start=""
                  onClick={() => begin(resumeAt)}
                  aria-label={`${startTitle}, ${chapters.length} chapters, about ${totalMin} min`}
                  className="absolute inset-0 cursor-pointer rounded-full focus-visible:outline-none"
                />
                {/* Content above the start button but click-through, except the voice chip (pointer-events-auto). */}
                <span aria-hidden className="lv2-tutor-halo pointer-events-none absolute -inset-1.5 -z-20 rounded-full" />
                <span aria-hidden className="lv2-tutor-ring pointer-events-none absolute inset-0 -z-10 rounded-full" />
                <span className="pointer-events-none relative z-[1] flex items-center gap-2.5 overflow-hidden rounded-full bg-[rgb(var(--lv2-card-rgb)/0.96)] py-2 pl-2 pr-2 backdrop-blur-xl sm:gap-3.5 sm:pr-2.5">
                  <span aria-hidden className="lv2-tutor-shine pointer-events-none absolute inset-y-0 left-0 w-1/3" />
                  <span className="relative shrink-0">
                    <span aria-hidden className="lv2-tutor-ripple pointer-events-none absolute inset-0 rounded-full" />
                    <span aria-hidden className="lv2-tutor-ripple pointer-events-none absolute inset-0 rounded-full" style={{ animationDelay: "1.2s" }} />
                    <Orb size={46} level={level} mode="idle" className="relative max-sm:size-10!" />
                  </span>
                  <span className="relative min-w-0 flex-1 text-left">
                    <span className="flex items-center gap-2.5 text-[15.5px] font-semibold leading-tight tracking-[-0.01em] text-[var(--lv2-ink)] sm:text-[16.5px]">
                      {startTitle}
                      <span aria-hidden className="hidden h-3.5 items-end gap-[2px] sm:flex">
                        {[0, 1, 2, 3, 4].map((i) => (
                          <span key={i} className="lv2-tutor-wave block h-full w-[3px] rounded-full" style={{ animationDelay: `${i * -0.18}s` }} />
                        ))}
                      </span>
                    </span>
                    {/* Ink and muted, not ember: the pill sits over the lesson, so ember text could drop below 4.5:1. */}
                    <span aria-hidden={!plan.voiceIn || undefined} className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] leading-tight text-[var(--lv2-muted)]">
                      {plan.draft && (
                        <span className="lv2-mono rounded-[5px] bg-[var(--lv2-chip)] px-1.5 py-[2px] text-[10.5px] uppercase text-[var(--lv2-volt)]">
                          Draft
                        </span>
                      )}
                      {resumeAt > 0 ? (
                        <>
                          <span className="min-w-0 max-w-full truncate">
                            {chapters[resumeAt].title} · {chapters.length - resumeAt} chapters left
                          </span>
                          {plan.voiceIn && <VoicePicker voice={tutorVoice} variant="inline" names={voiceNames} />}
                        </>
                      ) : (
                        <>
                          {/* Phones with the voice chip show "57 min · chip", so the line keeps to one row. */}
                          <span className={plan.voiceIn ? "max-sm:hidden" : undefined}>{chapters.length} chapters</span>
                          <span aria-hidden className={plan.voiceIn ? "max-sm:hidden" : undefined}>
                            ·
                          </span>
                          <span>
                            <span className={plan.voiceIn ? "max-sm:hidden" : undefined}>about </span>
                            {totalMin} min
                          </span>
                          {plan.voiceIn ? (
                            <>
                              <span aria-hidden>·</span>
                              {/* Who teaches, and where you change it. */}
                              <VoicePicker voice={tutorVoice} variant="inline" names={voiceNames} />
                            </>
                          ) : (
                            <>
                              {/* Voice on is the default; on phones the line keeps to one row without it. */}
                              <span aria-hidden className="hidden sm:inline">
                                ·
                              </span>
                              <span className="hidden items-center gap-1 sm:inline-flex">
                                <Volume2 size={13} aria-hidden /> voice on
                              </span>
                            </>
                          )}
                        </>
                      )}
                    </span>
                  </span>
                  <span className="relative ml-1 flex h-10 w-10 shrink-0 sm:h-11 sm:w-11 items-center justify-center rounded-full bg-[var(--lv2-volt)] text-[var(--lv2-on-pop)] shadow-[0_8px_20px_-8px_rgb(var(--lv2-volt-rgb)/0.9)] transition-transform duration-300 group-hover:scale-110">
                    <Play size={17} aria-hidden className="translate-x-[1px] fill-current" />
                  </span>
                </span>
              </div>
              {hc.available && (
                <>
                  <button
                    type="button"
                    onClick={() => clarify.toggleMic()}
                    aria-pressed={hcMic}
                    aria-label={hcMic ? "Turn off the Hey Coach mic" : "Turn on the Hey Coach mic"}
                    title={hcMic ? (hc.wakeReady ? "Mic on: say “Hey Coach”" : "Mic on") : "Turn on the mic for Hey Coach"}
                    className={cn(
                      "relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border sm:h-12 sm:w-12 shadow-[0_20px_50px_-20px_rgb(var(--lv2-shadow-rgb)/0.6)] backdrop-blur-xl transition-colors",
                      hcMic
                        ? "border-[var(--lv2-volt)] bg-[var(--lv2-volt)] text-[var(--lv2-on-pop)]"
                        : "border-[var(--lv2-line-strong)] bg-[rgb(var(--lv2-card-rgb)/0.9)] text-[var(--lv2-ink-2)] hover:text-[var(--lv2-ink)]",
                    )}
                  >
                    {hc.mic === "listening" && <span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-[rgb(var(--lv2-volt-rgb)/0.35)]" />}
                    {hcMic ? <Mic size={17} /> : <MicOff size={17} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => clarify.ask()}
                    title="Ask Hey Coach about this lesson"
                    className="flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full border border-[var(--lv2-line-strong)] bg-[rgb(var(--lv2-card-rgb)/0.9)] px-3 sm:h-12 sm:min-w-12 sm:px-4 text-[14px] font-semibold text-[var(--lv2-ink)] shadow-[0_20px_50px_-20px_rgb(var(--lv2-shadow-rgb)/0.6)] backdrop-blur-xl hover:border-[var(--lv2-ink-2)]"
                  >
                    <MessageCircleQuestion size={16} aria-hidden />
                    <span className="hidden sm:inline">Ask</span>
                    <span className="sr-only sm:hidden">Ask Hey Coach</span>
                  </button>
                </>
              )}
              {resumeAt > 0 && (
                <button
                  type="button"
                  onClick={() => begin(0)}
                  aria-label="Start the lesson over"
                  title="Start over"
                  className="flex h-12 w-12 items-center justify-center rounded-full border border-[var(--lv2-line-strong)] bg-[rgb(var(--lv2-card-rgb)/0.9)] text-[var(--lv2-ink-2)] shadow-[0_20px_50px_-20px_rgb(var(--lv2-shadow-rgb)/0.6)] backdrop-blur-xl transition-colors hover:text-[var(--lv2-ink)]"
                >
                  <RotateCcw size={16} />
                </button>
              )}
            </m.div>
          ) : (
            <m.div
              key="dock"
              ref={setDockEl}
              role="region"
              aria-label={practise ? "Task tutor" : "Lesson tutor"}
              initial={{ opacity: 0, y: 24, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.95 }}
              transition={{ type: "spring", stiffness: 340, damping: 30 }}
              className="pointer-events-auto relative grid w-full max-w-[740px] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 rounded-[20px] border border-[rgb(255_255_255/0.08)] bg-[rgb(10_10_8/0.88)] px-2.5 py-2 text-[#f3f0e4] sm:gap-y-1.5 sm:p-3 shadow-[0_30px_80px_-24px_rgba(0,0,0,0.7)] backdrop-blur-2xl sm:gap-x-4 sm:rounded-[28px] sm:pr-4"
            >
              <AnimatePresence>
                {menuOpen && (
                  <m.div
                    ref={menu}
                    key="menu"
                    role="menu"
                    aria-label="Chapters"
                    initial={{ opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.98 }}
                    transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
                    // Capped to the room above the dock (menuMax), so on a phone, where the dock rides above the
                    // board, its top never runs off the screen and every chapter can be scrolled to.
                    style={menuMax != null ? { maxHeight: menuMax } : undefined}
                    className="lv2-board-scroll absolute bottom-full right-0 z-10 mb-3 max-h-[min(62vh,560px)] w-[min(400px,calc(100vw-2rem))] origin-bottom-right touch-pan-y overflow-y-auto overscroll-contain rounded-[22px] border border-[rgb(255_255_255/0.08)] bg-[rgb(10_10_8/0.96)] p-2 shadow-[0_30px_80px_-24px_rgba(0,0,0,0.7)] backdrop-blur-2xl"
                  >
                    <p className="lv2-mono flex justify-between px-3 pb-1.5 pt-2 text-[11.5px] uppercase text-[#8f8b80]">
                      <span>
                        {chapters.length} chapters · about {totalMin} min
                      </span>
                      {voice && <span>{voice === "recorded" ? "Recorded voice" : voice === "captions" ? "Captions only" : "Browser voice"}</span>}
                    </p>
                    {chapters.map((c, ci) => {
                      const state = phase === "done" || ci < cur ? "done" : ci === cur ? "current" : "next";
                      return (
                        <button
                          key={c.id}
                          type="button"
                          role="menuitem"
                          onClick={() => jumpTo(ci)}
                          aria-current={state === "current" ? "step" : undefined}
                          className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors hover:bg-[rgb(255_255_255/0.06)] focus-visible:bg-[rgb(255_255_255/0.08)] focus-visible:outline-none"
                        >
                          <span
                            className={cn(
                              "lv2-mono flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[12px]",
                              state === "current"
                                ? "bg-[var(--lv2-ember)] text-[#0a0a08]"
                                : state === "done"
                                  ? "bg-[var(--lv2-volt)] text-[#0a0a08]"
                                  : "bg-[rgb(255_255_255/0.1)] text-[#c6c2b4]",
                            )}
                          >
                            {state === "done" ? <Check size={12} aria-label="Done" /> : ci + 1}
                          </span>
                          <span
                            className={cn(
                              "min-w-0 flex-1 truncate text-[15px]",
                              state === "current" ? "font-semibold text-white" : "text-[#d8d4c6]",
                            )}
                          >
                            {c.title}
                          </span>
                          <span className="lv2-mono shrink-0 text-[12px] text-[#8f8b80]">
                            {c.count} pts · {c.min} min
                          </span>
                        </button>
                      );
                    })}
                    {!allRecorded && (
                      <p className="lv2-mono px-3 pb-1 pt-2 text-[11.5px] uppercase text-[#8f8b80]">
                        Some lines aren&rsquo;t recorded yet; those use the browser voice.
                      </p>
                    )}
                  </m.div>
                )}
              </AnimatePresence>

              {/* Phone: a compact pill. Orb, chapter and controls on one row, then two lines of captions and the
                  progress, full width. Wider: orb | text | controls. */}
              <Orb
                size={64}
                level={level}
                mode={orbMode}
                className="col-start-1 row-start-1 size-9! self-center sm:row-span-3 sm:size-16!"
              />
              <div className="col-start-2 row-start-1 min-w-0 sm:flex sm:items-baseline sm:gap-2">
                <span className="lv2-mono block shrink-0 whitespace-nowrap text-[11.5px] uppercase text-[#8f8b80]">
                  {plan.draft && (
                    <span
                      title="An unreviewed draft, shown in development only"
                      className="mr-1.5 rounded bg-[#ff5a26] px-1 py-px text-[#0a0a08]"
                    >
                      Draft
                    </span>
                  )}
                  Ch {cur + 1}/{chapters.length}
                  <span className="sm:hidden">
                    {phase === "done" ? " · Done" : ` · ${Math.min((step?.inChapter ?? 0) + 1, chapter.count)}/${chapter.count}`}
                    {phase === "paused" && " · Paused"}
                  </span>
                </span>
                <span className="block truncate text-[13.5px] font-semibold text-[#f3f0e4]">{chapter.title}</span>
                <span className="lv2-mono ml-auto hidden shrink-0 text-[11.5px] uppercase text-[#8f8b80] sm:inline">
                  {status}
                  {phase !== "done" && (
                    <>
                      {" "}
                      · {Math.min((step?.inChapter ?? 0) + 1, chapter.count)}/{chapter.count}
                    </>
                  )}
                </span>
              </div>
              <div className="col-span-3 row-start-2 min-w-0 sm:col-span-1 sm:col-start-2">
                {/* Phones show the live captions two lines at a time; the window follows the spoken word (the effect
                    on `words` above). The closing line and the chapter card show in full. */}
                <div
                  ref={captionBox}
                  aria-live="polite"
                  className={cn(
                    "relative text-[15px] leading-snug sm:min-h-[2.6em] sm:text-[16.5px]",
                    phase !== "done" && phase !== "chapter" && "max-sm:h-[2.75em] max-sm:overflow-hidden",
                  )}
                >
                  {phase === "done" && practise ? (
                    <p>That&rsquo;s the overview. Now try it yourself; Teach me plays it again any time.</p>
                  ) : phase === "done" ? (
                    <p>
                      That&rsquo;s the whole lesson. Now do the exercise, then answer the self-check before you mark it
                      understood.
                    </p>
                  ) : phase === "chapter" ? (
                    <m.p
                      key={chapter.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.35 }}
                    >
                      <span className="block text-[19px] font-semibold leading-tight tracking-[-0.02em]">
                        {chapter.title}
                      </span>
                      <span className="lv2-mono mt-1 block text-[12px] uppercase text-[#8f8b80]">
                        Chapter {cur + 1} · {chapter.count} points · about {chapter.min} min
                      </span>
                    </m.p>
                  ) : (
                    <p>
                      {sentence.map((w, i) => (
                        <span
                          key={`${index}-${beat}-${offset}-${i}`}
                          data-on={offset + i < words ? "" : undefined}
                          className={cn(
                            "transition-colors duration-200",
                            offset + i < words ? "text-[#f3f0e4]" : "text-[#6f6c64]",
                          )}
                        >
                          {w}{" "}
                        </span>
                      ))}
                    </p>
                  )}
                </div>
              </div>
              {/* Progress, one segment per chapter, sized by its points. Click to jump. */}
              <div className="col-span-3 row-start-3 min-w-0 sm:col-span-1 sm:col-start-2">
                <div className="flex gap-1">
                  {chapters.map((c, ci) => {
                    const fill =
                      phase === "done" || ci < cur ? 1 : ci === cur ? ((step?.inChapter ?? 0) + stepFrac) / c.count : 0;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => jumpTo(ci)}
                        aria-label={`Go to chapter ${ci + 1}: ${c.title}`}
                        title={`${ci + 1}. ${c.title}`}
                        className="group relative h-3 min-w-2 rounded-full"
                        style={{ flex: `${c.count} 1 0` }}
                      >
                        <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-[rgb(255_255_255/0.12)] transition-colors group-hover:bg-[rgb(255_255_255/0.22)]">
                          <span
                            className={cn(
                              "block h-full rounded-full transition-[width] duration-500",
                              ci === cur && phase !== "done" ? "bg-[var(--lv2-ember)]" : "bg-[var(--lv2-volt)]",
                            )}
                            style={{ width: `${Math.min(1, fill) * 100}%` }}
                          />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="col-start-3 row-start-1 flex items-center gap-0.5 self-center sm:row-span-3 sm:gap-1">
                {plan.voiceIn && (
                  <VoicePicker
                    voice={tutorVoice}
                    names={voiceNames}
                    variant="dock"
                    // Mid-lesson (playing, paused, between points): ask before changing who teaches.
                    confirm={phase !== "done"}
                    onChange={(v) => {
                      voiceRef.current = v;
                      prefetch(index);
                    }}
                  />
                )}
                {hc.available && (
                  <>
                    <DockButton
                      label={hcMic ? "Turn off the Hey Coach mic" : "Turn on the Hey Coach mic"}
                      onClick={() => clarify.toggleMic()}
                      pressed={hcMic}
                    >
                      {hcMic ? <Mic size={16} /> : <MicOff size={16} />}
                    </DockButton>
                    <DockButton label="Ask Hey Coach" onClick={() => clarify.ask()}>
                      <MessageCircleQuestion size={16} />
                    </DockButton>
                  </>
                )}
                <DockButton
                  ref={menuButton}
                  label="Chapters"
                  onClick={() => setMenuOpen((o) => !o)}
                  expanded={menuOpen}
                >
                  <ListOrdered size={16} />
                </DockButton>
                {phase !== "done" && (
                  <>
                    <DockButton label={phase === "paused" ? "Resume" : "Pause"} onClick={togglePause}>
                      {phase === "paused" ? <Play size={16} /> : <Pause size={16} />}
                    </DockButton>
                    <DockButton label="Next point" onClick={next} className="max-sm:hidden">
                      <SkipForward size={16} />
                    </DockButton>
                  </>
                )}
                <DockButton label="Stop and clear" onClick={stop}>
                  <X size={16} />
                </DockButton>
              </div>
            </m.div>
          )}
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {gate && (
          <AccountGate
            reason={gate.reason}
            message={gate.message}
            onClose={() => closeGate(false)}
            onLater={() => closeGate(true)}
          />
        )}
      </AnimatePresence>
    </>
  );
}

function DockButton({
  label,
  onClick,
  expanded,
  pressed,
  ref,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  expanded?: boolean;
  /** A toggle (the Hey Coach mic): lit while on. */
  pressed?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-expanded={expanded}
      aria-pressed={pressed}
      aria-haspopup={expanded === undefined ? undefined : "menu"}
      title={label}
      className={cn(
        "flex h-8 w-8 items-center justify-center rounded-full text-[#c6c2b4] transition-colors hover:bg-[rgb(255_255_255/0.08)] hover:text-white sm:h-10 sm:w-10",
        className,
        expanded && "bg-[rgb(255_255_255/0.1)] text-white",
        pressed && "bg-[rgb(214_255_46/0.16)] text-[#d6ff2e] hover:text-[#d6ff2e]",
      )}
    >
      {children}
    </button>
  );
}
