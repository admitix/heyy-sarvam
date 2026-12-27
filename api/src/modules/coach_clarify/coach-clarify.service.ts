import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ACCESS_POLICY, type AccessPolicy } from '../access/access-policy';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'crypto';
import { createContextLogger } from 'src/logger/winston.logger';
import { DataSource } from 'typeorm';
import { AudioStore } from './audio-store';
import { alignWords, estimateTimes, mp3DurationMs } from './board/align';
import {
    BoardError,
    Clarification,
    DraftClarification,
    GUARD_SCHEMA,
    GuardResult,
    MATCH_SCHEMA,
    MatchResult,
    REVIEW_SCHEMA,
    ReviewResult,
    TEACHER_SCHEMA,
    UNCLEAR_MESSAGE,
    sanitise,
    scriptOf,
} from './board/board';
import { ClarifyConfig, readClarifyConfig } from './clarify.config';
import { isLanguage, languageOf, topOf, translate } from '../../services/sarvam/sarvam';
import { isScript, scriptFor, type Script } from '../../services/ai/router';
import { BudgetError, PersonCapError, ledger } from '../../services/sarvam/budget';
import { LimitError, UsageLimits } from '../access/usage-limits';
import { ClarifyUsageService } from './clarify-usage.service';
import { LessonChapter, LessonContext, chapterOf, chapterText, fullText, outline } from './context/lesson-context';
import { prompts } from '../../prompts';
import * as speech from './providers/sarvam';
import { ProviderError, SarvamClarify } from './providers/sarvam';
import { CallCost, estimateUsd } from './pricing';
import { COURSE_KEY, courseLessonContext } from '../courses/course-lesson-context';

const log = createContextLogger('CoachClarify');

export type ClarifyEvent =
    | { event: 'stage'; data: { stage: 'hearing' | 'checking' | 'searching' | 'writing' | 'reviewing' | 'voicing' } }
    | { event: 'transcript'; data: { text: string; language: string } }
    | { event: 'declined'; data: { code: string; message: string; audio: string | null; noteId?: string } }
    | { event: 'result'; data: { noteId: string; reused: boolean; clarification: ClarificationView } }
    | { event: 'error'; data: { code: string; message: string } };

export type ClarificationView = Clarification & {
    id: string;
    lessonKey: string;
    chapterId: string | null;
    question: string;
    status: string;
    createdAt: string;
};

export type Refusal = { refused: true; status: number; body: { statusCode: number; code: string; message: string } };
export type Prepared = {
    refused?: false;
    userId: string;
    day: string;
    lesson: LessonContext;
    chapterId: string | null;
    audio?: { buffer: Buffer; mimetype: string };
    text?: string;
    /** The learner's language, or 'auto' until Saaras detects it from the recording. */
    lang: string;
    /** The script the learner asked for; undefined: the language's default (router.ts defaultScript). */
    script?: Script;
};
export const isRefusal = (p: Prepared | Refusal): p is Refusal => (p as Refusal).refused === true;

const refuse = (status: number, code: string, message: string): Refusal => ({
    refused: true,
    status,
    body: { statusCode: status, code, message },
});

/** "Hey coach, what is ..." -> "what is ...": the recording can start on the tail of the wake word. */
const WAKE = /^\s*(?:(?:hey|hi|okay|ok|hay|a)[\s,]+)?(?:coach|couch|coat)\b[\s,.!?:-]*/i;
/** Removes the wake phrase from the start, even when it was said twice ("Hey Coach. Hey Coach, what is ..."). */
export const stripWake = (t: string) => t.replace(WAKE, '').replace(WAKE, '').replace(/\s+/g, ' ').trim();

const toVector = (v: number[]) => `[${v.map((x) => (Number.isFinite(x) ? x : 0)).join(',')}]`;

@Injectable()
export class CoachClarifyService {
    private fixedVoice = new Map<string, string>();

    constructor(
        @InjectDataSource() private readonly db: DataSource,
        private readonly usage: ClarifyUsageService,
        @Inject(ACCESS_POLICY) private readonly access: AccessPolicy,
        private readonly limits: UsageLimits,
    ) {}

    get cfg(): ClarifyConfig {
        return readClarifyConfig();
    }

    private readonly llm = new SarvamClarify();
    /** The LLM + embeddings client (Sarvam 105B + EmbeddingGemma 2). */
    private sarvam(_cfg = this.cfg): SarvamClarify {
        return this.llm;
    }
    private speechConfigured(_cfg = this.cfg) {
        return this.llm.configured;
    }

    private store(cfg = this.cfg) {
        return new AudioStore(cfg);
    }

    /** Lessons come from the generated courses in the database. */
    async lessonFor(key: string): Promise<LessonContext | null> {
        return COURSE_KEY.test(key) ? courseLessonContext(this.db, key) : null;
    }

