/**
 * The shape of a lesson's teaching plan (client-safe types only).
 *
 * Plans come from the courses API as JSON and walk the
 * lesson page top to bottom: every page section gets at least one chapter, in
 * page order (a long section such as Core concepts may span several). Every
 * step says what it covers, and scripts/tutor/coverage.mjs fails the build if
 * any objective or any unit of any section (a concept, a table row, a myth, a
 * question...) is left untaught, if a target phrase is not on the page, if a
 * diagram is malformed, or if a spoken line has no recorded audio.
 *
 * While a step is spoken, the pen marks its `find` target, then each `cue`
 * the moment the voice reaches the cue's words, and the board beside the
 * lesson draws the step's `visual`, revealing parts as they are mentioned.
 *
 * Plans can be drafted by scripts/tutor/generate.mjs and must be reviewed by a
 * person before `reviewed` is set to true. Audio is pre-rendered by
 * scripts/tutor/audio.mjs; nothing calls a voice API while a lesson plays.
 */

/** Practice items the tutor can teach, and the event that asks a page to reveal a target inside tabs or folds. */
export type PractiseTarget = { surface: string; slug: string };
export const TUTOR_REVEAL_EVENT = "lv2-tutor-reveal";
export type TutorRevealDetail = { selector: string };

export type MarkKind = "circle" | "underline" | "highlight" | "box" | "none";

/** Colours the board can use. Mapped to the lesson palette. */
export type Tone =
  | "ember"
  | "volt"
  | "pink"
  | "violet"
  | "ink"
  | "muted"
  | "good"
  | "bad";

/** A place on the page: a section (optionally a sub-selector) and a phrase in it. */
export type Target = {
  /** "#<section-id>", "#<section-id> <selector>" (e.g. "#mental-model .lv2-diagram"), or "article h1". */
  in: string;
  /** Exact words in that element, as the page renders them. Omit to mark the whole element. */
  text?: string;
};

/** An extra mark, drawn when the voice reaches `at`. */
export type Cue = {
  /** Exact words from the step's `say`. */
  at: string;
  find: Target;
  mark: Exclude<MarkKind, "none">;
  note?: string;
};

/* ── Board visuals ─────────────────────────────────────────────────────── */
/* Any part with `at` appears when the voice reaches those words of the     */
/* step's `boardSay` (or `say` when there is none); parts without it appear */
/* as the step starts. Keep in step with scripts/tutor/visuals.mjs, which   */
/* validates them.                                                          */

type VisualBase = {
  /** Short heading on the board. */
  title: string;
  /** A handwritten line under the diagram. */
  caption?: string;
};

export type ListIcon = "check" | "cross" | "warn" | "dot" | "arrow";

