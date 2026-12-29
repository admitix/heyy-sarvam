import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { createContextLogger } from 'src/logger/winston.logger';
import { ACCESS_POLICY, type AccessPolicy, type LessonLock } from '../access/access-policy';
import { LimitError, UsageLimits } from '../access/usage-limits';
import {
    CHAT_MODEL,
    type PrismAnswer,
    type PrismQuestion,
    SarvamError,
    audioSeconds,
    decide,
    dictateClip,
    isLanguage,
    languageOf,
    llmGenerate,
    speak,
    transcribe,
} from '../../services/sarvam/sarvam';
import { BudgetError, PersonCapError, istDay, ledger } from '../../services/sarvam/budget';
import { type Script, primaryProvider, scriptFor } from '../../services/ai/router';
import { dataText } from '../coach_clarify/board/board';
import { prompts } from '../../prompts';
import type { ExplainCheck } from './course-tutor';
import {
    type Practice,
    drillsDone,
    gradeShort,
    gradeTask,
    publicPractice,
    weekItems,
    weekPercent,
} from './course-practice';

const log = createContextLogger('CourseProgress');

export type NextWeek = { week: number; status: 'ready' | 'started' | 'writing' | 'locked' | 'pro' | 'last' } | null;
export type Gate = { ok: true; course: any; week: any } | { ok: false; status: 401 | 402 | 404 | 429; message: string };
/** The lesson after the one just finished, and whether it is ready, being written, or now queued. */
export type NextLesson = { week: number; n: number; slug: string | null; status: 'ready' | 'writing' | 'queued' | 'pro' | 'signin' | 'last' };

/**
 * What a learner finished in a course, the week's practice (drills, lab, real-world task) and its AI reviews (10 per
 * account per day, UsageLimits 'grade'). Lessons are written on demand: when a signed-in learner finishes lesson N,
 * lesson N+1 is queued for the worker (once; everyone after that gets it ready-made). A week's practice is queued
 * the first time an account opens it.
 */