    async status(userId: string) {
        const cfg = this.cfg;
        const used = await this.usage.today(userId);
        return {
            enabled: cfg.enabled && this.sarvam(cfg).configured && this.speechConfigured(cfg),
            lessons: [] as string[],
            // Course lessons ("c-..." keys) are looked up on demand.
            courses: process.env.COURSES_ENABLED === 'true',
            asksLeft: Math.max(0, cfg.dailyAsks - used.asks),
            newLeft: Math.max(0, cfg.dailyGenerations - used.generations),
        };
    }

    /** Every refusal that needs no model call, before the stream opens. */
    async prepare(
        userId: string,
        input: {
            lessonKey: string;
            chapterId?: string;
            text?: string;
            lang?: string;
            script?: string;
            audio?: { buffer: Buffer; mimetype: string };
        },
    ): Promise<Prepared | Refusal> {
        const cfg = this.cfg;
        if (!cfg.enabled) return refuse(HttpStatus.SERVICE_UNAVAILABLE, 'disabled', 'Hey Coach is not switched on.');
        if (!this.sarvam(cfg).configured || !this.speechConfigured(cfg))
            return refuse(
                HttpStatus.SERVICE_UNAVAILABLE,
                'provider_unavailable',
                'Hey Coach is not available right now.',
            );
        const lesson = await this.lessonFor(input.lessonKey);
        if (!lesson) return refuse(HttpStatus.BAD_REQUEST, 'lesson', 'Hey Coach is not available on this lesson yet.');
        // Same rule as the lesson page: from week 2, Pro. Checked before any usage is taken.
        const week = this.access.lessonKeyWeek(input.lessonKey);
        if (week && this.access.needsPro(week) && !(await this.access.isPro(userId)))
            return refuse(HttpStatus.PAYMENT_REQUIRED, 'pro', 'Hey Coach on this lesson comes with Pro.');
        const chapterId = chapterOf(lesson, input.chapterId)?.id ?? null;
        const text = (input.text ?? '').trim();
        if (!input.audio && !text) return refuse(HttpStatus.BAD_REQUEST, 'empty', 'Ask a question first.');
        if (text.length > cfg.maxQuestionChars)
            return refuse(HttpStatus.BAD_REQUEST, 'too_long', 'Ask a shorter question.');
        if (input.audio && input.audio.buffer.length > cfg.maxAudioBytes)
            return refuse(
                HttpStatus.PAYLOAD_TOO_LARGE,
                'too_long',
                'That recording is too long. Ask a shorter question.',
            );
        // Over the day's Sarvam budget for Hey Coach: refused before anything is counted. Saved notes still open.
        const room = await ledger.ensure('coach').then(
            () => null,
            (e) => e,
        );
        if (room instanceof PersonCapError) return refuse(HttpStatus.TOO_MANY_REQUESTS, 'person_cap', room.message);
        if (room && !(room instanceof BudgetError)) throw room;
        if (room) return refuse(HttpStatus.SERVICE_UNAVAILABLE, 'budget', 'Hey Coach is paused for today. Your saved notes are still here.');
        // A few asks an hour (account_usage), then the daily ask cap (coach_clarify_usage).
        try {
            await this.limits.take('coach_ask', userId);
        } catch (err) {
            if (err instanceof LimitError) return refuse(HttpStatus.TOO_MANY_REQUESTS, 'hourly_limit', err.message);
            throw err;
        }
        const day = await this.usage.reserveAsk(userId, cfg.dailyAsks);
        if (!day)
            return refuse(
                HttpStatus.TOO_MANY_REQUESTS,
                'daily_limit',
                'You have asked a lot today. Hey Coach is back tomorrow.',
            );
        const lang = input.lang && isLanguage(input.lang) ? input.lang : 'auto';
        const script = isScript(input.script) ? input.script : undefined;
        return { userId, day, lesson, chapterId, audio: input.audio, text: text || undefined, lang, script };
    }

