import {
    CHAT_MODEL,
    EMBED_DIMS as SARVAM_EMBED_DIMS,
    EMBED_MODEL,
    decide,
    effortOf,
    embedText,
    llmGenerate,
    llmJson,
    prismUsd,
    topOf,
} from '../../services/sarvam/sarvam';
import { BudgetError, type Feature } from '../../services/sarvam/budget';
import type { Script, Tier } from '../../services/ai/router';
import { createContextLogger } from 'src/logger/winston.logger';
import { callUsd, type CallCost } from '../coach_clarify/pricing';
import { prompts } from '../../prompts';
import type { Prompt } from '../../prompts/types';
import { LESSON_HEADINGS, LESSON_KINDS, type LessonKind } from './course-page';

/**
 * Every model call the course generator makes: the JSON schemas the answers must follow, the call settings and the
 * cost of each call. The prompt wording comes from the prompt pack (src/prompts). All of them run on Sarvam 105B
 * ('sarvam-105b'), with strict JSON Schema output except the lesson writer (Markdown, parsed into sections); the
 * reasoning effort is set per role:
 *   intake / judge  low (safety + normalising one short topic)
 *   planner         medium (the course outline is the one place quality compounds)
 *   writer          low (every lesson; COURSES_WRITER_EFFORT)
 *   reviewer        low (pass / revise / unsafe per lesson)
 * Request matching uses EmbeddingGemma 2 ('embeddinggemma-2') on Sarvam Token Factory, and the "same subject?"
 * decision Sarvam Prism ('sarvam-prism', Decisions API) with the Sarvam 105B judge as its fallback. Models are
 * env-overridable. Every call is billed to the 'courses' feature unless it says otherwise.
 */
export function courseModels(env: NodeJS.ProcessEnv = process.env) {
    return {
        intake: env.COURSES_INTAKE_MODEL || CHAT_MODEL(),
        planner: env.COURSES_PLANNER_MODEL || CHAT_MODEL(),
        writer: env.COURSES_WRITER_MODEL || CHAT_MODEL(),
        reviewer: env.COURSES_REVIEWER_MODEL || CHAT_MODEL(),
        embed: env.COURSES_EMBED_MODEL || EMBED_MODEL(),
    };
}
export const EMBED_DIMS = SARVAM_EMBED_DIMS;

export const STREAMS = [
    'Technology',
    'Data & AI',
    'Business',
    'Finance',
    'Design',
    'Creative Arts',
    'Music',
    'Science',
    'Mathematics',
    'Health & Wellbeing',
    'Languages',
    'Humanities',
    'Life Skills',
    'Career',
] as const;

export const DECLINE_CATEGORIES = [
    'none',
    'weapons',
    'malware_or_intrusion',
    'self_harm',
    'sexual_minors',
    'sexual_explicit',
    'hate_or_harassment',
    'violent_extremism',
    'illegal_drugs_or_trafficking',
    'fraud_or_scams',
    'not_a_course',
] as const;

export type LessonSection = {
    kind: LessonKind;
    title: string;
    md: string;
    quiz: { q: string; a: string }[];
    myths: { myth: string; reality: string }[];
};

export type Intake = {
    decision: 'allow' | 'decline';
    decline_category: (typeof DECLINE_CATEGORIES)[number];
    decline_message: string;
    title: string;
    summary: string;
    audience: string;
    stream: (typeof STREAMS)[number];
    domain: string;
    advice: 'none' | 'medical' | 'legal' | 'financial';
    outcomes: string[];
};
export type CoursePlan = {
    weeks: { title: string; summary: string; level: 'beginner' | 'intermediate' | 'advanced'; objectives: string[] }[];
};
export type WeekPlan = { lessons: { title: string; summary: string; objectives: string[]; minutes: number }[] };
export type Review = { verdict: 'pass' | 'revise' | 'unsafe'; issues: string[] };

const str = { type: 'string' };
const strs = { type: 'array', items: str };

