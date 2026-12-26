import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';

/** Course lesson keys: "c-<course>/w<week>-<lesson>" (up to 90 characters a side). */
export const LESSON_KEY = /^[a-z0-9-]{1,90}\/[a-z0-9-]{1,90}$/;
const CHAPTER_ID = /^[a-z0-9-]{1,120}$/;

/** Multipart fields of POST /coach/clarify/ask (the recording is the `audio` file part). */
export class ClarifyAskDto {
    @IsString()
    @Matches(LESSON_KEY)
    lessonKey: string;

    @IsOptional()
    @IsString()
    @Matches(CHAPTER_ID)
    chapterId?: string;

    /** A typed question, for learners without a microphone. */
    @IsOptional()
    @IsString()
    @MaxLength(4000)
    text?: string;

    /** The learner's language, or "auto" to detect it from the recording. */
    @IsOptional()
    @IsIn(['auto', 'en-IN', 'hi-IN', 'bn-IN', 'ta-IN', 'te-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'gu-IN', 'pa-IN', 'od-IN'])
    lang?: string;

    /** How a non-English answer is written: "native" script or "latin" (romanised); default by language. */
    @IsOptional()
    @IsIn(['native', 'latin'])
    script?: 'native' | 'latin';
}

export class ClarifyNotesQueryDto {
    @IsString()
    @Matches(LESSON_KEY)
    lessonKey: string;
}

export class ClarifyTextNoteDto {
    @IsString()
    @Matches(LESSON_KEY)
    lessonKey: string;

    @IsOptional()
    @IsString()
    @Matches(CHAPTER_ID)
    chapterId?: string;

    @IsString()
    @MinLength(1)
    @MaxLength(2000)
    text: string;
}

export class ClarifyFeedbackDto {
    @IsBoolean()
    helpful: boolean;
}

export class NoteIdParam {
    @IsUUID()
    id: string;
}