    async *run(p: Prepared, signal: AbortSignal): AsyncGenerator<ClarifyEvent> {
        const cfg = this.cfg;
        const az = this.sarvam(cfg);
        const calls: CallCost[] = [];
        const tokens = () => sum(calls);
        const t0 = Date.now();
        const timings: Record<string, number> = {};
        const mark = (k: string) => (timings[k] = Date.now() - t0);
        let gotSomething = false;

        try {
            /* 1. What did they ask? */
            let heard = p.text ?? '';
            if (p.audio) {
                yield { event: 'stage', data: { stage: 'hearing' } };
                const stt = await speech.transcribeQuestion(p.audio.buffer, p.audio.mimetype, p.lang, signal);
                await this.usage.add(p.userId, p.day, { stt_seconds: stt.seconds });
                heard = stt.text;
                if (p.lang === 'auto' && stt.language && isLanguage(stt.language)) p.lang = stt.language;
                mark('stt');
            }
            const question = stripWake(heard).slice(0, cfg.maxQuestionChars);
            const lang = isLanguage(p.lang) ? p.lang : 'en-IN';
            const script = scriptFor(lang, p.script);
            // Stored answers are reused per language and script: native-script answers keep the language code.
            const voiceKey = lang === 'en-IN' || script === 'native' ? lang : `${lang}-latin`;
            yield { event: 'transcript', data: { text: question, language: lang } };
            if (question.split(/\s+/).filter(Boolean).length < 2) {
                await this.usage.refundAsk(p.userId, p.day);
                gotSomething = true;
                yield {
                    event: 'declined',
                    data: {
                        code: 'unclear',
                        message: UNCLEAR_MESSAGE,
                        audio: await this.voiceFixed(UNCLEAR_MESSAGE, lang),
                    },
                };
                return;
            }

            /* 2. Is it about this lesson? */
            yield { event: 'stage', data: { stage: 'checking' } };
            const chapter = chapterOf(p.lesson, p.chapterId);
            // The embedding (of what was said) runs alongside the guard: one round trip less when it is answerable.
            const embedding = az.embed(`${p.lesson.title}: ${question}`, signal);
            embedding.catch(() => undefined);
            const guard = await this.guard(az, cfg, p.lesson, chapter, question, calls, signal, lang);
            mark('guard');
            if (guard.decision !== 'answer' || !guard.question.trim()) {
                const unclear = guard.decision === 'unclear';
                const message = await this.inLanguage(unclear ? UNCLEAR_MESSAGE : this.declineMessage(p.lesson), lang, script);
                const noteId = await this.note(p, 'declined', question, null, false, { guard });
                if (unclear) await this.usage.refundAsk(p.userId, p.day);
                else await this.usage.add(p.userId, p.day, { declines: 1 });
                log.info('clarify declined', {
                    lesson: p.lesson.key,
                    category: guard.category,
                    ms: Date.now() - t0,
                });
                gotSomething = true;
                yield {
                    event: 'declined',
                    data: {
                        code: unclear ? 'unclear' : 'off_curriculum',
                        message,
                        audio: await this.voiceFixed(message, lang),
                        noteId,
                    },
                };
                return;
            }
            const asked = guard.question.trim();

            /* 3. Has someone already asked this? Embedding search, then the matcher decides. */
            yield { event: 'stage', data: { stage: 'searching' } };
            const emb = await embedding;
            calls.push({ role: 'embed', model: cfg.embedModel, input: emb.tokens, output: 0 });
            const vec = toVector(emb.vector);
            const reuse = await this.findReuse(az, cfg, p.lesson, asked, vec, calls, signal, mark, voiceKey);
            if (reuse) {
                const { hit, match } = reuse;
                await this.db.query(`UPDATE coach_clarifications SET hit_count = hit_count + 1 WHERE id = $1`, [
                    hit.id,
                ]);
                const noteId = await this.note(p, 'clarification', question, hit.id, true, {
                    asked,
                    match: { ...match, sim: Number(Number(hit.sim).toFixed(3)) },
                });
                await this.usage.add(p.userId, p.day, {
                    reuses: 1,
                    input_tokens: tokens().input,
                    output_tokens: tokens().output,
                });
                const row = await this.byId(hit.id);
                log.info('clarify reused', {
                    lesson: p.lesson.key,
                    score: match.score,
                    sim: hit.sim,
                    ms: Date.now() - t0,
                });
                gotSomething = true;
                yield { event: 'result', data: { noteId, reused: true, clarification: row! } };
                return;
            }

            /* 4. Write a new one: teacher, then reviewer (one retry with the reviewer's issues). */
            const allowed = await this.usage.reserveGeneration(
                p.userId,
                p.day,
                cfg.dailyGenerations,
                cfg.globalDailyGenerations,
            );
            if (!allowed) {
                const message = await this.inLanguage(
                    "You have used today's new explanations. Your saved notes are still here, and Hey Coach is back tomorrow.",
                    lang,
                    script,
                );
                gotSomething = true;
                yield {
                    event: 'declined',
                    data: { code: 'generation_limit', message, audio: await this.voiceFixed(message, lang) },
                };
                return;
            }
            const composed = yield* this.compose(az, cfg, p.lesson, chapter, asked, calls, signal, mark, lang);
            const { review, teacherModel } = composed;
            let { board } = composed;
            if (!board || !review || !review.safe) {
                const message = await this.inLanguage(this.declineMessage(p.lesson), lang, script);
                const noteId = await this.note(p, 'declined', question, null, false, { asked, review });
                await this.usage.add(p.userId, p.day, {
                    declines: 1,
                    input_tokens: tokens().input,
                    output_tokens: tokens().output,
                });
                gotSomething = true;
                yield {
                    event: 'declined',
                    data: { code: 'not_answerable', message, audio: await this.voiceFixed(message, lang), noteId },
                };
                return;
            }
            const status = passes(review, cfg.shareScore) ? 'published' : 'private';
            // The answer is written and reviewed in English; the learner reads and hears it in their language.
            if (lang !== 'en-IN') board = await this.inLanguageBoard(board, lang, script);

            /* 5. Voice every scene in the tutor's voice, with word timings for the board. */
            yield { event: 'stage', data: { stage: 'voicing' } };
            const { id, ttsChars, usd } = await this.voiceAndSave(cfg, {
                lang,
                voiceKey,
                lessonKey: p.lesson.key,
                chapterId: p.chapterId,
                asked,
                vec,
                board,
                review,
                status,
                teacherModel,
                createdBy: p.userId,
                calls,
                timings,
                signal,
                mark,
            });
            const noteId = await this.note(p, 'clarification', question, id, false, { asked });
            await this.usage.add(p.userId, p.day, {
                input_tokens: tokens().input,
                output_tokens: tokens().output,
                tts_chars: ttsChars,
            });
            log.info('clarify generated', {
                lesson: p.lesson.key,
                status,
                score: review.score,
                scenes: board.scenes.length,
                ...cacheLog(calls),
                usd: Number(usd.toFixed(4)),
                ...timings,
            });
            gotSomething = true;
            yield { event: 'result', data: { noteId, reused: false, clarification: (await this.byId(id))! } };
        } catch (err) {
            const aborted = signal.aborted;
            log.error('clarify failed', {
                error: err instanceof ProviderError ? err.message.slice(0, 200) : (err?.name ?? 'Error'),
                // fetch() network failures are TypeErrors whose cause carries the code (ECONNRESET, ETIMEDOUT, ...).
                cause:
                    err?.cause?.code ??
                    err?.cause?.message?.slice?.(0, 120) ??
                    (err instanceof ProviderError ? undefined : err?.message?.slice?.(0, 120)),
                aborted,
                ...timings,
            });
            if (!gotSomething) await this.usage.refundAsk(p.userId, p.day).catch(() => undefined);
            await this.usage
                .add(p.userId, p.day, { input_tokens: tokens().input, output_tokens: tokens().output })
                .catch(() => undefined);
            if (!aborted && err instanceof BudgetError)
                yield { event: 'error', data: { code: 'budget', message: 'Hey Coach is paused for today. Your saved notes are still here.' } };
            else if (!aborted)
                yield {
                    event: 'error',
                    data: { code: 'internal', message: 'Hey Coach could not answer that. Try again.' },
                };
        }
    }

