import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    Equals,
    IsArray,
    IsDefined,
    IsIn,
    IsInt,
    IsObject,
    IsOptional,
    IsString,
    Matches,
    Max,
    MaxLength,
    Min,
    MinLength,
    ValidateIf,
    ValidateNested,
} from 'class-validator';
import { STREAMS } from '../course-ai';

export const SLUG = /^[a-z0-9-]{1,120}$/;

export class CourseRequestDto {
    @IsString()
    @MinLength(3)
    @MaxLength(200)
    topic: string;
}

export class CatalogueQueryDto {
    @IsOptional()
    @IsIn([...STREAMS])
    stream?: string;

    @IsOptional()
    @IsString()
    @MaxLength(80)
    q?: string;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(120)
    limit?: number;
}

export class CourseSlugParam {
    @Matches(SLUG)
    slug: string;
}

export class LessonParams {
    @Matches(SLUG)
    slug: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(12)
    week: number;

    @Matches(SLUG)
    lesson: string;
}

export class WeekParams {
    @Matches(SLUG)
    slug: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(12)
    week: number;
}

export class DrillParams extends WeekParams {
    @Matches(/^d[0-9]{1,2}$/)
    drill: string;
}

export class TaskParams extends WeekParams {
    @IsIn(['lab', 'residency'])
    kind: 'lab' | 'residency';
}

export class AnswerDto {
    @IsString()
    @MinLength(1)
    @MaxLength(12000)
    answer: string;
}

