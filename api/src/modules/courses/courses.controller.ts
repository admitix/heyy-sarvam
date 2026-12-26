import { Body, Controller, Get, HttpCode, HttpException, HttpStatus, Inject, NotFoundException, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { AccountGuard, LearnerGuard, LearnerThrottlerGuard, OptionalLearnerGuard } from '../access/access.guard';
import { ACCESS_POLICY, type AccessPolicy } from '../access/access-policy';
import { CourseNarrationService, isVoice } from './course-narration.service';
import { CourseProgressService } from './course-progress.service';
import { CoursesService } from './courses.service';
import { AnswerDto, CatalogueQueryDto, CourseRequestDto, CourseSlugParam, DrillParams, LangQuery, LessonParams, TaskParams, WeekParams } from './dto/courses.dto';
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

    @Post(':slug/weeks/:week/practice/:kind')
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 10 } })
    async task(@Req() req: Authed, @Param() p: TaskParams, @Body() dto: AnswerDto) {
        return { message: 'Reviewed.', statusCode: HttpStatus.OK, data: unwrap(await this.progress.submitTask(req.coachUser.id, p.slug, p.week, p.kind, dto.answer)) };
    }

    /**
     * One tutor line's audio in a language, made on first request (Sarvam Translate + Bulbul) and stored. Public: an
     * audio fetch carries no session, and only lines in the lesson's own plan can be spoken. Declared before ':slug'
     * so the static prefix wins.
     */
    @Get('narration/:lesson/:voice/:clip')
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 300 } })
    async narrationClip(@Param('lesson') lesson: string, @Param('voice') voice: string, @Param('clip') clip: string, @Res() res: Response) {
        const key = clip.match(/^([0-9a-f]{16})\.mp3$/)?.[1];
        if (!UUID.test(lesson) || !isVoice(voice) || !key) return res.status(HttpStatus.NOT_FOUND).json({ statusCode: 404, message: 'Not found' });
        try {
            const mp3 = await this.narration.clip(lesson, voice, key);
            if (!mp3) return res.status(HttpStatus.NOT_FOUND).json({ statusCode: 404, message: 'Not found' });
            res.setHeader('Content-Type', 'audio/mpeg');
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
            return res.end(mp3);
        } catch (err: any) {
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
        const data = await this.service.storedTranslation(p.slug, p.week, p.lesson, q.lang, req.coachUser);
        if (!data) throw new NotFoundException('No such lesson.');
        if ('locked' in data) throw new HttpException(this.access.lockMessage(data.locked), this.access.lockStatus(data.locked));
        return { message: 'Translation.', statusCode: HttpStatus.OK, data };
    }

    /**
     * Translates the lesson because the learner pressed "Translate this lesson" (Sarvam Translate, once per lesson and
     * language, then stored for everyone). Needs an account, a few per learner per hour, and stops for the day when the
     * Sarvam budget is used up.
     */
    @Post(':slug/weeks/:week/lessons/:lesson/translation')
    @HttpCode(HttpStatus.OK)
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60 * 60_000, limit: 6 } })
    async translate(@Req() req: Authed, @Param() p: LessonParams, @Query() q: LangQuery) {
        if (!q.lang || q.lang === 'en-IN') throw new NotFoundException('Choose a language.');
        const data = await this.service.translation(p.slug, p.week, p.lesson, q.lang, req.coachUser);
        if (!data) throw new NotFoundException('No such lesson.');
        if ('locked' in data) throw new HttpException(this.access.lockMessage(data.locked), this.access.lockStatus(data.locked));
        if ('overBudget' in data)
            throw new HttpException('Translations are paused for today. Please try again tomorrow.', HttpStatus.SERVICE_UNAVAILABLE);
        return { message: 'Translation.', statusCode: HttpStatus.OK, data };
    }

}
