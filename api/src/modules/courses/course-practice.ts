import { CHAT_MODEL, llmJson } from '../../services/sarvam/sarvam';
import { callUsd, type CallCost } from '../coach_clarify/pricing';
import { prompts } from '../../prompts';
import type { Prompt } from '../../prompts/types';
import type { CourseBrief } from './course-ai';

/**
 * Every week ends with practice, so learners do something with what they read (written and reviewed by Sarvam 105B,
 * 'sarvam-105b', with the prompt pack's practice prompts):
 *   drills     8 quick questions (multiple choice, checked instantly; short answers, reviewed by AI against a model
 *              answer)
 *   lab        a hands-on task with a brief, steps and a deliverable, reviewed against its rubric
 *   residency  a real-world scenario ("a client asks you...") that applies the week, reviewed against its rubric
 * The week's progress (lessons + drills + lab + task) drives the 80% trigger for the next week.
 */
export const PRACTICE_MODEL = () => process.env.COURSES_PRACTICE_MODEL || CHAT_MODEL();
export const GRADER_MODEL = () => process.env.COURSES_GRADER_MODEL || CHAT_MODEL();

export type Drill =
    | { id: string; type: 'mcq'; q: string; options: string[]; answer: number; explain: string }
    | { id: string; type: 'short'; q: string; model_answer: string; explain: string };
export type Rubric = { criterion: string; points: number }[];
export type Lab = {
    title: string;
    goal: string;
    context: string;
    steps: string[];
    deliverable: string;
    hints: string[];
    rubric: Rubric;
};
export type Residency = {
    title: string;
    role: string;
    scenario: string;
    task: string;
    deliverable: string;
    rubric: Rubric;
};
export type Practice = { drills: Drill[]; lab: Lab; residency: Residency };

const str = { type: 'string' };
const strs = { type: 'array', items: str };
const rubric = {
    type: 'array',
    items: {
        type: 'object',
        additionalProperties: false,
        required: ['criterion', 'points'],
        properties: { criterion: str, points: { type: 'integer' } },
    },
};
const SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['drills', 'lab', 'residency'],
    properties: {
        drills: {
            type: 'array',
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['type', 'q', 'options', 'answer', 'model_answer', 'explain'],
                properties: {
                    type: { type: 'string', enum: ['mcq', 'short'] },
                    q: str,
                    options: strs,
                    answer: { type: 'integer' },
                    model_answer: str,
                    explain: str,
                },
            },
        },
        lab: {
            type: 'object',
            additionalProperties: false,
            required: ['title', 'goal', 'context', 'steps', 'deliverable', 'hints', 'rubric'],
            properties: { title: str, goal: str, context: str, steps: strs, deliverable: str, hints: strs, rubric },
        },
        residency: {
            type: 'object',
            additionalProperties: false,
            required: ['title', 'role', 'scenario', 'task', 'deliverable', 'rubric'],
            properties: { title: str, role: str, scenario: str, task: str, deliverable: str, rubric },
        },
    },
};

export type PracticeInput = {
    course: CourseBrief;
    weekN: number;
    weekTitle: string;
    level: string;
    lessons: { title: string; summary: string; objectives: string[] }[];
};

export async function writePractice(
    o: PracticeInput,
    signal?: AbortSignal,
): Promise<{ practice: Practice; usd: number; problems: string[] }> {
    const model = PRACTICE_MODEL();
    const prompt = prompts.practice.write(o);
    const r = await llmJson<any>({
        // Generated course content: billed to 'courses' (AI_FALLBACK_FEATURES routes it); grading stays 'practice'.
        feature: 'courses',
        tier: 'fast',
        model,
        system: prompt.system,
        user: prompt.user,
        schema: SCHEMA,
        effort: 'medium',
        maxTokens: 24000,
        attemptMs: 240_000,
        attempts: 3,
        signal,
    });
    const cost: CallCost = {
        role: 'practice',
        model,
        input: r.usage.input,
        output: r.usage.output,
        cached: r.usage.cached,
    };
    const { practice, problems } = tidyPractice(r.data);
    return { practice, usd: callUsd(cost) ?? 0, problems };
}

