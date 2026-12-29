/* eslint-disable @typescript-eslint/no-explicit-any */
import { CHAT_MODEL, effortOf, llmGenerate, llmJson } from '../../services/sarvam/sarvam';
import { callUsd, type CallCost } from '../coach_clarify/pricing';
import { prompts } from '../../prompts';
import type { CourseBrief, LessonSection } from './course-ai';
import { type PageSection, pageSections, phraseIn, snapPhrase } from './course-page';
import { atPos, checkVisual } from './tutor-visuals';

/**
 * "Teach with AI" for generated lessons: writes the tutor plan the site's LessonTutor plays (the TutorPlan shape in
 * the web app's tutor-plan.ts) with Sarvam 105B ('sarvam-105b', COURSES_TUTOR_MODEL), one call per chapter, from the
 * prompt pack's tutor prompts. Then it holds the plan to these rules:
 *   - one or more chapters per page section, in page order; every section taught
 *   - every phrase the pen marks is on the page, inside one element (checked against course-page.ts, which mirrors
 *     the lesson renderer)
 *   - spoken lines are speakable (no markdown or symbols) and short enough to record cheaply
 *   - cues land on words the step says, in spoken order; diagrams pass the board's validator
 * One repair round sends the problems back to the model; whatever still fails is salvaged (a phrase that is not on
 * the page becomes a scroll with no mark, a broken diagram keeps the previous one), so a plan never breaks the page.
 */

export const TUTOR_MODEL = () => process.env.COURSES_TUTOR_MODEL || CHAT_MODEL();
export const TTS_MAX = 900;
const NOTE_MAX = 28;
const CUES_MAX = 6;
const MARKS = new Set(['circle', 'underline', 'highlight', 'box', 'none']);
const UNSPEAKABLE = /[`*_#|<>≤≥÷→≈≠×~^{}[\]\\]/g;
const CHAPTER_NUMBER = /\b(?:chapter|part)\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b/i;

export type TutorTarget = { in: string; text?: string };
export type TutorStep = {
    say: string;
    noteSay?: string;
    boardSay?: string;
    find: TutorTarget;
    mark: string;
    note?: string;
    cues?: { at: string; find: TutorTarget; mark: string; note?: string }[];
    visual: any;
    covers: { objectives?: number[]; units?: string[] };
};
export type TutorChapter = { id: string; title: string; section: string; steps: TutorStep[] };
export type TutorPlan = {
    lesson: string;
    source: string;
    version: number;
    author: string;
    reviewed: true;
    voice: string;
    chapters: TutorChapter[];
    /** "Your turn" questions the tutor asks after some chapters (writeExplainChecks). Absent on older plans. */
    explainChecks?: ExplainCheck[];
};

/** One key point of an explain-back answer. `must` points decide whether the answer covered the idea. */
export type ExplainPoint = { id: string; text: string; must: boolean };
/**
 * A "Your turn" question: asked when chapter `after` ends; the learner explains the idea back (or applies it) by voice
 * or typing, and the answer is scored per key point (course-progress.service.ts answerCheck). English, like the plan's
 * spoken lines; `question` is voiced like narration (planLines kind 'check').
 */
export type ExplainCheck = {
    id: string;
    after: string;
    kind: 'explain' | 'apply';
    question: string;
    ideal: string;
    points: ExplainPoint[];
    hint: string;
    misconceptions: string[];
    /** English technical terms to keep: speech recognition keyterms. */
    terms: string[];
};

/** The lesson key the site uses for this lesson (tutor positions, Hey Coach). Two segments, as Hey Coach expects. */
export const courseLessonKey = (courseSlug: string, week: number, lessonSlug: string) =>
    `c-${courseSlug}/w${week}-${lessonSlug}`;

/** One chapter a plan must have: its section, the section's title, and the subheadings it teaches when split. */
export type ChapterOutline = { section: string; label: string; kind: string; h3?: string[] };

/** The chapters a plan must have: one per section, Core concepts split two subheadings per chapter when it has 4+. */
export function outlineOf(page: PageSection[]): ChapterOutline[] {
    const out: ChapterOutline[] = [];
    for (const s of page) {
        if (s.kind === 'concepts' && s.h3.length >= 4)
            for (let i = 0; i < s.h3.length; i += 2)
                out.push({ section: s.id, label: s.title, kind: s.kind, h3: s.h3.slice(i, i + 2) });
        else out.push({ section: s.id, label: s.title, kind: s.kind });
    }
    return out;
}

/* ── Checks (against the generated page) ─────── */

function checkTarget(t: any, page: Map<string, PageSection>, where: string, errs: string[]) {
    if (!t || typeof t !== 'object' || typeof t.in !== 'string')
        return errs.push(`${where}: find must be {"in", "text"?}`);
    if (t.in === 'article h1') {
        if (t.text) errs.push(`${where}: "article h1" takes no text`);
        return;
    }
    const m = t.in.match(/^#([a-z0-9-]+)$/);
    if (!m) return errs.push(`${where}: find.in must be "#<section-id>" (got "${t.in}")`);
    const sec = page.get(m[1]);
    if (!sec) return errs.push(`${where}: there is no section "${m[1]}"`);
    if (t.text !== undefined) {
        if (typeof t.text !== 'string' || !t.text.trim())
            return errs.push(`${where}: find.text must be a phrase or omitted`);
        const words = t.text.trim().split(/\s+/).length;
        if (words > 18) errs.push(`${where}: find.text has ${words} words, max 18`);
        const hit = phraseIn(sec, t.text);
        if (!hit)
            errs.push(`${where}: "${t.text}" is not in #${sec.id}'s page text (copy it exactly, within one element)`);
    }
}

