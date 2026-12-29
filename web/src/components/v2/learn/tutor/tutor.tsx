"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { AnimatePresence, m, useAnimate, useAnimationFrame, useMotionValue, useReducedMotion, useSpring, useTransform } from "motion/react";
import { ArrowUp, Check, Keyboard, ListOrdered, MessageCircleQuestion, Mic, MicOff, Pause, Play, RotateCcw, SkipForward, Square, Volume2, X } from "lucide-react";
import { clarify, micOn, useClarify, type RecordedAnswer } from "@/lib/v2/clarify/bus";
import { PUBLIC_API } from "@/lib/api-base";
import { MicPrompt } from "../clarify/mic-prompt";
import {
  wordIndexOf,
  type ExplainCheck,
  type MarkKind,
  type StepAudio,
  type Target,
  type TutorPlan,
  type TutorStep,
  type Visual,
} from "@/lib/v2/learn/tutor-plan";
import { readTutorPosition, saveTutorPosition, useTutorPositions } from "@/lib/v2/learn/progress";
import { clearCoachAuth, coachFetch, useCoachUser } from "@/lib/session";
import { AccountGate, type AccountGateReason } from "@/components/v2/account";
import { cn } from "@/lib/utils";
import {
  CHECKS_KEY,
  TUTOR_STYLE_KEY,
  TUTOR_VOICES,
  readCheckFrequency,
  readTutorStyle,
  saveTutorPref,
  useCheckFrequency,
  useTutorStyle,
  useTutorVoice,
  type CheckFrequency,
  type TutorStyle,
  type TutorVoice,
} from "@/lib/v2/learn/tutor-voice";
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

type Phase = "idle" | "loading" | "chapter" | "playing" | "paused" | "checkpoint" | "done";

/* ── "Your turn" checks: types and the answer call ───────────────────── */

type CheckOutcome = "covered" | "retry" | "reveal" | "redirect" | "skipped";
/** POST /courses/lessons/:lessonId/checks/:checkId/answer, `data`. */
type CheckReply = {
  transcript: string;
  points: { id: string; covered: boolean | null; p: number | null }[];
  outcome: CheckOutcome;
  /** False when the fallback route answered: the points are not scored and no ticks show. */
  scored: boolean;
  reply: { text: string; audio: string | null };
  done: boolean;
  attempt: number;
};
type CheckFail = { status: number; code: string; message: string };
/** The closing note for an answer the API refused or never answered: honest about why, the lesson goes on. */
function checkFailNote(f: CheckFail): { text: string; dim: string; error?: string } {
  if (f.status === 429 && f.code === "limit") return { text: "That's today's limit for answers.", dim: "The lesson goes on.", error: f.message || undefined };
  if (f.status === 429 && f.code === "person_cap") return { text: "That's your limit for answers today.", dim: "The lesson goes on.", error: f.message || undefined };
  if (f.status === 503 && f.code === "budget") return { text: "Answers are paused for today.", dim: "The lesson goes on." };
  if (f.status === 429) return { text: "Too many answers at once.", dim: "Moving on.", error: "Wait a minute before the next one." };
  return { text: "Couldn't check that one.", dim: "Moving on.", error: "The answer service didn't reply. Your lesson is fine." };
}
/** What the dock shows during a check. `note` is a closing line (skipped, no answer, an error). */
type CheckView =
  | { s: "intro" }
  | { s: "asking"; waiting: boolean }
  | { s: "listening" }
  | { s: "nudge" }
  | { s: "typing"; error?: string }
  | { s: "thinking"; answer: string | null; slow: boolean }
  | { s: "result"; r: CheckReply }
  | { s: "note"; text: string; dim: string; error?: string }
  | { s: "handback" };
type CheckRun = { ck: ExplainCheck; n: number; of: number; attempt: number; view: CheckView };
type CheckAction =
  | { k: "okay" | "off" | "answer" | "type" | "speak" | "skip" | "done" | "continue" | "replay" | "cap" | "handed" | "abort" }
  | { k: "send"; text: string };
