import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { createContextLogger } from 'src/logger/winston.logger';
import { CourseSpendService } from './course-spend.service';
import { ACCESS_POLICY, type AccessPolicy, type LessonLock } from '../access/access-policy';
import {
    NEXT_WEEK_AT,
    type Practice,
    drillsDone,
    gradeShort,
    gradeTask,
    publicPractice,
    weekItems,
    weekPercent,
} from './course-practice';

const log = createContextLogger('CourseProgress');

/** AI reviews (short answers, labs, tasks) one account may ask for per IST day. */
const DAILY_REVIEWS = Number(process.env.COURSES_DAILY_REVIEWS || 60);

export type NextWeek = { week: number; status: 'ready' | 'started' | 'writing' | 'locked' | 'pro' | 'last' } | null;
export type Gate = { ok: true; course: any; week: any } | { ok: false; status: 401 | 402 | 404; message: string };

/**
 * What a learner finished in a course, the week's practice (drills, lab, real-world task) and its AI reviews, and the
 * 80% trigger: when a learner reaches 80% of a week, the next week is queued for the worker (once; everyone after
 * that gets it ready-made).
 */
@Injectable()
export class CourseProgressService {
    constructor(
        @InjectDataSource() private readonly db: DataSource,
        private readonly spend: CourseSpendService,
        @Inject(ACCESS_POLICY) private readonly access: AccessPolicy,
    ) {}

    private async gate(userId: string, slug: string, weekN: number): Promise<Gate> {
        const [course] = await this.db.query(`SELECT id, slug, title, weeks_planned FROM courses WHERE slug = $1 AND status <> 'hidden'`, [slug]);
        if (!course) return { ok: false, status: 404, message: 'No such course.' };
        const [week] = await this.db.query(`SELECT id, n, title, status, practice FROM course_weeks WHERE course_id = $1 AND n = $2`, [course.id, weekN]);
        if (!week) return { ok: false, status: 404, message: 'No such week.' };
        if (this.access.needsPro(weekN) && !(await this.access.isPro(userId))) return { ok: false, status: 402, message: this.access.proMessage };
        return { ok: true, course, week };
    }

    private async done(userId: string, courseId: string, weekN: number): Promise<Set<string>> {
        const rows = await this.db.query(`SELECT item FROM course_progress WHERE coach_user_id = $1 AND course_id = $2 AND week_n = $3`, [userId, courseId, weekN]);
        return new Set(rows.map((r: any) => r.item));
    }

    private async mark(userId: string, courseId: string, weekN: number, item: string, score: number | null = null) {
        await this.db.query(
            `INSERT INTO course_progress (coach_user_id, course_id, week_n, item, score) VALUES ($1,$2,$3,$4,$5)
             ON CONFLICT (coach_user_id, course_id, item) DO UPDATE SET score = GREATEST(course_progress.score, EXCLUDED.score)`,
            [userId, courseId, weekN, item, score],
        );
    }

    /** A week's progress for one learner: which items, which are done, and the percentage. */
    private async weekState(userId: string, courseId: string, weekN: number) {
        const [w] = await this.db.query(`SELECT id, practice IS NOT NULL AS has_practice FROM course_weeks WHERE course_id = $1 AND n = $2`, [courseId, weekN]);
        if (!w) return { items: [] as string[], done: new Set<string>(), percent: 0 };
        const lessons = await this.db.query(`SELECT id FROM course_lessons WHERE week_id = $1 AND status = 'ready' ORDER BY n`, [w.id]);
        const items = weekItems(weekN, lessons.map((l: any) => l.id), w.has_practice);
        const done = await this.done(userId, courseId, weekN);
        return { items, done, percent: weekPercent(items, done) };
    }

