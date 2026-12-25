import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ThrottlerGuard } from '@nestjs/throttler';
import { DataSource } from 'typeorm';
import { CoachSessionService } from '../../core/account/coach-session.service';
import { SESSION_HEADER, decodeLearner, newLearnerId, readCookie, setLearnerCookie } from './learner-session';

export { AccountGuard, SignInMessage, type CoachPrincipal } from '../../core/account/account.guard';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Who is asking. A valid account session (coach_session cookie or Bearer token) wins:
 * `request.coachUser = { id, account: true, email }`. Otherwise the anonymous learner cookie:
 * `{ id, account: false }`. An anonymous cookie that holds an account's id is ignored, so signing out really signs
 * the browser out. Returns null when there is neither.
 */
async function resolveViewer(sessions: CoachSessionService, req: any, res: any) {
    const s = await sessions.check(req, res);
    if (s.ok) {
        if (s.via === 'cookie' && !SAFE.has(req.method) && req.headers[SESSION_HEADER] !== '1') {
            throw new ForbiddenException('Missing session header.');
        }
        await sessions.ensureLearner(s.id);
        return { id: s.id, account: true, email: s.email };
    }
    const id = decodeLearner(readCookie(req));
    if (id && !(await sessions.isAccount(id))) return { id, account: false };
    return null;
}

/**
 * Routes that keep something for the learner. An account session or a valid anonymous cookie identifies them;
 * without either, a new anonymous learner is created and the cookie set on this response. Sets
 * `request.coachUser = { id, account }`, which the services key everything on.
 */
@Injectable()
export class LearnerGuard implements CanActivate {
    constructor(
        @InjectDataSource() private readonly db: DataSource,
        private readonly sessions: CoachSessionService,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const req = context.switchToHttp().getRequest();
        const res = context.switchToHttp().getResponse();
        const viewer = await resolveViewer(this.sessions, req, res);
        if (viewer?.account) {
            req.coachUser = viewer;
            return true;
        }
        if (!SAFE.has(req.method) && req.headers[SESSION_HEADER] !== '1')
            throw new ForbiddenException('Missing session header.');
        let id = viewer?.id ?? null;
        if (id) {
            // A cookie whose learner row is gone (database reset) gets a new learner.
            const [row] = await this.db.query('SELECT 1 FROM learners WHERE id = $1', [id]);
            if (!row) id = null;
        }
        if (!id) {
            id = newLearnerId();
            await this.db.query('INSERT INTO learners (id) VALUES ($1)', [id]);
            setLearnerCookie(res, id);
        }
        req.coachUser = { id, account: false };
        return true;
    }
}

/** Public routes that read the viewer when there is one (never creates an anonymous learner). */
@Injectable()
export class OptionalLearnerGuard implements CanActivate {
    constructor(private readonly sessions: CoachSessionService) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const req = context.switchToHttp().getRequest();
        const viewer = await resolveViewer(this.sessions, req, context.switchToHttp().getResponse());
        if (viewer) req.coachUser = viewer;
        return true;
    }
}

/**
 * Rate limits per learner as well as per IP (the global guard): a shared school or office network is not one shared
 * quota. Listed after LearnerGuard (or AccountGuard) so `request.coachUser` is set. Counters are in memory, per
 * instance.
 */
@Injectable()
export class LearnerThrottlerGuard extends ThrottlerGuard {
    protected async getTracker(request: Record<string, any>): Promise<string> {
        const id = request?.coachUser?.id;
        return id ? `learner:${id}` : `learner-ip:${request?.ip}`;
    }
}