function checkSay(say: any, where: string, errs: string[]) {
    if (typeof say !== 'string' || !say.trim()) return errs.push(`${where}: must be spoken text`);
    if (say.length > TTS_MAX) errs.push(`${where}: ${say.length} characters, max ${TTS_MAX}`);
    const bad = say.match(UNSPEAKABLE);
    if (bad)
        errs.push(
            `${where}: has symbols text-to-speech cannot say (${[...new Set(bad)].join(' ')}); write them as words`,
        );
    if (CHAPTER_NUMBER.test(say)) errs.push(`${where}: numbers a chapter or part; name the topic instead`);
}

export function checkTutorPlan(raw: any, page: PageSection[]): string[] {
    const errs: string[] = [];
    const bySection = new Map(page.map((s) => [s.id, s]));
    const chapters = raw?.chapters;
    if (!Array.isArray(chapters) || !chapters.length) return ['"chapters" must be a non-empty array'];
    const outline = outlineOf(page);
    if (chapters.length !== outline.length)
        errs.push(
            `there are ${chapters.length} chapters; the outline has ${outline.length} (one per line, same order)`,
        );
    const order = page.map((s) => s.id);
    let last = -1;
    const taught = new Set<string>();
    chapters.forEach((ch: any, ci: number) => {
        const w = `chapter ${ci + 1}`;
        const idx = order.indexOf(ch?.section);
        if (idx < 0) return errs.push(`${w}: section "${ch?.section}" is not on the page`);
        if (idx < last) errs.push(`${w}: section "${ch.section}" is out of page order`);
        last = Math.max(last, idx);
        taught.add(ch.section);
        if (typeof ch.title !== 'string' || !ch.title.trim() || ch.title.length > 40)
            errs.push(`${w}: title must be 1-40 characters`);
        if (!Array.isArray(ch.steps) || !ch.steps.length) return errs.push(`${w}: needs steps`);
        if (ch.steps.length > 6) errs.push(`${w}: ${ch.steps.length} steps, max 6`);
        ch.steps.forEach((s: any, si: number) => {
            const ws = `${w} step ${si + 1}`;
            checkSay(s?.say, `${ws} say`, errs);
            if (s?.noteSay !== undefined) {
                checkSay(s.noteSay, `${ws} noteSay`, errs);
                if (!s.note) errs.push(`${ws}: noteSay needs a note`);
            }
            if (s?.boardSay !== undefined) {
                checkSay(s.boardSay, `${ws} boardSay`, errs);
                if (!s.visual || s.visual === 'keep') errs.push(`${ws}: boardSay needs this step's own visual`);
            }
            checkTarget(s?.find, bySection, `${ws} find`, errs);
            if (si === 0 && s?.find?.in !== `#${ch.section}` && !(ci === 0 && s?.find?.in === 'article h1'))
                errs.push(`${ws}: the first step must point into #${ch.section}`);
            if (!MARKS.has(s?.mark)) errs.push(`${ws}: mark must be one of ${[...MARKS].join(', ')}`);
            if (s?.note !== undefined && (typeof s.note !== 'string' || s.note.length > NOTE_MAX))
                errs.push(`${ws}: note max ${NOTE_MAX} characters`);
            if (s?.cues !== undefined) {
                if (!Array.isArray(s.cues)) errs.push(`${ws}: cues must be an array`);
                else {
                    if (s.cues.length > CUES_MAX) errs.push(`${ws}: ${s.cues.length} cues, max ${CUES_MAX}`);
                    let pos = -1;
                    s.cues.forEach((c: any, k: number) => {
                        const wc = `${ws} cue ${k + 1}`;
                        const p = typeof s.say === 'string' ? atPos(s.say, c?.at) : -1;
                        if (p < 0) errs.push(`${wc}: at "${c?.at}" is not words from this step's say`);
                        else if (p < pos) errs.push(`${wc}: cues must be in spoken order`);
                        pos = Math.max(pos, p);
                        checkTarget(c?.find, bySection, `${wc} find`, errs);
                        if (!MARKS.has(c?.mark) || c.mark === 'none')
                            errs.push(`${wc}: mark must be circle, underline, highlight or box`);
                        if (c?.note !== undefined && (typeof c.note !== 'string' || c.note.length > NOTE_MAX))
                            errs.push(`${wc}: note max ${NOTE_MAX} characters`);
                    });
                }
            }
            if (s?.visual === 'keep') {
                if (si === 0) errs.push(`${ws}: the first step of a chapter must draw its own visual`);
            } else errs.push(...checkVisual(s?.visual, String(s?.boardSay ?? s?.say ?? ''), ws));
        });
    });
    for (const s of page) if (!taught.has(s.id)) errs.push(`section "${s.id}" (${s.title}) has no chapter`);
    return errs;
}