const LANGS = ['en-IN', 'hi-IN', 'bn-IN', 'ta-IN', 'te-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'gu-IN', 'pa-IN', 'od-IN'] as const;

export class LangQuery {
    @IsOptional()
    @IsIn(LANGS)
    lang?: (typeof LANGS)[number];

    /** How a translation is written: "native" script or "latin" (romanised); default by language. */
    @IsOptional()
    @IsIn(['native', 'latin'])
    script?: 'native' | 'latin';
}

/* ── "Your turn" answers and the weekly ring (course-progress.service.ts) ── */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const CHECK_LANGS = [...LANGS, 'auto'] as const;
/** POST courses/lessons/:lessonId/checks/:checkId/answer */
export class ExplainCheckParams {
    @Matches(UUID_RE)
    lessonId: string;
    @Matches(/^cp[1-4]$/)
    checkId: string;
}
/** One answer's fields (JSON, or multipart with the "audio" part). Multipart fields are strings. */
export class ExplainAnswerDto {
    @IsOptional()
    @IsString()
    @MaxLength(1200)
    text?: string;
    /** "true" records a skip (no AI). */
    @IsOptional()
    @IsIn(['true', 'false', true, false])
    skip?: 'true' | 'false' | boolean;
    @IsOptional()
    @IsIn(CHECK_LANGS)
    lang?: (typeof CHECK_LANGS)[number];
    @IsOptional()
    @IsIn(['native', 'latin'])
    script?: 'native' | 'latin';
    @IsOptional()
    @IsIn(['teacher', 'didi', 'dost'])
    style?: 'teacher' | 'didi' | 'dost';
}
/** POST courses/me/week/repair */
export class WeekRepairDto {
    @Matches(/^\d{4}-\d{2}-\d{2}$/)
    date: string;
}
/** One quick-check question's voice clip: GET courses/:slug/goal/check/:id/audio. */
export class GoalAudioParams {
    @Matches(SLUG)
    slug: string;

    @Matches(/^q[1-9]$/)
    id: string;
}

export class GoalAudioQuery {
    @IsIn(LANGS)
    lang: (typeof LANGS)[number];

    /** The clip name the check handed out; a different one means the question changed (404). */
    @IsOptional()
    @Matches(/^[0-9a-f]{16}$/)
    v?: string;
}

/** Form fields sent with a spoken practice answer (the audio is the multipart "audio" part, up to two clips). */
export class DictateDto {
    @IsIn(['lab', 'residency'])
    kind: 'lab' | 'residency';

    @IsOptional()
    @IsIn(LANGS)
    lang?: (typeof LANGS)[number];
}

/* ── Goal interview, quick check and plan (course-journey.ts) ───────── */

export const GOAL_LEVELS = [0, 1, 2, 3] as const;
export const GOAL_MINUTES = [5, 10, 15, 20] as const;
export const GOAL_SLOTS = ['morning', 'afternoon', 'evening', 'night'] as const;
/** A calendar date, YYYY-MM-DD (checked to be a real date by the service). */
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The goal interview's answers, as the learner gave them (typed or dictated). */
export class GoalAnswersDto {
    /** "What do you want to be able to do?" */
    @IsString()
    @MinLength(1)
    @MaxLength(300)
    do: string;

    /** "By when, and what happens then?" */
    @IsString()
    @MaxLength(300)
    by: string;

    /** "Why does this matter to you?" */
    @IsString()
    @MaxLength(300)
    why: string;

    /** "What do you already know?" 0 new, 1 heard of it, 2 used it, 3 confident. */
    @IsIn(GOAL_LEVELS)
    know: (typeof GOAL_LEVELS)[number];

    @IsIn(GOAL_MINUTES)
    minutes: (typeof GOAL_MINUTES)[number];

    @IsIn(GOAL_SLOTS)
    slot: (typeof GOAL_SLOTS)[number];

    /** "Tell me about your work or interests." */
    @IsString()
    @MaxLength(300)
    context: string;
}

export class GoalHeardDto {
    /** The age gate: the interview is for adults only (the site stops under-18s before any call). */
    @Equals(true)
    adult: true;

    @IsDefined()
    @IsObject()
    @ValidateNested()
    @Type(() => GoalAnswersDto)
    answers: GoalAnswersDto;

    @IsOptional()
    @IsIn(LANGS)
    lang?: (typeof LANGS)[number];

    @IsOptional()
    @IsIn(['native', 'latin'])
    script?: 'native' | 'latin';
}

/** The goal profile as the "Here's what I heard" card sends it back, edited or not. */
export class GoalProfileDto {
    @IsString()
    @MinLength(1)
    @MaxLength(140)
    outcome: string;

    @IsOptional()
    @Matches(ISO_DATE)
    deadline: string | null;

    @IsString()
    @MaxLength(140)
    deadlineText: string;

    @IsString()
    @MaxLength(140)
    why: string;

    @IsIn(GOAL_LEVELS)
    level: (typeof GOAL_LEVELS)[number];

    @IsIn(GOAL_MINUTES)
    minutesPerDay: (typeof GOAL_MINUTES)[number];

    @IsIn(GOAL_SLOTS)
    slot: (typeof GOAL_SLOTS)[number];

    @IsString()
    @MaxLength(140)
    context: string;

    @IsIn(LANGS)
    language: (typeof LANGS)[number];
}

export class GoalDto {
    @IsDefined()
    @IsObject()
    @ValidateNested()
    @Type(() => GoalProfileDto)
    profile: GoalProfileDto;
}

export class CheckAnswerDto {
    @Matches(/^q[0-9]{1,2}$/)
    id: string;

    @IsInt()
    @Min(0)
    @Max(3)
    choice: number;
}

export class CheckAnswersDto {
    @IsArray()
    @ArrayMaxSize(10)
    @ValidateNested({ each: true })
    @Type(() => CheckAnswerDto)
    answers: CheckAnswerDto[];
}
/**
 * POST courses/:slug/goal/plan/deadline: {choice: "move"}, {choice: "keep", preview: true} or
 * {choice: "keep", confirm: true, key: "<the preview's key>"}.
 */
export class GoalDeadlineDto {
    @IsIn(['move', 'keep'])
    choice: 'move' | 'keep';
    @ValidateIf((o: GoalDeadlineDto) => o.choice === 'keep' && o.confirm !== true)
    @Equals(true)
    preview?: boolean;
    @ValidateIf((o: GoalDeadlineDto) => o.choice === 'keep' && o.preview !== true)
    @Equals(true)
    confirm?: boolean;
    @ValidateIf((o: GoalDeadlineDto) => o.choice === 'keep' && o.confirm === true)
    @Matches(/^[a-f0-9]{64}$/)
    key?: string;
}