const clean = (s: unknown, max = 2000) =>
    String(s ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);
function tidyRubric(r: any): Rubric {
    const items = (Array.isArray(r) ? r : [])
        .map((x: any) => ({
            criterion: clean(x?.criterion, 200),
            points: Math.max(1, Math.round(Number(x?.points) || 0)),
        }))
        .filter((x) => x.criterion);
    const sum = items.reduce((s, x) => s + x.points, 0) || 1;
    // Scale to 100 so a score is always a percentage.
    const scaled = items.map((x) => ({ ...x, points: Math.round((x.points / sum) * 100) }));
    if (scaled.length) scaled[0].points += 100 - scaled.reduce((s, x) => s + x.points, 0);
    return scaled;
}

/** Normalises what the model wrote and reports what is unusable (an unusable drill is dropped, not shown). */
export function tidyPractice(raw: any): { practice: Practice; problems: string[] } {
    const problems: string[] = [];
    const drills: Drill[] = [];
    for (const [i, d] of (Array.isArray(raw?.drills) ? raw.drills : []).entries()) {
        const q = clean(d?.q, 600);
        if (!q) continue;
        if (d?.type === 'mcq') {
            const options = (Array.isArray(d.options) ? d.options : [])
                .map((x: unknown) => clean(x, 300))
                .filter(Boolean);
            const answer = Number(d.answer);
            if (options.length < 3 || !Number.isInteger(answer) || answer < 0 || answer >= options.length) {
                problems.push(`drill ${i + 1}: unusable multiple choice`);
                continue;
            }
            drills.push({
                id: `d${drills.length + 1}`,
                type: 'mcq',
                q,
                options: options.slice(0, 5),
                answer,
                explain: clean(d.explain, 600),
            });
        } else if (d?.type === 'short' && clean(d.model_answer)) {
            drills.push({
                id: `d${drills.length + 1}`,
                type: 'short',
                q,
                model_answer: clean(d.model_answer, 1200),
                explain: clean(d.explain, 600),
            });
        } else problems.push(`drill ${i + 1}: unusable`);
    }
    if (drills.length < 5) problems.push(`only ${drills.length} usable drills`);
    const lab: Lab = {
        title: clean(raw?.lab?.title, 120),
        goal: clean(raw?.lab?.goal, 600),
        context: clean(raw?.lab?.context, 1200),
        steps: (raw?.lab?.steps ?? [])
            .map((s: unknown) => clean(s, 500))
            .filter(Boolean)
            .slice(0, 8),
        deliverable: clean(raw?.lab?.deliverable, 600),
        hints: (raw?.lab?.hints ?? [])
            .map((s: unknown) => clean(s, 300))
            .filter(Boolean)
            .slice(0, 4),
        rubric: tidyRubric(raw?.lab?.rubric),
    };
    if (!lab.title || lab.steps.length < 3 || !lab.deliverable || !lab.rubric.length)
        problems.push('lab is incomplete');
    const residency: Residency = {
        title: clean(raw?.residency?.title, 120),
        role: clean(raw?.residency?.role, 200),
        scenario: clean(raw?.residency?.scenario, 1600),
        task: clean(raw?.residency?.task, 800),
        deliverable: clean(raw?.residency?.deliverable, 600),
        rubric: tidyRubric(raw?.residency?.rubric),
    };
    if (!residency.title || !residency.scenario || !residency.task || !residency.rubric.length)
        problems.push('residency task is incomplete');
    return { practice: { drills: drills.slice(0, 10), lab, residency }, problems };
}

/** What the learner sees before answering: no answer keys, no model answers. */
export function publicPractice(p: Practice) {
    return {
        drills: p.drills.map((d) =>
            d.type === 'mcq'
                ? { id: d.id, type: d.type, q: d.q, options: d.options }
                : { id: d.id, type: d.type, q: d.q },
        ),
        lab: p.lab,
        residency: p.residency,
    };
}

/* ── Reviewing answers ─────────────────────────────────────────────── */