/* ── Salvage: make any plan safe to play ────────────────────────────── */

const speakable = (s: string) => s.replace(UNSPEAKABLE, ' ').replace(/\s+/g, ' ').trim();

function fixTarget(t: any, page: Map<string, PageSection>, fallback: string): TutorTarget {
    if (!t || typeof t !== 'object') return { in: `#${fallback}` };
    let target = String(t.in ?? '');
    if (/\barticle h1\b/.test(target)) return { in: 'article h1' };
    if (target && !target.startsWith('#')) target = `#${target}`;
    target = target.split(/\s+/)[0];
    const sec = page.get(target.slice(1));
    if (!sec) return { in: `#${fallback}` };
    if (typeof t.text !== 'string' || !t.text.trim()) return { in: target };
    if (phraseIn(sec, t.text)) return { in: target, text: t.text.trim() };
    const snapped = snapPhrase(sec, t.text);
    return snapped ? { in: target, text: snapped } : { in: target };
}

const PHRASE_WORDS = 14;

/** A phrase on the page, cut to its first words when the model copied a whole sentence (a prefix is still on the page). */
function shorten(t: TutorTarget): TutorTarget {
    if (!t.text) return t;
    const words = t.text.split(/\s+/);
    return words.length > 18
        ? {
              ...t,
              text: words
                  .slice(0, PHRASE_WORDS)
                  .join(' ')
                  .replace(/[,;:]$/, ''),
          }
        : t;
}

/** Walks a dotted/indexed path ("rows[0].segments[1].label") to its parent object and key. */
function pathRef(root: any, path: string): { obj: any; key: string } | null {
    const parts = path.match(/[^.[\]]+/g);
    if (!parts?.length) return null;
    let obj = root;
    for (const p of parts.slice(0, -1)) {
        obj = obj?.[/^\d+$/.test(p) ? Number(p) : p];
        if (obj == null || typeof obj !== 'object') return null;
    }
    return { obj, key: parts[parts.length - 1] };
}

/** Cut to `max` characters at a word boundary. */
const clip = (s: string, max: number) => {
    if (s.length <= max) return s;
    const cut = s.slice(0, max + 1).replace(/\s+\S*$/, '');
    return (cut.length >= max * 0.6 ? cut : s.slice(0, max)).replace(/[\s,;:.-]+$/, '');
};

/**
 * The board validator's mechanical complaints, fixed in place: an over-long label is cut at a word boundary, and a
 * part whose "at" is not in the spoken line just appears with the step (the generator's tidy rule).
 */