/** Set once the first check's one-line intro has shown. */
const CHECK_INTRO_KEY = "heyy-checkpoints-intro";
/** Speech a check answer may run to (the API takes up to 30 s of audio). */
const ANSWER_MAX_S = 30;
const STYLE_NAMES: Record<TutorStyle, string> = { teacher: "Teacher", didi: "Didi", dost: "Dost" };
const FREQ_NAMES: Record<CheckFrequency, string> = { often: "Often", sometimes: "Sometimes", off: "Off" };
const MIC_PRIVACY = "Your answer goes to our speech service to be understood. We don't keep the recording.";
const localFlag = (k: string) => {
  try {
    return localStorage.getItem(k) === "1";
  } catch {
    return true;
  }
};
const setLocalFlag = (k: string) => {
  try {
    localStorage.setItem(k, "1");
  } catch { }
};
const audioExt = (type: string) => (/mp4|m4a|aac/.test(type) ? "mp4" : /ogg/.test(type) ? "ogg" : /wav/.test(type) ? "wav" : "webm");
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
  const [gate, setGate] = useState<{ reason: AccountGateReason; message?: string; later?: () => void; close?: () => void } | null>(null);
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
  /** "Your turn" checks: the one on screen, the ones asked this run, and the hooks the lesson loop calls. */
  const [check, setCheck] = useState<CheckRun | null>(null);
  const [askedIds, setAskedIds] = useState<string[]>([]);
  const asked = useRef(new Set<string>());
  const runCheckRef = useRef<(ck: ExplainCheck, token: number) => Promise<"next" | "replay">>(async () => "next");
  const dueCheckRef = useRef<(chapter: number) => ExplainCheck | null>(() => null);
  const abortCheckRef = useRef<() => void>(() => { });
  /** The checks this lesson can ask (course lessons; the web drops any whose chapter is not in the plan). */
  const checks = useMemo(() => {
    if (practise) return [];
    const ids = new Set(plan.chapters.map((c) => c.id));
    return (plan.explainChecks ?? []).filter((c) => ids.has(c.after) && c.question?.trim() && c.points?.length);
  }, [plan, practise]);
  const freq = useCheckFrequency();
  const tutorStyle = useTutorStyle();
  /** The checks the learner's setting asks: Often all, Sometimes the first, Off none. */
  const liveChecks = freq === "off" ? [] : freq === "sometimes" ? checks.slice(0, 1) : checks;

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

  /**
   * The same refusal inside a "Your turn" check: captions only from here, and the same modal the first time (401 the
   * voice sign-in, 429 the allowance), but the phase stays "checkpoint" (no lesson pause). Resolves when the modal
   * closes, or at once when none opens.
   */
  const clipRefusedInCheck = useCallback(
    (c: ClipError): Promise<void> => {
      if (c.error === 503) {
        clipRefused(c);
        return Promise.resolve();
      }
      if (c.error !== 401 && c.error !== 429) return Promise.resolve();
      muted.current = true;
      if (c.error === 401) {
        clearCoachAuth();
        if (sessionFlag(VOICE_OFF_KEY) || sessionFlag(VOICE_ASKED_KEY)) return Promise.resolve();
        setSessionFlag(VOICE_ASKED_KEY);
      } else {
        if (allowanceShown.current) return Promise.resolve();
        allowanceShown.current = true;
      }
      return new Promise<void>((resolve) => {
        const done = (off: boolean) => {
          // As in closeGate: dismissing the voice sign-in turns the voice off for this session.
          if (off && c.error === 401) setSessionFlag(VOICE_OFF_KEY);
          resolve();
        };
        setGate({ reason: c.error === 401 ? "voice" : "allowance", message: c.message || undefined, later: () => done(true), close: () => done(c.error === 401) });
      });
    },
    [clipRefused],
  );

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
    async (s: Line, token: number, onStart: () => void, onTime: (ms: number, times: number[]) => void, captionsOnly = false, inCheck = false) => {
      // Captions follow what the voice says (`shownOf`); cues and the board count the words of `say`, so a clip in
      // another language reports its timings to them in proportion.
      const parts = shownOf(s).trim().split(/\s+/);
      const total = parts.length;
      const sayTotal = s.say.trim().split(/\s+/).length;
      const toSay = (t: number[]) =>
        sayTotal === total ? t : Array.from({ length: sayTotal }, (_, i) => t[Math.min(total - 1, Math.floor((i * total) / sayTotal))]);
      // Another language: a clip that fails is fetched again (1 s, then 3 s), never read out in an English voice.
      const local = !english || Boolean(s.audio?.text);
      let clip: Clip | null = s.audio && !muted.current && !captionsOnly ? await fetchClip(s.audio.src) : null;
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
        if (inCheck) {
          // A check's question: the check stays on screen and the question runs as captions after the modal closes.
          await clipRefusedInCheck(clip);
        } else {
          clipRefused(clip);
          // The modal (if it opened) holds the lesson here until it closes.
          await waitWhilePaused();
        }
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

      if (muted.current || captionsOnly || (s.audio && local)) {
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
    [fetchClip, english, clipRefused, clipRefusedInCheck],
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
        // The chapter's last step: a "Your turn" check when one follows it.
        if (!stale() && (i === steps.length - 1 || steps[i + 1].chapter !== s.chapter)) {
          const ck = dueCheckRef.current(s.chapter);
          if (ck) {
            const r = await runCheckRef.current(ck, token);
            if (stale()) return;
            if (r === "replay") {
              // "Replay the section": the chapter again from its card. Its check is not asked again this run.
              i = chapters[s.chapter].start - 1;
              continue;
            }
          }
        }
      }
      if (stale()) return;
      setPhase("done");
      setPen((p) => ({ ...p, on: false }));
      saveTutorPosition(lessonKey, { v: plan.version, chapter: 0, done: true });
    },
    [steps, chapters, lessonKey, plan.version, prefetch, locate, speak, draw, clearInk],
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
    abortCheckRef.current();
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
    if (!later && g?.close) return g.close();
    if (g?.reason === "voice" && gatePaused.current) setSessionFlag(VOICE_OFF_KEY);
    if (gatePaused.current) {
      gatePaused.current = false;
      paused.current = false;
      resumeWaiters.current.splice(0).forEach((r) => r());
      setPhase("playing");
    }
  };

  const jumpTo = (chapter: number) => {
    // The same chapter replayed twice: Hey Coach offers to explain it another way.
    if (phase !== "idle" && chapter <= (steps[index]?.chapter ?? 0)) {
      const n = (replays.current.get(chapter) ?? 0) + 1;
      replays.current.set(chapter, n);
      if (n >= 2) offerCoach(chapter);
    }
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

  /* ── "Your turn" checks ─────────────────────────────────────────────── */

  // The account and Hey Coach as of now, for the check loop (it runs across renders).
  const accountRef = useRef(account);
  const hcRef = useRef(hc);
  useEffect(() => {
    accountRef.current = account;
    hcRef.current = hc;
  });
  const waiters = useRef(new Set<{ kinds: string[]; resolve: (a: CheckAction | null) => void }>());
  /** A learner action during a check (a button, a key, a timer), for whichever step of the check waits for it. */
  const act = useCallback((a: CheckAction) => {
    for (const w of waiters.current) {
      if (a.k !== "abort" && !w.kinds.includes(a.k)) continue;
      waiters.current.delete(w);
      w.resolve(a);
      if (a.k !== "abort") return;
    }
  }, []);
  /** Waits for one of `kinds` (null after `ms`, or when cancelled). An abort always wakes it. */
  const waitAct = (kinds: CheckAction["k"][], ms?: number) => {
    let w: { kinds: string[]; resolve: (a: CheckAction | null) => void } | null = null;
    const p = new Promise<CheckAction | null>((resolve) => {
      let t = 0;
      const me = {
        kinds,
        resolve: (a: CheckAction | null) => {
          window.clearTimeout(t);
          resolve(a);
        },
      };
      w = me;
      waiters.current.add(me);
      if (ms != null)
        t = window.setTimeout(() => {
          if (waiters.current.delete(me)) resolve(null);
        }, ms);
    });
    return Object.assign(p, {
      cancel: () => {
        if (w && waiters.current.delete(w)) w.resolve(null);
      },
    });
  };
  const checkFetch = useRef<AbortController | null>(null);
  /** Mic loudness while the learner answers (the level ring). */
  const micLevel = useRef(0);
  const [typed, setTyped] = useState("");
  const typedRef = useRef("");
  const typeBox = useRef<HTMLTextAreaElement | null>(null);
  /** The question or the reply is playing (the orb speaks). */
  const [checkSpeaking, setCheckSpeaking] = useState(false);
  /** When the learner started talking, for the answer timer. */
  const [speechAt, setSpeechAt] = useState<number | null>(null);
  const [clockNow, setClockNow] = useState(0);
  const replySeq = useRef(0);
  /** "retry" and "reveal" outcomes this lesson: two of them bring the Hey Coach chip. */
  const misses = useRef(0);

  /* "Coach steps in": one chip above the dock, at most once per chapter; dismissing it ends it for the lesson. */
  const [coachChip, setCoachChip] = useState<number | null>(null);
  const chipShown = useRef(new Set<number>());
  const chipDismissed = useRef(false);
  const replays = useRef(new Map<number, number>());
  const offerCoach = (ci: number) => {
    if (practise || ci < 0 || chipDismissed.current || chipShown.current.has(ci) || !hcRef.current.available) return;
    chipShown.current.add(ci);
    setCoachChip(ci);
  };
  const offerCoachRef = useRef(offerCoach);
  useEffect(() => {
    offerCoachRef.current = offerCoach;
  });
  // Offered during a check, the chip waits for the check to end: the 12 s clock runs only while it is on screen.
  const chipVisible = coachChip != null && phase !== "checkpoint" && !gate;
  useEffect(() => {
    if (!chipVisible) return;
    // Shown for 12 s (after its 0.4 s entrance); not answering counts as shown, not as dismissed.
    const t = window.setTimeout(() => setCoachChip(null), 12_400);
    return () => window.clearTimeout(t);
  }, [chipVisible]);
  const pausedChapter = steps[index]?.chapter ?? 0;
  useEffect(() => {
    // Paused for over a minute mid-chapter (the learner's own pause, not a modal).
    if (phase !== "paused" || gate) return;
    const t = window.setTimeout(() => offerCoachRef.current(pausedChapter), 60_000);
    return () => window.clearTimeout(t);
  }, [phase, gate, pausedChapter]);

  const abortCheck = () => {
    act({ k: "abort" });
    checkFetch.current?.abort();
    checkFetch.current = null;
    clarify.finishAnswer(false);
    micLevel.current = 0;
    setCheck(null);
    setCheckSpeaking(false);
  };

  /** A reply's audio (a data: URL from the API) as a clip the tutor's player can play. */
  const clipFromData = (data: string): StepAudio | undefined => {
    if (!data.startsWith("data:")) return { src: data, ms: 0 };
    try {
      const comma = data.indexOf(",");
      const type = data.slice(5, comma).split(";")[0] || "audio/mpeg";
      const bin = atob(data.slice(comma + 1));
      const bytes = new Uint8Array(bin.length);
      for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
      const key = `check-reply:${++replySeq.current}`;
      clips.current.set(key, Promise.resolve({ url: URL.createObjectURL(new Blob([bytes], { type })) }));
      return { src: key, ms: 0 };
    } catch {
      return undefined;
    }
  };

  /** One answer to the API: spoken (multipart), typed (JSON) or a skip. Never throws; aborts after 25 s. */
  const postAnswer = async (ck: ExplainCheck, input: { audio?: Blob; text?: string; skip?: boolean }): Promise<CheckReply | CheckFail> => {
    const ctl = new AbortController();
    if (!input.skip) checkFetch.current = ctl;
    const t = window.setTimeout(() => ctl.abort(), 25_000);
    const style = readTutorStyle();
    const lng = lang || "auto";
    try {
      const url = `${PUBLIC_API}/courses/lessons/${encodeURIComponent(plan.source)}/checks/${encodeURIComponent(ck.id)}/answer`;
      let init: RequestInit;
      if (input.audio) {
        const form = new FormData();
        form.append("lang", lng);
        form.append("style", style);
        form.append("audio", input.audio, `answer.${audioExt(input.audio.type)}`);
        init = { method: "POST", body: form };
      } else
        init = {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input.skip ? { skip: "true", lang: lng, style } : { text: input.text, lang: lng, style }),
        };
      const r = await coachFetch(url, { ...init, signal: ctl.signal });
      const j = (await r.json().catch(() => null)) as { code?: unknown; message?: unknown; data?: CheckReply } | null;
      if (!r.ok) return { status: r.status, code: typeof j?.code === "string" ? j.code : "", message: typeof j?.message === "string" ? j.message : "" };
      const d = (j && "data" in j ? j.data : j) as CheckReply | null;
      if (!d || typeof d.outcome !== "string" || !d.reply || typeof d.reply.text !== "string") return { status: 0, code: "bad", message: "" };
      return { ...d, points: Array.isArray(d.points) ? d.points : [] };
    } catch {
      return { status: 0, code: "network", message: "" };
    } finally {
      window.clearTimeout(t);
      if (checkFetch.current === ctl) checkFetch.current = null;
    }
  };

  /**
   * One "Your turn" check, start to hand-back: the question, the answer (spoken through Hey Coach's mic, or typed),
   * the server's verdict and reply, one more try when it says so, then back to the lesson. Resolves "replay" when the
   * learner asks to replay the section. Any failure skips quietly with a short note; the lesson always goes on.
   */
  const runCheckBody = async (ck: ExplainCheck, token: number, cap: { t: number }): Promise<"next" | "replay"> => {
    const stale = () => run.current !== token;
    asked.current.add(ck.id);
    setAskedIds([...asked.current]);
    const list = readCheckFrequency() === "sometimes" ? checks.slice(0, 1) : checks;
    const n = Math.max(1, list.findIndex((c) => c.id === ck.id) + 1);
    const show = (view: CheckView, attempt?: number) => setCheck((c) => ({ ck, n, of: list.length, attempt: attempt ?? c?.attempt ?? 1, view }));
    const signedOut = accountRef.current === null;
    setPen((p) => ({ ...p, on: false }));
    setWords(0);
    setTyped("");
    typedRef.current = "";
    show({ s: "asking", waiting: false }, 1);
    setPhase("checkpoint");
    const handBack = async () => {
      show({ s: "handback" });
      await waitAct(["handed"], 2500);
      window.clearTimeout(cap.t);
      if (!stale()) setCheck(null);
      return "next" as const;
    };
    const note = async (text: string, dim: string, ms: number, error?: string) => {
      show({ s: "note", text, dim, error });
      await sleep(ms);
      return stale() ? ("next" as const) : handBack();
    };
    const say = async (text: string, audio?: StepAudio) => {
      setWords(0);
      await speak({ say: text, audio }, token, () => setCheckSpeaking(true), () => { }, !audio || muted.current, true);
      setCheckSpeaking(false);
    };

    // The very first check: one line on what these are.
    if (!localFlag(CHECK_INTRO_KEY)) {
      setLocalFlag(CHECK_INTRO_KEY);
      show({ s: "intro" });
      const a = await waitAct(["okay", "off"], 6000);
      if (stale()) return "next";
      if (a?.k === "off") {
        saveTutorPref(CHECKS_KEY, "off");
        return handBack();
      }
    }

    // The question. "Answer now", "Type" or "Skip" cut it short. Signed out, an unrecorded question is captions only.
    show({ s: "asking", waiting: false });
    const qAudio = ck.audio && !(signedOut && isNarrationEndpoint(ck.audio.src)) ? ck.audio : undefined;
    const early = waitAct(["answer", "type", "skip"]);
    const first = await Promise.race([say(ck.question, qAudio).then(() => null), early]);
    if (stale()) return "next";
    if (first) skip.current?.();
    else early.cancel();
    // 90 s from the end of the question, whatever is happening, the check wraps up.
    cap.t = window.setTimeout(() => act({ k: "cap" }), 90_000);

    let mode: "voice" | "type" | "wait" | "skip" =
      first?.k === "skip"
        ? "skip"
        : first?.k === "type"
          ? "type"
          : first?.k === "answer"
            ? "voice"
            : signedOut
              ? "type"
              : hcRef.current.available && micOn(hcRef.current.mic)
                ? "voice"
                : "wait";
    let start = first?.k === "answer";
    let nudged = false;
    let attempt = 1;
    let micNote: string | undefined;
    for (let turn = 0; turn < 4; turn++) {
      let input: { audio?: Blob; text?: string } | null = null;
      while (!input) {
        if (stale()) return "next";
        if (mode === "skip") {
          void postAnswer(ck, { skip: true });
          return note("Skipped. We'll keep going.", "", 800);
        }
        if (mode === "wait") {
          // The mic is off: "Tap to answer" turns it on. It never starts by itself.
          show({ s: "asking", waiting: true }, attempt);
          const a = await waitAct(["answer", "type", "skip", "cap"]);
          mode = a?.k === "answer" ? "voice" : a?.k === "type" ? "type" : "skip";
          start = a?.k === "answer";
          continue;
        }
        if (mode === "type") {
          show({ s: "typing", error: micNote }, attempt);
          const a = await waitAct(["send", "skip", "speak", "cap"]);
          if (a?.k === "send") input = { text: a.text };
          else if (a?.k === "speak") {
            mode = "voice";
            start = true;
          } else if (a?.k === "cap" && typedRef.current.trim()) input = { text: typedRef.current.trim() };
          else mode = "skip";
          continue;
        }
        // Spoken: Hey Coach's mic records until 2 s of quiet, 8 s of silence, or 30 s.
        show(nudged ? { s: "nudge" } : { s: "listening" }, attempt);
        setSpeechAt(null);
        const rec = clarify.recordAnswer({
          endSilenceMs: 2000,
          noSpeechMs: 8000,
          maxMs: ANSWER_MAX_S * 1000,
          start,
          onLevel: (v) => (micLevel.current = v),
          onSpeech: () => {
            setSpeechAt(Date.now());
            setCheck((c) => (c && c.view.s === "nudge" ? { ...c, view: { s: "listening" } } : c));
          },
        });
        start = false;
        const other = waitAct(["done", "type", "skip", "cap"]);
        const got = await Promise.race([rec.then((r) => ({ r, a: undefined })), other.then((a) => ({ a, r: undefined }))]);
        let r: RecordedAnswer | null;
        if (got.a !== undefined) {
          const a = got.a;
          clarify.finishAnswer(a?.k === "done" || a?.k === "cap");
          r = await rec;
          micLevel.current = 0;
          if (stale()) return "next";
          if (a?.k === "type" || a?.k === "skip") {
            mode = a.k;
            continue;
          }
          if (a?.k === "cap" && !r?.blob) {
            mode = "skip";
            continue;
          }
        } else {
          other.cancel();
          r = got.r ?? null;
        }
        micLevel.current = 0;
        if (stale()) return "next";
        if (!r) {
          // The mic is off, or would not start: typing still works.
          const blocked = hcRef.current.mic === "error";
          micNote = blocked ? "The mic is blocked. Typing still works." : undefined;
          mode = blocked ? "type" : "wait";
          continue;
        }
        if (r.blob) {
          input = { audio: r.blob };
          break;
        }
        if (r.end === "cancelled") {
          mode = "wait";
          continue;
        }
        // Silence: a nudge the first time, then the check moves on.
        if (!nudged) {
          nudged = true;
          continue;
        }
        void postAnswer(ck, { skip: true });
        return note("No answer, no problem.", "Moving on.", 1600);
      }

      // Checking. At least 600 ms on screen, so a fast answer doesn't flash.
      show({ s: "thinking", answer: input.text ?? null, slow: false }, attempt);
      const slow = window.setTimeout(
        () => setCheck((c) => (c && c.view.s === "thinking" ? { ...c, view: { ...c.view, slow: true } } : c)),
        3000,
      );
      const posted = Promise.all([postAnswer(ck, input), sleep(600)]).then(([r]) => r);
      // Skip (or Esc) while checking: the request is dropped and the lesson goes on.
      const skipped = waitAct(["skip"]);
      const raced = await Promise.race([posted.then((r) => ({ r, a: undefined })), skipped.then((a) => ({ a, r: undefined }))]);
      window.clearTimeout(slow);
      if (stale()) return "next";
      if (raced.a !== undefined || !raced.r) {
        checkFetch.current?.abort();
        checkFetch.current = null;
        return note("Skipped. We'll keep going.", "", 800);
      }
      skipped.cancel();
      const res = raced.r;
      if ("status" in res) {
        if (res.status === 401 && input.audio) {
          // The session ended: the account modal. "Type my answer instead" opens typing.
          clearCoachAuth();
          const c = await new Promise<"type" | "close">((resolve) =>
            setGate({ reason: "explain", later: () => resolve("type"), close: () => resolve("close") }),
          );
          if (stale()) return "next";
          if (c === "close") return note("Skipped. We'll keep going.", "", 800);
          mode = "type";
          continue;
        }
        if (res.status === 400 && res.code === "empty" && input.audio && !nudged) {
          // Nothing heard in the recording: the nudge, then listen again.
          nudged = true;
          mode = "voice";
          continue;
        }
        if (res.status === 409) return handBack();
        const why = checkFailNote(res);
        return note(why.text, why.dim, 2500, why.error);
      }
      if (res.outcome === "retry" || res.outcome === "reveal") {
        misses.current++;
        if (misses.current >= 2) offerCoachRef.current(chapters.findIndex((c) => c.id === ck.after));
      }
      if (res.outcome === "skipped") return note("Skipped. We'll keep going.", "", 800);
      attempt = res.attempt || attempt;
      show({ s: "result", r: res }, res.done ? attempt : attempt + 1);
      // The reply plays (or runs as captions); the buttons work meanwhile.
      const during = waitAct(res.done ? ["continue", "replay"] : ["answer", "type", "skip"]);
      const replyAudio = res.reply.audio ? clipFromData(res.reply.audio) : undefined;
      let a = await Promise.race([say(res.reply.text || "Good question.", replyAudio).then(() => null), during]);
      if (stale()) return "next";
      if (a) skip.current?.();
      else during.cancel();
      if (res.done) {
        a ??= await waitAct(["continue", "replay"], res.outcome === "covered" ? 1200 : 2000);
        if (stale()) return "next";
        if (a?.k === "replay") {
          window.clearTimeout(cap.t);
          setCheck(null);
          return "replay";
        }
        return handBack();
      }
      // Not yet: one more try, answered the same way as before unless the learner picked another.
      attempt++;
      nudged = false;
      if (a?.k === "skip" || a?.k === "type") mode = a.k;
      else if (a?.k === "answer") {
        mode = "voice";
        start = true;
      } else mode = input.audio ? "voice" : "type";
      if (mode === "type") {
        setTyped("");
        typedRef.current = "";
      }
    }
    return handBack();
  };
  /** runCheckBody, made safe: the 90 s cap never outlives its check, and a throw ends the check quietly. */
  const runCheck = async (ck: ExplainCheck, token: number): Promise<"next" | "replay"> => {
    const cap = { t: 0 };
    try {
      return await runCheckBody(ck, token, cap);
    } catch (err) {
      console.warn("check failed", err);
      return "next";
    } finally {
      window.clearTimeout(cap.t);
      if (run.current === token) {
        // Whatever ended the check, nothing of it stays running: no request, no recording, no check UI.
        checkFetch.current?.abort();
        checkFetch.current = null;
        clarify.finishAnswer(false);
        micLevel.current = 0;
        setCheckSpeaking(false);
        setCheck(null);
      }
    }
  };
  useEffect(() => {
    runCheckRef.current = runCheck;
    abortCheckRef.current = abortCheck;
    dueCheckRef.current = (ci) => {
      const f = readCheckFrequency();
      if (f === "off" || practise) return null;
      const ck = (f === "sometimes" ? checks.slice(0, 1) : checks).find((c) => c.after === chapters[ci]?.id);
      return ck && !asked.current.has(ck.id) ? ck : null;
    };
  });

  /** The mic button in a check (a tap). Signed out it opens the account modal; its "later" opens typing. */
  const answerNow = () => {
    if (accountRef.current === null) {
      setGate({ reason: "explain", later: () => act({ k: "type" }) });
      return;
    }
    act({ k: "answer" });
  };
  const sendTyped = () => {
    const t = typed.trim();
    if (t) act({ k: "send", text: t.slice(0, 1200) });
  };
  const cv = phase === "checkpoint" ? (check?.view ?? null) : null;
  const cvKind = cv?.s ?? null;
  // Typing opens with the cursor in the box (the one time a check moves focus).
  useEffect(() => {
    if (cvKind === "typing") typeBox.current?.focus({ preventScroll: true });
  }, [cvKind]);
  // The answer timer ticks once a second while the learner talks.
  useEffect(() => {
    if (cvKind !== "listening" || speechAt == null) return;
    setClockNow(Date.now());
    const iv = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(iv);
  }, [cvKind, speechAt]);
  // Keys in a check (not while typing in a box, and Space never when a button has focus).
  useEffect(() => {
    if (!cv) return;
    const v = cv;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || menuOpen || gate || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      const field = !!t?.closest("input, textarea, [contenteditable='true']");
      const onButton = !!t?.closest("button, a");
      const open = v.s === "asking" || v.s === "listening" || v.s === "nudge" || v.s === "typing" || v.s === "thinking" || (v.s === "result" && !v.r.done);
      if (e.key === "Escape") {
        if (open) {
          e.preventDefault();
          act({ k: "skip" });
        }
        return;
      }
      if (field) return;
      if (e.key === " " && !onButton) {
        if (v.s === "asking") {
          e.preventDefault();
          answerNow();
        } else if (v.s === "listening" || v.s === "nudge") {
          e.preventDefault();
          act({ k: "done" });
        }
      } else if (e.key === "Enter" && !onButton) {
        if (v.s === "listening" || v.s === "nudge") act({ k: "done" });
        else if (v.s === "result" && v.r.done) act({ k: "continue" });
        else if (v.s === "intro") act({ k: "okay" });
        else return;
        e.preventDefault();
      } else if (e.key === "t" || e.key === "T") {
        if (v.s === "asking" || v.s === "listening" || v.s === "nudge" || (v.s === "result" && !v.r.done)) {
          e.preventDefault();
          act({ k: "type" });
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // answerNow reads refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cv, menuOpen, gate, act]);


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
      // Between lines too (finding the spot, a chapter card): the lesson loop holds at its next waitWhilePaused, so
      // Hey Coach's answer is never talked over. Not in a check, which has its own turn-taking.
      const running = c.phase === "playing" || c.phase === "loading" || c.phase === "chapter";
      if (d.action === "pause" && running && !paused.current) {
        c.togglePause();
        d.handled = true;
      } else if (d.action === "resume" && paused.current) {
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
    phase === "checkpoint"
      ? checkSpeaking
        ? "speaking"
        : cv?.s === "thinking"
          ? "thinking"
          : "idle"
      : phase === "loading" || phase === "chapter"
        ? "thinking"
        : phase === "playing"
          ? "speaking"
          : "idle";
  /* The dock in check mode: what each slot shows (CheckDock* below build it). */
  const ck = check?.ck ?? null;
  const checkChapters = new Map(liveChecks.map((c) => [c.after, c.id]));
  const micShown = hc.available;
  const handLine = /^hi/i.test(lang ?? "") ? "Chalo, next section\u2026" : "Back to the lesson\u2026";
  const voiceName = (voiceNames?.[tutorVoice] ?? TUTOR_VOICES[tutorVoice]).name;
  const secondsLeft = speechAt == null ? ANSWER_MAX_S : Math.max(0, ANSWER_MAX_S - Math.floor((clockNow - speechAt) / 1000));
  const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  const scoredPoints =
    cv?.s === "result" && cv.r.scored && ck
      ? ck.points
        .map((p) => ({ ...p, covered: cv.r.points.find((x) => x.id === p.id)?.covered }))
        .filter((p): p is typeof p & { covered: boolean } => typeof p.covered === "boolean")
      : [];
  const coveredN = scoredPoints.filter((p) => p.covered).length;
  const ckHead: { chip: [string, keyof typeof CHIP_TONE]; sub?: React.ReactNode; hint?: React.ReactNode } | null =
    !cv || !check
      ? null
      : cv.s === "intro"
        ? { chip: ["New", "volt"], sub: `Check ${check.n} of ${check.of}`, hint: "Answers are not graded" }
        : cv.s === "asking"
          ? { chip: ["Your turn", "volt"], sub: `Check ${check.n} of ${check.of}`, hint: cv.waiting ? "Your turn to answer" : "Question" }
          : cv.s === "listening"
            ? {
              chip: ["Your turn", "volt"],
              sub: (
                <span className="inline-flex items-center gap-1.5 text-[#d6ff2e]">
                  <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-[#ff4410]" /> Listening
                </span>
              ),
              hint: (
                <>
                  {mmss(ANSWER_MAX_S - secondsLeft)} · <Kbd>Enter</Kbd> when done
                </>
              ),
            }
            : cv.s === "nudge"
              ? { chip: ["Your turn", "volt"], sub: "Listening", hint: "0:00 · waiting" }
              : cv.s === "typing"
                ? {
                  chip: ["Your turn", "volt"],
                  sub: "Typing",
                  hint: (
                    <>
                      <Kbd>Enter</Kbd> to send · <Kbd>Esc</Kbd> to skip
                    </>
                  ),
                }
                : cv.s === "thinking"
                  ? { chip: ["Checking", "dim"], hint: cv.slow ? "Still reading. Long answers take a second." : "Reading your answer\u2026" }
                  : cv.s === "result"
                    ? cv.r.outcome === "covered" && !cv.r.scored
                      ? // Not scored (fallback route, or scoring timed out): thanks and the model answer, never praise.
                        { chip: ["Thanks", "volt"], hint: "Model answer" }
                      : cv.r.outcome === "covered"
                      ? {
                        chip: ["Nice", "volt"],
                        sub: scoredPoints.length ? `${coveredN} of ${scoredPoints.length} points` : undefined,
                        hint: `${voiceName} · ${STYLE_NAMES[tutorStyle]}`,
                      }
                      : cv.r.outcome === "retry"
                        ? { chip: ["One more try", "lilac"], sub: `Try ${check.attempt} of 2`, hint: "Hint" }
                        : cv.r.outcome === "reveal"
                          ? { chip: ["Here\u2019s the idea", "peach"], hint: "Model answer" }
                          : { chip: ["Later", "grey"] }
                    : null;
  const ckAnnounce = !cv || !ck
    ? ""
    : cv.s === "asking" && !cv.waiting
      ? `Your turn. ${ck.question}`
      : cv.s === "thinking"
        ? "Checking your answer."
        : cv.s === "result"
          ? cv.r.reply.text
          : cv.s === "note"
            ? `${cv.text} ${cv.dim}`
            : cv.s === "listening" && speechAt != null && secondsLeft <= 10
              ? "10 seconds left."
              : "";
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

  /** A caption that lights up word by word as it is spoken (`words` counts spoken words), the rest dim. */
  const spokenText = (text: string, cls?: string) => {
    const ws = text.split(/\s+/).filter(Boolean);
    return (
      <p className={cn("text-[15px] leading-snug sm:text-[16.5px]", cls)}>
        {ws.map((w, i) => (
          <span key={i} className={cn("transition-colors duration-200", i < words ? "text-[#f3f0e4]" : "text-[#6f6c64]")}>
            {w}{" "}
          </span>
        ))}
      </p>
    );
  };
  const questionLine = () => ck && <p className="truncate text-[12.5px] text-[#8f8b80]">{ck.question}</p>;
  /** Row 2 of the dock in check mode. */
  const renderCheckBody = () => {
    if (!cv || !ck) return null;
    switch (cv.s) {
      case "intro":
        return (
          <div>
            <p className="text-[15px] leading-snug sm:text-[16.5px]">
              I&rsquo;ll ask you to explain things. <span className="text-[#6f6c64]">Answers are not graded.</span>
            </p>
            <p className="mt-0.5 text-[13px] text-[#8f8b80]">Say it out loud or type it. Skip any time.</p>
          </div>
        );
      case "asking":
        return (
          <div>
            {spokenText(ck.question)}
            {cv.waiting && micShown && <p className="mt-1 text-[12px] leading-snug text-[#8f8b80] max-sm:hidden">{MIC_PRIVACY}</p>}
          </div>
        );
      case "listening":
      case "nudge":
        return (
          <div>
            {questionLine()}
            {cv.s === "nudge" ? (
              <p className="text-[15px] leading-snug sm:text-[16.5px]">
                Take your time. <span className="text-[#6f6c64]">Or tap Skip.</span>
              </p>
            ) : (
              <p aria-live="off" className="text-[15px] leading-snug sm:text-[16.5px]">
                Listening<span className="heyy-dots" aria-hidden />
              </p>
            )}
            <p className="mt-0.5 text-[12px] leading-snug text-[#8f8b80] max-sm:hidden">{MIC_PRIVACY}</p>
          </div>
        );
      case "typing":
        return (
          <div>
            {questionLine()}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendTyped();
              }}
              className="mt-1.5 flex items-end gap-2 rounded-[14px] border border-[rgb(255_255_255/0.14)] bg-[rgb(255_255_255/0.06)] p-1.5 pl-3 focus-within:border-[#d6ff2e]"
            >
              <textarea
                ref={typeBox}
                value={typed}
                maxLength={1200}
                rows={1}
                aria-label="Your answer"
                placeholder="Type your answer. Your own words are fine."
                onChange={(e) => {
                  setTyped(e.target.value);
                  typedRef.current = e.target.value;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    sendTyped();
                  }
                }}
                className="max-h-[4.5em] min-h-[1.5em] flex-1 resize-none bg-transparent py-1 text-[15px] leading-snug text-[#f3f0e4] [field-sizing:content] placeholder:text-[#6f6c64] focus:outline-none"
              />
              {typed.length >= 1000 && (
                <span className="lv2-mono shrink-0 self-center text-[11px] text-[#8f8b80]">{typed.length.toLocaleString("en-IN")}/1,200</span>
              )}
              <button
                type="submit"
                disabled={!typed.trim()}
                aria-label="Send answer"
                className="grid size-8 shrink-0 place-items-center rounded-full bg-[#d6ff2e] text-[#0a0a08] disabled:opacity-40"
              >
                <ArrowUp size={16} aria-hidden />
              </button>
            </form>
            {cv.error && <p className="mt-1 text-[12.5px] text-[#ff9b73]">{cv.error}</p>}
          </div>
        );
      case "thinking":
        return (
          <div>
            {cv.answer ? (
              <p className="line-clamp-2 text-[14px] leading-snug text-[#8f8b80]">&ldquo;{cv.answer}&rdquo;</p>
            ) : (
              <p className="text-[14px] leading-snug text-[#8f8b80]">
                Checking<span className="heyy-dots" aria-hidden />
              </p>
            )}
            <ThinkingPills points={ck.points} />
          </div>
        );
      case "result": {
        const r = cv.r;
        const ticks = scoredPoints.length > 0 && <PointTicks points={scoredPoints} />;
        const text = r.reply.text;
        if (r.outcome === "retry") {
          // The hint, its first clause underlined like the pen does on the page.
          const cut = text.search(/[,;:.!?।]\s/);
          const head = cut > 0 ? text.slice(0, cut + 1) : text;
          const tail = cut > 0 ? text.slice(cut + 1) : "";
          return (
            <div>
              {ticks}
              <p className={cn("text-[15px] leading-snug sm:text-[16.5px]", ticks && "mt-1.5")}>
                <span className="lv2-mono mr-1.5 text-[11px] uppercase text-[#ffc2de]">Hint</span>
                <span className="heyy-pen">{head}</span>
                <span className="text-[#c6c2b4]">{tail}</span>
              </p>
            </div>
          );
        }
        if (r.outcome === "reveal")
          return (
            <div>
              {ticks}
              <div className={cn("rounded-[14px] bg-[rgb(255_255_255/0.06)] p-3", ticks && "mt-2")}>
                <p className="lv2-mono text-[10.5px] uppercase text-[#8f8b80]">The short answer</p>
                <p className="mt-1 text-[15px] leading-snug max-sm:line-clamp-4">{text}</p>
              </div>
              <button
                type="button"
                onClick={() => act({ k: "replay" })}
                className="mt-1.5 inline-flex items-center gap-1.5 text-[13px] text-[#c6c2b4] underline underline-offset-4 hover:text-white"
              >
                <RotateCcw size={13} aria-hidden /> Replay the section
              </button>
            </div>
          );
        if (r.outcome === "redirect")
          return text && text !== "Good question." ? (
            spokenText(text)
          ) : (
            <p className="text-[15px] leading-snug sm:text-[16.5px]">
              Good question. <span className="text-[#6f6c64]">Ask Hey Coach about that after this section.</span>
            </p>
          );
        return (
          <div>
            {ticks}
            <div className={ticks ? "mt-1.5" : undefined}>{spokenText(text)}</div>
          </div>
        );
      }
      case "note":
        return (
          <div>
            <p className="text-[15px] leading-snug sm:text-[16.5px]">
              {cv.text} {cv.dim && <span className="text-[#6f6c64]">{cv.dim}</span>}
            </p>
            {cv.error && <p className="mt-0.5 text-[12.5px] text-[#ff9b73]">{cv.error}</p>}
          </div>
        );
      case "handback":
        return <HandBack line={handLine} onDone={() => act({ k: "handed" })} />;
    }
  };
  /** Column 3 of the dock in check mode. */
  const renderCheckControls = () => {
    if (!cv) return null;
    const voice = micShown && account !== null;
    const typeBtn = <CheckPill label="Type" aria="Type instead" icon={<Keyboard size={14} aria-hidden />} onClick={() => act({ k: "type" })} />;
    const skipBtn = (ring?: boolean) => (
      <CheckPill label="Skip" aria="Skip this question" icon={<SkipForward size={14} aria-hidden />} onClick={() => act({ k: "skip" })} ring={ring} />
    );
    switch (cv.s) {
      case "intro":
        return (
          <>
            <button
              type="button"
              onClick={() => act({ k: "off" })}
              className="hidden h-9 items-center rounded-full border border-[rgb(255_255_255/0.14)] px-3 text-[13px] font-medium text-[#e6e2d4] hover:bg-[rgb(255_255_255/0.08)] sm:inline-flex"
            >
              Turn off
            </button>
            <button type="button" onClick={() => act({ k: "okay" })} className={PRIMARY}>
              Okay
            </button>
          </>
        );
      case "asking":
        return (
          <>
            {typeBtn}
            {skipBtn()}
            {micShown &&
              (cv.waiting ? (
                <button type="button" onClick={answerNow} className={cn(PRIMARY, "ml-1 max-sm:px-3")}>
                  <Mic size={15} aria-hidden /> <span className="max-sm:sr-only">Tap to answer</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={answerNow}
                  aria-label="Answer now"
                  title="Answer now"
                  className="ml-1 grid size-10 shrink-0 place-items-center rounded-full border border-[rgb(255_255_255/0.2)] text-[#8f8b80] hover:text-white sm:size-12"
                >
                  <Mic size={17} aria-hidden />
                </button>
              ))}
          </>
        );
      case "listening":
      case "nudge":
        return (
          <>
            {typeBtn}
            {skipBtn(cv.s === "nudge")}
            <button
              type="button"
              onClick={() => act({ k: "done" })}
              aria-label="I'm done talking"
              title="Done"
              className="ml-1 grid size-10 shrink-0 place-items-center rounded-full bg-[#d6ff2e] text-[#0a0a08] shadow-[0_8px_20px_-8px_rgb(214_255_46/0.8)] sm:size-12"
            >
              <Square size={16} aria-hidden className="fill-current" />
            </button>
          </>
        );
      case "typing":
        return (
          <>
            {voice && <CheckPill label="Speak" aria="Speak instead" icon={<Mic size={14} aria-hidden />} onClick={() => act({ k: "speak" })} />}
            {skipBtn()}
          </>
        );
      case "thinking":
        return skipBtn();
      case "result":
        if (!cv.r.done)
          return (
            <>
              {voice && typeBtn}
              {skipBtn()}
              <button type="button" onClick={voice ? answerNow : () => act({ k: "type" })} className={cn(PRIMARY, "ml-1 max-sm:px-3")}>
                {voice ? <Mic size={15} aria-hidden /> : <Keyboard size={15} aria-hidden />}
                <span className="max-sm:sr-only">Try once more</span>
              </button>
            </>
          );
        return (
          <button type="button" onClick={() => act({ k: "continue" })} className={PRIMARY}>
            Continue
          </button>
        );
      default:
        return null;
    }
  };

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
        {active && !practise && (
          <CoachChip
            show={chipVisible}
            onOpen={() => {
              const t = chapters[coachChip ?? 0]?.title ?? "this";
              setCoachChip(null);
              clarify.ask(`Explain \u201c${t}\u201d another way, with a simple example.`);
            }}
            onDismiss={() => {
              chipDismissed.current = true;
              setCoachChip(null);
            }}
          />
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
                          {liveChecks.length > 0 && (
                            <span className="hidden items-center gap-1.5 sm:inline-flex">
                              <span aria-hidden>·</span>
                              <span aria-hidden className="size-[7px] rotate-45 rounded-[1.5px] bg-[var(--lv2-ember)]" />
                              {liveChecks.length === 1 ? "1 check" : `${liveChecks.length} checks`}
                            </span>
                          )}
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
                        {liveChecks.length > 0 && ` · ${liveChecks.length} ${liveChecks.length === 1 ? "check" : "checks"}`}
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
                          {checkChapters.has(c.id) && <span className="lv2-mono shrink-0 text-[11px] uppercase text-[#d6ff2e]">◆ check</span>}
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
                    {!practise && (
                      <>
                        <div aria-hidden className="mx-2 my-2 h-px bg-[rgb(255_255_255/0.08)]" />
                        {checks.length > 0 && (
                          <DockSegments
                            group="checks"
                            label="Ask me questions"
                            value={freq}
                            items={(["often", "sometimes", "off"] as const).map((v) => ({ v, label: FREQ_NAMES[v] }))}
                            onChange={(v) => saveTutorPref(CHECKS_KEY, v)}
                            help="Often: every check. Sometimes: the first one only."
                          />
                        )}
                        <DockSegments
                          group="style"
                          label="Tutor style · replies only"
                          value={tutorStyle as TutorStyle | "parent"}
                          items={[
                            ...(["teacher", "didi", "dost"] as const).map((v) => ({ v: v as TutorStyle | "parent", label: STYLE_NAMES[v] })),
                            { v: "parent" as const, label: "Parent", disabled: true },
                          ]}
                          onChange={(v) => v !== "parent" && saveTutorPref(TUTOR_STYLE_KEY, v)}
                          help="Papa / Mummy is coming soon. The lesson voice stays the same."
                        />
                      </>
                    )}
                  </m.div>
                )}
              </AnimatePresence>

              {/* Phone: a compact pill. Orb, chapter and controls on one row, then two lines of captions and the
                  progress, full width. Wider: orb | text | controls. */}
              {cv && (cv.s === "listening" || cv.s === "nudge") ? (
                <MicLevelRing level={micLevel} active className="col-start-1 row-start-1 size-9 self-center sm:row-span-3 sm:size-16">
                  <Orb size={64} level={level} mode="idle" className="size-9! sm:size-16!" />
                </MicLevelRing>
              ) : (
                <Orb
                  size={64}
                  level={level}
                  mode={orbMode}
                  className="col-start-1 row-start-1 size-9! self-center sm:row-span-3 sm:size-16!"
                />
              )}
              <p aria-live="polite" className="sr-only">
                {ckAnnounce}
              </p>
              {ckHead ? (
                <div className="col-start-2 row-start-1 flex min-w-0 items-center gap-2">
                  <StateChip text={ckHead.chip[0]} tone={ckHead.chip[1]} />
                  {ckHead.sub && (
                    <span className={cn("lv2-mono min-w-0 truncate whitespace-nowrap text-[11.5px] uppercase text-[#8f8b80]", cv?.s !== "listening" && "max-sm:hidden")}>
                      {ckHead.sub}
                    </span>
                  )}
                  {ckHead.hint && <span className="lv2-mono ml-auto hidden shrink-0 whitespace-nowrap text-[11.5px] uppercase text-[#8f8b80] sm:inline">{ckHead.hint}</span>}
                </div>
              ) : (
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
              )}
              {cv && ck ? (
                <div className="relative col-span-3 row-start-2 min-w-0 sm:col-span-1 sm:col-start-2">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <m.div
                      key={cv.s === "result" ? `result-${cv.r.outcome}` : cv.s}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0, transition: { duration: 0.22, ease: CK_EASE } }}
                      exit={{ opacity: 0, y: -4, transition: { duration: 0.14 } }}
                      className="min-w-0"
                    >
                      {renderCheckBody()}
                    </m.div>
                  </AnimatePresence>
                </div>
              ) : (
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
              )}
              {/* Progress, one segment per chapter, sized by its points. Click to jump. */}
              {cv && (cv.s === "listening" || cv.s === "nudge") ? (
                <div className="col-span-3 row-start-3 min-w-0 sm:col-span-1 sm:col-start-2">
                  <ListenTimer secondsLeft={cv.s === "nudge" ? ANSWER_MAX_S : secondsLeft} total={ANSWER_MAX_S} />
                </div>
              ) : cv && cv.s !== "intro" && cv.s !== "asking" && cv.s !== "note" ? null : (
              <div className="col-span-3 row-start-3 min-w-0 sm:col-span-1 sm:col-start-2">
                <div className="flex gap-1">
                  {chapters.map((c, ci) => {
                    const fill =
                      phase === "done" || ci < cur ? 1 : ci === cur ? ((step?.inChapter ?? 0) + stepFrac) / c.count : 0;
                    const ckId = checkChapters.get(c.id);
                    return (
                      <Fragment key={c.id}>
                      <button
                        type="button"
                        onClick={() => jumpTo(ci)}
                        aria-label={`Go to chapter ${ci + 1}: ${c.title}${ckId ? ", then a check" : ""}`}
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
                      {ckId && (
                        <span
                          aria-hidden
                          className={cn(
                            "my-auto size-[7px] shrink-0 rotate-45 rounded-[1.5px]",
                            askedIds.includes(ckId) ? "bg-[#d6ff2e]" : "border border-[#d6ff2e]",
                          )}
                        />
                      )}
                      </Fragment>
                    );
                  })}
                </div>
              </div>
              )}
              <div className="col-start-3 row-start-1 flex items-center gap-0.5 self-center sm:row-span-3 sm:gap-1">
                {cv ? renderCheckControls() : (<>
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
                </>)}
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

/* ── "Your turn" check: dock parts ──────────────────────────────────── */

const CK_EASE = [0.2, 0.8, 0.2, 1] as const;
const CK_EASE_IN_OUT = [0.65, 0, 0.35, 1] as const;
const SPRING_UI = { type: "spring", stiffness: 340, damping: 30 } as const;
const SPRING_POP = { type: "spring", stiffness: 520, damping: 22, mass: 0.7 } as const;

/**
 * The mic level ring round the orb while the learner answers. `level` (0..1, written by the mic) is read every frame
 * into a MotionValue, so nothing re-renders per frame. Reduced motion: the ring stays still and shows loudness as opacity.
 */
function MicLevelRing({ level, active, className, children }: { level: React.RefObject<number>; active: boolean; className?: string; children: React.ReactNode }) {
  const reduce = useReducedMotion();
  const raw = useMotionValue(0);
  const smooth = useSpring(raw, { stiffness: 420, damping: 28, mass: 0.6 });
  useAnimationFrame(() => {
    raw.set(active ? Math.min(1, (level.current ?? 0) * 1.8) : 0);
  });
  const scale = useTransform(smooth, [0, 1], [1, reduce ? 1 : 1.16]);
  const haloScale = useTransform(smooth, [0, 1], [1, reduce ? 1 : 1.34]);
  const haloOpacity = useTransform(smooth, [0, 1], [0, reduce ? 0 : 0.55]);
  const ringOpacity = useTransform(smooth, [0, 1], [active ? 0.45 : 0.18, 1]);
  return (
    <span className={cn("relative inline-grid place-items-center", className)}>
      <m.span aria-hidden className="pointer-events-none absolute -inset-[14%] rounded-full bg-[rgb(214_255_46/0.35)] blur-md" style={{ scale: haloScale, opacity: haloOpacity }} />
      <span aria-hidden className="pointer-events-none absolute -inset-[14%] rounded-full border border-[rgb(255_255_255/0.12)]" />
      <m.span aria-hidden className="pointer-events-none absolute -inset-[14%] rounded-full border-2 border-[#d6ff2e]" style={{ scale, opacity: ringOpacity }} />
      {children}
    </span>
  );
}

/** "Checking your answer": the key points as empty pills, a light sweeping across them. They morph into the ticks. */
function ThinkingPills({ points }: { points: { id: string; text: string }[] }) {
  const reduce = useReducedMotion();
  return (
    <ul aria-hidden className="mt-1.5 flex flex-wrap gap-1.5">
      {points.map((p, i) => (
        <m.li
          key={p.id}
          layoutId={`cp-point-${p.id}`}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: reduce ? 0.6 : 1, y: 0 }}
          transition={{ duration: 0.22, ease: CK_EASE, delay: i * 0.09 }}
          className="relative isolate overflow-hidden rounded-full border border-[rgb(255_255_255/0.16)] px-2.5 py-1 text-[12.5px] text-[#8f8b80]"
        >
          {!reduce && (
            <m.span
              className="absolute inset-y-0 -left-1/2 -z-10 w-1/2 bg-[linear-gradient(90deg,transparent,rgb(214_255_46/0.28),transparent)]"
              animate={{ x: ["0%", "400%"] }}
              transition={{ duration: 0.9, ease: CK_EASE_IN_OUT, repeat: Infinity, repeatDelay: 0.25, delay: i * 0.18 }}
            />
          )}
          <span className="block max-w-[22ch] truncate">{p.text}</span>
        </m.li>
      ))}
    </ul>
  );
}