@Injectable()
export class CourseProgressService {
    constructor(
        @InjectDataSource() private readonly db: DataSource,
        @Inject(ACCESS_POLICY) private readonly access: AccessPolicy,
        private readonly limits: UsageLimits,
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

    /** The next week's state. Nothing is queued here: lessons are queued one at a time by lessonDone(). */
    private async nextWeek(course: { id: string; weeks_planned: number }, weekN: number): Promise<NextWeek> {
        const n = weekN + 1;
        if (n > course.weeks_planned) return { week: weekN, status: 'last' };
        const [w] = await this.db.query(`SELECT status FROM course_weeks WHERE course_id = $1 AND n = $2`, [course.id, n]);
        if (!w) return null;
        if (w.status === 'ready') return { week: n, status: 'ready' };
        const [job] = await this.db.query(`SELECT 1 FROM course_jobs WHERE course_id = $1 AND week_n = $2 AND status IN ('queued','running')`, [course.id, n]);
        return { week: n, status: job ? 'writing' : 'locked' };
    }

    private async after(userId: string, course: any, weekN: number) {
        const s = await this.weekState(userId, course.id, weekN);
        return { percent: s.percent, done: [...s.done], items: s.items, next: await this.nextWeek(course, weekN) };
    }

    /**
     * The lesson after (week, n): the next in the week, else lesson 1 of the next week. When it is not written and
     * nothing is writing it, queues a job for that one lesson (the unique index makes a second queue a no-op). Only a
     * signed-in learner's progress queues a lesson, and a Pro week only for a Pro learner.
     */
    async queueNext(userId: string, account: boolean, course: { id: string; weeks_planned: number }, week: number, n: number): Promise<NextLesson> {
        const [same] = await this.db.query(
            `SELECT l.n, l.slug, l.status FROM course_lessons l JOIN course_weeks w ON w.id = l.week_id WHERE w.course_id = $1 AND w.n = $2 AND l.n = $3`,
            [course.id, week, n + 1],
        );
        let target: { week: number; n: number; slug: string | null; status: string | null };
        if (same) target = { week, n: n + 1, slug: same.slug, status: same.status };
        else if (week + 1 > course.weeks_planned) return { week, n, slug: null, status: 'last' };
        else {
            const [first] = await this.db.query(
                `SELECT l.slug, l.status FROM course_lessons l JOIN course_weeks w ON w.id = l.week_id WHERE w.course_id = $1 AND w.n = $2 AND l.n = 1`,
                [course.id, week + 1],
            );
            target = { week: week + 1, n: 1, slug: first?.slug ?? null, status: first?.status ?? null };
        }
        const view = (status: NextLesson['status']): NextLesson => ({ week: target.week, n: target.n, slug: target.slug, status });
        if (target.status === 'ready') return view('ready');
        const [job] = await this.db.query(
            `SELECT 1 FROM course_jobs WHERE course_id = $1 AND week_n = $2 AND COALESCE(lesson_n, 1) = $3 AND status IN ('queued','running')`,
            [course.id, target.week, target.n],
        );
        if (job || target.status === 'writing') return view('writing');
        // With accounts, only a signed-in learner's progress queues a lesson; without accounts, any learner's does.
        if (!account && this.access.accounts) return view('signin');
        if (this.access.needsPro(target.week) && !(await this.access.isPro(userId))) return view('pro');
        try {
            await this.db.query(`INSERT INTO course_jobs (course_id, week_n, lesson_n, events) VALUES ($1, $2, $3, $4)`, [
                course.id,
                target.week,
                target.n,
                JSON.stringify([{ at: new Date().toISOString(), stage: 'queued', text: `A learner finished the lesson before. Lesson ${target.n} of week ${target.week} is in the queue.` }]),
            ]);
            log.info('next lesson queued', { courseId: course.id, week: target.week, lesson: target.n, userId });
            return view('queued');
        } catch (err: any) {
            if (String(err?.code) === '23505') return view('writing');
            throw err;
        }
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
        const course = { id: l.course_id, weeks_planned: l.weeks_planned };
        const nextLesson = await this.queueNext(userId, account, course, l.week, l.n);
        return { ...(await this.after(userId, course, l.week)), nextLesson };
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
        // Practice is written the first time an account opens it (the worker picks the week up from here).
        if (!p) await this.db.query(`UPDATE course_weeks SET practice_wanted_at = now() WHERE id = $1 AND practice_wanted_at IS NULL`, [g.week.id]);
        const subs = await this.db.query(
            `SELECT DISTINCT ON (kind, item) kind, item, answer, score, passed, feedback, created_at FROM course_submissions
             WHERE coach_user_id = $1 AND week_id = $2 ORDER BY kind, item, created_at DESC`,
            [userId, g.week.id],
        );
        const state = await this.after(userId, g.course, weekN);
        return { ok: true as const, course: { slug: g.course.slug, title: g.course.title }, week: { n: g.week.n, title: g.week.title }, practice: p ? publicPractice(p) : null, submissions: subs, progress: state };
    }

    /** One AI review, counted against the account's daily limit (429 when it is used up), given back if it fails. */
    private async graded<T>(userId: string, run: () => Promise<T>): Promise<T> {
        const id = await this.limits.take('grade', userId);
        try {
            return await run();
        } catch (err) {
            await this.limits.release(id);
            throw err;
        }
    }

    private async save(userId: string, weekId: string, kind: string, item: string, answer: string, score: number, passed: boolean, feedback: unknown, usd: number) {
        await this.db.query(
            `INSERT INTO course_submissions (coach_user_id, week_id, kind, item, answer, score, passed, feedback, cost_usd) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [userId, weekId, kind, item, answer.slice(0, 20000), score, passed, JSON.stringify(feedback), usd],
        );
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
            const { review, usd } = await this.graded(userId, () => gradeShort(d, answer));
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

    /**
     * A spoken answer to the lab or the real-world task as text the learner edits before submitting (Dictate, billed to
     * 'extras'). Up to two clips of at most 30 seconds each (the browser splits a minute's recording). Three per account
     * per day (UsageLimits 'dictate'), given back if Dictate fails. The audio is not kept.
     */
    async dictate(userId: string, slug: string, weekN: number, kind: 'lab' | 'residency', clips: { buffer: Buffer; mimetype: string }[], lang?: string) {
        const g = await this.gate(userId, slug, weekN);
        if (!g.ok) return g;
        const p: Practice | null = g.week.practice;
        if (!p) return { ok: false as const, status: 404 as const, message: 'This week has no practice yet.' };
        const task = kind === 'lab' ? p.lab : p.residency;
        const context = `A learner's spoken answer to the ${kind === 'lab' ? 'lab' : 'real-world task'} "${task.title}" in week ${weekN} of the course "${g.course.title}".`;
        const used = await this.limits.take('dictate', userId);
        try {
            const parts = [];
            for (const c of clips) parts.push(await dictateClip(c.buffer, { mimeType: c.mimetype, language: lang, context, feature: 'extras' }));
            const text = parts.map((x) => x.text).filter(Boolean).join(' ').trim();
            log.info('practice answer dictated', {
                week: weekN,
                kind,
                clips: parts.length,
                seconds: Math.round(parts.reduce((n, x) => n + x.seconds, 0)),
                degraded: parts.some((x) => x.degraded),
            });
            return { ok: true as const, text, language: parts.find((x) => x.language)?.language ?? null };
        } catch (err) {
            await this.limits.release(used);
            throw err;
        }
    }

    async submitTask(userId: string, slug: string, weekN: number, kind: 'lab' | 'residency', answer: string) {
        const g = await this.gate(userId, slug, weekN);
        if (!g.ok) return g;
        const p: Practice | null = g.week.practice;
        if (!p) return { ok: false as const, status: 404 as const, message: 'This week has no practice yet.' };
        const { review, usd } = await this.graded(userId, () => gradeTask(kind, kind === 'lab' ? p.lab : p.residency, answer));
        await this.save(userId, g.week.id, kind, kind, answer, review.score, review.passed, review, usd);
        if (review.passed) await this.mark(userId, g.course.id, weekN, `w${weekN}:${kind}`, review.score);
        return { ok: true as const, review, progress: await this.after(userId, g.course, weekN) };
    }

    /* ── "Your turn" answers ─────────────────────────────────────────── */

    /**
     * One answer to a lesson's check: typed (anyone who can open the lesson), spoken (an account, when accounts exist)
     * or skipped (recorded, no AI). Two answers per check in 15 minutes (the attempt is counted from the rows). The
     * turn: Saaras (codemix, the check's terms as keyterms) for a spoken answer, one Sarvam Prism call that scores every
     * key point and the intent, the outcome in code (checkOutcome), a short reply in the learner's tutor style
     * (sarvam-105b-conversations) and its voice (Bulbul). On a provider other than Prism the answer is not scored and
     * the outcome is lenient. 40 answers a day per learner (UsageLimits 'check'), given back when the turn fails.
     * Neither the transcript nor the audio is stored.
     */
    async answerCheck(viewer: { id: string; account: boolean }, lessonId: string, checkId: string, input: CheckInput): Promise<CheckResult | CheckRefusal> {
        const t0 = Date.now();
        const [l] = await this.db.query(
            `SELECT l.id, l.n, l.status, l.title, l.tutor, w.n AS week FROM course_lessons l JOIN course_weeks w ON w.id = l.week_id JOIN courses c ON c.id = l.course_id
             WHERE l.id = $1 AND l.status = 'ready' AND c.status <> 'hidden'`,
            [lessonId],
        );
        if (!l) return refuse(404, 'lesson', 'No such lesson.');
        const pro = viewer.account && this.access.needsPro(l.week) ? await this.access.isPro(viewer.id) : false;
        const locked = this.access.lessonLock(l, { account: viewer.account, pro });
        if (locked === 'signin' || locked === 'pro') return refuse(this.access.lockStatus(locked), locked, this.access.lockMessage(locked));
        if (locked) return refuse(404, 'lesson', 'No such lesson.');
        const check: ExplainCheck | undefined = (Array.isArray(l.tutor?.explainChecks) ? l.tutor.explainChecks : []).find((c: any) => c?.id === checkId);
        if (!check) return refuse(404, 'lesson', 'This lesson has no such question.');
        const voiced = viewer.account || !this.access.accounts;
        if (input.audio && !voiced) return refuse(401, 'signin', 'Sign in to answer out loud. You can type your answer.');
        const text = (input.text ?? '').trim().slice(0, CHECK_TEXT_MAX);
        if (!input.skip && !input.audio && !text) return refuse(400, 'empty', 'Say or type your answer first.');
        if (input.audio && input.audio.buffer.length > CHECK_AUDIO_MAX) return refuse(413, 'too_long', 'That answer is too long. Keep it under thirty seconds.');
        const mode = input.skip ? 'skip' : input.audio ? 'voice' : 'text';
        // The attempt is claimed (counted and its row written) under a lock, so two answers sent together cannot both be attempt 1.
        const claim = await this.claimAttempt(viewer.id, { lessonId: l.id, checkId: check.id, outcome: input.skip ? 'skipped' : PENDING, mode, style: input.style, lang: input.lang, ms: Date.now() - t0 });
        if (!claim) return refuse(409, 'done', 'You have answered this question. The lesson goes on.');
        const { attempt, rowId } = claim;
        const unscored = check.points.map((p) => ({ id: p.id, covered: null, p: null }));
        if (input.skip) {
            log.info('check turn', { outcome: 'skipped', mode: 'skip', lang: input.lang, style: input.style, provider: null, ms: Date.now() - t0, attempt });
            return { ok: true, data: { transcript: '', points: unscored, outcome: 'skipped', scored: false, reply: { text: '', audio: null }, done: true, attempt } };
        }
        // Over the day's budget: refused before anything is counted.
        const room = await ledger.ensure('coach').then(
            () => null,
            (e) => e,
        );
        if (room) await this.dropAttempt(rowId);
        if (room instanceof PersonCapError) return refuse(429, 'person_cap', room.message);
        if (room instanceof BudgetError) return refuse(503, 'budget', 'Questions are paused for today. The lesson goes on.');
        if (room) throw room;
        let used: string;
        try {
            used = await this.limits.take('check', viewer.id);
        } catch (err) {
            await this.dropAttempt(rowId);
            if (err instanceof LimitError) return refuse(429, 'limit', err.message);
            throw err;
        }
        const signal = AbortSignal.timeout(CHECK_TURN_MS);
        try {
            const turn = await this.checkTurn(check, l.title, text, input, { account: viewer.account, voiced, attempt }, signal);
            if ('ok' in turn) {
                await this.limits.release(used);
                await this.dropAttempt(rowId);
                return turn;
            }
            const provider = primaryProvider(process.env, 'coach').slice(0, 12);
            const ms = Date.now() - t0;
            await this.finishAttempt(rowId, { outcome: turn.outcome, points: turn.points, lang: turn.lang, provider, ms });
            log.info('check turn', { outcome: turn.outcome, mode, lang: turn.lang, style: input.style, provider, ms, attempt, scored: turn.scored, replied: turn.replied });
            return {
                ok: true,
                data: {
                    transcript: turn.transcript,
                    points: turn.points,
                    outcome: turn.outcome,
                    scored: turn.scored,
                    reply: turn.reply,
                    done: turn.outcome !== 'retry',
                    attempt,
                },
            };
        } catch (err: any) {
            await this.limits.release(used);
            await this.dropAttempt(rowId).catch(() => undefined);
            if (err instanceof PersonCapError) return refuse(429, 'person_cap', err.message);
            if (err instanceof BudgetError) return refuse(503, 'budget', 'Questions are paused for today. The lesson goes on.');
            log.warn('check turn failed', { mode, attempt, ms: Date.now() - t0, aborted: signal.aborted, error: String(err?.message ?? err?.name ?? err).slice(0, 160) });
            return refuse(503, 'provider', 'The tutor could not take that answer right now. The lesson goes on.');
        }
    }

    /** Hearing, scoring, the outcome, the reply and its voice for one answer (no rows written here). */
    private async checkTurn(
        check: ExplainCheck,
        lessonTitle: string,
        typed: string,
        input: CheckInput,
        who: { account: boolean; voiced: boolean; attempt: 1 | 2 },
        signal: AbortSignal,
    ) {
        let lang = input.lang;
        let answer = typed;
        if (input.audio) {
            const heard = await transcribe(input.audio.buffer, {
                mimeType: input.audio.mimetype,
                language: lang === 'auto' ? undefined : lang,
                feature: 'coach',
                signal,
                seconds: audioSeconds(input.audio.buffer),
                mode: 'codemix',
                keyterms: check.terms,
            });
            answer = heard.text.trim().slice(0, CHECK_TEXT_MAX);
            if (lang === 'auto' && heard.language && isLanguage(heard.language)) lang = heard.language;
            if (!answer) return refuse(400, 'empty', 'I could not hear an answer. Try again, or type it.');
        } else if (lang === 'auto') lang = typedLanguage(answer);
        const language = isLanguage(lang) ? lang : 'en-IN';
        const script = scriptFor(language, input.script);

        // "Skip" or "I don't know" in the learner's words: no scoring needed.
        const said = skipWords(answer);
        let intent: CheckIntent = said ?? 'answer';
        let scored = false;
        let misconception = false;
        let points: CheckPoint[] = check.points.map((p) => ({ id: p.id, covered: null, p: null }));
        if (!said) {
            const questions: Record<string, PrismQuestion> = {};
            for (const p of check.points) questions[`kp_${p.id}`] = { type: 'noul', ...prompts.check.point(p.text) };
            if (check.misconceptions.length) questions.misconception = { type: 'noul', ...prompts.check.misconception(check.misconceptions) };
            questions.intent = { type: 'choice', ...prompts.check.intent };
            const state = { question: check.question, ideal: check.ideal, answer: `<answer>${dataText(answer)}</answer>` };
            const d = await decide(state, questions, 'coach', signal).catch((err) => {
                if (err instanceof BudgetError) throw err;
                log.warn('check scoring failed', { error: String(err?.message ?? err).slice(0, 160) });
                return null;
            });
            if (d) {
                scored = d.model.startsWith('sarvam-prism');
                const read = readDecision(check, d.answers);
                intent = read.intent;
                misconception = scored && read.misconception;
                if (scored) points = read.points;
            }
        }
        const outcome = checkOutcome({ attempt: who.attempt, intent, scored, points: check.points.map((p, i) => ({ must: p.must, covered: points[i].covered })) }) as Exclude<CheckOutcome, 'skipped'>;
        const covered = check.points.filter((p, i) => points[i].covered === true).map((p) => p.text);
        const missed = scored ? check.points.filter((p, i) => points[i].covered !== true).map((p) => p.text) : [];

        // The reply: written by the model in the learner's style; a fixed line when the model fails or time runs out.
        const replyIn: CheckReplyInput = {
            style: input.style,
            outcome,
            language: languageOf(language).name,
            script,
            lessonTitle,
            question: check.question,
            ideal: check.ideal,
            hint: check.hint,
            answer,
            covered,
            missed,
            misconception,
            // A "skip" or "I don't know" is judged by its words, so the reply may give the hint or the answer.
            scored: scored || Boolean(said),
            tease: who.account && scored && outcome === 'covered' && input.style !== 'teacher',
            attempt: who.attempt,
        };
        let reply: { say: string; show: string } | null = null;
        try {
            reply = await checkReply(replyIn, signal);
        } catch (err: any) {
            if (err instanceof BudgetError) throw err;
            log.warn('check reply failed', { error: String(err?.message ?? err).slice(0, 160) });
        }
        const replied = Boolean(reply);
        reply ??= fixedReply(outcome, check, replyIn.scored);
        let audio: string | null = null;
        if (who.voiced && reply.say && !signal.aborted) {
            try {
                const { mp3 } = await speak(reply.say, language, 'voice', signal);
                audio = `data:audio/mpeg;base64,${mp3.toString('base64')}`;
            } catch (err: any) {
                log.warn('check reply voice failed', { error: String(err?.message ?? err?.name ?? err).slice(0, 160) });
            }
        }
        return { transcript: answer, points, outcome, scored, lang: language, reply: { text: reply.show, audio }, replied };
    }

    /**
     * Counts this learner's answers to the check in the last 15 minutes and writes the new row, in one transaction
     * under an advisory lock on (learner, lesson, check). Null when both answers are used. A pending row counts as an
     * attempt; it is completed by finishAttempt or removed by dropAttempt.
     */
    private async claimAttempt(
        learnerId: string,
        r: { lessonId: string; checkId: string; outcome: string; mode: string; style: string; lang: string; ms: number },
    ): Promise<{ attempt: 1 | 2; rowId: string } | null> {
        return this.db.transaction(async (m) => {
            await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`check:${learnerId}:${r.lessonId}:${r.checkId}`]);
            const [{ n }] = await m.query(
                `SELECT count(*)::int AS n FROM explain_check_attempts WHERE learner_id = $1 AND lesson_id = $2 AND check_id = $3 AND created_at > now() - interval '15 minutes'`,
                [learnerId, r.lessonId, r.checkId],
            );
            const attempt = attemptOf(n);
            if (!attempt) return null;
            const [row] = await m.query(
                `INSERT INTO explain_check_attempts (learner_id, lesson_id, check_id, attempt, outcome, mode, points, style, lang, provider, ms) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
                [learnerId, r.lessonId, r.checkId, attempt, r.outcome, r.mode, null, r.style, r.lang.slice(0, 8), null, r.ms],
            );
            return { attempt, rowId: row?.id };
        });
    }

    private async finishAttempt(rowId: string, r: { outcome: string; points: CheckPoint[] | null; lang: string; provider: string | null; ms: number }) {
        await this.db.query(`UPDATE explain_check_attempts SET outcome = $2, points = $3, lang = $4, provider = $5, ms = $6 WHERE id = $1`, [
            rowId,
            r.outcome,
            r.points ? JSON.stringify(r.points) : null,
            r.lang.slice(0, 8),
            r.provider,
            r.ms,
        ]);
    }

    /** Removes a claimed row when the turn was refused or failed (it is not counted as an attempt). */
    private async dropAttempt(rowId: string) {
        await this.db.query(`DELETE FROM explain_check_attempts WHERE id = $1 AND outcome = '${PENDING}'`, [rowId]);
    }

    /* ── The weekly ring ─────────────────────────────────────────────── */

    /**
     * Distinct activities per IST day since `from`, and the last active day before `before`. An activity is a lesson
     * finished, a check answered (once per check a day, retries included) or a practice item submitted (once per item a
     * day; the progress row a passed lab, task or drill set also writes is the same activity, so only lesson rows of
     * course_progress are read).
     */
    private async activity(learnerId: string, from: string, before: string): Promise<{ days: Record<string, number>; lastBefore: string | null }> {
        const sql = `
            SELECT (done_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date AS d, item::text AS k FROM course_progress WHERE coach_user_id = $1 AND item LIKE 'lesson:%'
            UNION ALL SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date, 'check:' || lesson_id || ':' || check_id FROM explain_check_attempts WHERE learner_id = $1 AND outcome NOT IN ('skipped', '${PENDING}')
            UNION ALL SELECT (created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Kolkata')::date, 'practice:' || week_id || ':' || kind || ':' || item FROM course_submissions WHERE coach_user_id = $1`;
        const rows = await this.db.query(`SELECT d::text AS d, k FROM (${sql}) a WHERE d >= $2::date GROUP BY d, k`, [learnerId, from]);
        const [last] = await this.db.query(`SELECT max(d)::text AS d FROM (${sql}) a WHERE d < $2::date`, [learnerId, before]);
        return { days: countActivities(rows), lastBefore: last?.d ?? null };
    }

    /** This IST week (Monday to Sunday) for one learner: which days count, repairs, the goal and "welcome back". */
    async week(learnerId: string | null, now = Date.now()): Promise<WeekView> {
        const today = istDay(now);
        const start = weekStartOf(today);
        if (!learnerId) return weekView({ today, activity: {}, repairs: [], goalDays: DEFAULT_GOAL_DAYS, lastBefore: null, startedOn: null });
        const [{ days, lastBefore }, [wk], [goal], [me]] = await Promise.all([
            this.activity(learnerId, start, today),
            this.db.query(`SELECT repairs::text[] AS repairs FROM learner_weeks WHERE learner_id = $1 AND week_start = $2::date`, [learnerId, start]),
            this.db.query(`SELECT profile->>'minutesPerDay' AS minutes FROM course_goals WHERE learner_id = $1 ORDER BY updated_at DESC LIMIT 1`, [learnerId]),
            this.db.query(`SELECT to_char((created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS d FROM learners WHERE id = $1`, [learnerId]),
        ]);
        return weekView({ today, activity: days, repairs: wk?.repairs ?? [], goalDays: goalDaysOf(goal?.minutes), lastBefore, startedOn: me?.d ?? today });
    }

    /** Repairs a missed day of this week (repairRefusal has the rules). Answers the new week, or why not. */
    async repairDay(learnerId: string, date: string, now = Date.now()): Promise<{ ok: true; week: WeekView } | CheckRefusal> {
        const view = await this.week(learnerId, now);
        const why = repairRefusal(view, date);
        if (why === 'date') return refuse(400, 'date', 'Only a missed day of this week can be repaired.');
        if (why === 'no_repairs') return refuse(409, 'no_repairs', 'You have used this week\u2019s two repairs.');
        if (why === 'not_yet') return refuse(409, 'not_yet', 'Do two things today (a lesson, a question or practice), then repair a day.');
        const rows = await this.db.query(
            `INSERT INTO learner_weeks (learner_id, week_start, repairs) VALUES ($1, $2::date, ARRAY[$3::date])
             ON CONFLICT (learner_id, week_start) DO UPDATE SET repairs = array_append(learner_weeks.repairs, $3::date)
             WHERE NOT ($3::date = ANY(learner_weeks.repairs)) AND cardinality(learner_weeks.repairs) < ${WEEK_REPAIRS}
             RETURNING 1`,
            [learnerId, view.weekStart, date],
        );
        if (!rows.length) return refuse(409, 'no_repairs', 'You have used this week\u2019s two repairs.');
        log.info('week day repaired', { date });
        return { ok: true, week: await this.week(learnerId, now) };
    }
}

/* ── "Your turn": pure parts of the turn ────────────────────────────── */

export const CHECK_STYLES = ['teacher', 'didi', 'dost'] as const;
export type CheckStyle = (typeof CHECK_STYLES)[number];
export type CheckOutcome = 'covered' | 'retry' | 'reveal' | 'redirect' | 'skipped';
export type CheckIntent = 'answer' | 'dont_know' | 'skip' | 'off_topic';
export type CheckPoint = { id: string; covered: boolean | null; p: number | null };
export type CheckInput = {
    text?: string;
    skip?: boolean;
    /** One of our languages, or 'auto' (detected from the speech, or from the typed script). */
    lang: string;
    script?: Script;
    style: CheckStyle;
    audio?: { buffer: Buffer; mimetype: string };
};
export type CheckRefusal = { ok: false; status: number; code: string; message: string };
export type CheckResult = {
    ok: true;
    data: {
        transcript: string;
        points: CheckPoint[];
        outcome: CheckOutcome;
        scored: boolean;
        reply: { text: string; audio: string | null };
        done: boolean;
        attempt: 1 | 2;
    };
};
/** What the reply writer gets (prompts.check.reply). The outcome is decided in code before. */
export type CheckReplyInput = {
    style: CheckStyle;
    outcome: Exclude<CheckOutcome, 'skipped'>;
    /** English name of the learner's language ("Hindi"). */
    language: string;
    script: Script;
    lessonTitle: string;
    question: string;
    ideal: string;
    hint: string;
    /** The learner's answer, cut to size; data. */
    answer: string;
    /** Key point texts the answer covered, and the ones it missed (empty when not scored). */
    covered: string[];
    missed: string[];
    misconception: boolean;
    /** False when the answer could not be judged: the reply never says it is wrong. */
    scored: boolean;
    /** A light tease about the content is allowed (signed in, covered, not the teacher style). */
    tease: boolean;
    attempt: number;
};

export const CHECK_TEXT_MAX = 1200;
export const CHECK_AUDIO_MAX = 1024 * 1024;
export const CHECK_TURN_MS = 20_000;
/** The outcome of a claimed answer row while its turn runs (not an attempt's result; never counted as activity). */
const PENDING = 'pending';
/** A key point counts as covered at this Prism probability. */
export const POINT_COVERED = 0.6;
const REPLY_WORDS = 45;

const refuse = (status: number, code: string, message: string): CheckRefusal => ({ ok: false, status, code, message });

/** The attempt an answer is, from this learner's answers to the check in the last 15 minutes; null when both are used. */
export const attemptOf = (recent: number): 1 | 2 | null => (recent <= 0 ? 1 : recent === 1 ? 2 : null);

const DONT_KNOW_LATIN =
    /\b(i\s*(don'?t|do\s*not|dont)\s*know|idk|no\s*idea|not\s*sure|dunno|don'?t\s*remember|(mujhe\s*)?(pata|pta|maloom|malum)\s*(nahi|nahin|nai|nhi)|(nahi|nahin|nai|nhi)\s*(pata|pta|maloom|malum)|mahit\s*(nahi|naahi)|theriyadhu|theriyathu|teriyadu|teliyadu|teliyaledu|gottilla|gothilla|ariyilla|jani\s*na|khabar\s*nathi)\b/;
const DONT_KNOW_NATIVE = /(पता\s*नहीं|नहीं\s*पता|मालूम\s*नहीं|माहित\s*नाही|ठाऊक\s*नाही|தெரியாது|తెలియదు|ಗೊತ್ತಿಲ್ಲ|അറിയില്ല|জানি\s*না|ખબર\s*નથી|ਪਤਾ\s*ਨਹੀਂ|ଜାଣିନି|ଜାଣେ\s*ନାହିଁ)/;
const SKIP_LATIN = /^(skip|skip (it|this|karo|kar do)|pass|next|move on|later|aage|aage (badho|chalo)|chhodo|chodo|baad mein)$/;
const SKIP_NATIVE = /^(स्किप|छोड़ो|आगे बढ़ो|आगे चलो|बाद में)/;

/**
 * "Skip" or "I don't know" in the learner's own words (English, romanised or native script), in a short answer of at
 * most eight words; null for anything else. These win before any scoring.
 */
export function skipWords(answer: string): 'skip' | 'dont_know' | null {
    const t = answer
        .toLowerCase()
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[^\p{L}\p{M}\s']/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!t) return 'dont_know';
    if (t.split(' ').length > 8) return null;
    if (SKIP_LATIN.test(t) || SKIP_NATIVE.test(t)) return 'skip';
    if (DONT_KNOW_LATIN.test(t) || DONT_KNOW_NATIVE.test(t)) return 'dont_know';
    return null;
}

/** True when the answer covered the idea: every "must" point, and at least half of all points. */
export function answerCovers(points: { must: boolean; covered: boolean | null }[]): boolean {
    const got = points.filter((p) => p.covered === true).length;
    return points.filter((p) => p.must).every((p) => p.covered === true) && got >= Math.ceil(points.length / 2);
}

/**
 * The outcome of one answer, decided in code (the reply model never decides it):
 *   - "skip" or "I don't know": a retry with the hint first, then the answer (reveal);
 *   - not scored (the fallback route, or Prism failed): covered, never a retry for its content;
 *   - about something else: redirect to Hey Coach;
 *   - covered (answerCovers), else retry first, then reveal.
 */
export function checkOutcome(o: { attempt: number; intent: CheckIntent; scored: boolean; points: { must: boolean; covered: boolean | null }[] }): CheckOutcome {
    if (o.intent === 'dont_know' || o.intent === 'skip') return o.attempt >= 2 ? 'reveal' : 'retry';
    if (!o.scored) return 'covered';
    if (o.intent === 'off_topic') return 'redirect';
    if (answerCovers(o.points)) return 'covered';
    return o.attempt >= 2 ? 'reveal' : 'retry';
}

/** Prism's answers as key points (covered at POINT_COVERED), the intent (its top choice at 0.5 or more) and a misconception. */
export function readDecision(check: Pick<ExplainCheck, 'points'>, answers: Record<string, PrismAnswer>): { points: CheckPoint[]; intent: CheckIntent; misconception: boolean } {
    const noul = (k: string) => {
        const a = answers[k];
        return a && a.type === 'noul' && Number.isFinite(a.noul) ? a.noul : null;
    };
    const points = check.points.map((p) => {
        const v = noul(`kp_${p.id}`);
        return { id: p.id, covered: v === null ? null : v >= POINT_COVERED, p: v === null ? null : Math.round(v * 100) / 100 };
    });
    const i = answers.intent;
    const intents: CheckIntent[] = ['answer', 'dont_know', 'skip', 'off_topic'];
    let intent: CheckIntent = 'answer';
    if (i && i.type === 'choice' && intents.includes(i.choice as CheckIntent) && Number(i.probabilities?.[i.choice] ?? i.confidence ?? 0) >= 0.5) intent = i.choice as CheckIntent;
    return { points, intent, misconception: (noul('misconception') ?? 0) >= POINT_COVERED };
}

const SCRIPTS: [RegExp, string][] = [
    [/[\u0900-\u097F]/, 'hi-IN'],
    [/[\u0980-\u09FF]/, 'bn-IN'],
    [/[\u0A00-\u0A7F]/, 'pa-IN'],
    [/[\u0A80-\u0AFF]/, 'gu-IN'],
    [/[\u0B00-\u0B7F]/, 'od-IN'],
    [/[\u0B80-\u0BFF]/, 'ta-IN'],
    [/[\u0C00-\u0C7F]/, 'te-IN'],
    [/[\u0C80-\u0CFF]/, 'kn-IN'],
    [/[\u0D00-\u0D7F]/, 'ml-IN'],
];
/** The language of a typed answer when the learner chose none: by its script (Devanagari is Hindi), else English. */
export const typedLanguage = (text: string) => SCRIPTS.find(([re]) => re.test(text))?.[1] ?? 'en-IN';

/** At most `max` words, cut at a sentence end in the second half when there is one. */
export function clipWords(text: string, max = REPLY_WORDS): string {
    const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    if (words.length <= max) return words.join(' ');
    const cut = words.slice(0, max).join(' ');
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '), cut.lastIndexOf('। '));
    return end > cut.length / 2 ? cut.slice(0, end + 1) : `${cut.replace(/[,;:]$/, '')}.`;
}

const SPOKEN_JUNK = /[*_#`|<>{}[\]\\~^]/g;
/** The reply model's answer: {"say", "show"} JSON, or plain text used for both. */
export function parseReply(raw: string): { say: string; show: string } | null {
    const text = raw.trim();
    if (!text) return null;
    let say = '';
    let show = '';
    const m = text.match(/\{[\s\S]*\}/);
    if (m) {
        try {
            const j = JSON.parse(m[0]);
            say = typeof j?.say === 'string' ? j.say : '';
            show = typeof j?.show === 'string' ? j.show : '';
        } catch {
            /* plain text below */
        }
    }
    if (!say && !show) say = show = text.replace(/^["']|["']$/g, '');
    say ||= show;
    show ||= say;
    const tidy = (s: string) => clipWords(s.replace(SPOKEN_JUNK, ' ').replace(/\s+/g, ' ').trim());
    return { say: tidy(say), show: tidy(show) };
}

/**
 * The reply when the model fails or time runs out: plain English from the check itself. An answer that was not
 * scored is never praised: it gets a neutral thanks and the model answer.
 */
export function fixedReply(outcome: Exclude<CheckOutcome, 'skipped'>, check: Pick<ExplainCheck, 'hint' | 'ideal'>, scored: boolean): { say: string; show: string } {
    const text = !scored && outcome === 'covered'
        ? `Thanks. In short: ${check.ideal} Let us carry on.`
        : outcome === 'retry'
            ? `${check.hint} Try once more.`
            : outcome === 'reveal'
              ? `Thanks for trying. ${check.ideal} Let us carry on.`
              : outcome === 'redirect'
                ? 'That is a good one for Hey Coach after this section. Let us carry on.'
                : 'Well explained. Let us carry on.';
    const t = clipWords(text, 70);
    return { say: t, show: t };
}

/**
 * The tutor's reply: sarvam-105b-conversations (CHECK_MODEL), no reasoning, one attempt. A 4xx from that model (it
 * may not be available on the account) is asked again once on the default chat model at low effort. Throws when no
 * reply could be written (the caller then uses fixedReply).
 */
export async function checkReply(o: CheckReplyInput, signal: AbortSignal): Promise<{ say: string; show: string }> {
    const p = prompts.check.reply(o);
    const base = { feature: 'coach' as const, tier: 'fast' as const, system: p.system, user: p.user, maxTokens: 400, attemptMs: 8000, attempts: 1, signal };
    // A fallback provider ignores the model name; its thinking models need a low effort and room to answer.
    const fallback = primaryProvider(process.env, 'coach') !== 'sarvam' ? { effort: 'low' as const, maxTokens: 1500 } : {};
    let r;
    try {
        r = await llmGenerate({ ...base, ...fallback, model: process.env.CHECK_MODEL || 'sarvam-105b-conversations' });
    } catch (err) {
        const status = err instanceof SarvamError ? (err.status ?? 0) : 0;
        if (!(status >= 400 && status < 500 && status !== 429)) throw err;
        r = await llmGenerate({ ...base, model: CHAT_MODEL(), effort: 'low', maxTokens: 1500 });
    }
    const reply = parseReply(r.text);
    if (!reply) throw new SarvamError('check reply was empty');
    return reply;
}

/* ── The weekly ring: pure parts ────────────────────────────────────── */

/** 'before': a past day before the learner's first visit (or every past day with no learner); never counted as missed. */
export type WeekDay = { date: string; state: 'done' | 'missed' | 'repaired' | 'today' | 'future' | 'before'; repairable: boolean };
export type WeekView = {
    weekStart: string;
    today: string;
    days: WeekDay[];
    goalDays: number;
    doneDays: number;
    repairsLeft: number;
    todayActivities: number;
    welcomeBack: boolean;
};
export const WEEK_REPAIRS = 2;
/** Distinct activities per day from (day, activity key) rows: the same key twice on one day counts once. */
export function countActivities(rows: { d: string; k: string }[]): Record<string, number> {
    const seen: Record<string, Set<string>> = {};
    for (const r of rows) (seen[r.d] ??= new Set()).add(r.k);
    return Object.fromEntries(Object.entries(seen).map(([d, keys]) => [d, keys.size]));
}
/** Activities today before a missed day may be repaired. */
export const REPAIR_ACTIVITIES = 2;
export const DEFAULT_GOAL_DAYS = 5;

const DAY_MS = 86_400_000;
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
/** The Monday of a date's week. */
export function weekStartOf(date: string): string {
    const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
    return addDays(date, -((wd + 6) % 7));
}
/** The ring's target: 5 days for 15 minutes a day or more, 4 for less, 5 without a goal. */
export function goalDaysOf(minutes: unknown): number {
    const m = Number(minutes);
    if (minutes === null || minutes === undefined || minutes === '' || !Number.isFinite(m)) return DEFAULT_GOAL_DAYS;
    return m >= 15 ? 5 : 4;
}

/**
 * The week from activity counts per IST date: a day with activity is done, a repaired day repaired, a past day with
 * neither missed, today without activity "today", later days future. A missed day is repairable when today has at
 * least two activities and a repair is left. "Welcome back" when the last active day before today is two or more days
 * ago.
 */
export function weekView(o: { today: string; activity: Record<string, number>; repairs: string[]; goalDays: number; lastBefore: string | null; startedOn?: string | null }): WeekView {
    const weekStart = weekStartOf(o.today);
    const todayActivities = o.activity[o.today] ?? 0;
    const repairs = o.repairs.filter((d) => d >= weekStart && d < o.today);
    const repairsLeft = Math.max(0, WEEK_REPAIRS - o.repairs.length);
    const canRepair = todayActivities >= REPAIR_ACTIVITIES && repairsLeft > 0;
    const days: WeekDay[] = Array.from({ length: 7 }, (_, i) => {
        const date = addDays(weekStart, i);
        const state: WeekDay['state'] =
            (o.activity[date] ?? 0) > 0 ? 'done' : repairs.includes(date) ? 'repaired' : date === o.today ? 'today' : date > o.today ? 'future' : o.startedOn === null || (o.startedOn && date < o.startedOn) ? 'before' : 'missed';
        return { date, state, repairable: state === 'missed' && canRepair };
    });
    return {
        weekStart,
        today: o.today,
        days,
        goalDays: o.goalDays,
        doneDays: days.filter((d) => d.state === 'done' || d.state === 'repaired').length,
        repairsLeft,
        todayActivities,
        welcomeBack: o.lastBefore !== null && daysBetween(o.lastBefore, o.today) >= 2,
    };
}

/** Why a day may not be repaired now, or null: it must be a missed day of this week, with a repair left and two activities today. */
export function repairRefusal(view: WeekView, date: string): 'date' | 'no_repairs' | 'not_yet' | null {
    const day = view.days.find((d) => d.date === date);
    if (!day || day.state !== 'missed') return 'date';
    if (view.repairsLeft <= 0) return 'no_repairs';
    if (view.todayActivities < REPAIR_ACTIVITIES) return 'not_yet';
    return null;
}