function tidyVisual(v: any, say: string) {
    if (!v || typeof v !== 'object') return;
    for (let pass = 0; pass < 2; pass++)
        for (const e of checkVisual(v, say, 'v')) {
            const long = e.match(/^v: visual ([\w.[\]]+) is \d+ chars, max (\d+)/);
            const at = e.match(/^v: visual ([\w.[\]]+) "/);
            const ref = pathRef(v, (long ?? at)?.[1] ?? '');
            if (!ref) continue;
            if (long && typeof ref.obj[ref.key] === 'string')
                ref.obj[ref.key] = clip(ref.obj[ref.key], Number(long[2]));
            else if (at && /is not words from this step/.test(e) && ref.key === 'at') delete ref.obj.at;
            else if (at && /is not a tone|is not one of/.test(e) && (ref.key === 'tone' || ref.key === 'icon'))
                delete ref.obj[ref.key];
        }
}

/**
 * Mechanical fixes before checking, so the model is only asked about real problems: near-miss phrases snap to the
 * page's words, long phrases are shortened, cues whose words are not in the line are dropped (the step still marks
 * its own phrase), and diagram labels and cue words are tidied.
 */
export function tidyPlan(raw: any, page: PageSection[]): any {
    const bySection = new Map(page.map((s) => [s.id, s]));
    for (const ch of raw?.chapters ?? [])
        for (const s of ch?.steps ?? []) {
            if (s?.find?.text) s.find = shorten(fixTarget(s.find, bySection, ch.section));
            if (Array.isArray(s?.cues)) {
                for (const c of s.cues) if (c?.find?.text) c.find = shorten(fixTarget(c.find, bySection, ch.section));
                s.cues = s.cues.filter(
                    (c: any) => typeof s.say === 'string' && atPos(s.say, c?.at) >= 0 && c?.find?.text,
                );
                if (!s.cues.length) delete s.cues;
            }
            if (typeof s?.note === 'string' && s.note.length > NOTE_MAX) s.note = clip(s.note, NOTE_MAX);
            if (s?.visual && s.visual !== 'keep') tidyVisual(s.visual, String(s.boardSay ?? s.say ?? ''));
        }
    return raw;
}

/** Problems worth a second model call: anything the tidy-up and the salvage cannot fix without losing teaching. */
const serious = (p: string) =>
    /no chapter|chapters; the outline|out of page order|is not on the page|is not in #|symbols|characters, max 900|needs steps|must be spoken/.test(
        p,
    );