export type Review = {
    score: number;
    passed: boolean;
    summary: string;
    strengths: string[];
    improve: string[];
    criteria?: { criterion: string; points: number; max: number }[];
};
const REVIEW_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['score', 'summary', 'strengths', 'improve', 'criteria'],
    properties: {
        score: { type: 'integer' },
        summary: str,
        strengths: strs,
        improve: strs,
        criteria: {
            type: 'array',
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['criterion', 'points'],
                properties: { criterion: str, points: { type: 'integer' } },
            },
        },
    },
};
const PASS = 60;

async function review(prompt: Prompt, signal?: AbortSignal) {
    const model = GRADER_MODEL();
    const r = await llmJson<any>({
        feature: 'practice',
        tier: 'lite',
        model,
        system: prompt.system,
        user: prompt.user,
        schema: REVIEW_SCHEMA,
        effort: 'low',
        maxTokens: 6000,
        attemptMs: 90_000,
        attempts: 3,
        signal,
    });
    const usd =
        callUsd({ role: 'grade', model, input: r.usage.input, output: r.usage.output, cached: r.usage.cached }) ?? 0;
    return { data: r.data, usd };
}

export async function gradeShort(
    d: Extract<Drill, { type: 'short' }>,
    answer: string,
    signal?: AbortSignal,
): Promise<{ review: Review; usd: number }> {
    const { data, usd } = await review(prompts.practice.gradeShort(d, answer.slice(0, 3000)), signal);
    const score = clamp(data.score);
    return {
        review: {
            score,
            passed: score >= PASS,
            summary: clean(data.summary, 600),
            strengths: list(data.strengths),
            improve: list(data.improve),
        },
        usd,
    };
}

export async function gradeTask(
    kind: 'lab' | 'residency',
    task: Lab | Residency,
    answer: string,
    signal?: AbortSignal,
): Promise<{ review: Review; usd: number }> {
    const { data, usd } = await review(prompts.practice.gradeTask(kind, task, answer.slice(0, 12000)), signal);
    const criteria = task.rubric.map((r) => {
        const got = (data.criteria ?? []).find(
            (c: any) => clean(c?.criterion).toLowerCase() === r.criterion.toLowerCase(),
        );
        return {
            criterion: r.criterion,
            max: r.points,
            points: Math.max(0, Math.min(r.points, Math.round(Number(got?.points) || 0))),
        };
    });
    const fromCriteria = criteria.reduce((s, c) => s + c.points, 0);
    const score = criteria.some((c) => c.points > 0) ? clamp(fromCriteria) : clamp(data.score);
    return {
        review: {
            score,
            passed: score >= PASS,
            summary: clean(data.summary, 800),
            strengths: list(data.strengths),
            improve: list(data.improve),
            criteria,
        },
        usd,
    };
}

const clamp = (n: unknown) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
const list = (x: unknown) =>
    Array.isArray(x)
        ? x
              .map((s) => clean(s, 300))
              .filter(Boolean)
              .slice(0, 3)
        : [];

/* ── Progress ──────────────────────────────────────────────────────── */

/** Items of a week a learner can finish: each lesson, the drill set, the lab and the real-world task. */
export function weekItems(weekN: number, lessonIds: string[], hasPractice: boolean): string[] {
    return [
        ...lessonIds.map((id) => `lesson:${id}`),
        ...(hasPractice ? [`w${weekN}:drills`, `w${weekN}:lab`, `w${weekN}:residency`] : []),
    ];
}

/** Share of a week's items done, 0-100. Items of the week are keyed by week elsewhere, so `done` is this week's. */
export function weekPercent(items: string[], done: Set<string>): number {
    if (!items.length) return 0;
    return Math.round((items.filter((i) => done.has(i)).length / items.length) * 100);
}

export const NEXT_WEEK_AT = 80;

/** The drill set counts as done when every drill has been answered and at least 70% were right. */
export function drillsDone(total: number, results: Map<string, boolean>): boolean {
    if (!total || results.size < total) return false;
    return [...results.values()].filter(Boolean).length / total >= 0.7;
}