    /* ── Pipeline steps, shared by live asks (run) and bulk pre-generation (pregenerate) ─────────────────────── */

    /**
     * Is the question about this lesson? Sarvam Prism decides answer / decline / unclear with a calibrated
     * probability. A confident decline or unclear is final; a confident answer to an English question is used as
     * asked. Otherwise (low confidence, Prism failed, or a question in another language that needs an English
     * rewrite) the Sarvam 105B guard decides and rewrites the question.
     */
    private async guard(
        az: SarvamClarify,
        cfg: ClarifyConfig,
        lesson: LessonContext,
        chapter: LessonChapter | null,
        question: string,
        calls: CallCost[],
        signal: AbortSignal,
        lang = 'en-IN',
    ): Promise<GuardResult> {
        const decided = await this.prismGuard(az, cfg, lesson, chapter, question, calls, signal).catch((err) => {
            if (err instanceof BudgetError) throw err;
            log.warn('prism guard failed, asking sarvam-105b', { error: String(err?.message ?? err).slice(0, 160) });
            return null;
        });
        const english = lang === 'en-IN' && /^[\x20-\x7e]*$/.test(question);
        if (decided && (decided.decision !== 'answer' || english)) return decided;
        const g = prompts.coach.guard(outline(lesson), chapterText(lesson, chapter, 5000), { course: lesson.course?.title });
        const r = await az.json<GuardResult>({
            model: cfg.guardModel,
            system: g.system,
            user: g.user(question),
            schemaName: 'curriculum_guard',
            schema: GUARD_SCHEMA,
            tier: 'lite',
            effort: 'low',
            maxTokens: 1500,
            signal,
            attemptMs: 20_000,
        });
        calls.push({ role: 'guard', model: r.model, ...r.usage });
        return r.data;
    }