/** After the repair round: whatever still breaks a rule is dropped or replaced, never left to break the page. */
export function salvagePlan(raw: any, page: PageSection[]): TutorChapter[] {
    const bySection = new Map(page.map((s) => [s.id, s]));
    const order = page.map((s) => s.id);
    const chapters: TutorChapter[] = [];
    const used = new Map<string, number>();
    for (const ch of Array.isArray(raw?.chapters) ? raw.chapters : []) {
        if (!bySection.has(ch?.section) || !Array.isArray(ch.steps)) continue;
        const sec = bySection.get(ch.section)!;
        const n = (used.get(sec.id) ?? 0) + 1;
        used.set(sec.id, n);
        const steps: TutorStep[] = [];
        for (const [si, s] of ch.steps.slice(0, 6).entries()) {
            if (typeof s?.say !== 'string' || !s.say.trim()) continue;
            const say = speakable(s.say).slice(0, TTS_MAX);
            let find = fixTarget(s.find, bySection, sec.id);
            if (steps.length === 0 && find.in !== `#${sec.id}` && !(chapters.length === 0 && find.in === 'article h1'))
                find = { in: `#${sec.id}` };
            const note =
                typeof s.note === 'string' && s.note.trim() && s.note.length <= NOTE_MAX ? s.note.trim() : undefined;
            let pos = -1;
            const cues = (Array.isArray(s.cues) ? s.cues : [])
                .map((c: any) => ({ c, p: atPos(say, c?.at) }))
                .filter(({ c, p }: any) => p >= 0 && MARKS.has(c?.mark) && c.mark !== 'none')
                .sort((a: any, b: any) => a.p - b.p)
                .filter(({ p }: any) => (p > pos ? ((pos = p), true) : false))
                .slice(0, CUES_MAX)
                .map(({ c }: any) => {
                    const f = fixTarget(c.find, bySection, sec.id);
                    return {
                        at: String(c.at).trim(),
                        find: f,
                        mark: c.mark,
                        ...(typeof c.note === 'string' && c.note.trim() && c.note.length <= NOTE_MAX
                            ? { note: c.note.trim() }
                            : {}),
                    };
                })
                .filter((c: any) => c.find.text); // a cue with nothing to mark draws nothing
            const boardSay =
                typeof s.boardSay === 'string' && s.boardSay.trim()
                    ? speakable(s.boardSay).slice(0, TTS_MAX)
                    : undefined;
            let visual = s.visual;
            if (visual !== 'keep' && checkVisual(visual, boardSay ?? say, 'v').length) visual = 'keep';
            if (visual === 'keep' && steps.length === 0)
                visual = {
                    type: 'list',
                    title: sec.title.slice(0, 44),
                    items: [{ text: (ch.title || sec.title).slice(0, 70), icon: 'arrow' }],
                };
            const step: TutorStep = {
                say,
                find,
                mark: find.text ? (MARKS.has(s.mark) ? s.mark : 'underline') : s.mark === 'box' ? 'box' : 'none',
                ...(note ? { note } : {}),
                ...(note && typeof s.noteSay === 'string' && s.noteSay.trim()
                    ? { noteSay: speakable(s.noteSay).slice(0, TTS_MAX) }
                    : {}),
                ...(boardSay && visual !== 'keep' ? { boardSay } : {}),
                ...(cues.length ? { cues } : {}),
                visual,
                covers: si === 0 ? { units: [sec.id] } : {},
            };
            steps.push(step);
        }
        if (!steps.length) continue;
        chapters.push({
            id: n > 1 ? `${sec.id}-${n}` : sec.id,
            title: String(ch.title || sec.title)
                .trim()
                .slice(0, 40),
            section: sec.id,
            steps,
        });
    }
    // Page order, and every section taught (a section the model skipped gets one plain step).
    chapters.sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section));
    for (const s of page)
        if (!chapters.some((c) => c.section === s.id)) {
            const at = chapters.findIndex((c) => order.indexOf(c.section) > order.indexOf(s.id));
            const ch: TutorChapter = {
                id: s.id,
                title: s.title.slice(0, 40),
                section: s.id,
                steps: [
                    {
                        say: speakable(
                            `Next, ${s.title}. Read this part at your own pace, and come back to me when you are ready.`,
                        ),
                        find: { in: `#${s.id}` },
                        mark: 'none',
                        visual: {
                            type: 'list',
                            title: s.title.slice(0, 44),
                            items: s.blocks.slice(0, 4).map((b) => ({ text: b.slice(0, 70) })),
                        },
                        covers: { units: [s.id] },
                    },
                ],
            };
            if (!ch.steps[0].visual.items.length) ch.steps[0].visual.items = [{ text: s.title.slice(0, 70) }];
            chapters.splice(at < 0 ? chapters.length : at, 0, ch);
        }
    return chapters;
}

/* ── Writing a plan ─────────────────────────────────────────────────── */

export type TutorResult = {
    plan: TutorPlan;
    usd: number;
    calls: CallCost[];
    problems: string[];
    firstProblems: string[];
    repaired: boolean;
};

function parse(text: string): any {
    const raw = text.trim();
    try {
        return JSON.parse(raw);
    } catch {
        const m = raw.match(/\{[\s\S]*\}/);
        if (m) return JSON.parse(m[0]);
        throw new Error('tutor plan was not JSON');
    }
}