export type Visual =
  | (VisualBase & {
      /** Next-token probabilities, optionally reshaped by temperature, then one picked. */
      type: "distribution";
      /** The text so far; the picked token lands after it. */
      context?: string;
      items: { label: string; p: number }[];
      /** Temperatures to reshape the bars to, in order. 0 means greedy (always the top token). */
      temps?: { t: number; at?: string }[];
      pick?: { label: string; at?: string };
    })
  | (VisualBase & {
      /** Rows of text split into tokens, with a bar per row sized by count. */
      type: "tokens";
      unit?: string;
      rows: {
        label: string;
        count: number;
        pieces?: string[];
        tone?: Tone;
        at?: string;
      }[];
    })
  | (VisualBase & {
      /** Boxes joined by arrows, top to bottom, with an optional loop back. */
      type: "flow";
      nodes: { label: string; sub?: string; tone?: Tone; at?: string }[];
      loop?: { from: number; to: number; label: string; at?: string };
    })
  | (VisualBase & {
      /** Horizontal stacked bars (latency parts, cost shares). Rows share one scale. */
      type: "stack";
      unit: string;
      rows: {
        label: string;
        segments: { label: string; value: number; tone?: Tone; at?: string }[];
      }[];
    })
  | (VisualBase & {
      /** A context window filling up; blocks past capacity spill out. */
      type: "window";
      capacity: number;
      unit?: string;
      blocks: { label: string; size: number; tone?: Tone; at?: string }[];
    })
  | (VisualBase & {
      /** A line drawn across the board (0-1 values, evenly spaced). */
      type: "curve";
      x: string;
      y: string;
      points: number[];
      at?: string;
      marks?: { x: number; label: string; at?: string }[];
    })
  | (VisualBase & {
      /** Two cards side by side. */
      type: "compare";
      left: { title: string; items: string[]; tone?: Tone; at?: string };
      right: { title: string; items: string[]; tone?: Tone; at?: string };
    })
  | (VisualBase & {
      type: "list";
      ordered?: boolean;
      items: { text: string; sub?: string; icon?: ListIcon; at?: string }[];
    })
  | (VisualBase & {
      /** One to three big numbers. */
      type: "stat";
      stats: { value: string; label: string; tone?: Tone; at?: string }[];
    })
  | (VisualBase & {
      /** An equation written one term per row, with an optional brace over some rows. */
      type: "formula";
      terms: {
        text: string;
        op?: string;
        tone?: Tone;
        note?: string;
        at?: string;
      }[];
      brace?: { from: number; to: number; label: string; at?: string };
    })
  | (VisualBase & {
      /** A decision: one question, several outcomes. */
      type: "branch";
      root: string;
      branches: { when: string; then: string; tone?: Tone; at?: string }[];
    })
  | (VisualBase & {
      /** A short exchange, as chat bubbles. */
      type: "quote";
      lines: {
        who: string;
        text: string;
        side?: "left" | "right";
        at?: string;
      }[];
    });

export type VisualType = Visual["type"];

/* ── Plan ──────────────────────────────────────────────────────────────── */

/** Pre-rendered audio for one step, attached by the loader (never in the JSON). */
export type StepAudio = {
  src: string;
  /** Clip length in ms. */
  ms: number;
  /** Start time in ms of each word of `say` (split on whitespace), when aligned. */
  w?: number[];
  /** The exact line the voice says, when it is not the English `say` (a Hindi or Marathi clip): shown as the caption. */
  text?: string;
};

/**
 * A step is taught in up to three beats, each its own spoken line and clip:
 *   1. `say`: the point on the page, while the pen marks `find` (always);
 *   2. `noteSay`: what the margin `note` means (only when the step has a note);
 *   3. `boardSay`: a walk through the board's diagram, revealing its parts as it
 *      names them (only when the step draws its own `visual`).
 * Then the tutor moves on to the next step. With `boardSay`, the diagram's
 * `at` words come from `boardSay`, not `say`.
 */
export type TutorStep = {
  /** What the tutor says. Spoken by TTS, so no symbols or abbreviations. */
  say: string;
  /** Explains `note` after `say`. Same speaking rules as `say`. */
  noteSay?: string;
  /** Walks the board's `visual` after `say` (and `noteSay`). Its words time the diagram's parts. */
  boardSay?: string;
  /** Where the pen goes as the step starts. */
  find: Target;
  mark: MarkKind;
  /** A short handwritten margin note beside the mark (moves to the board when the page has no room). */
  note?: string;
  /** Further marks, timed to the words that mention them. */
  cues?: Cue[];
  /** The diagram for this step, or "keep" to leave the previous one up. */
  visual: Visual | "keep";
  /** What this step teaches. Checked against the lesson's inventory. */
  covers: {
    /** 1-based indexes into the lesson's learning objectives. */
    objectives?: number[];
    /** Unit ids, "<section-id>/<unit-slug>" (see scripts/tutor/lib.mjs). */
    units?: string[];
  };
  audio?: StepAudio;
  /** Clip for `noteSay`, attached by the loader. */
  noteAudio?: StepAudio;
  /** Clip for `boardSay`, attached by the loader. */
  boardAudio?: StepAudio;
  /** The same three in the Indian recording (Tarika), where a line has one; attached by the loader. */
  audioIn?: StepAudio;
  noteAudioIn?: StepAudio;
  boardAudioIn?: StepAudio;
};