    /** At 80%: queue the next week (the unique index makes a second queue a no-op). */
    private async nextWeek(userId: string, course: { id: string; weeks_planned: number }, weekN: number, percent: number): Promise<NextWeek> {
        const n = weekN + 1;
        if (n > course.weeks_planned) return { week: weekN, status: 'last' };
        const [w] = await this.db.query(`SELECT status FROM course_weeks WHERE course_id = $1 AND n = $2`, [course.id, n]);
        if (!w) return null;
        if (w.status === 'ready') return { week: n, status: 'ready' };
        const [job] = await this.db.query(`SELECT 1 FROM course_jobs WHERE course_id = $1 AND week_n = $2 AND status IN ('queued','running')`, [course.id, n]);
        if (job) return { week: n, status: 'writing' };
        if (percent < NEXT_WEEK_AT) return { week: n, status: 'locked' };
        // The next week is Pro: only a Pro learner's progress queues it.
        if (this.access.needsPro(n) && !(await this.access.isPro(userId))) return { week: n, status: 'pro' };
        try {
            await this.db.query(
                `INSERT INTO course_jobs (course_id, week_n, events) VALUES ($1, $2, $3)`,
                [course.id, n, JSON.stringify([{ at: new Date().toISOString(), stage: 'queued', text: `A learner reached ${NEXT_WEEK_AT}% of week ${weekN}. Week ${n} is in the queue.` }])],
            );
            log.info('next week queued', { courseId: course.id, week: n, userId });
            return { week: n, status: 'started' };
        } catch (err: any) {
            if (String(err?.code) === '23505') return { week: n, status: 'writing' };
            throw err;
        }
    }

    private async after(userId: string, course: any, weekN: number) {
        const s = await this.weekState(userId, course.id, weekN);
        return { percent: s.percent, done: [...s.done], items: s.items, next: await this.nextWeek(userId, course, weekN, s.percent) };
    }

    /* ── Lessons ─────────────────────────────────────────────────────── */

    /** Marks a lesson done. A lesson this learner can't open (the access policy) is refused with the reason. */
    async lessonDone(userId: string, lessonId: string, account: boolean): Promise<any | null | { error: Exclude<LessonLock, null> }> {
        const [l] = await this.db.query(
            `SELECT l.id, l.n, l.status, w.n AS week, c.id AS course_id, c.weeks_planned FROM course_lessons l JOIN course_weeks w ON w.id = l.week_id JOIN courses c ON c.id = l.course_id
             WHERE l.id = $1 AND l.status = 'ready' AND c.status <> 'hidden'`,
            [lessonId],
        );
        if (!l) return null;
        const pro = account && this.access.needsPro(l.week) ? await this.access.isPro(userId) : false;
        const locked = this.access.lessonLock(l, { account, pro });
        if (locked) return { error: locked };
        await this.mark(userId, l.course_id, l.week, `lesson:${lessonId}`);
        return this.after(userId, { id: l.course_id, weeks_planned: l.weeks_planned }, l.week);
    }

    /** Every week's percentage for one learner (course page). */
    async courseProgress(userId: string, slug: string) {
        const [c] = await this.db.query(`SELECT id, weeks_planned FROM courses WHERE slug = $1 AND status <> 'hidden'`, [slug]);
        if (!c) return null;
        const weeks = await this.db.query(`SELECT n FROM course_weeks WHERE course_id = $1 AND status = 'ready' ORDER BY n`, [c.id]);
        // Lesson ids to slugs, so the page can mark finished lessons and find where to resume.
        const slugs = new Map<string, string>(
            (await this.db.query(`SELECT id, slug FROM course_lessons WHERE course_id = $1`, [c.id])).map((r: any) => [`lesson:${r.id}`, r.slug]),
        );
        const out: { week: number; percent: number; done: string[]; lessons: string[] }[] = [];
        for (const w of weeks) {
            const s = await this.weekState(userId, c.id, w.n);
            const done = [...s.done];
            out.push({ week: w.n, percent: s.percent, done, lessons: done.map((d) => slugs.get(d)).filter((x): x is string => Boolean(x)) });
        }
        return { weeks: out, pro: await this.access.isPro(userId) };
    }

    /* ── Practice ────────────────────────────────────────────────────── */