export async function writeTutorPlan(
    o: {
        course: CourseBrief;
        lessonKey: string;
        lessonId: string;
        title: string;
        objectives: string[];
        sections: LessonSection[];
    },
    signal?: AbortSignal,
): Promise<TutorResult> {
    const model = TUTOR_MODEL();
    const page = pageSections(o.sections);
    const calls: CallCost[] = [];
    const outline = outlineOf(page);
    const user = prompts.tutor.user({ course: o.course, title: o.title, objectives: o.objectives, page, outline });
    const ask = async (messages: { role: 'user' | 'assistant'; content: string }[]) => {
        const r = await llmGenerate({
            feature: 'courses',
            tier: 'fast',
            model,
            system: prompts.tutor.system,
            messages,
            json: true,
            // One chapter per call, so reasoning and the answer fit the output budget.
            effort: effortOf(process.env.COURSES_TUTOR_EFFORT || 'medium'),
            maxTokens: 32000,
            attemptMs: 240_000,
            attempts: 3,
            signal,
        });
        calls.push({ role: 'tutor', model, input: r.usage.input, output: r.usage.output, cached: r.usage.cached });
        return r.text;
    };

    // One call per chapter: a whole plan in one answer runs past the output budget (reasoning shares it), and a
    // short-effort answer comes back thin. Chapters are written three at a time, then checked together.
    const one = async (i: number): Promise<any[]> => {
        const o = outline[i];
        const only = prompts.tutor.chapter(i, o);
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const got = parse(await ask([{ role: 'user', content: user + only }]));
                const chs = Array.isArray(got?.chapters) ? got.chapters : [];
                if (chs.length) return chs.slice(0, 1).map((c: any) => ({ ...c, section: o.section }));
            } catch {
                /* one more try, then the salvage covers the chapter */
            }
        }
        return [];
    };
    const parts: any[][] = new Array(outline.length);
    let next = 0;
    await Promise.all(
        Array.from({ length: Math.min(3, outline.length) }, async () => {
            while (next < outline.length) {
                const i = next++;
                parts[i] = await one(i);
            }
        }),
    );
    const raw = tidyPlan({ chapters: parts.flat() }, page);
    const problems = checkTutorPlan(raw, page);
    const firstProblems = problems;
    const repaired = false;
    const chapters = salvagePlan(raw, page);
    const plan: TutorPlan = {
        lesson: o.lessonKey,
        source: o.lessonId,
        version: Math.floor(Date.now() / 1000),
        author: `heyy.coach tutor writer (${model})`,
        reviewed: true,
        voice: 'sarvam',
        chapters,
    };
    // The "Your turn" questions: one small call; a lesson without them still plays, so a failure only loses them.
    try {
        const c = await writeExplainChecks({ course: o.course, title: o.title, objectives: o.objectives, plan, page }, signal);
        calls.push(...c.calls);
        if (c.checks.length) plan.explainChecks = c.checks;
    } catch {
        /* no checks for this lesson */
    }
    const usd = calls.reduce((s, c) => s + (callUsd(c) ?? 0), 0);
    return { plan, usd, calls, problems, firstProblems, repaired };
}

export type LineKind = 'say' | 'note' | 'board' | 'check';

/**
 * Every spoken line of a plan, with its kind: the narration recorder records exactly these. A check's question is a
 * line (kind 'check'); its hint and model answer are not (replies are spoken per learner instead).
 */
export function planLines(plan: Pick<TutorPlan, 'chapters' | 'explainChecks'>): { text: string; kind: LineKind }[] {
    const out: { text: string; kind: LineKind }[] = [];
    for (const ch of plan.chapters)
        for (const s of ch.steps) {
            out.push({ text: s.say, kind: 'say' });
            if (s.noteSay && s.note) out.push({ text: s.noteSay, kind: 'note' });
            if (s.boardSay && s.visual !== 'keep') out.push({ text: s.boardSay, kind: 'board' });
        }
    for (const c of plan.explainChecks ?? []) if (typeof c?.question === 'string' && c.question.trim()) out.push({ text: c.question, kind: 'check' });
    return out;
}

/* ── Explain-back checks ("Your turn") ──────────────────────────────── */

const WPM = 150;
const CHECK_MAX = 3;
const QUESTION_WORDS = 30;
const IDEAL_WORDS = 90;
const POINT_CHARS = 160;
/** Section kinds a check may follow: the ideas of the lesson, not its objectives, summary, exercise or quiz. */
const CHECK_SECTIONS = new Set(['mental', 'concepts', 'worked', 'field', 'myths']);
/**
 * Chapter titles that are not about one idea (GENERIC in coach_clarify/explain-back.ts, less "Myths": a myths chapter
 * is where a misconception check fits best).
 */