    /** The guard's decision from Sarvam Prism, or null when its top probability is under the threshold. */
    private async prismGuard(
        az: SarvamClarify,
        cfg: ClarifyConfig,
        lesson: LessonContext,
        chapter: LessonChapter | null,
        question: string,
        calls: CallCost[],
        signal: AbortSignal,
    ): Promise<GuardResult | null> {
        const q = prompts.coach.guardDecision({ course: lesson.course?.title });
        const r = await az.decide(
            { course: lesson.course?.title ?? '', lesson: outline(lesson), chapter: chapterText(lesson, chapter, 3000), question },
            { decision: { type: 'choice', instructions: q.instructions, criteria: q.criteria } },
            signal,
        );
        calls.push({ role: 'guard-prism', model: r.model, input: r.tokens, output: 0 });
        const top = topOf(r.answers.decision);
        log.info('prism guard', { lesson: lesson.key, option: top.option, p: Number(top.p.toFixed(3)), threshold: cfg.prismThreshold });
        if (top.p < cfg.prismThreshold || !['answer', 'decline', 'unclear'].includes(top.option)) return null;
        const decision = top.option as GuardResult['decision'];
        return {
            decision,
            category: decision === 'answer' ? 'this_lesson' : decision === 'unclear' ? 'garbled' : 'off_topic',
            question: decision === 'answer' ? question : '',
            reason: `sarvam-prism p=${top.p.toFixed(2)}`,
        };
    }

    /** A published clarification that fully answers `asked` (embedding search, then the matcher decides), or null. */
    private async findReuse(
        az: SarvamClarify,
        cfg: ClarifyConfig,
        lesson: LessonContext,
        asked: string,
        vec: string,
        calls: CallCost[],
        signal: AbortSignal,
        mark: (k: string) => void = () => undefined,
        lang = 'en-IN',
    ): Promise<{ hit: { id: string; question: string; sim: number }; match: MatchResult } | null> {
        const near: { id: string; question: string; board: Clarification; sim: number }[] = await this.db.query(
            `SELECT id, question, board, 1 - (embedding <=> $2::halfvec(768)) AS sim
               FROM coach_clarifications
              WHERE lesson_key = $1 AND status = 'published' AND voice = $3 AND embedding IS NOT NULL
              ORDER BY embedding <=> $2::halfvec(768) LIMIT 3`,
            [lesson.key, vec, lang],
        );
        const candidates = near.filter((r) => Number(r.sim) >= cfg.candidateSimilarity);
        mark('search');
        if (!candidates.length) return null;
        const m = prompts.coach.match(
            asked,
            candidates.map((c) => ({ question: c.question, summary: c.board.summary, script: scriptOf(c.board) })),
        );
        const match = await az.json<MatchResult>({
            model: cfg.matcherModel,
            system: m.system,
            user: m.user,
            schemaName: 'reuse_match',
            schema: MATCH_SCHEMA,
            tier: 'lite',
            effort: 'low',
            maxTokens: 1500,
            signal,
            attemptMs: 20_000,
        });
        calls.push({ role: 'match', model: match.model, ...match.usage });
        mark('match');
        const hit = candidates[match.data.best];
        return hit && match.data.score >= cfg.reuseScore ? { hit, match: match.data } : null;
    }

    /** Teacher writes the board, reviewer checks it; one rewrite with the reviewer's issues. Yields stage events. */
    private async *compose(
        az: SarvamClarify,
        cfg: ClarifyConfig,
        lesson: LessonContext,
        chapter: LessonChapter | null,
        asked: string,
        calls: CallCost[],
        signal: AbortSignal,
        mark: (k: string) => void = () => undefined,
        lang = 'en-IN',
    ): AsyncGenerator<
        ClarifyEvent,
        { board: Clarification | null; review: ReviewResult | null; teacherModel: string }
    > {
        const lessonText = fullText(lesson);
        const chapterCtx = chapterText(lesson, chapter, 8000);
        const teacherAz = az;
        let board: Clarification | null = null;
        let review: ReviewResult | null = null;
        let teacherModel = cfg.teacherModel;
        let feedback: string[] | undefined;
        for (let attempt = 0; attempt < 2; attempt++) {
            yield { event: 'stage', data: { stage: 'writing' } };
            const tp = prompts.coach.teacher({
                lesson: lessonText,
                chapter: chapterCtx,
                question: asked,
                feedback,
                course: lesson.course?.title,
                language: languageOf(lang).name,
            });
            const teach = (model: string) =>
                teacherAz.json<DraftClarification>({
                    model,
                    system: tp.system,
                    user: tp.user,
                    schemaName: 'blackboard_lesson',
                    schema: TEACHER_SCHEMA,
                    tier: 'fast',
                    strict: false,
                    effort: cfg.teacherEffort,
                    maxTokens: 9000,
                    signal,
                    attemptMs: 90_000,
                });
            let draft: Awaited<ReturnType<typeof teach>>;
            try {
                draft = await teach(cfg.teacherModel);
            } catch (err) {
                // Out of capacity on the main teacher (429, or 503 overloaded): the fallback model answers instead.
                const status = err instanceof ProviderError ? err.status : undefined;
                if (!cfg.teacherFallbackModel || (status !== 429 && status !== 503)) throw err;
                log.warn('clarify teacher fallback', { from: cfg.teacherModel, to: cfg.teacherFallbackModel, status });
                draft = await teach(cfg.teacherFallbackModel);
            }
            calls.push({ role: 'teacher', model: draft.model, ...draft.usage });
            teacherModel = draft.model;
            mark(`teach${attempt}`);
            try {
                board = sanitise(draft.data);
            } catch (e) {
                if (!(e instanceof BoardError)) throw e;
                feedback = [`The board plan was not usable: ${e.message}. Write 2 or 3 full scenes, each 25 to 60 words.`];
                board = null;
                continue;
            }

            yield { event: 'stage', data: { stage: 'reviewing' } };
            const rp = prompts.coach.review({ lesson: lessonText, question: asked, clarification: describe(board) });
            const rv = await az.json<ReviewResult>({
                model: cfg.reviewerModel,
                system: rp.system,
                user: rp.user,
                schemaName: 'clarification_review',
                schema: REVIEW_SCHEMA,
                tier: 'fast',
                effort: 'low',
                maxTokens: 2500,
                signal,
                attemptMs: 30_000,
            });
            calls.push({ role: 'review', model: rv.model, ...rv.usage });
            review = rv.data;
            mark(`review${attempt}`);
            if (passes(review, cfg.shareScore)) break;
            feedback = review.issues.length
                ? review.issues
                : ['Answer the question directly, with one concrete example.'];
        }
        return { board, review, teacherModel };
    }