/** The key points after scoring: covered ones fill volt with a drawn tick; the rest stay dashed. Never a cross. */
function PointTicks({ points }: { points: { id: string; text: string; covered: boolean }[] }) {
  return (
    <ul aria-label="Key points" className="flex flex-wrap gap-1.5">
      {points.map((p, i) => (
        <m.li
          key={p.id}
          layoutId={`cp-point-${p.id}`}
          initial={{ scale: 0.92 }}
          animate={{ scale: 1 }}
          transition={{ ...SPRING_POP, delay: i * 0.12 }}
          className={cn(
            "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12.5px] font-medium transition-colors duration-200",
            p.covered ? "border-[#d6ff2e] bg-[#d6ff2e] text-[#0a0a08]" : "border-dashed border-[rgb(255_255_255/0.28)] text-[#c6c2b4]",
          )}
          style={{ transitionDelay: `${i * 120}ms` }}
        >
          <svg aria-hidden viewBox="0 0 12 12" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
            {p.covered ? (
              <m.path d="M2 6.4 4.8 9 10 3.2" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.26, ease: CK_EASE, delay: 0.08 + i * 0.12 }} />
            ) : (
              <path d="M3 6h6" />
            )}
          </svg>
          <span className="max-w-[24ch] truncate">{p.text}</span>
          <span className="sr-only">{p.covered ? ", covered" : ", not yet"}</span>
        </m.li>
      ))}
    </ul>
  );
}