const GENERIC_CHAPTER = /^(what you('ll| will)|the short version|recap|summary|intro(duction)?|wrap|key takeaways|quiz|practice|next)/i;
const STOP = new Set(
    'the and for are but not you your with this that from have has was were will what when where which who why how its it is in on of to a an as at be by or so if do does did can than then them they their there these those about into also just more most some such only very our out over under any each one two'.split(
        ' ',
    ),
);
const contentWords = (s: string) => new Set((s.toLowerCase().match(/[a-z][a-z']{2,}/g) ?? []).filter((w) => !STOP.has(w)));
const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
/** The first `n` sentences of a text. */
const sentences = (s: string, n: number) => (s.match(/[^.!?]+[.!?]*/g) ?? [s]).slice(0, n).join('').trim();

/** Minutes of narration in a plan, at a teacher's 150 words a minute. */
export function narrationMinutes(plan: Pick<TutorPlan, 'chapters'>): number {
    const words = planLines({ chapters: plan.chapters }).reduce((n, l) => n + wordCount(l.text), 0);
    return words / WPM;
}

/** How many checks a lesson gets: one per six minutes of narration, at least one, at most three. */
export const checkCount = (minutes: number) => Math.max(1, Math.min(CHECK_MAX, Math.round(minutes / 6)));

/**
 * The chapters a check may follow: never the first or the last chapter, never a generic one (objectives, summary,
 * recap, quiz...), and, when the page is known, only after a section that teaches an idea.
 */
export function checkSlots(plan: Pick<TutorPlan, 'chapters'>, page?: PageSection[]): string[] {
    const kinds = new Map((page ?? []).map((s) => [s.id, s.kind]));
    return plan.chapters
        .filter((ch, i) => i > 0 && i < plan.chapters.length - 1)
        .filter((ch) => !GENERIC_CHAPTER.test(String(ch.title ?? '').trim()))
        .filter((ch) => !kinds.size || CHECK_SECTIONS.has(kinds.get(ch.section) ?? ''))
        .map((ch) => ch.id);
}

/** True when `hint` gives a key point away: half or more of its content words are in one point. */
export function hintGivesAway(hint: string, points: { text: string }[]): boolean {
    const h = contentWords(hint);
    if (!h.size) return false;
    return points.some((p) => {
        const pw = contentWords(p.text);
        let shared = 0;
        for (const w of h) if (pw.has(w)) shared++;
        return shared / h.size >= 0.5;
    });
}

const strings = (v: unknown, max: number, len: number) =>
    (Array.isArray(v) ? v : [])
        .filter((x): x is string => typeof x === 'string' && Boolean(x.trim()))
        .map((x) => x.replace(/\s+/g, ' ').trim())
        .filter((x) => x.length <= len)
        .slice(0, max);

/**
 * The model's checks held to the rules: each follows an allowed chapter, at most `count`, in chapter order, never two
 * after adjacent chapters; the question is speakable and at most 30 words; 2 to 4 key points with at least one
 * "must"; a hint that points without giving a point away (otherwise a plain hint replaces it). Ids are cp1, cp2, ...
 * in order. What cannot be fixed is dropped and reported.
 */
export function tidyChecks(raw: any, plan: Pick<TutorPlan, 'chapters'>, page?: PageSection[], count = CHECK_MAX): { checks: ExplainCheck[]; problems: string[] } {
    const problems: string[] = [];
    const slots = new Set(checkSlots(plan, page));
    const order = plan.chapters.map((c) => c.id);
    const items: any[] = Array.isArray(raw) ? raw : Array.isArray(raw?.checks) ? raw.checks : [];
    const kept: (ExplainCheck & { at: number })[] = [];
    items.forEach((c, i) => {
        const w = `check ${i + 1}`;
        const after = String(c?.after ?? '').replace(/^#/, '').trim();
        if (!slots.has(after)) return problems.push(`${w}: "${after}" is not a chapter a check may follow`);
        const question = speakable(String(c?.question ?? ''));
        if (!question) return problems.push(`${w}: no question`);
        if (wordCount(question) > QUESTION_WORDS) return problems.push(`${w}: question has ${wordCount(question)} words, max ${QUESTION_WORDS}`);
        const ideal = speakable(sentences(String(c?.ideal ?? ''), 3));
        if (!ideal) return problems.push(`${w}: no model answer`);
        const pts = (Array.isArray(c?.points) ? c.points : [])
            .map((p: any) => ({ text: String(typeof p === 'string' ? p : (p?.text ?? '')).replace(/\s+/g, ' ').trim(), must: Boolean(p?.must) }))
            .filter((p: { text: string }) => p.text && p.text.length <= POINT_CHARS)
            .slice(0, 4);
        if (pts.length < 2) return problems.push(`${w}: needs 2 to 4 key points`);
        if (!pts.some((p: { must: boolean }) => p.must)) pts[0].must = true;
        const points: ExplainPoint[] = pts.map((p: { text: string; must: boolean }, k: number) => ({ id: `p${k + 1}`, text: p.text, must: p.must }));
        const title = plan.chapters.find((ch) => ch.id === after)?.title ?? 'this part';
        let hint = speakable(sentences(String(c?.hint ?? ''), 1));
        if (!hint || hintGivesAway(hint, points)) {
            problems.push(`${w}: the hint ${hint ? 'gives a key point away' : 'is missing'}`);
            hint = speakable(`Think back to what we just said about ${title}.`);
        }
        kept.push({
            id: '',
            after,
            kind: c?.kind === 'apply' ? 'apply' : 'explain',
            question,
            ideal: wordCount(ideal) > IDEAL_WORDS ? ideal.split(/\s+/).slice(0, IDEAL_WORDS).join(' ') : ideal,
            points,
            hint,
            misconceptions: strings(c?.misconceptions, 3, 200),
            terms: [...new Set(strings(c?.terms, 20, 64))],
            at: order.indexOf(after),
        });
    });
    kept.sort((a, b) => a.at - b.at);
    const out: ExplainCheck[] = [];
    let last = -10;
    for (const { at, ...c } of kept) {
        if (out.length >= count) break;
        if (at - last < 2) {
            problems.push(`check after "${c.after}": ${at === last ? 'a second check on one chapter' : 'right after another check'}`);
            continue;
        }
        last = at;
        out.push({ ...c, id: `cp${out.length + 1}` });
    }
    return { checks: out, problems };
}

const CHECKS_SCHEMA = {
    type: 'object',
    properties: {
        checks: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    after: { type: 'string' },
                    kind: { type: 'string', enum: ['explain', 'apply'] },
                    question: { type: 'string' },
                    ideal: { type: 'string' },
                    points: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, must: { type: 'boolean' } } } },
                    hint: { type: 'string' },
                    misconceptions: { type: 'array', items: { type: 'string' } },
                    terms: { type: 'array', items: { type: 'string' } },
                },
            },
        },
    },
};

export type ChecksResult = { checks: ExplainCheck[]; calls: CallCost[]; usd: number; problems: string[]; wanted: number };

/**
 * The "Your turn" questions of one lesson, from its finished plan: one JSON call (feature 'courses', tier 'fast', low
 * effort) with prompts.tutor.checks, then tidyChecks. Used by writeTutorPlan for new lessons and by the private backfill
 * (core/ops/add-checks.ts) for lessons written before checks existed.
 */
export async function writeExplainChecks(
    o: { course: CourseBrief; title: string; objectives: string[]; plan: Pick<TutorPlan, 'chapters'>; page?: PageSection[] },
    signal?: AbortSignal,
): Promise<ChecksResult> {
    const slots = checkSlots(o.plan, o.page);
    const wanted = Math.min(checkCount(narrationMinutes(o.plan)), Math.ceil(slots.length / 2));
    if (!slots.length || wanted < 1) return { checks: [], calls: [], usd: 0, problems: ['no chapter may take a check'], wanted: 0 };
    const chapters = o.plan.chapters
        .filter((ch) => slots.includes(ch.id))
        .map((ch) => ({ id: ch.id, title: ch.title, text: ch.steps.map((s) => s.say).join(' ') }));
    const p = prompts.tutor.checks({ course: o.course, title: o.title, objectives: o.objectives, chapters, count: wanted });
    const model = TUTOR_MODEL();
    const r = await llmJson<any>({
        feature: 'courses',
        tier: 'fast',
        model,
        system: p.system,
        user: p.user,
        schema: CHECKS_SCHEMA,
        schemaName: 'explain_checks',
        effort: 'low',
        maxTokens: 8000,
        attemptMs: 120_000,
        attempts: 2,
        signal,
    });
    const calls: CallCost[] = [{ role: 'checks', model: r.model, input: r.usage.input, output: r.usage.output, cached: r.usage.cached }];
    const { checks, problems } = tidyChecks(r.data, o.plan, o.page, wanted);
    return { checks, calls, usd: calls.reduce((s, c) => s + (callUsd(c) ?? 0), 0), problems, wanted };
}