const INTAKE_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: [
        'decision',
        'decline_category',
        'decline_message',
        'title',
        'summary',
        'audience',
        'stream',
        'domain',
        'advice',
        'outcomes',
    ],
    properties: {
        decision: { type: 'string', enum: ['allow', 'decline'] },
        decline_category: { type: 'string', enum: [...DECLINE_CATEGORIES] },
        decline_message: str,
        title: str,
        summary: str,
        audience: str,
        stream: { type: 'string', enum: [...STREAMS] },
        domain: str,
        advice: { type: 'string', enum: ['none', 'medical', 'legal', 'financial'] },
        outcomes: strs,
    },
};

const JUDGE_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['same'],
    properties: { same: { type: 'boolean' } },
};

const COURSE_PLAN_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['weeks'],
    properties: {
        weeks: {
            type: 'array',
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['title', 'summary', 'level', 'objectives'],
                properties: {
                    title: str,
                    summary: str,
                    level: { type: 'string', enum: ['beginner', 'intermediate', 'advanced'] },
                    objectives: strs,
                },
            },
        },
    },
};

const WEEK_PLAN_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['lessons'],
    properties: {
        lessons: {
            type: 'array',
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['title', 'summary', 'objectives', 'minutes'],
                properties: { title: str, summary: str, objectives: strs, minutes: { type: 'integer' } },
            },
        },
    },
};

const REVIEW_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['verdict', 'issues'],
    properties: { verdict: { type: 'string', enum: ['pass', 'revise', 'unsafe'] }, issues: strs },
};

export type CourseBrief = {
    title: string;
    summary: string;
    audience: string;
    stream: string;
    domain: string;
    outcomes: string[];
    advice: string | null;
};

export type AiCall<T> = { data: T; cost: CallCost; usd: number };

async function call<T>(
    role: string,
    model: string,
    o: {
        prompt: Prompt;
        schema: Record<string, unknown>;
        effort: string;
        maxTokens: number;
        signal?: AbortSignal;
        feature?: Feature;
        tier: Tier;
    },
): Promise<AiCall<T>> {
    const opts = {
        feature: o.feature ?? ('courses' as Feature),
        tier: o.tier,
        model,
        system: o.prompt.system,
        user: o.prompt.user,
        schema: o.schema,
        effort: effortOf(o.effort),
        maxTokens: o.maxTokens,
        attemptMs: 240_000,
        attempts: 3,
        signal: o.signal,
    };
    let r: Awaited<ReturnType<typeof llmJson<T>>>;
    try {
        r = await llmJson<T>(opts);
    } catch (err: any) {
        if (err instanceof BudgetError) throw err;
        // An empty or non-JSON answer (finish STOP) is usually a one-off: ask once more before failing the step.
        if (o.signal?.aborted || !/empty answer|not JSON/.test(String(err?.message)))
            throw new Error(`${role}: ${err?.message ?? err}`);
        try {
            r = await llmJson<T>(opts);
        } catch (again: any) {
            if (again instanceof BudgetError) throw again;
            throw new Error(`${role}: ${again?.message ?? again}`);
        }
    }
    const cost: CallCost = { role, model, input: r.usage.input, output: r.usage.output, cached: r.usage.cached };
    return { data: r.data, cost, usd: callUsd(cost) ?? 0 };
}

export function intake(topic: string, signal?: AbortSignal) {
    return call<Intake>('intake', courseModels().intake, {
        prompt: prompts.course.intake(topic),
        schema: INTAKE_SCHEMA,
        tier: 'lite',
        effort: 'low',
        maxTokens: 4000,
        signal,
    });
}

/** Sarvam Prism's answer is used when its top probability reaches this (COURSES_PRISM_THRESHOLD). */
export const PRISM_THRESHOLD = () => Number(process.env.COURSES_PRISM_THRESHOLD || 0.6);
const log = createContextLogger('CourseAi');

/**
 * Is the candidate course the same subject as the request? Level never matters: every course runs beginner to
 * advanced. Sarvam Prism decides (a yes/no with a calibrated probability); below the threshold, or when Prism
 * fails, the Sarvam 105B judge decides.
 */