/** Back to the lesson after a check: the line fades in, a volt sweep crosses, then `onDone` (1.2 s; 600 ms reduced). */
function HandBack({ line, onDone }: { line: string; onDone: () => void }) {
  const [scope, animate] = useAnimate();
  const reduce = useReducedMotion();
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEffect(() => {
    let cancelled = false;
    const go = async () => {
      if (reduce) {
        await animate("[data-line]", { opacity: [0, 1] }, { duration: 0.2 });
        await sleep(400);
      } else {
        await animate([
          ["[data-line]", { opacity: [0, 1], y: [6, 0] }, { duration: 0.3, ease: CK_EASE, at: 0.12 }],
          ["[data-sweep]", { scaleX: [0, 1] }, { duration: 0.66, ease: CK_EASE_IN_OUT, at: 0.2 }],
          ["[data-sweep]", { opacity: [1, 0] }, { duration: 0.34, ease: "linear", at: 0.86 }],
        ]);
      }
      if (!cancelled) done.current();
    };
    void go();
    return () => {
      cancelled = true;
    };
  }, [animate, reduce]);
  return (
    <div ref={scope} className="min-w-0">
      <p data-line role="status" className="text-[16.5px] font-semibold leading-snug tracking-[-0.01em] text-[#f3f0e4] opacity-0">
        {line}
      </p>
      <div aria-hidden className="mt-2 h-1 overflow-hidden rounded-full bg-[rgb(255_255_255/0.12)]">
        <span data-sweep className="block h-full origin-left scale-x-0 rounded-full bg-[#d6ff2e]" />
      </div>
    </div>
  );
}

