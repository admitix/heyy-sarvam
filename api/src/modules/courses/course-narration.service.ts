import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { DataSource } from 'typeorm';
import { createContextLogger } from 'src/logger/winston.logger';
import { LANGUAGES, chatUsd, isLanguage, languageOf, speak, spokenLine, ttsUsd, voiceId } from '../../services/sarvam/sarvam';
import { AudioStore } from '../coach_clarify/audio-store';
import { readClarifyConfig } from '../coach_clarify/clarify.config';
import { UsageLimits } from '../access/usage-limits';
import { type TutorPlan, planLines } from './course-tutor';

const log = createContextLogger('CourseNarration');

/**
 * Narration for generated lessons' tutor plans, made on demand: a line is spoken the first time a learner plays it,
 * in their language, then stored for everyone (clips are immutable: the name is a hash of the language, the voice,
 * the narration engine and the words, see clipKey). Nothing is recorded ahead of time. For a language other than
 * English the line is first said the way a teacher says it in that language (spokenLine: everyday words in the
 * language, technical words in English), then spoken in the language's one voice (Bulbul, or the fallback's voice
 * under AI_ROUTE=fallback).
 *
 * Only lines that are in the lesson's stored plan can be spoken, so the endpoint cannot be used to synthesise
 * arbitrary text; the cost of a lesson is bounded by its plan. A new clip needs a signed-in learner (60 a day,
 * UsageLimits 'clip'); clips already made play for everyone. Billed to the 'voice' feature.
 */
export type VoiceId = (typeof LANGUAGES)[number]['code'];
export const isVoice = (v: string): v is VoiceId => isLanguage(v);
const WPM = 150;

/**
 * Bumped when the spoken words or the voice change for every clip, so old clips are made again on demand.
 * 2: spoken-line engine instead of plain translation, and the voice in the clip name.
 */
export const NARRATION_ENGINE = 2;

/**
 * A clip's name: language, voice (voiceId: provider, model and speaker under the current route), narration engine
 * and words. A clip made in another voice or by an older engine never matches, so a lesson never mixes two voices.
 */
export const clipKey = (lang: string, text: string, voice: string = voiceId(lang)) =>
    createHash('sha256').update(`${lang}\n${voice}\n${NARRATION_ENGINE}\n${text.trim()}`).digest('hex').slice(0, 16);
const storeId = (lessonId: string, v: VoiceId) => `cn-${lessonId}-${v.toLowerCase()}`;

/** Rough length of a clip before it exists, so the tutor can schedule the board. */
const estimateMs = (text: string) => Math.round((text.trim().split(/\s+/).length / WPM) * 60_000);

/** A made clip: its length, and the line the voice said (languages other than English; for captions). */
type Stored = { ms: number; spoken: string | null };

@Injectable()
export class CourseNarrationService {
    private inflight = new Map<string, Promise<{ mp3: Buffer; ms: number }>>();
    private plans = new Map<string, { at: number; plan: TutorPlan | null; courseId: string }>();

    constructor(
        @InjectDataSource() private readonly db: DataSource,
        private readonly limits: UsageLimits,
    ) {}

    private store() {
        return new AudioStore(readClarifyConfig());
    }

    private async planOf(lessonId: string) {
        const hit = this.plans.get(lessonId);
        if (hit && Date.now() - hit.at < 60_000) return hit;
        const [row] = await this.db.query(
            `SELECT l.tutor, l.course_id FROM course_lessons l JOIN courses c ON c.id = l.course_id
             WHERE l.id = $1 AND l.status = 'ready' AND c.status <> 'hidden'`,
            [lessonId],
        );
        const v = { at: Date.now(), plan: (row?.tutor as TutorPlan) ?? null, courseId: row?.course_id ?? '' };
        // A lesson whose plan is still being written is asked again next time; a plan, once read, is cached briefly.
        if (v.plan) this.plans.set(lessonId, v);
        return v;
    }

    /** Clips already made for a lesson in one language: clip -> length and spoken line. */
    async recorded(lessonId: string, v: VoiceId): Promise<Map<string, Stored>> {
        const rows: { clip: string; ms: number; spoken: string | null }[] = await this.db.query(
            `SELECT clip, ms, spoken FROM course_narration WHERE lesson_id = $1 AND voice = $2`,
            [lessonId, v],
        );
        return new Map(rows.map((r) => [r.clip, { ms: r.ms, spoken: r.spoken ?? null }]));
    }

