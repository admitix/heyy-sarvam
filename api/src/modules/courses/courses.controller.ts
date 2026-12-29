import {
    BadRequestException,
    Body,
    Controller,
    Get,
    HttpCode,
    HttpException,
    HttpStatus,
    Inject,
    NotFoundException,
    Param,
    PayloadTooLargeException,
    Post,
    Query,
    Req,
    Res,
    UploadedFile,
    UploadedFiles,
    UseGuards,
    UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { AccountGuard, LearnerGuard, LearnerThrottlerGuard, OptionalLearnerGuard } from '../access/access.guard';
import { ACCESS_POLICY, type AccessPolicy } from '../access/access-policy';
import { CourseNarrationService, isVoice } from './course-narration.service';
import { CourseProgressService } from './course-progress.service';
import { CoursesService, documentPages } from './courses.service';
import {
    AnswerDto,
    CatalogueQueryDto,
    ExplainAnswerDto,
    ExplainCheckParams,
    CourseRequestDto,
    CourseSlugParam,
    DictateDto,
    DrillParams,
    LangQuery,
    LessonParams,
    TaskParams,
    WeekParams,
    WeekRepairDto,
} from './dto/courses.dto';
import { BudgetError } from '../../services/sarvam/budget';
import { LimitError } from '../access/usage-limits';
import { LANGUAGES } from '../../services/sarvam/sarvam';
import { createContextLogger } from '../../logger/winston.logger';
const log = createContextLogger('CoursesController');

type Authed = { coachUser: { id: string; account: boolean } };
type MaybeAuthed = { coachUser?: { id: string; account: boolean } };
/** A gate refusal from the progress service becomes the matching HTTP error. */
function unwrap<T extends { ok: boolean }>(r: T | { ok: false; status: number; message: string }) {
    if (!r.ok) throw new HttpException((r as any).message, (r as any).status);
    const { ok: _ok, ...rest } = r as any;
    return rest;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Recordings the browser makes (MediaRecorder) and common audio files. */
const AUDIO_TYPES = /^(audio\/(webm|ogg|mp4|mpeg|wav|x-wav|aac|x-m4a)|video\/webm)(;.*)?$/;
const DICTATE_MAX_BYTES = 2 * 1024 * 1024;
/** Multer's own cap for a "Your turn" recording; the service answers 413 too_long above 1 MB with its code. */
const CHECK_UPLOAD_BYTES = 2 * 1024 * 1024;
/** A refusal with a code the site goes by: { statusCode, code, message }. */
const refusal = (r: { status: number; code: string; message: string }) => new HttpException({ statusCode: r.status, code: r.code, message: r.message }, r.status);
const DOCUMENT_TYPES = ['application/pdf', 'image/png', 'image/jpeg'];
const DOCUMENT_MAX_BYTES = 5 * 1024 * 1024;
const DOCUMENT_MAX_PAGES = 3;

/** Courses on demand (heyy.coach). Reading is public; asking, progress and practice use the learner's anonymous session. */
@Controller('courses')
export class CoursesController {
    constructor(
        private readonly service: CoursesService,
        private readonly narration: CourseNarrationService,
        private readonly progress: CourseProgressService,
        @Inject(ACCESS_POLICY) private readonly access: AccessPolicy,
    ) {}

    @Post('lessons/:lesson/done')
    @UseGuards(LearnerGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 30 } })
    async lessonDone(@Req() req: Authed, @Param('lesson') lesson: string) {
        if (!UUID.test(lesson)) throw new NotFoundException();
        const r = await this.progress.lessonDone(req.coachUser.id, lesson, req.coachUser.account);
        if (!r) throw new NotFoundException('No such lesson.');
        if ('error' in r) throw new HttpException(this.access.lockMessage(r.error), this.access.lockStatus(r.error));
        return { message: 'Lesson done.', statusCode: HttpStatus.OK, data: r };
    }

    /**
     * "Your turn": one answer to a lesson's check (typed, spoken as the multipart "audio" part, or skip=true). The
     * outcome, the reply and its voice; see CourseProgressService.answerCheck for the turn and the error codes.
     */
    @Post('lessons/:lessonId/checks/:checkId/answer')
    @HttpCode(HttpStatus.OK)
    @UseGuards(LearnerGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 10 } })
    @UseInterceptors(
        FileInterceptor('audio', {
            limits: { fileSize: CHECK_UPLOAD_BYTES, files: 1, fields: 6 },
            fileFilter: (_req, file, cb) =>
                AUDIO_TYPES.test(file.mimetype ?? '')
                    ? cb(null, true)
                    : cb(new HttpException({ statusCode: 400, code: 'bad_audio', message: 'Only audio recordings are accepted.' }, 400), false),
        }),
    )
    async answerCheck(@Req() req: Authed, @Param() p: ExplainCheckParams, @Body() dto: ExplainAnswerDto, @UploadedFile() file: Express.Multer.File | undefined) {
        const r = await this.progress.answerCheck(req.coachUser, p.lessonId, p.checkId, {
            text: dto.text,
            skip: dto.skip === true || dto.skip === 'true',
            lang: dto.lang ?? 'auto',
            script: dto.script,
            style: dto.style ?? 'teacher',
            audio: file?.size ? { buffer: file.buffer, mimetype: (file.mimetype ?? '').split(';')[0] } : undefined,
        });
        if ('code' in r) throw refusal(r);
        return { message: 'Answer.', statusCode: HttpStatus.OK, data: r.data };
    }

    /** The weekly ring for the viewer (an empty week without one). Declared before ':slug' so the static path wins. */
    @Get('me/week')
    @UseGuards(OptionalLearnerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 60 } })
    async week(@Req() req: MaybeAuthed, @Res({ passthrough: true }) res: Response) {
        res.setHeader('Cache-Control', 'private, no-store');
        return { message: 'Week.', statusCode: HttpStatus.OK, data: await this.progress.week(req.coachUser?.id ?? null) };
    }

    /** Repairs a missed day of this week, once today has two activities (two repairs a week). */
    @Post('me/week/repair')
    @HttpCode(HttpStatus.OK)
    @UseGuards(LearnerGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 10 } })
    async repairDay(@Req() req: Authed, @Body() dto: WeekRepairDto) {
        const r = await this.progress.repairDay(req.coachUser.id, dto.date);
        if ('code' in r) throw refusal(r);
        return { message: 'Week.', statusCode: HttpStatus.OK, data: r.week };
    }

    @Get(':slug/progress')
    @UseGuards(LearnerGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 60 } })
    async courseProgress(@Req() req: Authed, @Param() p: CourseSlugParam) {
        const r = await this.progress.courseProgress(req.coachUser.id, p.slug);
        if (!r) throw new NotFoundException('No such course.');
        return { message: 'Progress.', statusCode: HttpStatus.OK, data: r };
    }

    @Get(':slug/weeks/:week/practice')
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 60 } })
    async practice(@Req() req: Authed, @Param() p: WeekParams) {
        return { message: 'Practice.', statusCode: HttpStatus.OK, data: unwrap(await this.progress.practice(req.coachUser.id, p.slug, p.week)) };
    }

    @Post(':slug/weeks/:week/practice/drills/:drill')
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 30 } })
    async drill(@Req() req: Authed, @Param() p: DrillParams, @Body() dto: AnswerDto) {
        return { message: 'Answer checked.', statusCode: HttpStatus.OK, data: unwrap(await this.progress.answerDrill(req.coachUser.id, p.slug, p.week, p.drill, dto.answer)) };
    }

    /**
     * A spoken answer to the lab or the real-world task, as text for the learner to edit (Dictate). Up to two clips
     * ("audio" parts, at most 30 seconds each, 2 MB in all). Declared before ':kind' so the static path wins.
     */
    @Post(':slug/weeks/:week/practice/dictate')
    @HttpCode(HttpStatus.OK)
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 6 } })
    @UseInterceptors(
        FilesInterceptor('audio', 2, {
            limits: { fileSize: DICTATE_MAX_BYTES, files: 2, fields: 4 },
            fileFilter: (_req, file, cb) =>
                AUDIO_TYPES.test(file.mimetype ?? '') ? cb(null, true) : cb(new BadRequestException('Only audio recordings are accepted.'), false),
        }),
    )
    async dictate(@Req() req: Authed, @Param() p: WeekParams, @Body() dto: DictateDto, @UploadedFiles() files: Express.Multer.File[] | undefined) {
        const clips = (files ?? []).filter((f) => f.size > 0);
        if (!clips.length) throw new BadRequestException('Record your answer first.');
        if (clips.reduce((n, f) => n + f.size, 0) > DICTATE_MAX_BYTES) throw new PayloadTooLargeException('That recording is too long. Keep it under a minute.');
        const r = await this.progress.dictate(
            req.coachUser.id,
            p.slug,
            p.week,
            dto.kind,
            clips.map((f) => ({ buffer: f.buffer, mimetype: f.mimetype.split(';')[0] })),
            dto.lang,
        );
        return { message: 'Dictated.', statusCode: HttpStatus.OK, data: unwrap(r) };
    }

    @Post(':slug/weeks/:week/practice/:kind')
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 10 } })
    async task(@Req() req: Authed, @Param() p: TaskParams, @Body() dto: AnswerDto) {
        return { message: 'Reviewed.', statusCode: HttpStatus.OK, data: unwrap(await this.progress.submitTask(req.coachUser.id, p.slug, p.week, p.kind, dto.answer)) };
    }

    /**
     * One tutor line's audio in a language, made on first request (Sarvam Translate + Bulbul) and stored. Clips that
     * exist play for everyone; a new clip needs a signed-in learner (401 otherwise, 429 past the daily clips, 503 when
     * the voice budget is used up), and the tutor uses the browser's voice for that line. Only lines in the lesson's
     * own plan can be spoken. Declared before ':slug' so the static prefix wins.
     */
    @Get('narration/:lesson/:voice/:clip')
    @UseGuards(OptionalLearnerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 300 } })
    async narrationClip(
        @Req() req: MaybeAuthed,
        @Param('lesson') lesson: string,
        @Param('voice') voice: string,
        @Param('clip') clip: string,
        @Res() res: Response,
    ) {
        const key = clip.match(/^([0-9a-f]{16})\.mp3$/)?.[1];
        if (!UUID.test(lesson) || !isVoice(voice) || !key) return res.status(HttpStatus.NOT_FOUND).json({ statusCode: 404, message: 'Not found' });
        const viewer = req.coachUser;
        const maker = viewer && (viewer.account || !this.access.accounts) ? viewer.id : null;
        try {
            const mp3 = await this.narration.clip(lesson, voice, key, maker);
            if (!mp3) return res.status(HttpStatus.NOT_FOUND).json({ statusCode: 404, message: 'Not found' });
            if (mp3 === 'signin')
                return res.status(HttpStatus.UNAUTHORIZED).setHeader('Cache-Control', 'no-store').json({ statusCode: 401, message: 'Sign in to hear the tutor\u2019s voice on new lines.' });
            res.setHeader('Content-Type', 'audio/mpeg');
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
            return res.end(mp3);
        } catch (err: any) {
            res.setHeader('Cache-Control', 'no-store');
            if (err instanceof LimitError || err instanceof BudgetError)
                return res.status(err.getStatus()).json({ statusCode: err.getStatus(), message: err.message });
            log.error('narration clip failed', { lesson, voice, clip: key, err: String(err?.message ?? err).slice(0, 300) });
            // The tutor falls back to the browser's voice for a line that fails.
            return res.status(HttpStatus.SERVICE_UNAVAILABLE).json({ statusCode: 503, message: 'Narration is not available right now.' });
        }
    }

    @Post('requests')
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 6 } })
    async request(@Req() req: Authed, @Body() dto: CourseRequestDto) {
        const data = await this.service.request(req.coachUser.id, dto.topic);
        return { message: 'Course request.', statusCode: HttpStatus.OK, data };
    }

    /**
     * "Start a course from your syllabus or notes": a PDF (at most 3 pages) or a page image, at most 5 MB. Document AI
     * reads it, Sarvam 105B turns it into a course request, and the request takes the normal path. The file is read
     * in memory and never stored.
     */
    @Post('requests/document')
    @HttpCode(HttpStatus.OK)
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 3 } })
    @UseInterceptors(
        FileInterceptor('file', {
            limits: { fileSize: DOCUMENT_MAX_BYTES, files: 1, fields: 0 },
            fileFilter: (_req, file, cb) =>
                DOCUMENT_TYPES.includes(file.mimetype ?? '') ? cb(null, true) : cb(new BadRequestException('Upload a PDF, PNG or JPEG file.'), false),
        }),
    )
    async requestFromDocument(@Req() req: Authed, @UploadedFile() file: Express.Multer.File | undefined) {
        if (!file?.size) throw new BadRequestException('Choose a file first.');
        const pages = documentPages(file.buffer, file.mimetype);
        if (pages === null) throw new BadRequestException('That file is not a readable PDF, PNG or JPEG.');
        if (pages > DOCUMENT_MAX_PAGES) throw new BadRequestException(`Upload at most ${DOCUMENT_MAX_PAGES} pages.`);
        const data = await this.service.requestFromDocument(req.coachUser.id, {
            buffer: file.buffer,
            mimetype: file.mimetype,
            originalname: file.originalname,
            pages,
        });
        return { message: 'Course request.', statusCode: HttpStatus.OK, data };
    }

    @Get('mine')
    @UseGuards(LearnerGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 60 } })
    async mine(@Req() req: Authed) {
        const [courses, running] = await Promise.all([this.service.mine(req.coachUser.id), this.service.running(req.coachUser.id)]);
        return { message: 'Your courses.', statusCode: HttpStatus.OK, data: { courses, running } };
    }

    @Get()
    async catalogue(@Query() q: CatalogueQueryDto) {
        return { message: 'Course catalogue.', statusCode: HttpStatus.OK, data: await this.service.catalogue(q) };
    }

    @Get('live')
    async live() {
        return { message: 'Courses being written.', statusCode: HttpStatus.OK, data: await this.service.live() };
    }

    /** The languages a learner can pick, with their names. */
    @Get('languages/all')
    languages() {
        return { message: 'Languages.', statusCode: HttpStatus.OK, data: LANGUAGES.map(({ code, name, native }) => ({ code, name, native })) };
    }

    @Get(':slug')
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 120 } })
    async course(@Param() p: CourseSlugParam) {
        const data = await this.service.course(p.slug);
        if (!data) throw new NotFoundException('No such course.');
        return { message: 'Course.', statusCode: HttpStatus.OK, data };
    }

    /**
     * Read with the viewer's session when there is one (cookie, or the Bearer token the site's server forwards), so
     * a locked lesson comes back as meta and `locked` instead of its sections.
     */
    @Get(':slug/weeks/:week/lessons/:lesson')
    @UseGuards(OptionalLearnerGuard)
    async lesson(@Req() req: MaybeAuthed, @Param() p: LessonParams, @Query() q: LangQuery, @Res({ passthrough: true }) res: Response) {
        res.setHeader('Cache-Control', 'private, no-store');
        const data = await this.service.lesson(p.slug, p.week, p.lesson, q.lang ?? 'en-IN', req.coachUser);
        if (!data) throw new NotFoundException('No such lesson.');
        return { message: 'Lesson.', statusCode: HttpStatus.OK, data };
    }

    /**
     * The lesson in another language, if a learner has asked for it before. Never translates: `pending` means it
     * hasn't been translated yet, and the page offers a "Translate this lesson" button instead.
     */
    @Get(':slug/weeks/:week/lessons/:lesson/translation')
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 60 } })
    @UseGuards(OptionalLearnerGuard)
    async translation(@Req() req: MaybeAuthed, @Param() p: LessonParams, @Query() q: LangQuery, @Res({ passthrough: true }) res: Response) {
        if (!q.lang || q.lang === 'en-IN') throw new NotFoundException('Choose a language.');
        res.setHeader('Cache-Control', 'private, no-store');
        const data = await this.service.storedTranslation(p.slug, p.week, p.lesson, q.lang, req.coachUser, q.script);
        if (!data) throw new NotFoundException('No such lesson.');
        if ('locked' in data) throw new HttpException(this.access.lockMessage(data.locked), this.access.lockStatus(data.locked));
        return { message: 'Translation.', statusCode: HttpStatus.OK, data };
    }

    /**
     * Translates the lesson because the learner pressed "Translate this lesson" (Sarvam 105B, once per lesson and
     * language, then stored for everyone). Needs an account; two new translations per account per day (429), and 503
     * for the day when the translation budget is used up.
     */
    @Post(':slug/weeks/:week/lessons/:lesson/translation')
    @HttpCode(HttpStatus.OK)
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60 * 60_000, limit: 6 } })
    async translate(@Req() req: Authed, @Param() p: LessonParams, @Query() q: LangQuery) {
        if (!q.lang || q.lang === 'en-IN') throw new NotFoundException('Choose a language.');
        const data = await this.service.translation(p.slug, p.week, p.lesson, q.lang, req.coachUser, q.script);
        if (!data) throw new NotFoundException('No such lesson.');
        if ('locked' in data) throw new HttpException(this.access.lockMessage(data.locked), this.access.lockStatus(data.locked));
        return { message: 'Translation.', statusCode: HttpStatus.OK, data };
    }

}