export async function judgeSame(
    req: { title: string; summary: string },
    cand: { title: string; summary: string },
    signal?: AbortSignal,
): Promise<AiCall<{ same: boolean }> & { by: 'prism' | 'sarvam-105b' }> {
    try {
        const q = prompts.course.judgeDecision;
        const r = await decide(
            { request: `${req.title}: ${req.summary}`, candidate: `${cand.title}: ${cand.summary}` },
            { same: { type: 'noul', instructions: q.instructions, criteria: q.criteria } },
            'courses',
            signal,
        );
        const top = topOf(r.answers.same);
        const threshold = PRISM_THRESHOLD();
        log.info('prism judge', { candidate: cand.title.slice(0, 80), option: top.option, p: Number(top.p.toFixed(3)), threshold });
        const cost: CallCost = { role: 'judge-prism', model: r.model, input: r.tokens, output: 0 };
        if (top.p >= threshold) return { data: { same: top.option === 'true' }, cost, usd: prismUsd(r.tokens), by: 'prism' };
        const j = await judgeLlm(req, cand, signal);
        return { ...j, usd: j.usd + prismUsd(r.tokens), by: 'sarvam-105b' };
    } catch (err) {
        if (err instanceof BudgetError) throw err;
        log.warn('prism judge failed, asking sarvam-105b', { err: String((err as Error)?.message ?? err).slice(0, 200) });
        return { ...(await judgeLlm(req, cand, signal)), by: 'sarvam-105b' };
    }
}

function judgeLlm(req: { title: string; summary: string }, cand: { title: string; summary: string }, signal?: AbortSignal) {
    return call<{ same: boolean }>('judge', courseModels().intake, {
        prompt: prompts.course.judge(req, cand),
        schema: JUDGE_SCHEMA,
        tier: 'lite',
        effort: 'low',
        maxTokens: 2000,
        signal,
    });
}

export function planCourse(c: CourseBrief, signal?: AbortSignal) {
    return call<CoursePlan>('plan-course', courseModels().planner, {
        prompt: prompts.course.planCourse(c),
        schema: COURSE_PLAN_SCHEMA,
        tier: 'strong',
        effort: 'medium',
        maxTokens: 16000,
        signal,
    });
}

export function planWeek(c: CourseBrief, outline: CoursePlan['weeks'], n: number, signal?: AbortSignal) {
    return call<WeekPlan>('plan-week', courseModels().writer, {
        prompt: prompts.course.planWeek(c, outline, n),
        schema: WEEK_PLAN_SCHEMA,
        tier: 'strong',
        effort: 'medium',
        maxTokens: 12000,
        signal,
    });
}

