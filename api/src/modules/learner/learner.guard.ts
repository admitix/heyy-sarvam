import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ThrottlerGuard } from '@nestjs/throttler';
import { DataSource } from 'typeorm';
import { SESSION_HEADER, decodeLearner, newLearnerId, readCookie, setLearnerCookie } from './learner-session';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Routes that keep something for the learner. A valid cookie identifies them; without one, a new anonymous learner is
 * created and the cookie set on this response. Sets `request.coachUser = { id }`, which the services key everything on.
 */
@Injectable()
export class LearnerGuard implements CanActivate {
    constructor(@InjectDataSource() private readonly db: DataSource) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const req = context.switchToHttp().getRequest();
        if (!SAFE.has(req.method) && req.headers[SESSION_HEADER] !== '1') throw new ForbiddenException('Missing session header.');
        let id = decodeLearner(readCookie(req));
        if (id) {
            // A cookie whose learner row is gone (database reset) gets a new learner.
            const [row] = await this.db.query('SELECT 1 FROM learners WHERE id = $1', [id]);
            if (!row) id = null;
        }
        if (!id) {
            id = newLearnerId();
            await this.db.query('INSERT INTO learners (id) VALUES ($1)', [id]);
            setLearnerCookie(context.switchToHttp().getResponse(), id);
        }
        req.coachUser = { id };
        return true;
    }
}

/** Public routes that read the learner when there is one (never creates one). */
@Injectable()
export class OptionalLearnerGuard implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
        const req = context.switchToHttp().getRequest();
        const id = decodeLearner(readCookie(req));
        if (id) req.coachUser = { id };
        return true;
    }
}

/**
 * Rate limits per learner as well as per IP (the global guard): a shared school or office network is not one shared
 * quota. Listed after LearnerGuard so `request.coachUser` is set. Counters are in memory, per instance.
 */
@Injectable()
export class LearnerThrottlerGuard extends ThrottlerGuard {
    protected async getTracker(request: Record<string, any>): Promise<string> {
        const id = request?.coachUser?.id;
        return id ? `learner:${id}` : `learner-ip:${request?.ip}`;
    }
}