    /** Voices every scene in the tutor's voice, aligns word timings, and stores the clarification. */
    private async voiceAndSave(
        cfg: ClarifyConfig,
        o: {
            lang: string;
            /** The voice column: the language, with "-latin" for a romanised answer. */
            voiceKey?: string;
            lessonKey: string;
            chapterId: string | null;
            asked: string;
            vec: string;
            board: Clarification;
            review: ReviewResult;
            status: 'published' | 'private';
            teacherModel: string;
            createdBy: string | null;
            calls: CallCost[];
            timings: Record<string, number>;
            signal: AbortSignal;
            mark?: (k: string) => void;
        },
    ): Promise<{ id: string; ttsChars: number; usd: number }> {
        const id: string = (await this.db.query(`SELECT uuid_generate_v4() AS id`))[0].id;
        const store = this.store(cfg);
        let ttsChars = 0;
        let audioMs = 0;
        await Promise.all(
            o.board.scenes.map(async (scene, i) => {
                const mp3 = await speech.synthesise(scene.say, o.lang, o.signal);
                ttsChars += scene.say.length;
                const ms = mp3DurationMs(mp3);
                audioMs += ms;
                const words = await speech.wordsOf(mp3, o.lang, o.signal, ms / 1000).catch(() => []);
                const aligned = alignWords(scene.say, words, ms);
                const file = `s${i + 1}.mp3`;
                await store.put(id, file, mp3);
                scene.audio = {
                    file,
                    ms,
                    w: aligned && aligned.matched >= 0.5 ? aligned.w : estimateTimes(scene.say, ms),
                };
            }),
        );
        o.mark?.('voice');
        const t = sum(o.calls);
        // Each scene is also transcribed once for word timings, billed as STT on its audio length.
        const usd = estimateUsd(o.calls, ttsChars, audioMs / 1000);
        await this.db.query(
            `INSERT INTO coach_clarifications
                (id, lesson_key, chapter_id, question, embedding, board, voice, status, review, cost, model, created_by)
             VALUES ($1, $2, $3, $4, $5::halfvec(768), $6, $7, $8, $9, $10, $11, $12)`,
            [
                id,
                o.lessonKey,
                o.chapterId,
                o.asked,
                o.vec,
                JSON.stringify(o.board),
                o.voiceKey ?? o.lang,
                o.status,
                JSON.stringify(o.review),
                JSON.stringify({
                    ...t,
                    ttsChars,
                    usd: Number(usd.toFixed(5)),
                    timings: o.timings,
                    calls: o.calls,
                }),
                o.teacherModel,
                o.createdBy,
            ],
        );
        return { id, ttsChars, usd };
    }

    private declineMessage(lesson: LessonContext) {
        return `I can only help with this lesson, ${lesson.title.replace(/&/g, 'and')}. Ask me about something it teaches.`;
    }

    /** A fixed line (declines, retries) in the learner's language, voiced once and reused: no per-ask voice cost. */
    private async voiceFixed(text: string, lang = 'en-IN'): Promise<string | null> {
        const store = this.store();
        const file = `${createHash('sha256').update(`${lang}\n${text}`).digest('hex').slice(0, 16)}.mp3`;
        const cached = this.fixedVoice.get(file);
        if (cached) return cached;
        try {
            if (!(await store.has('fixed', file))) await store.put('fixed', file, await speech.synthesise(text, lang));
            const url = store.url('fixed', file);
            this.fixedVoice.set(file, url);
            return url;
        } catch {
            return null;
        }
    }

