import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { createContextLogger } from 'src/logger/winston.logger';
import { SarvamError, isLanguage, languageOf, parseDocument, translate, translateUsd } from '../../services/sarvam/sarvam';
import { BudgetError, ledger } from '../../services/sarvam/budget';
import { courseFromDocument, embed, intake, judgeSame, translateSectionLlm } from './course-ai';
import { gemmaSafety } from './course-safety';
import { scriptFor, type Script } from '../../services/ai/router';

/**
 * course_translations.lang: the language code for a native-script translation (where every translation made before
 * scripts existed is stored), and "<code>-l" for a romanised one (e.g. "hi-IN-l").
 */
const translationKey = (lang: string, script: Script) => (script === 'latin' ? `${lang}-l` : lang);
import { CourseNarrationService } from './course-narration.service';
import { courseLessonKey } from './course-tutor';
import { ACCESS_POLICY, type AccessPolicy, type LessonLock } from '../access/access-policy';
import { UsageLimits } from '../access/usage-limits';
import { readClarifyConfig } from '../coach_clarify/clarify.config';

const log = createContextLogger('Courses');

/** Above this cosine similarity a candidate is the same course without asking the judge; below FLOOR it never is. */
const SAME_AT = 0.93;
const FLOOR = 0.8;
/** Requests (each costs an intake call) one account may make per IST day; generation itself is one at a time. */
const DAILY_REQUESTS = Number(process.env.COURSES_DAILY_REQUESTS || 40);
/** New courses an account may have waiting behind the one it is building. */
const MAX_WAITING = Number(process.env.COURSES_MAX_WAITING || 3);
/**
 * How a whole lesson is translated: 'llm' (default) sends each section to Sarvam 105B as JSON, falling back to Sarvam
 * Translate for a section that comes back unusable; 'translate' uses Sarvam Translate for everything.
 */
const LESSON_TRANSLATOR = () => (process.env.COURSES_LESSON_TRANSLATOR === 'translate' ? 'translate' : 'llm');

export type RequestResult =
    | { status: 'matched'; slug: string; title: string; ready: boolean }
    | { status: 'queued'; slug: string; title: string; after?: string }
    | { status: 'busy'; slug: string; title: string }
    | { status: 'declined'; message: string }
    | { status: 'limit'; message: string };