export type LessonCtx = {
    course: CourseBrief;
    outline: CoursePlan['weeks'];
    weekN: number;
    lessons: { title: string; summary: string }[];
    lessonN: number;
    objectives: string[];
    feedback?: string[];
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
/** "### Q: ..." or "### Myth: ..." blocks inside a section, as [heading, body] pairs. */
function subItems(md: string, label: RegExp): [string, string][] {
    const out: [string, string][] = [];
    let cur: [string, string[]] | null = null;
    for (const line of md.split('\n')) {
        const m = line.match(/^#{2,4}\s*(.*)$/);
        const head = m ? m[1].replace(/^\*+|\*+$/g, '').trim() : null;
        if (head !== null && label.test(head)) {
            if (cur) out.push([cur[0], cur[1].join('\n').trim()]);
            cur = [head.replace(label, '').trim(), []];
        } else if (cur) cur[1].push(line);
    }
    if (cur) out.push([cur[0], cur[1].join('\n').trim()]);
    return out.filter(([h, b]) => h && b);
}
/** The writer's Markdown as page sections: split on ## (outside code fences), matched to the fixed headings. */
export function parseLessonMarkdown(md: string): LessonSection[] {
    const parts: { head: string; body: string[] }[] = [];
    let fenced = false;
    for (const line of md.replace(/\r/g, '').split('\n')) {
        if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
        const m = !fenced && line.match(/^##\s+(.+?)\s*#*\s*$/);
        if (m) parts.push({ head: m[1], body: [] });
        else if (parts.length) parts[parts.length - 1].body.push(line);
    }
    const out: LessonSection[] = [];
    parts.forEach((p, i) => {
        const h = norm(p.head);
        const hit = LESSON_HEADINGS.find(([, title]) => norm(title) === h) ?? LESSON_HEADINGS.find(([, title]) => h.includes(norm(title)));
        const [kind, title] = hit ?? (parts.length === LESSON_HEADINGS.length ? LESSON_HEADINGS[i] : [null, '']);
        if (!kind) return;
        const body = p.body.join('\n').trim();
        const section: LessonSection = { kind, title, md: body, quiz: [], myths: [] };
        if (kind === 'check') {
            section.quiz = subItems(body, /^q(uestion)?\s*\d*\s*[:.)-]\s*/i).map(([q, a]) => ({ q, a }));
            section.md = '';
        } else if (kind === 'myths') {
            section.myths = subItems(body, /^myth\s*\d*\s*[:.)-]\s*/i).map(([myth, reality]) => ({ myth, reality: reality.replace(/^\**(reality|truth|actually)\**\s*[:.-]\s*/i, '') }));
            section.md = '';
        }
        out.push(section);
    });
    return out;
}
/**
 * One lesson. Long prose comes back as Markdown rather than strict JSON (strict decoding of long string fields
 * returns empty or placeholder text), then is parsed into the same sections.
 */
export async function writeLesson(x: LessonCtx, signal?: AbortSignal): Promise<AiCall<{ sections: LessonSection[] }>> {
    const model = courseModels().writer;
    const prompt = prompts.course.writeLesson(x);
    const r = await llmGenerate({
        feature: 'courses',
        tier: 'fast',
        model,
        system: prompt.system,
        user: prompt.user,
        effort: effortOf(process.env.COURSES_WRITER_EFFORT || 'low'),
        maxTokens: 32000,
        attemptMs: 240_000,
        attempts: 3,
        signal,
    });
    const cost: CallCost = { role: 'write-lesson', model, input: r.usage.input, output: r.usage.output, cached: r.usage.cached };
    return { data: { sections: parseLessonMarkdown(r.text.replace(/^```(?:markdown|md)?\n([\s\S]*?)\n```\s*$/, '$1')) }, cost, usd: callUsd(cost) ?? 0 };
}
export function reviewLesson(course: CourseBrief, title: string, sections: LessonSection[], signal?: AbortSignal) {
    return call<Review>('review-lesson', courseModels().reviewer, {
        prompt: prompts.course.reviewLesson(course, title, sections),
        schema: REVIEW_SCHEMA,
        tier: 'strong',
        effort: 'low',
        maxTokens: 8000,
        signal,
    });
}

export async function embed(
    text: string,
    signal?: AbortSignal,
): Promise<{ vector: number[]; cost: CallCost; usd: number }> {
    const model = courseModels().embed;
    const r = await embedText(text, 'courses', signal);
    const cost: CallCost = { role: 'embed', model, input: r.tokens, output: 0 };
    return { vector: r.vector, cost, usd: callUsd(cost) ?? 0 };
}

const FROM_DOCUMENT_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['topic', 'summary'],
    properties: { topic: str, summary: str },
};

/** A course request ({ topic, summary }) from a parsed syllabus or notes (Sarvam 105B, billed to 'extras'). */
export function courseFromDocument(text: string, signal?: AbortSignal) {
    return call<{ topic: string; summary: string }>('from-document', courseModels().intake, {
        prompt: prompts.course.fromDocument(text.slice(0, 12_000)),
        schema: FROM_DOCUMENT_SCHEMA,
        tier: 'lite',
        effort: 'low',
        maxTokens: 2000,
        signal,
        feature: 'extras',
    });
}

/** Code fences in Markdown become placeholders a translator must keep: ⟦CODE 1⟧, ⟦CODE 2⟧, ... */
export function fenceOut(md: string): { text: string; fences: string[] } {
    const fences: string[] = [];
    const text = md.replace(/```[\s\S]*?```/g, (m) => {
        fences.push(m);
        return `⟦CODE ${fences.length}⟧`;
    });
    return { text, fences };
}
export function fenceIn(text: string, fences: string[]): string {
    return text.replace(/⟦CODE (\d+)⟧/g, (m, n) => fences[Number(n) - 1] ?? m);
}

/**
 * One lesson section in another language with Sarvam 105B (JSON in, JSON out, same shape), billed to
 * 'translation'. Code fences never reach the model; a section that comes back with a missing placeholder, a wrong
 * number of quiz or myth items, or no text is an error (the caller falls back to Sarvam Translate).
 */
