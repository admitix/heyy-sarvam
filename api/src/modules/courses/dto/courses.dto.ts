import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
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

/** Form fields sent with a spoken practice answer (the audio is the multipart "audio" part, up to two clips). */
export class DictateDto {
    @IsIn(['lab', 'residency'])
    kind: 'lab' | 'residency';

    @IsOptional()
    @IsIn(LANGS)
    lang?: (typeof LANGS)[number];
}