    /**
     * The plan with clip URLs attached (the shape the site's LessonTutor plays), in the learner's language: made clips
     * point at their stored file; the rest at the narration endpoint, which makes them when first fetched. A made clip
     * in a language other than English carries `text`, the line the voice said, for the caption.
     */
    async attach(plan: TutorPlan, lessonId: string, apiBase: string, lang: string) {
        const v: VoiceId = isVoice(lang) ? lang : 'en-IN';
        const voice = voiceId(v);
        const have = await this.recorded(lessonId, v);
        const store = this.store();
        const src = (text: string) => {
            const key = clipKey(v, text, voice);
            const got = have.get(key);
            return got
                ? { src: store.url(storeId(lessonId, v), `${key}.mp3`), ms: got.ms, ...(v !== 'en-IN' && got.spoken ? { text: got.spoken } : {}) }
                : { src: `${apiBase}/courses/narration/${lessonId}/${v}/${key}.mp3`, ms: estimateMs(text) };
        };
        const name = languageOf(v);
        return {
            ...plan,
            voice,
            voiceIn: false,
            language: v,
            voiceNames: { us: { name: name.native, country: name.name }, in: { name: name.native, country: name.name } },
            chapters: plan.chapters.map((ch) => ({
                ...ch,
                steps: ch.steps.map((s) => ({
                    ...s,
                    audio: src(s.say),
                    audioIn: src(s.say),
                    ...(s.noteSay && s.note ? { noteAudio: src(s.noteSay), noteAudioIn: src(s.noteSay) } : {}),
                    ...(s.boardSay && s.visual !== 'keep' ? { boardAudio: src(s.boardSay), boardAudioIn: src(s.boardSay) } : {}),
                })),
            })),
            // "Your turn" questions are voiced like narration (planLines kind 'check').
            ...(plan.explainChecks?.length ? { explainChecks: plan.explainChecks.map((c) => ({ ...c, audio: src(c.question) })) } : {}),
        };
    }

    /**
     * One clip's MP3, recording it first if needed. Null when the line is not in the lesson's plan; 'signin' when the
     * clip is not made yet and `maker` (the learner allowed to make new clips) is null. Throws BudgetError (503) when
     * the voice budget is used up and LimitError (429) past the learner's daily clips.
     */
    async clip(lessonId: string, v: VoiceId, key: string, maker: string | null): Promise<Buffer | null | 'signin'> {
        const { plan, courseId } = await this.planOf(lessonId);
        if (!plan) return null;
        const voice = voiceId(v);
        const line = planLines(plan).find((l) => clipKey(v, l.text, voice) === key);
        if (!line) return null;
        const store = this.store();
        const id = storeId(lessonId, v);
        const file = `${key}.mp3`;
        const [row] = await this.db.query(
            `SELECT 1 FROM course_narration WHERE lesson_id = $1 AND voice = $2 AND clip = $3`,
            [lessonId, v, key],
        );
        if (row) {
            const local = await store.read(id, file);
            if (local) return local;
            const res = await fetch(store.url(id, file), { signal: AbortSignal.timeout(15_000) }).catch(() => null);
            if (res?.ok) return Buffer.from(await res.arrayBuffer());
            // Recorded but unreadable (deleted object): record it again below.
        }
        const flightKey = `${lessonId}/${v}/${key}`;
        let p = this.inflight.get(flightKey);
        if (!p) {
            if (!maker) return 'signin';
            const used = await this.limits.take('clip', maker);
            p = this.record(lessonId, courseId, v, key, voice, line.text)
                .catch(async (err) => {
                    await this.limits.release(used);
                    throw err;
                })
                .finally(() => this.inflight.delete(flightKey));
            this.inflight.set(flightKey, p);
        }
        return (await p).mp3;
    }

    private async record(lessonId: string, courseId: string, v: VoiceId, wanted: string, voice: string, text: string) {
        const t0 = Date.now();
        const signal = AbortSignal.timeout(90_000);
        // The line is said as a teacher says it in the language, then spoken. Only the voice is heard, never the text:
        // the language's words are in its own script and the English terms in Latin letters, as the voices read best.
        const said = v === 'en-IN' ? null : await spokenLine(text, v, { signal, feature: 'voice' });
        const spoken = said?.line ?? text;
        const { mp3, chars, voice: spokeIn } = await speak(spoken, v, 'voice', signal);
        // Another voice answered (Sarvam failed on the sarvam route): the clip is played now and stored under that
        // voice's name, never under the requested one, so this lesson's stored clips stay in one voice.
        const key = spokeIn === voice ? wanted : clipKey(v, text, spokeIn);
        if (key !== wanted) log.warn('narration made in another voice', { lessonId, language: v, wanted: voice, got: spokeIn });
        const ms = estimateMs(spoken);
        await this.store().put(storeId(lessonId, v), `${key}.mp3`, mp3);
        const usd = ttsUsd(chars, languageOf(v).tts) + (said?.model ? chatUsd(said.usage, said.model) : 0);
        await this.db.query(
            `INSERT INTO course_narration (lesson_id, voice, clip, ms, chars, cost_usd, spoken) VALUES ($1,$2,$3,$4,$5,$6,$7)
             ON CONFLICT (lesson_id, voice, clip) DO UPDATE SET ms = EXCLUDED.ms, spoken = EXCLUDED.spoken`,
            [lessonId, v, key, ms, chars, usd, spoken],
        );
        await this.db.query(`UPDATE course_lessons SET cost_usd = cost_usd + $2 WHERE id = $1`, [lessonId, usd]);
        if (courseId) await this.db.query(`UPDATE courses SET cost_usd = cost_usd + $2 WHERE id = $1`, [courseId, usd]);
        log.info('narration made', {
            lessonId,
            language: v,
            voice: spokeIn,
            chars,
            kb: Math.round(mp3.length / 1024),
            usd: Number(usd.toFixed(5)),
            sec: Math.round((Date.now() - t0) / 100) / 10,
        });
        return { mp3, ms };
    }
}
