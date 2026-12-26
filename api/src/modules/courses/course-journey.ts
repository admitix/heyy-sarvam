import {
    Body,
    ConflictException,
    Controller,
    Get,
    HttpCode,
    HttpException,
    HttpStatus,
    Inject,
    Injectable,
    NotFoundException,
    Param,
    Post,
    Put,
    Query,
    Req,
    Res,
    ServiceUnavailableException,
    UnauthorizedException,
    UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { createHash } from 'crypto';
import type { Request, Response } from 'express';
import { DataSource } from 'typeorm';
import { createContextLogger } from 'src/logger/winston.logger';
import { LearnerGuard, LearnerThrottlerGuard, OptionalLearnerGuard } from '../access/access.guard';
import { ACCESS_POLICY, type AccessPolicy, type LessonLock } from '../access/access-policy';
import { UsageLimits } from '../access/usage-limits';
import { decodeLearner, readCookie } from '../learner/learner-session';
import { callUsd } from '../coach_clarify/pricing';
import { prompts } from '../../prompts';
import type { Prompt } from '../../prompts/types';
import { languageOf, llmJson } from '../../services/sarvam/sarvam';
import { BudgetError } from '../../services/sarvam/budget';
import { scriptFor, type Script, type Tier } from '../../services/ai/router';
import type { CourseBrief } from './course-ai';
import { CourseProgressService } from './course-progress.service';
import type { Viewer } from './courses.service';
import {
    CheckAnswersDto,
    CourseSlugParam,
    GoalDto,
    GoalHeardDto,
    ISO_DATE,
    LangQuery,
    type GoalAnswersDto,
    type GoalProfileDto,
} from './dto/courses.dto';

const log = createContextLogger('CourseJourney');

/**
 * The goal-based journey of a course: the goal interview ("Here's what I heard"), the two-minute check that sets the
 * start lesson, the plan reveal and the journey map.
 *
 * Costs: the check's questions are written once per course (fast tier) and translated once per language, then shared
 * by every learner (courses.goal_check). Per learner there is one lite call to structure the interview and one fast
 * call to write the plan, both counted against UsageLimits 'goal' and billed to 'courses'. Scoring, dates and the map
 * are code; reading the journey never calls a model.
 */

/* ── Types (the web has the same ones in web/src/lib/courses/types.ts) ── */

export type GoalProfile = {
    outcome: string;
    deadline: string | null;
    deadlineText: string;
    why: string;
    level: 0 | 1 | 2 | 3;
    minutesPerDay: 5 | 10 | 15 | 20;
    slot: 'morning' | 'afternoon' | 'evening' | 'night';
    context: string;
    language: string;
};
export type CheckQuestion = { id: string; q: string; options: string[]; lesson: string };
/** A check question as stored: with the index of the correct option, which never leaves the server. */
export type StoredQuestion = CheckQuestion & { answer: number };
export type CheckResult = { score: number; total: number; known: string[]; startLesson: string };
export type Plan = {
    goalDate: string;
    headline: string;
    because: { said: string; so: string }[];
    milestones: { week: number; by: string; title: string }[];
    capstone: string;
    when: string;
    headStartPct: number;
    /** When the course finishes at the learner's pace (computed). */
    finishDate: string;
    /** The learner's deadline is earlier than finishDate. */
    tight: boolean;
};
export type MapLesson = {
    key: string;
    week: number;
    n: number;
    title: string;
    minutes: number;
    state: 'done' | 'current' | 'open' | 'locked' | 'skipped';
    href: string;
    pro: boolean;
    /** Why the lesson can't be opened now (the access policy), or null. */
    lock: LessonLock;
};
export type Journey = {
    course: { slug: string; title: string; weeks: number };
    profile: GoalProfile | null;
    check: CheckResult | null;
    plan: Plan | null;
    weeks: {
        n: number;
        title: string;
        level: string;
        ready: boolean;
        lessons: MapLesson[];
        checkpoint: { href: string; state: 'done' | 'open' | 'locked' };
    }[];
    finish: { title: string; state: 'locked' | 'open' | 'done' };
    next: { href: string; label: string } | null;
    progressPct: number;
};

/** What the prompt packs get (src/prompts/types.ts). */
export type GoalHeardInput = { course: string; today: string; do: string; by: string; language: string; script: Script };
export type GoalCheckInput = {
    course: CourseBrief;
    weeks: { n: number; title: string; level: string }[];
    lessons: { key: string; title: string; summary: string; objectives: string[] }[];
};
export type GoalPlanInput = {
    course: string;
    profile: Pick<GoalProfile, 'outcome' | 'deadlineText' | 'why' | 'level' | 'minutesPerDay' | 'slot' | 'context'>;
    check: { score: number; total: number; known: string[]; start: string } | null;
    weeks: { n: number; title: string; level: string; by: string }[];
    finish: string;
    tight: { deadline: string; suggest: string } | null;
    language: string;
    script: Script;
};

/* ── Dates (IST calendar days, as YYYY-MM-DD) ───────────────────────── */

const DAY_MS = 86_400_000;
export const istToday = (now = new Date()) => new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
export const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
/** A real calendar date in YYYY-MM-DD. */
export function isRealDate(s: unknown): s is string {
    if (typeof s !== 'string' || !ISO_DATE.test(s)) return false;
    const t = Date.parse(`${s}T00:00:00Z`);
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}
/** A deadline the plan can use: a real date from today up to 5 years ahead, otherwise null. */
export function goodDeadline(s: unknown, today: string): string | null {
    if (!isRealDate(s)) return null;
    return s >= today && s <= addDays(today, 5 * 366) ? s : null;
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "15 March 2027": how a date is given to the plan writer. */
export const longDate = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/* ── Pure logic: check, schedule, map ───────────────────────────────── */

/** A lesson's key: "<week>-<n>", e.g. "1-2". */
export const lessonKey = (week: number, n: number) => `${week}-${n}`;
const keyOrder = (k: string) => {
    const [w, n] = k.split('-').map(Number);
    return (w || 0) * 1000 + (n || 0);
};
const clean = (s: unknown, max: number) =>
    String(s ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
        .trim();

/**
 * Scores the check and sets the start lesson. A week-1 lesson is known when every question on it was answered
 * right; the start is the first week-1 lesson that is not known (a wrong answer, or no question on it). When all are
 * known: lesson 1 of week 2 if it exists, otherwise week 1's last lesson (which is then not skipped). `week1` holds
 * week 1's lesson keys in order. Unanswered questions count as wrong; only the first answer to a question counts.
 */
export function scoreCheck(questions: StoredQuestion[], answers: { id: string; choice: number }[], week1: string[], week2First: string | null): CheckResult {
    const pick = new Map<string, number>();
    for (const a of answers) if (!pick.has(a.id)) pick.set(a.id, a.choice);
    let score = 0;
    const right = new Map<string, boolean>();
    for (const q of questions) {
        const ok = pick.get(q.id) === q.answer;
        if (ok) score++;
        right.set(q.lesson, (right.get(q.lesson) ?? true) && ok);
    }
    let known = week1.filter((k) => right.get(k) === true);
    let start = week1.find((k) => right.get(k) !== true);
    if (!start) {
        if (week2First) start = week2First;
        else if (week1.length) {
            start = week1[week1.length - 1];
            known = known.filter((k) => k !== start);
        }
    }
    return { score, total: questions.length, known, startLesson: start ?? '1-1' };
}

export const STUDY_DAYS_PER_WEEK = 6;
/** The week's checkpoint (drills, lab, real-world task), in minutes. */
export const PRACTICE_MINUTES = 30;
/** For weeks whose lessons are not planned yet. */
export const DEFAULT_LESSON_MINUTES = 20;
export const DEFAULT_LESSONS_PER_WEEK = 5;

/**
 * When each week is done at the learner's pace: the minutes left (lessons not done or skipped, plus the week's
 * checkpoint), at minutesPerDay on STUDY_DAYS_PER_WEEK days a week, counted from today. Weeks without planned
 * lessons count DEFAULT_LESSONS_PER_WEEK lessons of DEFAULT_LESSON_MINUTES.
 */
export function schedule(o: {
    today: string;
    minutesPerDay: number;
    weeks: { n: number; lessons: { key: string; minutes: number }[] }[];
    skip: Set<string>;
}): { milestones: { week: number; by: string }[]; finish: string } {
    let total = 0;
    const per = Math.max(1, o.minutesPerDay);
    const milestones = o.weeks.map((w) => {
        const lessons = w.lessons.length
            ? w.lessons.filter((l) => !o.skip.has(l.key)).reduce((s, l) => s + (l.minutes > 0 ? l.minutes : DEFAULT_LESSON_MINUTES), 0)
            : DEFAULT_LESSONS_PER_WEEK * DEFAULT_LESSON_MINUTES;
        total += lessons + PRACTICE_MINUTES;
        const studyDays = Math.ceil(total / per);
        return { week: w.n, by: addDays(o.today, Math.max(1, Math.ceil((studyDays * 7) / STUDY_DAYS_PER_WEEK))) };
    });
    return { milestones, finish: milestones.length ? milestones[milestones.length - 1].by : o.today };
}

/** The head start the plan shows: 5% for the interview and the check, up to 12% with known week-1 lessons. */
export function headStart(known: number, week1Lessons: number): number {
    return Math.min(12, Math.max(5, 5 + Math.round((7 * known) / Math.max(1, week1Lessons))));
}

export type JourneyInput = {
    course: { slug: string; title: string; weeks: number };
    weeks: { n: number; title: string; level: string; status: string }[];
    lessons: { week: number; n: number; slug: string; title: string; minutes: number; lock: LessonLock; pro: boolean }[];
    /** Lesson keys this learner finished. */
    done: Set<string>;
    /** Weeks whose checkpoint (the drill set) this learner passed. */
    checkpointsDone: Set<number>;
    /** Weeks whose checkpoint this learner may open (account, Pro), when the week is ready. */
    checkpointAllowed: Set<number>;
    profile: GoalProfile | null;
    check: CheckResult | null;
    plan: Plan | null;
};

/**
 * The journey map. Each lesson is, in this order: done; skipped (known in the check; still openable); current (the
 * first lesson at or after the start lesson that is neither done nor skipped); locked (the access policy says no:
 * not written yet, sign in or Pro); otherwise open. `next` is the one "Continue" button.
 */
export function buildJourney(x: JourneyInput): Journey {
    const known = new Set(x.check?.known ?? []);
    const start = keyOrder(x.check?.startLesson ?? '1-1');
    const ordered = [...x.lessons].sort((a, b) => a.week * 1000 + a.n - (b.week * 1000 + b.n));
    const free = ordered.filter((l) => !x.done.has(lessonKey(l.week, l.n)) && !known.has(lessonKey(l.week, l.n)));
    const current = free.find((l) => l.week * 1000 + l.n >= start) ?? free[0] ?? null;
    const curKey = current ? lessonKey(current.week, current.n) : null;
    const href = (l: { week: number; slug: string }) => `/c/${x.course.slug}/${l.week}/${l.slug}`;

    const weeks = [...x.weeks]
        .sort((a, b) => a.n - b.n)
        .map((w) => {
            const lessons: MapLesson[] = ordered
                .filter((l) => l.week === w.n)
                .map((l) => {
                    const key = lessonKey(l.week, l.n);
                    const state: MapLesson['state'] = x.done.has(key)
                        ? 'done'
                        : known.has(key)
                          ? 'skipped'
                          : key === curKey
                            ? 'current'
                            : l.lock
                              ? 'locked'
                              : 'open';
                    return { key, week: l.week, n: l.n, title: l.title, minutes: l.minutes, state, href: href(l), pro: l.pro, lock: l.lock };
                });
            const ready = w.status === 'ready';
            const checkpoint = {
                href: `/c/${x.course.slug}/${w.n}/practice`,
                state: (x.checkpointsDone.has(w.n) ? 'done' : ready && x.checkpointAllowed.has(w.n) ? 'open' : 'locked') as 'done' | 'open' | 'locked',
            };
            return { n: w.n, title: w.title, level: w.level, ready, lessons, checkpoint };
        });

    const total = weeks.reduce((s, w) => s + (w.lessons.length || DEFAULT_LESSONS_PER_WEEK), 0);
    const covered = ordered.filter((l) => x.done.has(lessonKey(l.week, l.n)) || known.has(lessonKey(l.week, l.n))).length;
    const allCheckpoints = weeks.length >= x.course.weeks && weeks.length > 0 && weeks.every((w) => w.checkpoint.state === 'done');
    const allLessons = weeks.length >= x.course.weeks && weeks.length > 0 && weeks.every((w) => w.lessons.length > 0) && !free.length;
    const frac = total ? covered / total : 0;
    const head = x.plan?.headStartPct ?? 0;
    const progressPct = allCheckpoints && allLessons ? 100 : Math.min(99, Math.round(head + (100 - head) * frac));

    let next: Journey['next'] = null;
    if (current) next = { href: href(current), label: x.done.size ? 'Continue' : `Start lesson ${current.week}.${current.n}` };
    else {
        const cp = weeks.find((w) => w.checkpoint.state === 'open');
        if (cp) next = { href: cp.checkpoint.href, label: `Week ${cp.n} checkpoint` };
    }
    return {
        course: x.course,
        profile: x.profile,
        check: x.check,
        plan: x.plan,
        weeks,
        finish: {
            title: x.plan?.capstone || `Finish ${x.course.title}`,
            state: allCheckpoints && allLessons ? 'done' : allLessons ? 'open' : 'locked',
        },
        next,
        progressPct,
    };
}

/** Deterministic shuffle (Fisher-Yates on sha256(seed)), so the correct option is not always first. */
function shuffled<T>(items: T[], seed: string): T[] {
    const bytes = createHash('sha256').update(seed).digest();
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
        const j = bytes[i % bytes.length] % (i + 1);
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

/**
 * The writer's questions, checked: one plain question, 4 different non-empty options, a correct index 0-3 and a
 * week-1 lesson key. At most 5, ids q1..q5, options shuffled (seeded by `seed`) with the answer index moved along.
 */
export function tidyQuestions(raw: unknown, keys: string[], seed: string): StoredQuestion[] {
    const list: any[] = Array.isArray((raw as any)?.questions) ? (raw as any).questions : [];
    const out: StoredQuestion[] = [];
    for (const x of list) {
        const q = clean(x?.q, 240);
        const options: string[] = Array.isArray(x?.options) ? x.options.map((o: unknown) => clean(o, 120)) : [];
        const answer = Number(x?.answer);
        const lesson = String(x?.lesson ?? '');
        if (!q || options.length !== 4 || options.some((o) => !o) || new Set(options.map((o) => o.toLowerCase())).size !== 4) continue;
        if (!Number.isInteger(answer) || answer < 0 || answer > 3 || !keys.includes(lesson)) continue;
        if (out.some((o) => o.q.toLowerCase() === q.toLowerCase())) continue;
        const order = shuffled([0, 1, 2, 3], `${seed}/${out.length}`);
        out.push({ id: `q${out.length + 1}`, q, options: order.map((i) => options[i]), answer: order.indexOf(answer), lesson });
        if (out.length === 5) break;
    }
    return out;
}

/** A translated check: the same ids, in order, each with a question and 4 options; null when unusable. */
export function tidyTranslation(raw: unknown, base: CheckQuestion[]): CheckQuestion[] | null {
    const list: any[] = Array.isArray((raw as any)?.questions) ? (raw as any).questions : [];
    const out: CheckQuestion[] = [];
    for (const b of base) {
        const t = list.find((x) => x?.id === b.id);
        const q = clean(t?.q, 300);
        const options: string[] = Array.isArray(t?.options) ? t.options.map((o: unknown) => clean(o, 160)) : [];
        if (!q || options.length !== 4 || options.some((o) => !o)) return null;
        out.push({ id: b.id, q, options, lesson: b.lesson });
    }
    return out;
}

/** The questions as the learner sees them: never the answer. */
export const publicQuestions = (qs: (CheckQuestion | StoredQuestion)[]): CheckQuestion[] =>
    qs.map((q) => ({ id: q.id, q: q.q, options: [...q.options], lesson: q.lesson }));

/** The interview's answers and the lite model's reading of them as a goal profile. */
export function heardProfile(a: GoalAnswersDto, ai: { outcome?: unknown; deadline?: unknown }, language: string, today: string): GoalProfile {
    return {
        outcome: clean(ai?.outcome, 140) || clean(a.do, 140),
        deadline: goodDeadline(ai?.deadline, today),
        deadlineText: clean(a.by, 140),
        why: clean(a.why, 140),
        level: a.know,
        minutesPerDay: a.minutes,
        slot: a.slot,
        context: clean(a.context, 140),
        language,
    };
}

/** A profile sent back by the card (already validated by GoalProfileDto), tidied; an unusable deadline becomes null. */
export function cleanProfile(p: GoalProfileDto, today: string): GoalProfile {
    return {
        outcome: clean(p.outcome, 140),
        deadline: goodDeadline(p.deadline, today),
        deadlineText: clean(p.deadlineText, 140),
        why: clean(p.why, 140),
        level: p.level,
        minutesPerDay: p.minutesPerDay,
        slot: p.slot,
        context: clean(p.context, 140),
        language: p.language,
    };
}

const SLOT_WORDS: Record<GoalProfile['slot'], string> = { morning: 'Mornings', afternoon: 'Afternoons', evening: 'Evenings', night: 'Nights' };

/** The plan writer's words with the dates the code computed. Throws when there is no headline. */
export function tidyPlan(
    raw: any,
    o: { weeks: { n: number; title: string; by: string }[]; goalDate: string; finish: string; tight: boolean; headStartPct: number; profile: GoalProfile },
): Plan {
    const headline = clean(raw?.headline, 220);
    if (!headline) throw new Error('plan: no headline');
    const titles: unknown[] = Array.isArray(raw?.weeks) ? raw.weeks : [];
    const because = (Array.isArray(raw?.because) ? raw.because : [])
        .map((b: any) => ({ said: clean(b?.said, 160), so: clean(b?.so, 160) }))
        .filter((b: { said: string; so: string }) => b.said && b.so)
        .slice(0, 3);
    return {
        goalDate: o.goalDate,
        headline,
        because,
        milestones: o.weeks.map((w, i) => ({ week: w.n, by: w.by, title: clean(titles[i], 60) || w.title })),
        capstone: clean(raw?.capstone, 260),
        when: clean(raw?.when, 40) || `${SLOT_WORDS[o.profile.slot]}, ${o.profile.minutesPerDay} minutes`,
        headStartPct: o.headStartPct,
        finishDate: o.finish,
        tight: o.tight,
    };
}

/* ── Model calls ─────────────────────────────────────────────────────── */

const str = { type: 'string' };
const strs = { type: 'array', items: str };
const obj = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const HEARD_SCHEMA = obj({ outcome: str, deadline: str });
const checkSchema = (keys: string[]) =>
    obj({ questions: { type: 'array', items: obj({ q: str, options: strs, answer: { type: 'integer' }, lesson: { type: 'string', enum: keys } }) } });
const TRANSLATED_CHECK_SCHEMA = obj({ questions: { type: 'array', items: obj({ id: str, q: str, options: strs }) } });
const PLAN_SCHEMA = obj({ headline: str, because: { type: 'array', items: obj({ said: str, so: str }) }, weeks: strs, capstone: str, when: str });

/** One JSON call billed to 'courses', asked once more when the answer is empty or not JSON. */
async function goalJson<T>(role: string, tier: Tier, prompt: Prompt, schema: Record<string, unknown>, maxTokens: number): Promise<{ data: T; usd: number }> {
    const opts = {
        feature: 'courses' as const,
        tier,
        system: prompt.system,
        user: prompt.user,
        schema,
        schemaName: role.replace(/[^a-z_]/g, '_'),
        effort: 'low' as const,
        maxTokens,
        attemptMs: 90_000,
        attempts: 2,
    };
    let r: Awaited<ReturnType<typeof llmJson<T>>>;
    try {
        r = await llmJson<T>(opts);
    } catch (err: any) {
        if (err instanceof BudgetError || !/empty answer|not JSON/.test(String(err?.message))) throw err;
        r = await llmJson<T>(opts);
    }
    return { data: r.data, usd: callUsd({ role, model: r.model, input: r.usage.input, output: r.usage.output, cached: r.usage.cached }) ?? 0 };
}

/** A model failure as a plain 503; budget and limit refusals keep their own status and message. */
function unavailable(err: unknown): never {
    if (err instanceof HttpException) throw err;
    log.warn('goal call failed', { err: String((err as Error)?.message ?? err).slice(0, 200) });
    throw new ServiceUnavailableException('The coach could not do that right now. Try again in a minute.');
}

/* ── Service ─────────────────────────────────────────────────────────── */

type CourseRow = {
    id: string;
    slug: string;
    title: string;
    summary: string;
    audience: string;
    stream: string;
    domain: string;
    outcomes: string[];
    advice_banner: string | null;
    weeks_planned: number;
    goal_check: Record<string, { questions: StoredQuestion[] | CheckQuestion[]; at: string }> | null;
};
type WeekRow = { n: number; title: string; level: string; status: string };
type LessonRow = { id: string; week: number; n: number; slug: string; title: string; summary: string; objectives: string[]; minutes: number; status: string };
type GoalRow = { id: string; profile: GoalProfile; check_result: CheckResult | null; plan: Plan | null; plan_key: string | null };

/** goal_check's key for a language: "en" holds the answers; others are "<code>" (native script) or "<code>-l". */
const checkKey = (lang: string, script: Script) => (lang === 'en-IN' ? 'en' : script === 'latin' ? `${lang}-l` : lang);
const PLAN_VERSION = 1;

@Injectable()
export class CourseJourneyService {
    private writing = new Map<string, Promise<CheckQuestion[]>>();

    constructor(
        @InjectDataSource() private readonly db: DataSource,
        @Inject(ACCESS_POLICY) private readonly access: AccessPolicy,
        private readonly limits: UsageLimits,
        private readonly progress: CourseProgressService,
    ) {}

    private async course(slug: string): Promise<CourseRow> {
        const [c] = await this.db.query(
            `SELECT id, slug, title, summary, audience, stream, domain, outcomes, advice_banner, weeks_planned, goal_check
             FROM courses WHERE slug = $1 AND status <> 'hidden'`,
            [slug],
        );
        if (!c) throw new NotFoundException('No such course.');
        return c;
    }

    private async outline(courseId: string): Promise<{ weeks: WeekRow[]; lessons: LessonRow[] }> {
        const weeks = await this.db.query(`SELECT n, title, level, status FROM course_weeks WHERE course_id = $1 ORDER BY n`, [courseId]);
        const lessons = await this.db.query(
            `SELECT l.id, w.n AS week, l.n, l.slug, l.title, l.summary, l.objectives, l.minutes, l.status
             FROM course_lessons l JOIN course_weeks w ON w.id = l.week_id WHERE l.course_id = $1 ORDER BY w.n, l.n`,
            [courseId],
        );
        return { weeks, lessons };
    }

    private async goal(learnerId: string, courseId: string): Promise<GoalRow | null> {
        const [g] = await this.db.query(
            `SELECT id, profile, check_result, plan, plan_key FROM course_goals WHERE learner_id = $1 AND course_id = $2`,
            [learnerId, courseId],
        );
        return g ?? null;
    }

    /**
     * "Save your plan" is signing in: an account with no goal on this course takes over the goal this browser made
     * before signing in (the signed anonymous cookie proves it is the same browser).
     */
    private async adopt(viewer: Viewer, anonId: string | null, courseId: string) {
        if (!viewer.account || !anonId || anonId === viewer.id) return;
        await this.db.query(
            `UPDATE course_goals SET learner_id = $1, account_id = $1, updated_at = now()
             WHERE learner_id = $2 AND course_id = $3 AND account_id IS NULL
             AND NOT EXISTS (SELECT 1 FROM course_goals g WHERE g.learner_id = $1 AND g.course_id = $3)`,
            [viewer.id, anonId, courseId],
        );
    }

    /** POST goal/heard: the interview as a goal profile (one lite call). Nothing is stored. */
    async heard(viewer: Viewer, slug: string, dto: GoalHeardDto): Promise<{ profile: GoalProfile }> {
        const c = await this.course(slug);
        const lang = dto.lang ?? 'en-IN';
        const script = scriptFor(lang, dto.script);
        const today = istToday();
        const used = await this.limits.take('goal', viewer.id);
        try {
            const r = await goalJson<{ outcome: string; deadline: string }>(
                'goal-heard',
                'lite',
                prompts.goal.heard({ course: c.title, today, do: dto.answers.do, by: dto.answers.by, language: languageOf(lang).name, script }),
                HEARD_SCHEMA,
                3000,
            );
            log.info('goal heard', { course: c.slug, lang, usd: Number(r.usd.toFixed(5)) });
            return { profile: heardProfile(dto.answers, r.data, lang, today) };
        } catch (err) {
            await this.limits.release(used);
            unavailable(err);
        }
    }

    /** PUT goal: stores the profile. A changed profile drops the plan, so the next POST plan writes a new one. */
    async save(viewer: Viewer, slug: string, dto: GoalDto, anonId: string | null): Promise<{ journey: Journey }> {
        const c = await this.course(slug);
        await this.adopt(viewer, anonId, c.id);
        const profile = cleanProfile(dto.profile, istToday());
        if (!profile.outcome) throw new HttpException('Tell us what you want to be able to do.', HttpStatus.BAD_REQUEST);
        await this.db.query(
            `INSERT INTO course_goals (learner_id, account_id, course_id, profile) VALUES ($1, $2, $3, $4)
             ON CONFLICT (learner_id, course_id) DO UPDATE SET
                profile = EXCLUDED.profile,
                account_id = EXCLUDED.account_id,
                plan = CASE WHEN course_goals.profile = EXCLUDED.profile THEN course_goals.plan ELSE NULL END,
                plan_key = CASE WHEN course_goals.profile = EXCLUDED.profile THEN course_goals.plan_key ELSE NULL END,
                updated_at = now()`,
            [viewer.id, viewer.account ? viewer.id : null, c.id, JSON.stringify(profile)],
        );
        return { journey: await this.journey(viewer, slug) };
    }

    /**
     * The check's questions in the learner's language, without answers. Written once per course from the outline and
     * week 1's lessons (fast tier), translated once per language, stored in courses.goal_check. Empty while week 1
     * has no lessons planned.
     */
    async check(slug: string, lang: string, scriptAsked?: string): Promise<{ questions: CheckQuestion[] }> {
        const c = await this.course(slug);
        const script = scriptFor(lang, scriptAsked);
        const key = checkKey(lang, script);
        const hit = c.goal_check?.[key]?.questions;
        if (hit?.length) return { questions: publicQuestions(hit) };
        const flight = `${c.id}/${key}`;
        let p = this.writing.get(flight);
        if (!p) {
            p = this.writeCheck(c, lang, script, key).finally(() => this.writing.delete(flight));
            this.writing.set(flight, p);
        }
        try {
            return { questions: await p };
        } catch (err) {
            unavailable(err);
        }
    }

    private async canonical(c: CourseRow): Promise<StoredQuestion[]> {
        const have = c.goal_check?.en?.questions as StoredQuestion[] | undefined;
        if (have?.length) return have;
        const flight = `${c.id}/en`;
        let p = this.writing.get(flight);
        if (!p) {
            p = this.writeCheck(c, 'en-IN', 'native', 'en').finally(() => this.writing.delete(flight));
            this.writing.set(flight, p);
        }
        await p;
        const [row] = await this.db.query(`SELECT goal_check FROM courses WHERE id = $1`, [c.id]);
        return (row?.goal_check?.en?.questions as StoredQuestion[]) ?? [];
    }

    private async store(courseId: string, key: string, questions: CheckQuestion[]) {
        await this.db.query(
            `UPDATE courses SET goal_check = COALESCE(goal_check, '{}'::jsonb) || jsonb_build_object($2::text, $3::jsonb) WHERE id = $1`,
            [courseId, key, JSON.stringify({ questions, at: new Date().toISOString() })],
        );
    }

    private async writeCheck(c: CourseRow, lang: string, script: Script, key: string): Promise<CheckQuestion[]> {
        if (key !== 'en') {
            const base = await this.canonical(c);
            if (!base.length) return [];
            const shown = publicQuestions(base);
            const r = await goalJson<unknown>(
                'goal-check-translate',
                'fast',
                prompts.goal.translateCheck(languageOf(lang).name, script, JSON.stringify({ questions: shown.map(({ id, q, options }) => ({ id, q, options })) })),
                TRANSLATED_CHECK_SCHEMA,
                8000,
            );
            const out = tidyTranslation(r.data, shown);
            if (!out) {
                log.warn('goal check translation unusable, showing English', { course: c.slug, lang });
                return shown;
            }
            await this.store(c.id, key, out);
            log.info('goal check translated', { course: c.slug, lang, script, usd: Number(r.usd.toFixed(5)) });
            return out;
        }
        const { weeks, lessons } = await this.outline(c.id);
        const week1 = lessons.filter((l) => l.week === 1);
        if (!week1.length) return [];
        const keys = week1.map((l) => lessonKey(1, l.n));
        const input: GoalCheckInput = {
            course: { title: c.title, summary: c.summary, audience: c.audience, stream: c.stream, domain: c.domain, outcomes: c.outcomes ?? [], advice: c.advice_banner },
            weeks: weeks.map((w) => ({ n: w.n, title: w.title, level: w.level })),
            lessons: week1.map((l) => ({ key: lessonKey(1, l.n), title: l.title, summary: l.summary, objectives: Array.isArray(l.objectives) ? l.objectives : [] })),
        };
        let questions: StoredQuestion[] = [];
        let usd = 0;
        for (let attempt = 0; attempt < 2 && questions.length < 3; attempt++) {
            const r = await goalJson<unknown>('goal-check', 'fast', prompts.goal.check(input), checkSchema(keys), 8000);
            usd += r.usd;
            questions = tidyQuestions(r.data, keys, `${c.id}/${attempt}`);
        }
        if (questions.length < 3) throw new Error('goal check: too few usable questions');
        await this.store(c.id, 'en', questions);
        log.info('goal check written', { course: c.slug, questions: questions.length, usd: Number(usd.toFixed(5)) });
        return publicQuestions(questions);
    }

    /** POST goal/check: scores on the server, stores the result and the start lesson, queues that lesson if needed. */
    async answer(viewer: Viewer, slug: string, dto: CheckAnswersDto): Promise<{ journey: Journey }> {
        const c = await this.course(slug);
        const g = await this.goal(viewer.id, c.id);
        if (!g) throw new ConflictException('Tell us your goal first.');
        const questions = (c.goal_check?.en?.questions as StoredQuestion[] | undefined) ?? [];
        if (!questions.length) throw new ConflictException('Open the quick check first.');
        const { lessons } = await this.outline(c.id);
        const week1 = lessons.filter((l) => l.week === 1).map((l) => lessonKey(1, l.n));
        const w2 = lessons.find((l) => l.week === 2 && l.n === 1);
        const result = scoreCheck(questions, dto.answers, week1, w2 ? lessonKey(2, 1) : null);
        await this.db.query(`UPDATE course_goals SET check_result = $2, updated_at = now() WHERE id = $1`, [g.id, JSON.stringify(result)]);
        log.info('goal check scored', { course: c.slug, score: result.score, total: result.total, start: result.startLesson });
        return { journey: await this.journey(viewer, slug) };
    }

    /**
     * POST goal/plan: the plan from the profile, the check and the outline. Dates are code; the fast model writes the
     * words. The same inputs return the stored plan without a call (plan_key).
     */
    async plan(viewer: Viewer, slug: string, scriptAsked?: string): Promise<{ journey: Journey }> {
        const c = await this.course(slug);
        const g = await this.goal(viewer.id, c.id);
        if (!g) throw new ConflictException('Tell us your goal first.');
        const { weeks, lessons } = await this.outline(c.id);
        const profile = g.profile;
        const check = g.check_result;
        const script = scriptFor(profile.language, scriptAsked);
        const planKey = createHash('sha256')
            .update(
                JSON.stringify({
                    v: PLAN_VERSION,
                    profile,
                    check,
                    script,
                    weeks: weeks.map((w) => [w.n, w.title, w.level]),
                    lessons: lessons.map((l) => [l.week, l.n, l.minutes]),
                }),
            )
            .digest('hex');
        if (g.plan && g.plan_key === planKey) return { journey: await this.journey(viewer, slug) };

        const today = istToday();
        const done = await this.doneKeys(viewer.id, c.id, lessons);
        const skip = new Set([...done, ...(check?.known ?? [])]);
        const byWeek = weeks.map((w) => ({
            n: w.n,
            lessons: lessons.filter((l) => l.week === w.n).map((l) => ({ key: lessonKey(l.week, l.n), minutes: l.minutes })),
        }));
        const { milestones, finish } = schedule({ today, minutesPerDay: profile.minutesPerDay, weeks: byWeek, skip });
        const tight = Boolean(profile.deadline && profile.deadline < finish);
        const title = (k: string) => {
            const l = lessons.find((x) => lessonKey(x.week, x.n) === k);
            return l ? `${k.replace('-', '.')} ${l.title}` : k.replace('-', '.');
        };
        const input: GoalPlanInput = {
            course: c.title,
            profile,
            check: check ? { score: check.score, total: check.total, known: check.known.map(title), start: title(check.startLesson) } : null,
            weeks: weeks.map((w, i) => ({ n: w.n, title: w.title, level: w.level, by: longDate(milestones[i].by) })),
            finish: longDate(finish),
            tight: tight && profile.deadline ? { deadline: longDate(profile.deadline), suggest: longDate(finish) } : null,
            language: languageOf(profile.language).name,
            script,
        };
        const used = await this.limits.take('goal', viewer.id);
        let plan: Plan;
        try {
            const r = await goalJson<any>('goal-plan', 'fast', prompts.goal.plan(input), PLAN_SCHEMA, 6000);
            plan = tidyPlan(r.data, {
                weeks: weeks.map((w, i) => ({ n: w.n, title: w.title, by: milestones[i].by })),
                goalDate: profile.deadline ?? finish,
                finish,
                tight,
                headStartPct: headStart(check?.known.length ?? 0, lessons.filter((l) => l.week === 1).length),
                profile,
            });
            log.info('goal plan written', { course: c.slug, lang: profile.language, tight, usd: Number(r.usd.toFixed(5)) });
        } catch (err) {
            await this.limits.release(used);
            unavailable(err);
        }
        await this.db.query(`UPDATE course_goals SET plan = $2, plan_key = $3, updated_at = now() WHERE id = $1`, [g.id, JSON.stringify(plan), planKey]);
        return { journey: await this.journey(viewer, slug) };
    }

    private async progressItems(learnerId: string, courseId: string): Promise<Set<string>> {
        const rows = await this.db.query(`SELECT item FROM course_progress WHERE coach_user_id = $1 AND course_id = $2`, [learnerId, courseId]);
        return new Set(rows.map((r: { item: string }) => r.item));
    }

    private async doneKeys(learnerId: string, courseId: string, lessons: LessonRow[]): Promise<Set<string>> {
        const items = await this.progressItems(learnerId, courseId);
        return new Set(lessons.filter((l) => items.has(`lesson:${l.id}`)).map((l) => lessonKey(l.week, l.n)));
    }

    /**
     * GET journey: the map from the course's weeks and lessons, this learner's progress and goal, and the access
     * policy. No model call. Without a learner (or a goal) profile, check and plan are null. When the current lesson
     * is only planned, it is queued for the worker (CourseProgressService.queueNext, with its account and Pro rules).
     */
    async journey(viewer: Viewer | undefined, slug: string, anonId: string | null = null): Promise<Journey> {
        const c = await this.course(slug);
        if (viewer) await this.adopt(viewer, anonId, c.id);
        const { weeks, lessons } = await this.outline(c.id);
        const g = viewer ? await this.goal(viewer.id, c.id) : null;
        const items = viewer ? await this.progressItems(viewer.id, c.id) : new Set<string>();
        const account = Boolean(viewer?.account);
        const anyPro = weeks.some((w) => this.access.needsPro(w.n));
        const pro = account && anyPro ? await this.access.isPro(viewer!.id) : false;
        const mayPractice = (week: number) => (!this.access.accounts || account) && (!this.access.needsPro(week) || pro);
        const j = buildJourney({
            course: { slug: c.slug, title: c.title, weeks: c.weeks_planned },
            weeks,
            lessons: lessons.map((l) => ({
                week: l.week,
                n: l.n,
                slug: l.slug,
                title: l.title,
                minutes: l.minutes,
                lock: this.access.lessonLock({ status: l.status, week: l.week, n: l.n }, { account, pro }),
                pro: this.access.needsPro(l.week),
            })),
            done: new Set(lessons.filter((l) => items.has(`lesson:${l.id}`)).map((l) => lessonKey(l.week, l.n))),
            checkpointsDone: new Set(weeks.filter((w) => items.has(`w${w.n}:drills`)).map((w) => w.n)),
            checkpointAllowed: new Set(weeks.filter((w) => mayPractice(w.n)).map((w) => w.n)),
            profile: g?.profile ?? null,
            check: g?.check_result ?? null,
            plan: g?.plan ?? null,
        });
        if (viewer) await this.queueCurrent(viewer, c, lessons, j);
        return j;
    }

    /** Queues the current lesson when it is only planned (a skipped lesson means nobody finished the one before it). */
    private async queueCurrent(viewer: Viewer, c: CourseRow, lessons: LessonRow[], j: Journey) {
        const cur = j.weeks.flatMap((w) => w.lessons).find((l) => l.state === 'current');
        const row = cur && lessons.find((l) => l.week === cur.week && l.n === cur.n);
        if (!cur || !row || row.status !== 'planned') return;
        const before = cur.n > 1 ? { week: cur.week, n: cur.n - 1 } : lessons.filter((l) => l.week === cur.week - 1).pop();
        if (!before) return;
        await this.progress
            .queueNext(viewer.id, viewer.account, { id: c.id, weeks_planned: c.weeks_planned }, before.week, before.n)
            .catch((err) => log.warn('could not queue the current lesson', { course: c.slug, lesson: cur.key, err: String(err?.message ?? err).slice(0, 200) }));
    }
}

/* ── Controller ──────────────────────────────────────────────────────── */

type Authed = Request & { coachUser: Viewer };
type MaybeAuthed = Request & { coachUser?: Viewer };
const ok = <T>(message: string, data: T) => ({ message, statusCode: HttpStatus.OK, data });
/** The anonymous learner cookie on this request, when it is valid (for adopting a goal after sign-in). */
const anonOf = (req: Request) => decodeLearner(readCookie(req));

/** The goal interview, the quick check, the plan and the journey map of a course. Writes use the learner's session. */
@Controller('courses')
export class CourseJourneyController {
    constructor(private readonly journeys: CourseJourneyService) {}

    @Post(':slug/goal/heard')
    @HttpCode(HttpStatus.OK)
    @UseGuards(LearnerGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 10 } })
    async heard(@Req() req: Authed, @Param() p: CourseSlugParam, @Body() dto: GoalHeardDto) {
        return ok('Here is what we heard.', await this.journeys.heard(req.coachUser, p.slug, dto));
    }

    @Put(':slug/goal')
    @UseGuards(LearnerGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 20 } })
    async save(@Req() req: Authed, @Param() p: CourseSlugParam, @Body() dto: GoalDto) {
        return ok('Goal saved.', await this.journeys.save(req.coachUser, p.slug, dto, anonOf(req)));
    }

    @Get(':slug/goal/check')
    @UseGuards(OptionalLearnerGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 30 } })
    async check(@Req() req: MaybeAuthed, @Param() p: CourseSlugParam, @Query() q: LangQuery, @Res({ passthrough: true }) res: Response) {
        // A learner id is required: the first visit to a course's check may write its questions.
        if (!req.coachUser) throw new UnauthorizedException('Tell us your goal first.');
        res.setHeader('Cache-Control', 'private, no-store');
        return ok('Quick check.', await this.journeys.check(p.slug, q.lang ?? 'en-IN', q.script));
    }

    @Post(':slug/goal/check')
    @HttpCode(HttpStatus.OK)
    @UseGuards(LearnerGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 20 } })
    async answer(@Req() req: Authed, @Param() p: CourseSlugParam, @Body() dto: CheckAnswersDto) {
        return ok('Check scored.', await this.journeys.answer(req.coachUser, p.slug, dto));
    }

    @Post(':slug/goal/plan')
    @HttpCode(HttpStatus.OK)
    @UseGuards(LearnerGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 10 } })
    async plan(@Req() req: Authed, @Param() p: CourseSlugParam, @Query() q: LangQuery) {
        return ok('Your plan.', await this.journeys.plan(req.coachUser, p.slug, q.script));
    }

    @Get(':slug/journey')
    @UseGuards(OptionalLearnerGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 120 } })
    async journey(@Req() req: MaybeAuthed, @Param() p: CourseSlugParam, @Res({ passthrough: true }) res: Response) {
        res.setHeader('Cache-Control', 'private, no-store');
        return ok('Journey.', { journey: await this.journeys.journey(req.coachUser, p.slug, anonOf(req)) });
    }
}