export type TutorChapter = {
  id: string;
  title: string;
  /** The page section this chapter teaches (section id without "#"). */
  section: string;
  steps: TutorStep[];
  /** Practise plans only: what part of the task this chapter explains . */
  kind?: string;
  /** Practise plans only: "intro" or "walkthrough" chapters. */
  tier?: "intro" | "walkthrough";
};

/**
 * An explain-back check ("Your turn"): asked after chapter `after` ends. The learner explains the idea in their own
 * words (spoken or typed); the courses API scores the key points and replies (POST lessons/:id/checks/:id/answer).
 */
export type ExplainCheck = {
  /** "cp1".."cp4". */
  id: string;
  /** The chapter id it follows. */
  after: string;
  kind: "explain" | "apply";
  /** The spoken question (English, TTS-safe). */
  question: string;
  ideal: string;
  points: { id: string; text: string; must: boolean }[];
  hint: string;
  misconceptions?: string[];
  terms?: string[];
  /** The question's clip, attached by the loader (narration endpoint until recorded). */
  audio?: StepAudio;
};

export type TutorPlan = {
  /** "<track-slug>/<lesson-slug>", or "practise/<surface>/<slug>" for a practise item. */
  lesson: string;
  /** Practise plans only: the item the plan walks through (the same as its key). */
  target?: PractiseTarget;
  /**
   * Practise plans only: the generation cache key (scripts/tutor/practise/cache.mjs), sha256 of the template, the
   * prompt rules, the model and the item's allowed page text (both views). A plan whose key no longer matches is stale.
   */
  sourceSha?: string;
  /** Practise plans only: the model the plan was drafted with (part of sourceSha). */
  model?: string;
  /** Practise plans only: set by scripts/tutor/beats.mjs; `sha` is the sourceSha its lines were written for. */
  beats?: { sha: string; on: string };
  /** The lesson markdown this plan was written against. */
  source: string;
  version: number;
  author: string;
  reviewed: boolean;
  /** The voice the audio is rendered with (Bulbul speaker). */
  voice: string;
  chapters: TutorChapter[];
  /** Explain-back checks, in plan order (course lessons only). The tutor drops any whose `after` chapter is missing. */
  explainChecks?: ExplainCheck[];
  /** Set by the loader when an unreviewed draft is shown (development only). */
  draft?: boolean;
  /** Set by the loader: the plan has lines in the Indian recording, so the tutor offers the voice menu. */
  voiceIn?: boolean;
  /** Set by the loader: the voice a visitor hears until they choose one (India for visitors in India). */
  defaultVoice?: "us" | "in";
  /** The voices' names in the picker, when this plan has its own (generated courses). */
  voiceNames?: Partial<Record<"us" | "in", { name: string; country: string }>>;
  /** Set by previewTutorPlan: only the free opening of a Pro lesson (signed-in free accounts). */
  preview?: boolean;
  /** Set by scripts/tutor/review.mjs after its editing pass. Not a person's review. */
  /** Practise plans also carry `sha`: the sourceSha the edit was made for (review skips a plan already edited for it). */
  edited?: { by: string; on: string; with: string; sha?: string };
};

/**
 * Index of the word in `say` where `at` starts (words split on whitespace),
 * or -1. Shared by the tutor, the board and the gate's rules.
 */
export function wordIndexOf(say: string, at: string): number {
  // Same word-boundary match as atPos() in scripts/tutor/visuals.mjs.
  const s = say.toLowerCase();
  const a = at.toLowerCase().trim();
  const word = /[\p{L}\p{N}]/u;
  for (let i = s.indexOf(a); i >= 0 && a; i = s.indexOf(a, i + 1)) {
    if (
      word.test(i === 0 ? " " : s[i - 1]) ||
      word.test(s[i + a.length] ?? " ")
    )
      continue;
    const before = say.slice(0, i).trim();
    return before ? before.split(/\s+/).length : 0;
  }
  return -1;
}