    async practice(userId: string, slug: string, weekN: number) {
        const g = await this.gate(userId, slug, weekN);
        if (!g.ok) return g;
        const p: Practice | null = g.week.practice;
        const subs = await this.db.query(
            `SELECT DISTINCT ON (kind, item) kind, item, answer, score, passed, feedback, created_at FROM course_submissions
             WHERE coach_user_id = $1 AND week_id = $2 ORDER BY kind, item, created_at DESC`,
            [userId, g.week.id],
        );
        const state = await this.after(userId, g.course, weekN);
        return { ok: true as const, course: { slug: g.course.slug, title: g.course.title }, week: { n: g.week.n, title: g.week.title }, practice: p ? publicPractice(p) : null, submissions: subs, progress: state };
    }

    private async reviewsLeft(userId: string): Promise<boolean> {
        const [{ n }] = await this.db.query(
            `SELECT count(*)::int AS n FROM course_submissions WHERE coach_user_id = $1 AND cost_usd > 0
             AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`,
            [userId],
        );
        return n < DAILY_REVIEWS;
    }

    private async save(userId: string, weekId: string, kind: string, item: string, answer: string, score: number, passed: boolean, feedback: unknown, usd: number) {
        await this.db.query(
            `INSERT INTO course_submissions (coach_user_id, week_id, kind, item, answer, score, passed, feedback, cost_usd) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [userId, weekId, kind, item, answer.slice(0, 20000), score, passed, JSON.stringify(feedback), usd],
        );
        if (usd > 0) await this.spend.add(usd);
    }

    async answerDrill(userId: string, slug: string, weekN: number, drillId: string, answer: string) {
        const g = await this.gate(userId, slug, weekN);
        if (!g.ok) return g;
        const p: Practice | null = g.week.practice;
        const d = p?.drills.find((x) => x.id === drillId);
        if (!p || !d) return { ok: false as const, status: 404 as const, message: 'No such drill.' };
        let result: { correct: boolean; explain: string; answer?: number; review?: unknown };
        if (d.type === 'mcq') {
            const pick = Number(answer);
            const correct = pick === d.answer;
            result = { correct, explain: d.explain, answer: d.answer };
            await this.save(userId, g.week.id, 'drill', d.id, String(pick), correct ? 100 : 0, correct, result, 0);
        } else {
            if (!(await this.reviewsLeft(userId))) return { ok: false as const, status: 429 as const, message: 'That is a lot of reviews for one day. Try again tomorrow.' };
            const { review, usd } = await gradeShort(d, answer);
            result = { correct: review.passed, explain: d.explain, review: { ...review, model_answer: d.model_answer } };
            await this.save(userId, g.week.id, 'drill', d.id, answer, review.score, review.passed, result, usd);
        }
        // The latest answer to each drill decides the set.
        const rows = await this.db.query(
            `SELECT DISTINCT ON (item) item, passed FROM course_submissions WHERE coach_user_id = $1 AND week_id = $2 AND kind = 'drill' ORDER BY item, created_at DESC`,
            [userId, g.week.id],
        );
        const results = new Map<string, boolean>(rows.map((r: any) => [r.item, r.passed]));
        if (drillsDone(p.drills.length, results)) await this.mark(userId, g.course.id, weekN, `w${weekN}:drills`);
        return { ok: true as const, result, progress: await this.after(userId, g.course, weekN) };
    }

    async submitTask(userId: string, slug: string, weekN: number, kind: 'lab' | 'residency', answer: string) {
        const g = await this.gate(userId, slug, weekN);
        if (!g.ok) return g;
        const p: Practice | null = g.week.practice;
        if (!p) return { ok: false as const, status: 404 as const, message: 'This week has no practice yet.' };
        if (!(await this.reviewsLeft(userId))) return { ok: false as const, status: 429 as const, message: 'That is a lot of reviews for one day. Try again tomorrow.' };
        const { review, usd } = await gradeTask(kind, kind === 'lab' ? p.lab : p.residency, answer);
        await this.save(userId, g.week.id, kind, kind, answer, review.score, review.passed, review, usd);
        if (review.passed) await this.mark(userId, g.course.id, weekN, `w${weekN}:${kind}`, review.score);
        return { ok: true as const, review, progress: await this.after(userId, g.course, weekN) };
    }
}