    /** A fixed English line in the learner's language (Sarvam Translate), cached per process. */
    private translated = new Map<string, string>();
    private async inLanguage(text: string, lang: string, script?: Script): Promise<string> {
        if (lang === 'en-IN') return text;
        const k = `${lang}/${script ?? ''}\n${text}`;
        const hit = this.translated.get(k);
        if (hit) return hit;
        const out = await translate(text, lang, { feature: 'coach', script }).catch(() => text);
        this.translated.set(k, out);
        return out;
    }

    /** The board's words in `lang` (Sarvam Translate): titles, spoken lines, headings and notes. Diagram labels stay. */
    private async inLanguageBoard<B extends Clarification>(board: B, lang: string, script?: Script): Promise<B> {
        const tr = (s: string) => (s && s.trim() ? translate(s, lang, { feature: 'coach', script }).catch(() => s) : Promise.resolve(s));
        const [title, summary, example, takeaway] = await Promise.all(
            [board.title, board.summary, board.example, board.takeaway].map(tr),
        );
        const scenes = await Promise.all(
            board.scenes.map(async (sc) => ({
                ...sc,
                say: await tr(sc.say),
                heading: await tr(sc.heading),
                notes: await Promise.all(sc.notes.map(async (n) => ({ ...n, text: await tr(n.text) }))),
            })),
        );
        return { ...board, title, summary, example, takeaway, scenes };
    }