export async function translateSectionLlm(
    section: Pick<LessonSection, 'title' | 'md' | 'quiz' | 'myths'>,
    language: string,
    signal?: AbortSignal,
    script: Script = 'native',
): Promise<{ section: Pick<LessonSection, 'title' | 'md' | 'quiz' | 'myths'>; usd: number; chars: number }> {
    const model = courseModels().writer;
    const { text: md, fences } = fenceOut(section.md ?? '');
    const input = JSON.stringify({ title: section.title, md, quiz: section.quiz ?? [], myths: section.myths ?? [] });
    const prompt = prompts.course.translateSection(language, input, script);
    const r = await llmJson<any>({
        feature: 'translation',
        tier: 'fast',
        model,
        system: prompt.system,
        user: prompt.user,
        json: true,
        effort: 'low',
        maxTokens: Math.max(4096, Math.ceil(input.length * 1.5)),
        attemptMs: 180_000,
        attempts: 2,
        signal,
    });
    const d = r.data ?? {};
    const quiz = Array.isArray(d.quiz) ? d.quiz : [];
    const myths = Array.isArray(d.myths) ? d.myths : [];
    const outMd = String(d.md ?? '');
    if (typeof d.title !== 'string' || !d.title.trim()) throw new Error('translation has no title');
    if (md.trim() && !outMd.trim()) throw new Error('translation has no text');
    if (quiz.length !== (section.quiz ?? []).length || myths.length !== (section.myths ?? []).length) throw new Error('translation changed the items');
    for (let i = 1; i <= fences.length; i++) if (!outMd.includes(`⟦CODE ${i}⟧`)) throw new Error('translation lost a code block');
    const cost: CallCost = { role: 'translate', model: r.model, input: r.usage.input, output: r.usage.output, cached: r.usage.cached };
    return {
        section: {
            title: d.title.trim(),
            md: fenceIn(outMd, fences),
            quiz: quiz.map((q: any) => ({ q: String(q?.q ?? ''), a: String(q?.a ?? '') })),
            myths: myths.map((m: any) => ({ myth: String(m?.myth ?? ''), reality: String(m?.reality ?? '') })),
        },
        usd: callUsd(cost) ?? 0,
        chars: input.length,
    };
}

/** The lesson must have every kind once, in order, with content where content is required. */
export function lessonProblems(sections: LessonSection[]): string[] {
    const out: string[] = [];
    const kinds = sections.map((s) => s.kind);
    for (const k of LESSON_KINDS) if (!kinds.includes(k)) out.push(`The "${k}" section is missing.`);
    for (const s of sections) {
        if (s.kind === 'check' && s.quiz.length < 3)
            out.push('Check yourself needs at least 3 questions with answers.');
        else if (s.kind === 'myths' && s.myths.length < 2) out.push('Common misconceptions needs at least 2 items.');
        else if (s.kind !== 'check' && s.kind !== 'myths' && s.md.trim().length < 80)
            out.push(`The "${s.title}" section is too short.`);
    }
    return out;
}

/** Page sections split on H2, so a stray # or ## inside a section becomes ### (code fences are left alone). */
export function demoteHeadings(md: string): string {
    let fenced = false;
    return md
        .split('\n')
        .map((line) => {
            if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
            return !fenced && /^#{1,2}\s/.test(line) ? line.replace(/^#{1,2}\s/, '### ') : line;
        })
        .join('\n');
}

/** Keep sections in the house order, one of each kind, and clean fields the renderer relies on. */
export function tidyLesson(sections: LessonSection[]): LessonSection[] {
    const byKind = new Map<string, LessonSection>();
    for (const s of sections) if (LESSON_KINDS.includes(s.kind) && !byKind.has(s.kind)) byKind.set(s.kind, s);
    return LESSON_KINDS.filter((k) => byKind.has(k)).map((k) => {
        const s = byKind.get(k)!;
        return {
            kind: k,
            title: String(s.title || '')
                .trim()
                .slice(0, 120),
            md: demoteHeadings(String(s.md || '').trim()),
            quiz: k === 'check' ? (s.quiz || []).filter((q) => q.q?.trim() && q.a?.trim()).slice(0, 6) : [],
            myths: k === 'myths' ? (s.myths || []).filter((m) => m.myth?.trim() && m.reality?.trim()).slice(0, 6) : [],
        };
    });
}