/** The answer's time left, as a bar that empties; ember in the last 10 s. */
function ListenTimer({ secondsLeft, total }: { secondsLeft: number; total: number }) {
  const frac = Math.max(0, secondsLeft / total);
  return (
    <div aria-hidden className="h-1 overflow-hidden rounded-full bg-[rgb(255_255_255/0.12)]">
      <m.span
        className={cn("block h-full origin-left rounded-full", secondsLeft <= 10 ? "bg-[#ff4410]" : "bg-[#d6ff2e]")}
        initial={false}
        animate={{ scaleX: frac }}
        transition={{ duration: 1, ease: "linear" }}
      />
    </div>
  );
}

/** "Stuck? I can explain this another way." above the dock. A polite live region; it never takes focus. */
function CoachChip({ show, onOpen, onDismiss }: { show: boolean; onOpen: () => void; onDismiss: () => void }) {
  const reduce = useReducedMotion();
  return (
    <div aria-live="polite" className="pointer-events-none flex w-full max-w-[740px] justify-center">
      <AnimatePresence>
        {show && (
          <m.div
            key="coach-chip"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: { ...SPRING_UI, delay: 0.4 } }}
            exit={{ opacity: 0, y: reduce ? 0 : 8, transition: { duration: 0.16, ease: CK_EASE } }}
            className="pointer-events-auto mb-2 flex max-w-full items-center gap-2 rounded-[18px] border border-[rgb(255_255_255/0.08)] bg-[rgb(10_10_8/0.92)] p-1.5 text-[#f3f0e4] shadow-[0_16px_40px_-20px_rgba(0,0,0,0.7)] backdrop-blur-xl"
          >
            <m.span
              aria-hidden
              initial={{ rotate: reduce ? 0 : -12 }}
              animate={{ rotate: 0, transition: { delay: 0.7, ...SPRING_POP } }}
              className="grid size-8 shrink-0 place-items-center rounded-full bg-[#ff4410] text-white"
            >
              <svg viewBox="0 0 24 24" className="size-4" fill="currentColor">
                <path d="M12 2l1.8 5.6L19.5 9l-5.7 1.5L12 16l-1.8-5.5L4.5 9l5.7-1.4z" />
              </svg>
            </m.span>
            <span className="min-w-0 px-1 text-[14px] leading-tight">Stuck? I can explain this another way.</span>
            <button type="button" onClick={onOpen} className="h-8 shrink-0 rounded-full bg-[#d6ff2e] px-3 text-[13px] font-semibold text-[#0a0a08] hover:bg-white">
              Explain again
            </button>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss. Don't offer again in this lesson."
              className="grid size-8 shrink-0 place-items-center rounded-full text-[#8f8b80] hover:bg-[rgb(255_255_255/0.08)] hover:text-white"
            >
              <X size={16} aria-hidden />
            </button>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** The state chip at the start of the dock's first row in check mode. */
const CHIP_TONE = {
  volt: "bg-[#d6ff2e] text-[#0a0a08]",
  dim: "bg-[rgb(255_255_255/0.1)] text-[#d6ff2e]",
  lilac: "bg-[#ffc2de] text-[#0a0a08]",
  peach: "bg-[#ffc4ad] text-[#0a0a08]",
  grey: "bg-[rgb(255_255_255/0.1)] text-[#c6c2b4]",
} as const;
function StateChip({ text, tone }: { text: string; tone: keyof typeof CHIP_TONE }) {
  return (
    <m.span
      key={text}
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={SPRING_POP}
      className={cn("lv2-mono shrink-0 whitespace-nowrap rounded-[6px] px-1.5 py-[2px] text-[10.5px] uppercase", CHIP_TONE[tone])}
    >
      {text}
    </m.span>
  );
}

/** A labelled dock action: a pill on wider screens, an icon button on phones. */
function CheckPill({ label, icon, onClick, aria, ring }: { label: string; icon: React.ReactNode; onClick: () => void; aria?: string; ring?: boolean }) {
  return (
    <>
      <button
        type="button"
        onClick={onClick}
        aria-label={aria}
        className={cn(
          "hidden h-9 items-center gap-1.5 rounded-full border border-[rgb(255_255_255/0.14)] px-3 text-[13px] font-medium text-[#e6e2d4] transition-shadow duration-500 hover:bg-[rgb(255_255_255/0.08)] sm:inline-flex",
          ring && "ring-2 ring-[#d6ff2e]/60",
        )}
      >
        {icon}
        {label}
      </button>
      <DockButton label={aria ?? label} onClick={onClick} className={cn("sm:hidden", ring && "ring-2 ring-[#d6ff2e]/60")}>
        {icon}
      </DockButton>
    </>
  );
}

const PRIMARY = "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-[#d6ff2e] px-4 text-[14px] font-semibold text-[#0a0a08] hover:bg-white";

/** A segmented choice in the dock menu (Ask me questions, Tutor style). The lit pill slides between items. */
function DockSegments<T extends string>({
  group,
  label,
  value,
  items,
  onChange,
  help,
}: {
  group: string;
  label: string;
  value: T;
  items: { v: T; label: string; disabled?: boolean }[];
  onChange: (v: T) => void;
  help: string;
}) {
  return (
    <div role="group" aria-label={label} className="px-3 pb-1 pt-2">
      <p className="lv2-mono text-[11px] uppercase text-[#8f8b80]">{label}</p>
      <div className="mt-1.5 grid gap-1 rounded-[14px] bg-[rgb(255_255_255/0.06)] p-1" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((it) => {
          const on = it.v === value && !it.disabled;
          return (
            <button
              key={it.v}
              type="button"
              role="menuitemradio"
              aria-checked={on}
              aria-disabled={it.disabled || undefined}
              onClick={() => !it.disabled && onChange(it.v)}
              className={cn(
                "relative h-9 rounded-[10px] text-[13px] font-medium transition-colors",
                it.disabled ? "cursor-not-allowed text-[#5f5c55]" : on ? "text-[#0a0a08]" : "text-[#d8d4c6] hover:bg-[rgb(255_255_255/0.06)]",
              )}
            >
              {on && <m.span layoutId={`dock-seg-${group}`} transition={{ duration: 0.2, ease: CK_EASE }} className="absolute inset-0 rounded-[10px] bg-[#d6ff2e]" />}
              <span className="relative">{it.label}</span>
            </button>
          );
        })}
      </div>
      <p className="mt-1.5 text-[12px] leading-snug text-[#8f8b80]">{help}</p>
    </div>
  );
}

const Kbd = ({ children }: { children: React.ReactNode }) => (
  <kbd className="lv2-mono rounded border border-[rgb(255_255_255/0.18)] px-1 text-[10px]">{children}</kbd>
);