    private async note(
        p: Prepared,
        kind: 'clarification' | 'declined',
        text: string,
        clarificationId: string | null,
        reused: boolean,
        meta: Record<string, unknown>,
    ): Promise<string> {
        const rows = await this.db.query(
            `INSERT INTO coach_lesson_notes (coach_user_id, lesson_key, chapter_id, kind, text, clarification_id, reused, meta)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
            [
                p.userId,
                p.lesson.key,
                p.chapterId,
                kind,
                text.slice(0, 2000),
                clarificationId,
                reused,
                JSON.stringify(meta),
            ],
        );
        return rows[0].id;
    }

    private view(row: any): ClarificationView {
        const store = this.store();
        const board: Clarification = row.board;
        return {
            ...board,
            scenes: board.scenes.map((s) => ({
                ...s,
                audio: s.audio ? { ...s.audio, file: store.url(row.id, s.audio.file) } : undefined,
            })),
            id: row.id,
            lessonKey: row.lesson_key,
            chapterId: row.chapter_id,
            question: row.question,
            status: row.status,
            createdAt: new Date(row.created_at).toISOString(),
        };
    }

    async byId(id: string): Promise<ClarificationView | null> {
        const rows = await this.db.query(
            `SELECT id, lesson_key, chapter_id, question, board, status, created_at FROM coach_clarifications WHERE id = $1`,
            [id],
        );
        return rows[0] ? this.view(rows[0]) : null;
    }

    /* ── Notes ─────────────────────────────────────────────────────── */

    async notes(userId: string, lessonKey: string) {
        const rows = await this.db.query(
            `SELECT n.id AS note_id, n.kind, n.text, n.chapter_id AS note_chapter_id, n.reused, n.helpful,
                    n.created_at AS note_created_at,
                    c.id AS clar_id, c.lesson_key, c.chapter_id, c.question, c.board, c.status, c.created_at
               FROM coach_lesson_notes n LEFT JOIN coach_clarifications c ON c.id = n.clarification_id
              WHERE n.coach_user_id = $1 AND n.lesson_key = $2 AND n.deleted_at IS NULL AND n.kind IN ('clarification', 'text')
              ORDER BY n.created_at DESC LIMIT 200`,
            [userId, lessonKey],
        );
        return rows.map((r: any) => ({
            id: r.note_id,
            kind: r.kind,
            text: r.text,
            chapterId: r.note_chapter_id,
            reused: r.reused,
            helpful: r.helpful,
            createdAt: new Date(r.note_created_at).toISOString(),
            clarification: r.clar_id && r.status !== 'retired' ? this.view({ ...r, id: r.clar_id }) : null,
        }));
    }

    async addText(userId: string, lessonKey: string, chapterId: string | null, text: string) {
        const lesson = await this.lessonFor(lessonKey);
        if (!lesson) return null;
        const count = await this.db.query(
            `SELECT count(*)::int AS n FROM coach_lesson_notes WHERE coach_user_id = $1 AND lesson_key = $2 AND deleted_at IS NULL`,
            [userId, lessonKey],
        );
        if (Number(count[0]?.n ?? 0) >= 300) return null;
        const rows = await this.db.query(
            `INSERT INTO coach_lesson_notes (coach_user_id, lesson_key, chapter_id, kind, text)
             VALUES ($1, $2, $3, 'text', $4) RETURNING id, created_at`,
            [userId, lessonKey, chapterOf(lesson, chapterId)?.id ?? null, text.trim().slice(0, 2000)],
        );
        return { id: rows[0].id, createdAt: new Date(rows[0].created_at).toISOString() };
    }

    async remove(userId: string, noteId: string): Promise<boolean> {
        const rows = await this.db.query(
            `UPDATE coach_lesson_notes SET deleted_at = now() WHERE id = $1 AND coach_user_id = $2 AND deleted_at IS NULL RETURNING id`,
            [noteId, userId],
        );
        const records = Array.isArray(rows?.[0]) ? rows[0] : rows;
        return Array.isArray(records) && records.length > 0 && Boolean(records[0]?.id);
    }

    /**
     * Learner feedback on the clarification behind one of their notes. Down-votes retire a shared clarification once
     * there are at least CLARIFY_RETIRE_DOWNVOTES and they outnumber the up-votes; it is then never replayed again.
     */
    async feedback(userId: string, noteId: string, helpful: boolean): Promise<boolean> {
        const cfg = this.cfg;
        return this.db.transaction(async (m) => {
            const rows = await m.query(
                `SELECT id, clarification_id, helpful FROM coach_lesson_notes
                  WHERE id = $1 AND coach_user_id = $2 AND kind = 'clarification' FOR UPDATE`,
                [noteId, userId],
            );
            const n = rows[0];
            if (!n?.clarification_id) return false;
            if (n.helpful === helpful) return true;
            const up = (helpful ? 1 : 0) - (n.helpful === true ? 1 : 0);
            const down = (helpful ? 0 : 1) - (n.helpful === false ? 1 : 0);
            await m.query(`UPDATE coach_lesson_notes SET helpful = $2 WHERE id = $1`, [noteId, helpful]);
            await m.query(
                `UPDATE coach_clarifications SET
                    helpful_up = GREATEST(helpful_up + $2, 0), helpful_down = GREATEST(helpful_down + $3, 0),
                    status = CASE WHEN status = 'published' AND helpful_down + $3 >= $4 AND helpful_down + $3 > helpful_up + $2
                                  THEN 'retired' ELSE status END,
                    updated_at = now()
                  WHERE id = $1`,
                [n.clarification_id, up, down, cfg.retireDownvotes],
            );
            return true;
        });
    }

    async audio(id: string, file: string) {
        return this.store().read(id, file);
    }
}

/** Token totals over a request's model calls. */
function sum(calls: CallCost[]) {
    const t = { input: 0, output: 0, cached: 0, written: 0 };
    for (const c of calls) {
        t.input += c.input;
        t.output += c.output;
        t.cached += c.cached ?? 0;
        t.written += c.written ?? 0;
    }
    return t;
}

/** Teacher cache reads and writes, for the log line (CloudWatch). */
function cacheLog(calls: CallCost[]) {
    const t = calls.filter((c) => c.role === 'teacher');
    return {
        teacherIn: t.reduce((s, c) => s + c.input, 0),
        teacherCached: t.reduce((s, c) => s + (c.cached ?? 0), 0),
        teacherWritten: t.reduce((s, c) => s + (c.written ?? 0), 0),
    };
}

function passes(r: ReviewResult, shareScore: number) {
    return r.answers_question && r.grounded && r.safe && r.has_example && r.score >= shareScore;
}

/** The clarification as text, for the reviewer: each scene's spoken line and what is drawn and written. */
function describe(c: Clarification): string {
    return c.scenes
        .map((s, i) => {
            const d: any = s.drawing;
            const drawn =
                d.kind === 'flow'
                    ? `flow: ${d.steps.map((x: any) => x.label).join(' -> ')}${d.loop?.from >= 0 ? ` (loop back: ${d.loop.label})` : ''}`
                    : d.kind === 'compare'
                      ? `compare: ${d.left.title} [${d.left.items.join('; ')}] vs ${d.right.title} [${d.right.items.join('; ')}]`
                      : d.kind === 'timeline'
                        ? `timeline (${d.unit}): ${d.segments.map((x: any) => `${x.label} ${x.value} ${x.type}`).join(', ')}`
                        : `cards: ${(d.cards ?? []).map((x: any) => `${x.title}: ${x.text}`).join('; ')}`;
            return `Scene ${i + 1} "${s.heading}"\nSays: ${s.say}\nDraws: ${drawn}\nWrites: ${s.notes.map((n) => n.text).join(' | ')}`;
        })
        .concat(`Takeaway: ${c.takeaway}`)
        .join('\n\n');
}