export function slugify(s: string): string {
    return (
        s
            .toLowerCase()
            .normalize('NFKD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/&/g, ' and ')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 80)
            .replace(/-+$/g, '') || 'course'
    );
}
const vec = (v: number[]) => `[${v.join(',')}]`;
/** The viewer as the guards set it (request.coachUser). */
export type Viewer = { id: string; account: boolean };

@Injectable()
export class CoursesService {
    constructor(
        @InjectDataSource() private readonly db: DataSource,
        private readonly narration: CourseNarrationService,
        @Inject(ACCESS_POLICY) private readonly access: AccessPolicy,
        private readonly limits: UsageLimits,
    ) {}

    /** Why this viewer can't open a lesson, or null (the access policy). Pro is only looked up when it matters. */
    async lockFor(lesson: { status: string; week: number; n: number }, viewer?: Viewer): Promise<LessonLock> {
        const account = Boolean(viewer?.account);
        const pro = account && this.access.needsPro(lesson.week) ? await this.access.isPro(viewer!.id) : false;
        return this.access.lessonLock(lesson, { account, pro });
    }

    /* ── Asking for a course ───────────────────────────────────────────── */

    async request(userId: string, rawTopic: string): Promise<RequestResult> {
        const topic = rawTopic.replace(/\s+/g, ' ').trim();

        const [{ n }] = await this.db.query(
            `SELECT count(*)::int AS n FROM course_requests
             WHERE coach_user_id = $1 AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`,
            [userId],
        );
        if (n >= DAILY_REQUESTS)
            return { status: 'limit', message: 'That is a lot of requests for one day. Try again tomorrow.' };
        // A few requests an hour (each costs an intake call); 429 past the limit. Given back if Sarvam is paused.
        const ask = await this.limits.take('course_ask', userId);

        let usd = 0;
        const ai = await intake(topic).catch(async (err) => {
            if (err instanceof BudgetError) await this.limits.release(ask);
            throw err;
        });
        usd += ai.usd;
        const t = ai.data;
        if (t.decision === 'decline') {
            await this.log(userId, topic, t, null, 'declined', t.decline_category, usd);
            log.info('course request declined', { userId, category: t.decline_category });
            return {
                status: 'declined',
                message:
                    t.decline_message || 'We can’t build a course on that topic. Try asking for a different subject.',
            };
        }

        // Sarvam 105B allowed it; Gemma 4 (a second, independent model) must agree before anything is matched or written.
        const [e, g] = await Promise.all([
            embed(`${t.title}. ${t.summary}`),
            gemmaSafety('course request', `${topic}\nNormalised: ${t.title}: ${t.summary}`),
        ]);
        usd += e.usd + g.usd;
        if (g.error) log.warn('gemma check unavailable', { err: g.error });
        if (!g.safe) {
            await this.log(userId, topic, { ...t, gemma: g }, null, 'declined', `gemma:${g.category}`, usd);
            log.info('course request declined by gemma', { userId, category: g.category });
            return {
                status: 'declined',
                message: 'We can’t build a course on that topic. Try asking for a different subject.',
            };
        }
        const match = await this.findMatch(t, e.vector, (x) => (usd += x));
        if (match) {
            const [seen] = await this.db.query(
                `SELECT 1 FROM course_requests WHERE coach_user_id = $1 AND course_id = $2 LIMIT 1`,
                [userId, match.id],
            );
            await this.log(userId, topic, t, match.id, 'matched', null, usd);
            // Each account counts once, however often it asks.
            if (!seen)
                await this.db.query(`UPDATE courses SET learners = learners + 1, updated_at = now() WHERE id = $1`, [
                    match.id,
                ]);
            return { status: 'matched', slug: match.slug, title: match.title, ready: match.status === 'ready' };
        }

        // One new course at a time per account. Matches above are never blocked: opening an existing course is free.
        // The rest wait their turn: the worker starts the oldest when the running one finishes.
        const busy = await this.running(userId);
        if (busy) {
            const [{ n: waiting }] = await this.db.query(
                `SELECT count(*)::int AS n FROM course_requests WHERE coach_user_id = $1 AND outcome = 'waiting'`,
                [userId],
            );
            if (waiting >= MAX_WAITING) {
                await this.log(userId, topic, t, null, 'busy', null, usd);
                return { status: 'busy', slug: busy.slug, title: busy.title };
            }
        }
        const wait = Boolean(busy);
        // One new course per account per day (matching an existing course above is never limited this way).
        const fresh = await this.limits.take('course_new', userId);

        // New course: course row, the request that holds this account's one running slot, and the job for lesson 1, together.
        try {
            const out = await this.db.transaction(async (m) => {
                const slug = await this.freeSlug(slugify(t.title));
                const [course] = await m.query(
                    `INSERT INTO courses (slug, title, summary, audience, stream, domain, outcomes, advice_banner, embedding, created_by, learners)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::halfvec(768),$10,1) RETURNING id, slug, title`,
                    [
                        slug,
                        t.title.slice(0, 200),
                        t.summary,
                        t.audience,
                        t.stream,
                        t.domain.slice(0, 80),
                        JSON.stringify(t.outcomes.slice(0, 6)),
                        t.advice === 'none' ? null : t.advice,
                        vec(e.vector),
                        userId,
                    ],
                );
                const [req] = await m.query(
                    `INSERT INTO course_requests (coach_user_id, topic, normalised, course_id, outcome, cost_usd) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
                    [userId, topic.slice(0, 300), JSON.stringify(t), course.id, wait ? 'waiting' : 'generating', usd],
                );
                // Only the outline, week 1's plan and lesson 1 are written now; later lessons as learners reach them.
                await m.query(
                    `INSERT INTO course_jobs (course_id, week_n, lesson_n, request_id, status, stage, events) VALUES ($1, 1, 1, $2, $3, $3, $4)`,
                    [
                        course.id,
                        req.id,
                        wait ? 'waiting' : 'queued',
                        JSON.stringify([
                            {
                                at: new Date().toISOString(),
                                stage: wait ? 'waiting' : 'queued',
                                text: wait
                                    ? `Topic checked. Next up: it starts when “${busy!.title}” finishes.`
                                    : 'Topic checked. Your course is in the queue.',
                            },
                        ]),
                    ],
                );
                return course as { id: string; slug: string; title: string };
            });
            log.info('course queued', { userId, slug: out.slug, waiting: wait, usd: Number(usd.toFixed(4)) });
            return { status: 'queued', slug: out.slug, title: out.title, ...(wait ? { after: busy!.title } : {}) };
        } catch (err: any) {
            await this.limits.release(fresh);
            // A second tab won the race for this account's one running slot.
            if (String(err?.code) === '23505') {
                const b = await this.running(userId);
                if (b) return { status: 'busy', slug: b.slug, title: b.title };
            }
            throw err;
        }
    }

    private async findMatch(
        t: { title: string; summary: string },
        v: number[],
        addUsd: (x: number) => void,
    ): Promise<{ id: string; slug: string; title: string; status: string } | null> {
        const exact = await this.db.query(
            `SELECT id, slug, title, status FROM courses WHERE lower(title) = lower($1) AND status IN ('generating','ready') LIMIT 1`,
            [t.title],
        );
        if (exact[0]) return exact[0];
        const near: { id: string; slug: string; title: string; summary: string; status: string; sim: number }[] =
            await this.db.query(
                `SELECT id, slug, title, summary, status, 1 - (embedding <=> $1::halfvec(768)) AS sim FROM courses
             WHERE status IN ('generating','ready') AND embedding IS NOT NULL
             ORDER BY embedding <=> $1::halfvec(768) LIMIT 3`,
                [vec(v)],
            );
        for (const c of near) {
            const sim = Number(c.sim);
            if (sim >= SAME_AT) return c;
            if (sim < FLOOR) break;
            const j = await judgeSame(t, c);
            addUsd(j.usd);
            if (j.data.same) return c;
        }
        return null;
    }

    private async freeSlug(base: string): Promise<string> {
        const taken: { slug: string }[] = await this.db.query(
            `SELECT slug FROM courses WHERE slug = $1 OR slug LIKE $2`,
            [base, `${base}-%`],
        );
        const set = new Set(taken.map((r) => r.slug));
        if (!set.has(base)) return base;
        for (let i = 2; ; i++) if (!set.has(`${base}-${i}`)) return `${base}-${i}`;
    }

    private async log(
        userId: string,
        topic: string,
        t: unknown,
        courseId: string | null,
        outcome: string,
        reason: string | null,
        usd: number,
    ) {
        await this.db.query(
            `INSERT INTO course_requests (coach_user_id, topic, normalised, course_id, outcome, reason, cost_usd) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [userId, topic.slice(0, 300), JSON.stringify(t), courseId, outcome, reason, usd],
        );
    }

    /**
     * "Start a course from your syllabus or notes": Document AI parses the upload (never stored here), Sarvam 105B
     * turns the text into a course request, and that request takes the normal path (intake, safety, matching). One
     * per account per day and a few site-wide (UsageLimits 'document'); the count is given back if Sarvam fails.
     */
    async requestFromDocument(
        userId: string,
        file: { buffer: Buffer; mimetype: string; originalname: string; pages: number },
    ): Promise<RequestResult & { topic?: string }> {
        const used = await this.limits.take('document', userId);
        let topic: string;
        try {
            const doc = await parseDocument(file.buffer, {
                filename: file.originalname.replace(/[^\w.-]+/g, '_').slice(0, 80) || 'document',
                mimeType: file.mimetype,
                pages: file.pages,
                feature: 'extras',
            });
            if (doc.text.length < 40) return { status: 'declined', message: 'We could not read enough text in that file. Try a clearer scan, or type the topic.' };
            const r = await courseFromDocument(doc.text);
            topic = [r.data.topic, r.data.summary].map((x) => String(x ?? '').trim()).filter(Boolean).join('. ').slice(0, 300);
            log.info('course topic from document', { userId, pages: doc.pages, chars: doc.text.length, usd: Number(r.usd.toFixed(4)) });
        } catch (err) {
            await this.limits.release(used);
            throw err;
        }
        if (!topic || !topic.trim()) return { status: 'declined', message: 'That file does not look like a syllabus or study notes. Try another, or type the topic.' };
        return { ...(await this.request(userId, topic)), topic };
    }

    /** The course this account is generating right now, if any. */
    async running(userId: string): Promise<{ slug: string; title: string } | null> {
        const r = await this.db.query(
            `SELECT c.slug, c.title FROM course_requests r JOIN courses c ON c.id = r.course_id
             WHERE r.coach_user_id = $1 AND r.outcome = 'generating' LIMIT 1`,
            [userId],
        );
        return r[0] ?? null;
    }

    /** Start this account's oldest waiting course, if its one running slot is free. Called by the worker. */
    static async promoteNext(db: DataSource, userId: string): Promise<void> {
        await db.transaction(async (m) => {
            const [next] = await m.query(
                `SELECT r.id FROM course_requests r WHERE r.coach_user_id = $1 AND r.outcome = 'waiting'
                 AND NOT EXISTS (SELECT 1 FROM course_requests g WHERE g.coach_user_id = $1 AND g.outcome = 'generating')
                 ORDER BY r.created_at LIMIT 1 FOR UPDATE SKIP LOCKED`,
                [userId],
            );
            if (!next) return;
            await m.query(`UPDATE course_requests SET outcome = 'generating', updated_at = now() WHERE id = $1`, [
                next.id,
            ]);
            await m.query(
                `UPDATE course_jobs SET status = 'queued', stage = 'queued', events = events || $2::jsonb, updated_at = now() WHERE request_id = $1 AND status = 'waiting'`,
                [
                    next.id,
                    JSON.stringify([
                        {
                            at: new Date().toISOString(),
                            stage: 'queued',
                            text: 'Your other course is done. This one is starting.',
                        },
                    ]),
                ],
            );
        });
    }

    async mine(userId: string) {
        return this.db
            .query(
                `SELECT DISTINCT ON (c.id) c.slug, c.title, c.stream, c.domain, c.status, r.outcome, r.created_at
             FROM course_requests r JOIN courses c ON c.id = r.course_id
             WHERE r.coach_user_id = $1 AND c.status <> 'hidden'
             ORDER BY c.id, r.created_at DESC`,
                [userId],
            )
            .then((rows: any[]) => rows.sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at)).slice(0, 30));
    }

    /* ── Reading ───────────────────────────────────────────────────────── */

    async catalogue(o: { stream?: string; q?: string; limit?: number }) {
        const where = [`c.status = 'ready'`];
        const args: unknown[] = [];
        if (o.stream) {
            args.push(o.stream);
            where.push(`c.stream = $${args.length}`);
        }
        if (o.q) {
            args.push(`%${o.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`);
            where.push(
                `(c.title ILIKE $${args.length} OR c.domain ILIKE $${args.length} OR c.summary ILIKE $${args.length})`,
            );
        }
        args.push(Math.min(Math.max(o.limit ?? 60, 1), 120));
        const courses = await this.db.query(
            `SELECT c.slug, c.title, c.summary, c.stream, c.domain, c.weeks_planned, c.learners, c.published_at, c.cover_url,
                    (SELECT count(*)::int FROM course_lessons l WHERE l.course_id = c.id AND l.status = 'ready') AS lessons_ready,
                    (SELECT count(*)::int FROM course_weeks w WHERE w.course_id = c.id AND w.status = 'ready') AS weeks_ready
             FROM courses c WHERE ${where.join(' AND ')}
             ORDER BY c.learners DESC, c.published_at DESC NULLS LAST LIMIT $${args.length}`,
            args,
        );
        const streams = await this.db.query(
            `SELECT stream, count(*)::int AS n FROM courses WHERE status = 'ready' GROUP BY stream ORDER BY n DESC`,
        );
        return { courses, streams };
    }

    /** Courses being written now or finished in the last day: the landing page's live strip. Titles only. */
    async live() {
        return this.db.query(
            `SELECT c.slug, c.title, c.stream, j.week_n, j.stage, j.status, j.updated_at
             FROM course_jobs j JOIN courses c ON c.id = j.course_id
             WHERE c.status <> 'hidden' AND (j.status IN ('queued','running') OR j.finished_at > now() - interval '1 day')
             ORDER BY (j.status = 'running') DESC, j.updated_at DESC LIMIT 12`,
        );
    }

    /** A course's outline and live generation progress. Public: no lesson bodies. */
    async course(slug: string) {
        const [c] = await this.db.query(
            `SELECT id, slug, title, summary, audience, stream, domain, outcomes, weeks_planned, status, advice_banner, learners, created_at, cover_url
             FROM courses WHERE slug = $1 AND status <> 'hidden'`,
            [slug],
        );
        if (!c) return null;
        const weeks = await this.db.query(
            `SELECT n, title, summary, level, objectives, status, practice IS NOT NULL AS has_practice FROM course_weeks WHERE course_id = $1 ORDER BY n`,
            [c.id],
        );
        const lessons = await this.db.query(
            `SELECT w.n AS week, l.n, l.slug, l.title, l.summary, l.minutes, l.status
             FROM course_lessons l JOIN course_weeks w ON w.id = l.week_id WHERE l.course_id = $1 ORDER BY w.n, l.n`,
            [c.id],
        );
        const [job] = await this.db.query(
            `SELECT week_n, status, stage, events, updated_at, created_at,
                    (SELECT count(*)::int FROM course_jobs q WHERE q.status = 'queued' AND q.created_at < j.created_at) AS ahead
             FROM course_jobs j WHERE course_id = $1 ORDER BY created_at DESC LIMIT 1`,
            [c.id],
        );
        let after: string | null = null;
        if (job?.status === 'waiting') {
            const [b] = await this.db.query(
                `SELECT c2.title FROM course_jobs j JOIN course_requests r ON r.id = j.request_id
                 JOIN course_requests r2 ON r2.coach_user_id = r.coach_user_id AND r2.outcome = 'generating'
                 JOIN courses c2 ON c2.id = r2.course_id
                 WHERE j.course_id = $1 AND j.status = 'waiting' LIMIT 1`,
                [c.id],
            );
            after = b?.title ?? null;
        }
        const { id: _id, ...pub } = c;
        return {
            ...pub,
            weeks: weeks.map((w: any) => ({
                ...w,
                lessons: lessons.filter((l: any) => l.week === w.n).map(({ week: _w, ...l }: any) => l),
            })),
            job: job ? { ...job, events: (job.events ?? []).slice(-40), after } : null,
        };
    }

    /**
     * One lesson's sections and its tutor plan, with narration in the learner's language. Who can open it is in
     * gate.ts; a locked lesson returns its meta and the reason (`locked`), without sections or tutor plan.
     */
    async lesson(slug: string, weekN: number, lessonSlug: string, lang = 'en-IN', viewer?: Viewer) {
        const [row] = await this.db.query(
            `SELECT c.slug AS course_slug, c.title AS course_title, c.advice_banner, w.n AS week, w.title AS week_title,
                    l.id, l.n, l.slug, l.title, l.summary, l.objectives, l.minutes, l.status, l.sections, l.tutor
             FROM course_lessons l JOIN course_weeks w ON w.id = l.week_id JOIN courses c ON c.id = l.course_id
             WHERE c.slug = $1 AND w.n = $2 AND l.slug = $3 AND c.status <> 'hidden'`,
            [slug, weekN, lessonSlug],
        );
        if (!row) return null;
        const { sections, tutor, id, ...rest } = row;
        // The key the site uses for this lesson's tutor positions and Hey Coach (course-lesson-context.ts).
        const meta = {
            ...rest,
            key: courseLessonKey(row.course_slug, row.week, row.slug),
            tutor_ready: Boolean(tutor),
        };
        const locked = await this.lockFor(row, viewer);
        if (locked) return { ...meta, locked };
        const apiBase = (process.env.API_PUBLIC_URL || readClarifyConfig().publicApiBase).replace(/\/+$/, '');
        const plan = tutor ? await this.narration.attach({ ...tutor, lesson: meta.key }, id, apiBase, lang) : null;
        return { ...meta, locked: null, sections, tutor: plan, lesson_id: id };
    }

    /**
     * The lesson's sections in another language, only when they have been translated already. Reading never calls
     * Sarvam: a page view, a crawler or a link can't spend credits. `pending: true` means nobody has asked yet.
     */
    async storedTranslation(
        slug: string,
        weekN: number,
        lessonSlug: string,
        lang: string,
        viewer?: Viewer,
        script?: string,
    ): Promise<
        | { lang: string; title: string; sections: unknown[] }
        | { pending: true }
        | { locked: Exclude<LessonLock, null> }
        | null
    > {
        if (!isLanguage(lang) || lang === 'en-IN') return null;
        const [row] = await this.db.query(
            `SELECT l.id, l.n, l.status, w.n AS week FROM course_lessons l JOIN course_weeks w ON w.id = l.week_id JOIN courses c ON c.id = l.course_id
             WHERE c.slug = $1 AND w.n = $2 AND l.slug = $3 AND l.status = 'ready' AND c.status <> 'hidden'`,
            [slug, weekN, lessonSlug],
        );
        if (!row) return null;
        const locked = await this.lockFor(row, viewer);
        if (locked) return { locked };
        const [hit] = await this.db.query(`SELECT title, sections FROM course_translations WHERE lesson_id = $1 AND lang = $2`, [
            row.id,
            translationKey(lang, scriptFor(lang, script)),
        ]);
        return hit ? { lang, title: hit.title, sections: hit.sections } : { pending: true };
    }

    /**
     * Translates a lesson because a learner asked for it ("Translate this lesson"): once per lesson and language
     * (translateLessonSections: Sarvam 105B per section), stored and served to every later learner. Two new
     * translations per account per day; refused once the day's translation budget is used up. Code blocks are kept.
     */
    async translation(
        slug: string,
        weekN: number,
        lessonSlug: string,
        lang: string,
        viewer?: Viewer,
        scriptAsked?: string,
    ): Promise<
        | { lang: string; title: string; sections: unknown[] }
        | { locked: Exclude<LessonLock, null> }
        | null
    > {
        if (!isLanguage(lang) || lang === 'en-IN') return null;
        const script = scriptFor(lang, scriptAsked);
        const [row] = await this.db.query(
            `SELECT l.id, l.course_id, l.title, l.sections, l.n, l.status, w.n AS week FROM course_lessons l JOIN course_weeks w ON w.id = l.week_id JOIN courses c ON c.id = l.course_id
             WHERE c.slug = $1 AND w.n = $2 AND l.slug = $3 AND l.status = 'ready' AND c.status <> 'hidden'`,
            [slug, weekN, lessonSlug],
        );
        if (!row) return null;
        const locked = await this.lockFor(row, viewer);
        if (locked) return { locked };
        const [hit] = await this.db.query(
            `SELECT title, sections FROM course_translations WHERE lesson_id = $1 AND lang = $2`,
            [row.id, translationKey(lang, script)],
        );
        if (hit) return { lang, title: hit.title, sections: hit.sections };
        const key = `${row.id}/${translationKey(lang, script)}`;
        let p = this.translating.get(key);
        if (!p) {
            // Over the day's translation budget: BudgetError (503 with a plain message). Stored translations still open.
            await ledger.ensure('translation').catch((err) => {
                log.warn('translation refused: daily Sarvam budget used up', { lessonId: row.id, lang });
                throw err;
            });
            // Two new translations per account per day (429 past it); a translation that fails is given back.
            const used = await this.limits.take('translation', viewer!.id);
            p = this.translateLesson(row, lang, script)
                .catch(async (err) => {
                    await this.limits.release(used);
                    throw err;
                })
                .finally(() => this.translating.delete(key));
            this.translating.set(key, p);
        }
        return p;
    }

    private translating = new Map<string, Promise<{ lang: string; title: string; sections: unknown[] }>>();

    private async translateLesson(
        row: { id: string; course_id: string; title: string; sections: any[] },
        lang: string,
        script: Script,
    ) {
        const t0 = Date.now();
        const out = await translateLessonSections(row, lang, LESSON_TRANSLATOR(), script);
        const { title, sections, usd, chars, by } = out;
        await this.db.query(
            `INSERT INTO course_translations (lesson_id, lang, title, sections, cost_usd) VALUES ($1,$2,$3,$4,$5)
             ON CONFLICT (lesson_id, lang) DO NOTHING`,
            [row.id, translationKey(lang, script), title, JSON.stringify(sections), usd],
        );
        await this.db.query(`UPDATE courses SET cost_usd = cost_usd + $2 WHERE id = $1`, [row.course_id, usd]);
        log.info('lesson translated', { lessonId: row.id, lang, script, chars, by, usd: Number(usd.toFixed(4)), sec: Math.round((Date.now() - t0) / 1000) });
        return { lang, title, sections };
    }
}

/**
 * A lesson's title and sections in `lang`, billed to 'translation'. 'llm': each section (and the title) is one
 * Sarvam 105B call, JSON in and out with the same shape, code fences kept out of the model; a section whose answer
 * is unusable (wrong shape, a lost code block) is done with Sarvam Translate instead. 'translate': Sarvam Translate for every string.
 */
export async function translateLessonSections(
    row: { title: string; sections: any[] },
    lang: string,
    mode: 'llm' | 'translate',
    script: Script = scriptFor(lang),
): Promise<{ title: string; sections: any[]; usd: number; chars: number; by: Record<string, number> }> {
    let usd = 0;
    let chars = 0;
    const by: Record<string, number> = { 'sarvam-105b': 0, 'sarvam-translate': 0 };
    const language = languageOf(lang).name;
    const withTranslate = async (s: any) => {
        const tr = (text: string) => {
            chars += text.length;
            usd += translateUsd(text.length);
            return translateMd(text, lang, script);
        };
        by['sarvam-translate']++;
        return {
            ...s,
            title: await tr(String(s.title ?? '')),
            md: await tr(String(s.md ?? '')),
            quiz: await Promise.all((s.quiz ?? []).map(async (q: any) => ({ q: await tr(q.q), a: await tr(q.a) }))),
            myths: await Promise.all((s.myths ?? []).map(async (m: any) => ({ myth: await tr(m.myth), reality: await tr(m.reality) }))),
        };
    };
    const one = async (s: any) => {
        if (mode === 'translate') return withTranslate(s);
        try {
            const r = await translateSectionLlm(
                { title: String(s.title ?? ''), md: String(s.md ?? ''), quiz: s.quiz ?? [], myths: s.myths ?? [] },
                language,
                undefined,
                script,
            );
            usd += r.usd;
            chars += r.chars;
            by['sarvam-105b']++;
            return { ...s, ...r.section };
        } catch (err) {
            // Out of budget, or Sarvam refused the call (no credits, rate limit after retries): the translation fails
            // and can be asked for again. Only an unusable answer (wrong shape, lost code block) falls back.
            const providerError = err instanceof SarvamError || (err as Error)?.name === 'AiProviderError';
            if (err instanceof BudgetError || (providerError && (err as SarvamError).status)) throw err;
            log.warn('section translation fell back to sarvam translate', { kind: s.kind, err: String((err as Error)?.message ?? err).slice(0, 160) });
            return withTranslate(s);
        }
    };
    const [head, ...sections] = await Promise.all([one({ kind: 'title', title: row.title, md: '', quiz: [], myths: [] }), ...(row.sections ?? []).map(one)]);
    return { title: head.title, sections, usd, chars, by };
}

/** Translates Markdown prose with Sarvam Translate and leaves fenced code blocks untouched. */
async function translateMd(md: string, lang: string, script?: Script): Promise<string> {
    if (!md.trim()) return md;
    const parts = md.split(/(```[\s\S]*?```)/g);
    const out: string[] = [];
    for (const part of parts) out.push(part.startsWith('```') ? part : await translate(part, lang, { feature: 'translation', script }));
    return out.join('');
}

/**
 * Pages in an upload, checked against its content (not only its declared type): 1 for a PNG or JPEG, the page
 * objects of a PDF, or null when the bytes are not that kind of file or the page count can't be read.
 */
export function documentPages(buf: Buffer, mimetype: string): number | null {
    if (mimetype === 'image/png') return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 1 : null;
    if (mimetype === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff ? 1 : null;
    if (mimetype !== 'application/pdf' || buf.subarray(0, 5).toString('latin1') !== '%PDF-') return null;
    const text = buf.toString('latin1');
    const pages = (text.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
    if (pages > 0) return pages;
    // Page objects inside compressed object streams: the page tree's largest /Count.
    const counts = [...text.matchAll(/\/Count\s+(\d+)/g)].map((m) => Number(m[1]));
    return counts.length ? Math.max(...counts) : null;
}
