/**
 * Every knob of "Hey Coach", read from the environment once per call so tests can pass their own env. The kill-switch
 * defaults to OFF: `CLARIFY_ENABLED` must be exactly `true`.
 *
 * Every role runs on Sarvam AI (services/sarvam/sarvam.ts):
 *   - guard:    is the question about this lesson? (Sarvam Prism decides; Sarvam 105B, low effort, when Prism is unsure)
 *   - matcher:  does a stored answer fully answer this question? (Sarvam 105B, low effort)
 *   - teacher:  writes the spoken script and the board plan, in the learner's language (Sarvam 105B)
 *   - reviewer: checks a new answer before other learners may reuse it (Sarvam 105B, low effort)
 *   - embed:    finds stored answers close to the question (EmbeddingGemma 2)
 * The question is heard by Saaras v4 and the answer spoken by Bulbul, in the learner's language.
 */
export type ClarifyConfig = {
    enabled: boolean;
    guardModel: string;
    matcherModel: string;
    teacherModel: string;
    /** Used when the teacher model is out of capacity (429/503). Empty turns the fallback off. */
    teacherFallbackModel: string;
    reviewerModel: string;
    /** Reasoning effort for the teacher (CLARIFY_TEACHER_EFFORT). */
    teacherEffort: 'low' | 'medium' | 'high';
    embedModel: string;
    embedDims: number;
    /** Cosine similarity a stored answer needs before the matcher even sees it. */
    candidateSimilarity: number;
    /** Top probability a Sarvam Prism guard decision needs to be used (CLARIFY_PRISM_THRESHOLD). */
    prismThreshold: number;
    /** Matcher score (1-5) a stored answer needs to be reused. */
    reuseScore: number;
    /** Reviewer score (1-5) a new answer needs to be shared with other learners. */
    shareScore: number;
    /** Down-votes that retire a shared answer when they outnumber the up-votes. */
    retireDownvotes: number;
    maxAudioBytes: number;
    maxQuestionChars: number;
    dailyAsks: number;
    dailyGenerations: number;
    globalDailyGenerations: number;
    rpm: number;
    timeoutMs: number;
    /** 'local' writes clips under audioDir and serves them from the API; 'gcs' uploads to CLARIFY_AUDIO_BUCKET. */
    audioStore: 'local' | 'gcs';
    audioDir: string;
    publicApiBase: string;
};

const int = (raw: string | undefined, fallback: number, min: number, max: number): number => {
    const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
};
const float = (raw: string | undefined, fallback: number, min: number, max: number): number => {
    const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
};
const str = (raw: string | undefined, fallback: string) => (raw ?? '').trim() || fallback;

export function readClarifyConfig(env: NodeJS.ProcessEnv = process.env): ClarifyConfig {
    const chat = str(env.SARVAM_CHAT_MODEL, 'sarvam-105b');
    return {
        enabled: env.CLARIFY_ENABLED === 'true',
        guardModel: str(env.CLARIFY_GUARD_MODEL, chat),
        matcherModel: str(env.CLARIFY_MATCHER_MODEL, chat),
        teacherModel: str(env.CLARIFY_TEACHER_MODEL, chat),
        teacherFallbackModel: str(env.CLARIFY_TEACHER_FALLBACK_MODEL, ''),
        reviewerModel: str(env.CLARIFY_REVIEWER_MODEL, chat),
        teacherEffort: (['low', 'medium', 'high'] as const).find((e) => e === env.CLARIFY_TEACHER_EFFORT) ?? 'low',
        embedModel: str(env.SARVAM_EMBED_MODEL, 'embeddinggemma-2'),
        embedDims: 768,
        candidateSimilarity: float(env.CLARIFY_CANDIDATE_SIMILARITY, 0.6, 0, 1),
        prismThreshold: float(env.CLARIFY_PRISM_THRESHOLD, 0.6, 0.5, 1),
        reuseScore: int(env.CLARIFY_REUSE_SCORE, 4, 1, 5),
        shareScore: int(env.CLARIFY_SHARE_SCORE, 4, 1, 5),
        retireDownvotes: int(env.CLARIFY_RETIRE_DOWNVOTES, 3, 1, 1000),
        maxAudioBytes: int(env.CLARIFY_MAX_AUDIO_BYTES, 4 * 1024 * 1024, 64 * 1024, 20 * 1024 * 1024),
        maxQuestionChars: int(env.CLARIFY_MAX_QUESTION_CHARS, 600, 50, 4000),
        dailyAsks: int(env.CLARIFY_DAILY_ASKS, 20, 1, 10000),
        dailyGenerations: int(env.CLARIFY_DAILY_GENERATIONS, 3, 0, 10000),
        globalDailyGenerations: int(env.CLARIFY_GLOBAL_DAILY_GENERATIONS, 300, 0, 1000000),
        rpm: int(env.CLARIFY_RPM, 4, 1, 60),
        timeoutMs: int(env.CLARIFY_TIMEOUT_MS, 180_000, 10_000, 600_000),
        audioStore: env.CLARIFY_AUDIO_STORE === 'gcs' ? 'gcs' : 'local',
        audioDir: str(env.CLARIFY_AUDIO_DIR, '.clarify-audio'),
        publicApiBase: str(env.CLARIFY_PUBLIC_API_BASE, `http://localhost:${env.PORT || 3003}/api/v1`).replace(
            /\/+$/,
            '',
        ),
    };
}
