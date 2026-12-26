import {
    BadRequestException,
    Body,
    Controller,
    Delete,
    Get,
    HttpException,
    Inject,
    HttpStatus,
    NotFoundException,
    Param,
    Post,
    Query,
    Req,
    Res,
    UploadedFile,
    UseGuards,
    UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { createContextLogger } from 'src/logger/winston.logger';
import { AccountGuard, LearnerGuard, LearnerThrottlerGuard, SignInMessage } from '../access/access.guard';
import { ACCESS_POLICY, type AccessPolicy } from '../access/access-policy';
import { readClarifyConfig } from './clarify.config';
import { ClarifyEvent, CoachClarifyService, isRefusal } from './coach-clarify.service';
import { ClarifyAskDto, ClarifyFeedbackDto, ClarifyNotesQueryDto, ClarifyTextNoteDto, NoteIdParam } from './dto/clarify.dto';

const log = createContextLogger('CoachClarify');
const HEARTBEAT_MS = 15_000;
const AUDIO_TYPES = /^(audio\/(webm|ogg|mp4|mpeg|wav|x-wav|aac|x-m4a|mp4a-latm)|video\/webm|application\/ogg)(;.*)?$/;

/**
 * "Hey Coach": a learner's question on a lesson, typed or spoken in their language, answered on a board. The browser
 * never talks to Sarvam; this controller is the only path, and the key stays on the server.
 *
 * POST /ask is a server-sent-event stream (stage, transcript, then declined | result | error), because a new
 * clarification takes 15 to 40 seconds. Refusals that need no model call (401, 429, 503, daily cap) are plain JSON.
 * Errors are written with res.status(), never thrown as 500s, so the global filter never mails the learner's question.
 *
 * Asking and notes need an account; on lessons from week 2 they need Pro (402).
 */
@Controller('coach/clarify')
@SignInMessage('Sign in to ask Hey Coach.')
export class CoachClarifyController {
    constructor(
        private readonly service: CoachClarifyService,
        @Inject(ACCESS_POLICY) private readonly access: AccessPolicy,
    ) {}

    @Get('status')
    @UseGuards(LearnerGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 30 } })
    async status(@Req() req: { coachUser: { id: string; account: boolean } }) {
        const data = { ...(await this.service.status(req.coachUser.id)), signedIn: req.coachUser.account };
        return { message: 'Hey Coach status.', statusCode: HttpStatus.OK, data };
    }

    @Post('ask')
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: () => readClarifyConfig().rpm } })
    @UseInterceptors(
        FileInterceptor('audio', {
            limits: { fileSize: 20 * 1024 * 1024, files: 1, fields: 5 },
            fileFilter: (_req, file, cb) =>
                AUDIO_TYPES.test(file.mimetype ?? '')
                    ? cb(null, true)
                    : cb(new BadRequestException('Only audio recordings are accepted'), false),
        }),
    )
    async ask(
        @Req() req: { coachUser: { id: string } },
        @Body() dto: ClarifyAskDto,
        @UploadedFile() file: Express.Multer.File | undefined,
        @Res() res: Response,
    ) {
        let prepared;
        try {
            prepared = await this.service.prepare(req.coachUser.id, {
                lessonKey: dto.lessonKey,
                chapterId: dto.chapterId,
                text: dto.text,
                lang: dto.lang,
                script: dto.script,
                audio: file ? { buffer: file.buffer, mimetype: file.mimetype.split(';')[0] } : undefined,
            });
        } catch (err) {
            log.error('clarify prepare failed', { error: err?.name ?? 'Error' });
            return res
                .status(HttpStatus.INTERNAL_SERVER_ERROR)
                .json({ statusCode: HttpStatus.INTERNAL_SERVER_ERROR, code: 'internal', message: 'Something went wrong. Try again.' });
        }
        if (isRefusal(prepared)) return res.status(prepared.status).json(prepared.body);

        res.status(HttpStatus.OK);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();

        const upstream = new AbortController();
        let finished = false;
        const timer = setTimeout(() => upstream.abort('timeout'), this.service.cfg.timeoutMs);
        const write = (chunk: string) => {
            if (res.writableEnded || res.destroyed) return false;
            res.write(chunk);
            return true;
        };
        const send = (ev: ClarifyEvent) => write(`event: ${ev.event}\ndata: ${JSON.stringify(ev.data)}\n\n`);
        const heartbeat = setInterval(() => write(': ping\n\n'), HEARTBEAT_MS);
        // A learner who closes the board does not cancel the work: the clarification is still saved to their notes.
        res.on('close', () => {
            if (!finished) log.info('clarify client left early');
        });

        try {
            for await (const ev of this.service.run(prepared, upstream.signal)) send(ev);
        } catch (err) {
            log.error('clarify stream failed', { error: err?.name ?? 'Error' });
            send({ event: 'error', data: { code: 'internal', message: 'Something went wrong. Try again.' } });
        } finally {
            finished = true;
            clearTimeout(timer);
            clearInterval(heartbeat);
            if (!res.writableEnded && !res.destroyed) res.end();
        }
    }

    @Get('notes')
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 60 } })
    async notes(@Req() req: { coachUser: { id: string } }, @Query() q: ClarifyNotesQueryDto) {
        return { message: 'Notes.', statusCode: HttpStatus.OK, data: await this.service.notes(req.coachUser.id, q.lessonKey) };
    }

    @Post('notes')
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 20 } })
    async addNote(@Req() req: { coachUser: { id: string } }, @Body() dto: ClarifyTextNoteDto) {
        const week = this.access.lessonKeyWeek(dto.lessonKey);
        if (week && this.access.needsPro(week) && !(await this.access.isPro(req.coachUser.id))) {
            throw new HttpException('Notes on this lesson come with Pro.', HttpStatus.PAYMENT_REQUIRED);
        }
        const saved = await this.service.addText(req.coachUser.id, dto.lessonKey, dto.chapterId ?? null, dto.text);
        if (!saved) throw new BadRequestException('Notes are not available on this lesson, or you have too many.');
        return { message: 'Note saved.', statusCode: HttpStatus.CREATED, data: saved };
    }

    @Delete('notes/:id')
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 30 } })
    async removeNote(@Req() req: { coachUser: { id: string } }, @Param() p: NoteIdParam) {
        if (!(await this.service.remove(req.coachUser.id, p.id))) throw new NotFoundException('Note not found');
        return { message: 'Note removed.', statusCode: HttpStatus.OK, data: { id: p.id } };
    }

    @Post('notes/:id/feedback')
    @UseGuards(AccountGuard, LearnerThrottlerGuard)
    @SkipThrottle({ default: false })
    @Throttle({ default: { ttl: 60_000, limit: 30 } })
    async feedback(@Req() req: { coachUser: { id: string } }, @Param() p: NoteIdParam, @Body() dto: ClarifyFeedbackDto) {
        if (!(await this.service.feedback(req.coachUser.id, p.id, dto.helpful))) throw new NotFoundException('Note not found');
        return { message: 'Thanks.', statusCode: HttpStatus.OK, data: { id: p.id, helpful: dto.helpful } };
    }

    /**
     * Clip bytes in local mode (CLARIFY_AUDIO_STORE=local). Public: an <audio> element sends no custom headers, and
     * clip paths are random clarification ids. In gcs mode clips come from the media bucket and this answers 404.
     */
    @Get('audio/:id/:file')
    @Throttle({ default: { ttl: 60_000, limit: 240 } })
    async audio(@Param('id') id: string, @Param('file') file: string, @Res() res: Response) {
        const mp3 = await this.service.audio(id, file);
        if (!mp3) return res.status(HttpStatus.NOT_FOUND).json({ statusCode: 404, message: 'Not found' });
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.setHeader('Accept-Ranges', 'none');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        return res.end(mp3);
    }
}
