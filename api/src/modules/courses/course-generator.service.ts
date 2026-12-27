import { Injectable, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { createContextLogger } from 'src/logger/winston.logger';
import {
    type CourseBrief,
    type CoursePlan,
    type LessonSection,
    lessonProblems,
    planCourse,
    planWeek,
    reviewLesson,
    tidyLesson,
    writeLesson,
} from './course-ai';
import { BudgetError, ledger } from '../../services/sarvam/budget';
import { courseLessonKey, writeTutorPlan } from './course-tutor';
import { writePractice } from './course-practice';
import { gemmaSafety } from './course-safety';
import { CoursesService, slugify } from './courses.service';

const log = createContextLogger('CourseGenerator');

const TICK_MS = 3_000;
/** A running job whose heartbeat is older than this lost its worker (deploy, crash) and is picked up again. */
const STALE_MIN = 15;
const MAX_ATTEMPTS = 3;
/** Writes per lesson: the first draft plus up to this many fixes after the checks or the reviewer. */
const MAX_REWRITES = 2;

type Job = { id: string; course_id: string; week_n: number; lesson_n: number | null; request_id: string | null; attempts: number };

/**
 * The course worker. Runs where crons run (the single worker instance, CRON_ENABLED != 'false') when
 * COURSES_ENABLED=true. Jobs live in course_jobs and are claimed with FOR UPDATE SKIP LOCKED, so a second worker
 * would never take the same job.
 *
 * Lessons are written on demand, one per job: a new course gets its outline, week 1's plan and lesson 1 (with its
 * tutor plan); lesson N+1 is queued when a signed-in learner finishes lesson N (course-progress.service.ts). A week's
 * practice is written when an account first opens it. Every step is resumable: a restarted job keeps the outline
 * and the week plan. While the day's Sarvam budget is used up, jobs stay queued and nothing is lost.
 */
@Injectable()
export class CourseGeneratorService implements OnModuleInit, OnApplicationShutdown {
    private timer: NodeJS.Timeout | null = null;
    private running = new Map<string, AbortController>();
    private readonly slots = Math.max(1, Number(process.env.COURSES_WORKERS || 2));
    /** Retries of tutor plans that failed in their lesson's job, in their own slot. */
    private tutoring = new Set<string>();
    private readonly tutorSlots = 1;
    /** Practice an account asked for: one week at a time. */
    private extra: Promise<void> | null = null;

    constructor(@InjectDataSource() private readonly db: DataSource) {}

    onModuleInit() {
        // COURSES_WORKER=true runs the worker without the other crons (local development).
        const worker = process.env.COURSES_WORKER === 'true' || process.env.CRON_ENABLED !== 'false';
        if (process.env.COURSES_ENABLED !== 'true' || !worker) return;
        log.info('course worker started', { slots: this.slots });
        this.timer = setInterval(() => void this.tick(), TICK_MS);
    }

    async onApplicationShutdown() {
        if (this.timer) clearInterval(this.timer);
        const ids = [...this.running.keys()];
        for (const c of this.running.values()) c.abort();
        // Hand unfinished jobs straight back to the queue instead of waiting for the stale timeout.
        if (ids.length)
            await this.db
                .query(
                    `UPDATE course_jobs SET status = 'queued', locked_at = NULL WHERE id = ANY($1) AND status = 'running'`,
                    [ids],
                )
                .catch(() => {});
    }

    private async tick() {
        // Practice is course content (billed to 'courses'); when that budget is used up, practice waits (nothing is lost).
        if (!this.extra && (await ledger.allows('courses').catch(() => false)))
            this.extra = this.extras()
                .catch((err) => {
                    log.error('course extras failed', { err: String(err).slice(0, 300) });
                })
                .finally(() => (this.extra = null));
        // Over the day's Sarvam budget for courses: queued lessons wait for tomorrow (jobs stay queued).
        if (!(await ledger.allows('courses').catch(() => false))) return;
        while (this.tutoring.size < this.tutorSlots) {
            const id = await this.claimTutor().catch((err) => {
                log.error('tutor claim failed', { err: String(err) });
                return null;
            });
            if (!id) break;
            this.tutoring.add(id);
            void this.tutor(id).finally(() => this.tutoring.delete(id));
        }
        while (this.running.size < this.slots) {
            const job = await this.claim().catch((err) => {
                log.error('course job claim failed', { err: String(err) });
                return null;
            });
            if (!job) return;
            const ctl = new AbortController();
            this.running.set(job.id, ctl);
            void this.run(job, ctl.signal)
                .then(() => this.promote(job))
                .catch((err) => log.error('course promote failed', { err: String(err) }))
                .finally(() => this.running.delete(job.id));
        }
    }

    /**
     * A ready lesson whose tutor plan failed in its own job (tutor_error set), for another try. Lessons that never had
     * a plan written are left alone: plans are written with their lesson, never in the background.
     */
    private async claimTutor(): Promise<string | null> {
        const rows = await this.db.query(
            `UPDATE course_lessons SET tutor_locked_at = now(), tutor_attempts = tutor_attempts + 1
             WHERE id = (
                SELECT l.id FROM course_lessons l JOIN courses c ON c.id = l.course_id
                WHERE l.status = 'ready' AND l.tutor IS NULL AND l.tutor_error IS NOT NULL AND l.tutor_attempts < 3 AND c.status <> 'hidden'
                  AND (l.tutor_locked_at IS NULL OR l.tutor_locked_at < now() - interval '10 minutes')
                ORDER BY l.n, l.updated_at FOR UPDATE OF l SKIP LOCKED LIMIT 1)
             RETURNING id`,
        );
        const list = Array.isArray(rows[0]) ? rows[0] : rows;
        return list[0]?.id ?? null;
    }

    /** Writes and stores a lesson's tutor plan. Failures are logged and kept in tutor_error (BudgetError is thrown). */
    private async tutor(lessonId: string) {
        const t0 = Date.now();
        try {
            const [r] = await this.db.query(
                `SELECT l.id, l.n, l.slug, l.title, l.objectives, l.sections, w.n AS week,
                        c.id AS course_id, c.slug AS course_slug, c.title AS course_title, c.summary, c.audience, c.stream, c.domain, c.outcomes, c.advice_banner
                 FROM course_lessons l JOIN course_weeks w ON w.id = l.week_id JOIN courses c ON c.id = l.course_id WHERE l.id = $1`,
                [lessonId],
            );
            if (!r?.sections) throw new Error('lesson has no sections');
            const out = await writeTutorPlan({
                course: { title: r.course_title, summary: r.summary, audience: r.audience, stream: r.stream, domain: r.domain, outcomes: r.outcomes ?? [], advice: r.advice_banner },
                lessonKey: courseLessonKey(r.course_slug, r.week, r.slug),
                lessonId,
                title: r.title,
                objectives: r.objectives ?? [],
                sections: r.sections,
            });
            await this.db.query(`UPDATE course_lessons SET tutor = $2, tutor_error = NULL, tutor_locked_at = NULL WHERE id = $1`, [lessonId, JSON.stringify(out.plan)]);
            await this.db.query(`UPDATE course_lessons SET cost_usd = cost_usd + $2 WHERE id = $1`, [lessonId, out.usd]);
            await this.db.query(`UPDATE courses SET cost_usd = cost_usd + $2 WHERE id = $1`, [r.course_id, out.usd]);
            const steps = out.plan.chapters.reduce((n, c) => n + c.steps.length, 0);
            const chars = out.plan.chapters.reduce((n, c) => n + c.steps.reduce((m, s) => m + s.say.length + (s.noteSay?.length ?? 0) + (s.boardSay?.length ?? 0), 0), 0);
            log.info('tutor plan written', {
                lessonId,
                chapters: out.plan.chapters.length,
                steps,
                chars,
                firstDraftProblems: out.firstProblems.length,
                leftover: out.problems.length,
                usd: Number(out.usd.toFixed(4)),
                sec: Math.round((Date.now() - t0) / 1000),
            });
        } catch (err: any) {
            const msg = String(err?.message ?? err).slice(0, 500);
            log.error('tutor plan failed', { lessonId, err: msg });
            if (err instanceof BudgetError) {
                // Out of budget: try again tomorrow (the retry slot only runs while there is budget).
                await this.db.query(`UPDATE course_lessons SET tutor_error = $2, tutor_locked_at = NULL WHERE id = $1`, [lessonId, msg]).catch(() => undefined);
                throw err;
            }
            // Try again in about a minute (claimTutor treats a lock older than 10 minutes as free).
            await this.db
                .query(`UPDATE course_lessons SET tutor_error = $2, tutor_locked_at = now() - interval '9 minutes' WHERE id = $1`, [lessonId, msg])
                .catch(() => undefined);
        }
    }

    /** Writes and stores one week's practice. */
    private async practiceFor(weekId: string, signal?: AbortSignal) {
        const [w] = await this.db.query(
            `SELECT w.id, w.n, w.title, w.level, c.id AS course_id, c.title AS course_title, c.summary, c.audience, c.stream, c.domain, c.outcomes, c.advice_banner
             FROM course_weeks w JOIN courses c ON c.id = w.course_id WHERE w.id = $1`,
            [weekId],
        );
        // Every lesson the week plans, written or not: practice covers the whole week.
        const lessons = await this.db.query(`SELECT title, summary, objectives FROM course_lessons WHERE week_id = $1 ORDER BY n`, [weekId]);
        if (!w || !lessons.length) return;
        await this.db.query(`UPDATE course_weeks SET practice_attempts = practice_attempts + 1, practice_locked_at = now() WHERE id = $1`, [weekId]);
        const out = await writePractice(
            {
                course: { title: w.course_title, summary: w.summary, audience: w.audience, stream: w.stream, domain: w.domain, outcomes: w.outcomes ?? [], advice: w.advice_banner },
                weekN: w.n,
                weekTitle: w.title,
                level: w.level,
                lessons: lessons.map((l: any) => ({ title: l.title, summary: l.summary, objectives: l.objectives ?? [] })),
            },
            signal,
        );
        await this.db.query(`UPDATE courses SET cost_usd = cost_usd + $2 WHERE id = $1`, [w.course_id, out.usd]);
        if (out.problems.some((p) => /only \d+ usable|incomplete/.test(p))) throw new Error(`practice unusable: ${out.problems.join('; ')}`);
        await this.db.query(`UPDATE course_weeks SET practice = $2, practice_locked_at = NULL WHERE id = $1`, [weekId, JSON.stringify(out.practice)]);
        log.info('practice written', { weekId, drills: out.practice.drills.length, problems: out.problems.length, usd: Number(out.usd.toFixed(4)) });
    }

    /** Practice for a week an account has opened (practice_wanted_at) and that has none yet. One per tick. */
    private async extras() {
        const [week] = await this.db.query(
            `SELECT w.id FROM course_weeks w JOIN courses c ON c.id = w.course_id
             WHERE w.status = 'ready' AND w.practice IS NULL AND w.practice_wanted_at IS NOT NULL AND w.practice_attempts < 3 AND c.status <> 'hidden'
               AND (w.practice_locked_at IS NULL OR w.practice_locked_at < now() - interval '10 minutes')
             ORDER BY w.practice_wanted_at LIMIT 1`,
        );
        if (week) await this.practiceFor(week.id);
    }

    /** When a build ends (done, or failed for good), the account's next waiting course takes its slot. */
    private async promote(job: Job) {
        if (!job.request_id) return;
        const [r] = await this.db.query(`SELECT coach_user_id, outcome FROM course_requests WHERE id = $1`, [job.request_id]);
        if (r && r.outcome !== 'generating') await CoursesService.promoteNext(this.db, r.coach_user_id);
    }

    private async claim(): Promise<Job | null> {
        const rows = await this.db.query(
            `UPDATE course_jobs SET status = 'running', locked_at = now(), attempts = attempts + 1, updated_at = now()
             WHERE id = (
                SELECT id FROM course_jobs
                WHERE (status = 'queued' AND (locked_at IS NULL OR locked_at < now() - interval '1 minute'))
                   OR (status = 'running' AND locked_at < now() - interval '${STALE_MIN} minutes')
                ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
             RETURNING id, course_id, week_n, lesson_n, request_id, attempts`,
        );
        // TypeORM returns [rows, count] for UPDATE ... RETURNING on Postgres.
        const list = Array.isArray(rows[0]) ? rows[0] : rows;
        return list[0] ?? null;
    }

    private async event(jobId: string, stage: string, text: string, extra: Record<string, unknown> = {}) {
        await this.db.query(
            `UPDATE course_jobs SET stage = $2, events = events || $3::jsonb, locked_at = now(), updated_at = now() WHERE id = $1`,
            [jobId, stage, JSON.stringify([{ at: new Date().toISOString(), stage, text, ...extra }])],
        );
    }

    private async cost(jobId: string, courseId: string, usd: number, lessonId?: string) {
        if (!(usd > 0)) return;
        await this.db.query(`UPDATE course_jobs SET cost_usd = cost_usd + $2 WHERE id = $1`, [jobId, usd]);
        await this.db.query(`UPDATE courses SET cost_usd = cost_usd + $2 WHERE id = $1`, [courseId, usd]);
        if (lessonId)
            await this.db.query(`UPDATE course_lessons SET cost_usd = cost_usd + $2 WHERE id = $1`, [lessonId, usd]);
    }

    private async run(job: Job, signal: AbortSignal) {
        const t0 = Date.now();
        try {
            await this.generate(job, signal);
            const [{ usd }] = await this.db.query(`SELECT cost_usd::float AS usd FROM course_jobs WHERE id = $1`, [
                job.id,
            ]);
            log.info('course lesson generated', {
                jobId: job.id,
                week: job.week_n,
                lesson: job.lesson_n,
                usd: Number(usd.toFixed(4)),
                sec: Math.round((Date.now() - t0) / 1000),
            });
        } catch (err: any) {
            if (signal.aborted) return;
            const msg = String(err?.message ?? err).slice(0, 500);
            if (err instanceof BudgetError) {
                // Out of budget: the job waits in the queue (this attempt does not count) and its lesson is not lost.
                log.warn('course job waiting for budget', { jobId: job.id, reason: err.reason });
                await this.db.query(
                    `UPDATE course_jobs SET status = 'queued', attempts = GREATEST(attempts - 1, 0), locked_at = now(), updated_at = now() WHERE id = $1`,
                    [job.id],
                );
                await this.db.query(
                    `UPDATE course_lessons l SET status = 'planned', updated_at = now() FROM course_weeks w
                     WHERE l.week_id = w.id AND w.course_id = $1 AND w.n = $2 AND l.status = 'writing'`,
                    [job.course_id, job.week_n],
                );
                await this.event(job.id, 'waiting_budget', 'Paused for today. It continues as soon as there is budget.');
                return;
            }
            const final = job.attempts >= MAX_ATTEMPTS || err instanceof Unsafe;
            log.error('course job failed', { jobId: job.id, attempt: job.attempts, final, err: msg });
            if (!final) {
                await this.db.query(
                    `UPDATE course_jobs SET status = 'queued', locked_at = now(), error = $2, updated_at = now() WHERE id = $1`,
                    [job.id, msg],
                );
                // event() also refreshes locked_at, which holds the retry back for a minute (see claim()).
                await this.event(job.id, 'retrying', 'Hit a snag. Trying again in a minute.');
                return;
            }
            await this.event(
                job.id,
                'failed',
                err instanceof Unsafe
                    ? 'This course could not be written safely, so we stopped.'
                    : 'We could not finish this week. Ask again later and we will retry.',
            );
            await this.db.query(
                `UPDATE course_jobs SET status = 'failed', error = $2, finished_at = now(), updated_at = now() WHERE id = $1`,
                [job.id, msg],
            );
            await this.db.query(
                `UPDATE course_weeks SET status = 'failed', updated_at = now() WHERE course_id = $1 AND n = $2 AND status <> 'ready'`,
                [job.course_id, job.week_n],
            );
            // The lesson can be asked for again (finishing the one before queues it).
            await this.db.query(
                `UPDATE course_lessons l SET status = 'planned', updated_at = now() FROM course_weeks w
                 WHERE l.week_id = w.id AND w.course_id = $1 AND w.n = $2 AND l.status = 'writing'`,
                [job.course_id, job.week_n],
            );
            if (err instanceof Unsafe)
                await this.db.query(`UPDATE courses SET status = 'hidden', updated_at = now() WHERE id = $1`, [
                    job.course_id,
                ]);
            else if (job.week_n === 1)
                await this.db.query(
                    `UPDATE courses SET status = 'failed', updated_at = now() WHERE id = $1 AND status = 'generating'`,
                    [job.course_id],
                );
            if (job.request_id)
                await this.db.query(
                    `UPDATE course_requests SET outcome = 'failed', reason = $2, updated_at = now() WHERE id = $1`,
                    [job.request_id, msg.slice(0, 200)],
                );
        }
    }

    private async generate(job: Job, signal: AbortSignal) {
        const [c] = await this.db.query(
            `SELECT id, title, summary, audience, stream, domain, outcomes, advice_banner FROM courses WHERE id = $1`,
            [job.course_id],
        );
        if (!c) throw new Error('course not found');
        const brief: CourseBrief = {
            title: c.title,
            summary: c.summary,
            audience: c.audience,
            stream: c.stream,
            domain: c.domain,
            outcomes: c.outcomes ?? [],
            advice: c.advice_banner,
        };

        // 1. The course outline (once per course).
        let weeks: (CoursePlan['weeks'][number] & { id: string; n: number })[] = await this.db.query(
            `SELECT id, n, title, summary, level, objectives FROM course_weeks WHERE course_id = $1 ORDER BY n`,
            [c.id],
        );
        if (!weeks.length) {
            await this.event(job.id, 'outline', 'Designing the curriculum, beginner to advanced.');
            const p = await planCourse(brief, signal);
            await this.cost(job.id, c.id, p.usd);
            const plan = p.data.weeks.filter((w) => w.title?.trim()).slice(0, 12);
            if (plan.length < 3) throw new Error(`outline had ${plan.length} weeks`);
            await this.db.transaction(async (m) => {
                for (const [i, w] of plan.entries()) {
                    await m.query(
                        `INSERT INTO course_weeks (course_id, n, title, summary, level, objectives) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (course_id, n) DO NOTHING`,
                        [
                            c.id,
                            i + 1,
                            w.title.slice(0, 200),
                            w.summary,
                            w.level,
                            JSON.stringify((w.objectives ?? []).slice(0, 6)),
                        ],
                    );
                }
                await m.query(`UPDATE courses SET weeks_planned = $2, updated_at = now() WHERE id = $1`, [
                    c.id,
                    plan.length,
                ]);
            });
            weeks = await this.db.query(
                `SELECT id, n, title, summary, level, objectives FROM course_weeks WHERE course_id = $1 ORDER BY n`,
                [c.id],
            );
            await this.event(job.id, 'outline_done', `${weeks.length} weeks planned.`, {
                weeks: weeks.map((w) => w.title),
            });
        }
        const week = weeks.find((w) => w.n === job.week_n);
        if (!week) throw new Error(`week ${job.week_n} is not in the outline`);
        await this.db.query(
            `UPDATE course_weeks SET status = 'generating', updated_at = now() WHERE id = $1 AND status <> 'ready'`,
            [week.id],
        );

        // 2. The week's lessons (once per week).
        let lessons: { id: string; n: number; title: string; summary: string; objectives: string[]; status: string }[] =
            await this.db.query(
                `SELECT id, n, title, summary, objectives, status FROM course_lessons WHERE week_id = $1 ORDER BY n`,
                [week.id],
            );
        if (!lessons.length) {
            await this.event(job.id, 'planning_week', `Planning week ${week.n}: ${week.title}.`);
            const p = await planWeek(brief, weeks, week.n, signal);
            await this.cost(job.id, c.id, p.usd);
            const plan = p.data.lessons.filter((l) => l.title?.trim()).slice(0, 6);
            if (plan.length < 3) throw new Error(`week plan had ${plan.length} lessons`);
            const used = new Set<string>();
            for (const [i, l] of plan.entries()) {
                let slug = slugify(l.title).slice(0, 70);
                while (used.has(slug)) slug = `${slug}-${i + 1}`;
                used.add(slug);
                await this.db.query(
                    `INSERT INTO course_lessons (course_id, week_id, n, slug, title, summary, objectives, minutes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
                    [
                        c.id,
                        week.id,
                        i + 1,
                        slug,
                        l.title.slice(0, 200),
                        l.summary,
                        JSON.stringify((l.objectives ?? []).slice(0, 5)),
                        clamp(l.minutes, 10, 45, 20),
                    ],
                );
            }
            lessons = await this.db.query(
                `SELECT id, n, title, summary, objectives, status FROM course_lessons WHERE week_id = $1 ORDER BY n`,
                [week.id],
            );
            await this.event(job.id, 'week_planned', `${lessons.length} lessons planned.`, {
                lessons: lessons.map((l) => l.title),
            });
        }

        // 3. The job's one lesson (or the week's first unwritten one): write, check, review, fix, then its tutor plan.
        const target = job.lesson_n ? lessons.find((x) => x.n === job.lesson_n) : lessons.find((x) => x.status !== 'ready');
        if (job.lesson_n && !target) throw new Error(`lesson ${job.lesson_n} is not in week ${week.n}`);
        for (const l of target ? [target] : []) {
            if (l.status === 'ready') continue;
            if (signal.aborted) throw new Error('aborted');
            await this.db.query(`UPDATE course_lessons SET status = 'writing', updated_at = now() WHERE id = $1`, [
                l.id,
            ]);
            await this.event(job.id, 'writing', `Writing lesson ${l.n}: ${l.title}.`, { lesson: l.n });
            let feedback: string[] = [];
            let sections: LessonSection[] = [];
            let review: unknown = null;
            for (let attempt = 0; ; attempt++) {
                const w = await writeLesson(
                    {
                        course: brief,
                        outline: weeks,
                        weekN: week.n,
                        lessons,
                        lessonN: l.n,
                        objectives: l.objectives ?? [],
                        feedback,
                    },
                    signal,
                );
                await this.cost(job.id, c.id, w.usd, l.id);
                sections = tidyLesson(w.data.sections ?? []);
                const problems = lessonProblems(sections);
                if (problems.length) {
                    if (attempt >= MAX_REWRITES)
                        throw new Error(`lesson ${l.n} still incomplete: ${problems.join(' ')}`);
                    feedback = problems;
                    continue;
                }
                await this.event(job.id, 'reviewing', `Checking lesson ${l.n} for accuracy.`, { lesson: l.n });
                const r = await reviewLesson(brief, l.title, sections, signal);
                await this.cost(job.id, c.id, r.usd, l.id);
                review = r.data;
                if (r.data.verdict === 'pass') {
                    // A second, independent model (Gemma) must also find it safe before it is published.
                    const text = sections
                        .map((x) => [x.title, x.md, ...x.myths.map((m) => `${m.myth} ${m.reality}`), ...x.quiz.map((q) => `${q.q} ${q.a}`)].join('\n'))
                        .join('\n\n');
                    const g = await gemmaSafety('lesson', `${l.title}\n\n${text}`, signal);
                    await this.cost(job.id, c.id, g.usd, l.id);
                    review = { ...r.data, gemma: { safe: g.safe, category: g.category, reason: g.reason, ...(g.error ? { error: g.error } : {}) } };
                    if (g.safe) break;
                    log.warn('gemma flagged a lesson', { lessonId: l.id, category: g.category, reason: g.reason });
                    if (attempt >= MAX_REWRITES) throw new Unsafe(`lesson ${l.n} flagged by Gemma: ${g.category} ${g.reason}`);
                    feedback = [`A safety review flagged this lesson (${g.category}: ${g.reason}). Rewrite it so it teaches the subject safely.`];
                    await this.event(job.id, 'revising', `Improving lesson ${l.n} after a safety review.`, { lesson: l.n });
                    continue;
                }
                if (attempt >= MAX_REWRITES) {
                    if (r.data.verdict === 'unsafe')
                        throw new Unsafe(`lesson ${l.n} unsafe: ${r.data.issues.join(' ')}`);
                    break; // revise-only notes after the last rewrite: publish, and keep the notes in `review`.
                }
                feedback = r.data.issues.length ? r.data.issues : ['Improve accuracy and completeness.'];
                await this.event(job.id, 'revising', `Improving lesson ${l.n} after review.`, { lesson: l.n });
            }
            await this.db.query(
                `UPDATE course_lessons SET sections = $2, review = $3, status = 'ready', updated_at = now() WHERE id = $1`,
                [l.id, JSON.stringify(sections), JSON.stringify(review)],
            );
            l.status = 'ready';
            await this.event(job.id, 'lesson_ready', `Lesson ${l.n} is ready: ${l.title}.`, { lesson: l.n });
            if (week.n === 1 && l.n === 1) {
                // Lesson 1 is readable now: list the course.
                await this.db.query(
                    `UPDATE courses SET status = 'ready', published_at = COALESCE(published_at, now()), updated_at = now() WHERE id = $1 AND status = 'generating'`,
                    [c.id],
                );
            }
            // The tutor plan, in the same job: a lesson nobody asked for never gets one.
            await this.event(job.id, 'tutor', `Planning the tutor for lesson ${l.n}.`, { lesson: l.n });
            await this.tutor(l.id);
        }

        // 4. Done. A week is open once it has a written lesson; the rest are written as learners reach them.
        await this.db.query(`UPDATE course_weeks SET status = 'ready', updated_at = now() WHERE id = $1`, [week.id]);
        await this.db.query(
            `UPDATE courses SET status = 'ready', published_at = COALESCE(published_at, now()), updated_at = now() WHERE id = $1 AND status = 'generating'`,
            [c.id],
        );
        await this.event(job.id, 'done', target ? `Lesson ${target.n} of week ${week.n} is ready.` : `Week ${week.n} is ready.`);
        await this.db.query(
            `UPDATE course_jobs SET status = 'done', finished_at = now(), error = NULL, updated_at = now() WHERE id = $1`,
            [job.id],
        );
        if (job.request_id)
            await this.db.query(
                `UPDATE course_requests SET outcome = 'done', updated_at = now() WHERE id = $1 AND outcome = 'generating'`,
                [job.request_id],
            );
    }
}

class Unsafe extends Error {}
const clamp = (v: unknown, lo: number, hi: number, d: number) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
