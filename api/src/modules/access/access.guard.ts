import {
    CanActivate,
    Global,
    DynamicModule,
    ExecutionContext,
    ForbiddenException,
    Inject,
    Injectable,
    Module,
    NestInterceptor,
    CallHandler,
    Provider,
    SetMetadata,
    UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectDataSource } from '@nestjs/typeorm';
import { ThrottlerGuard } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import { DataSource } from 'typeorm';
import { Observable } from 'rxjs';
import { personContext } from '../../services/sarvam/budget';
import { SESSION_HEADER, decodeLearner, newLearnerId, readCookie, setLearnerCookie } from '../learner/learner-session';
import { ACCESS_POLICY, OpenAccessPolicy, type AccessPolicy, type CoachPrincipal } from './access-policy';
import { UsageLimits } from './usage-limits';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const SIGN_IN_MESSAGE = 'accountGuard:message';

/** The 401 message AccountGuard answers with on this route (default "Sign in to continue."). */
export const SignInMessage = (message: string) => SetMetadata(SIGN_IN_MESSAGE, message);

/** Cookie-authenticated writes must send `X-Coach-Session: 1` (a custom header forces a CORS preflight). */
function requireSessionHeader(req: any) {
    if (!SAFE.has(req.method) && req.headers[SESSION_HEADER] !== '1') throw new ForbiddenException('Missing session header.');
}

/**
 * Who is asking. A valid account session (coach_session cookie or Bearer token) wins:
 * `{ id, account: true, email }`. Otherwise the anonymous learner cookie: `{ id, account: false }`. An anonymous
 * cookie that holds an account's id is ignored, so signing out really signs the browser out. Null when there is
 * neither.
 */
async function resolveViewer(policy: AccessPolicy, req: any, res: any): Promise<CoachPrincipal | null> {
    const s = await policy.session(req, res);
    if (s.ok) {
        if (s.via === 'cookie') requireSessionHeader(req);
        await policy.ensureLearner(s.id);
        return { id: s.id, account: true, email: s.email };
    }
    const id = decodeLearner(readCookie(req));
    if (id && !(await policy.hasAccount(id))) return { id, account: false };
    return null;
}

/**
 * The anonymous learner of this request: the cookie's learner when its row exists, otherwise a new learner with the
 * cookie set on this response. Writes must send the session header.
 */
async function anonymousLearner(db: DataSource, req: any, res: any, known: string | null): Promise<CoachPrincipal> {
    requireSessionHeader(req);
    let id = known;
    if (id) {
        // A cookie whose learner row is gone (database reset) gets a new learner.
        const [row] = await db.query('SELECT 1 FROM learners WHERE id = $1', [id]);
        if (!row) id = null;
    }
    if (!id) {
        id = newLearnerId();
        await db.query('INSERT INTO learners (id) VALUES ($1)', [id]);
        setLearnerCookie(res, id);
    }
    return { id, account: false };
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
        @Inject(ACCESS_POLICY) private readonly policy: AccessPolicy,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const req = context.switchToHttp().getRequest();
        const res = context.switchToHttp().getResponse();
        const viewer = await resolveViewer(this.policy, req, res);
        req.coachUser = viewer?.account ? viewer : await anonymousLearner(this.db, req, res, viewer?.id ?? null);
        return true;
    }
}

/** Public routes that read the viewer when there is one (never creates an anonymous learner). */
@Injectable()
export class OptionalLearnerGuard implements CanActivate {
    constructor(@Inject(ACCESS_POLICY) private readonly policy: AccessPolicy) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const req = context.switchToHttp().getRequest();
        const viewer = await resolveViewer(this.policy, req, context.switchToHttp().getResponse());
        if (viewer) req.coachUser = viewer;
        return true;
    }
}

/**
 * Routes that need a signed-in account when the policy has accounts: sets `request.coachUser = { id, account: true,
 * email }` and makes sure the account's learner row exists, or answers 401. Cookie-authenticated writes must send
 * `X-Coach-Session: 1`. Without accounts the anonymous learner passes, exactly as with LearnerGuard.
 */
@Injectable()
export class AccountGuard implements CanActivate {
    constructor(
        @InjectDataSource() private readonly db: DataSource,
        @Inject(ACCESS_POLICY) private readonly policy: AccessPolicy,
        private readonly reflector: Reflector,
    ) {}

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const req = context.switchToHttp().getRequest();
        const res = context.switchToHttp().getResponse();
        if (!this.policy.accounts) {
            const id = decodeLearner(readCookie(req));
            req.coachUser = await anonymousLearner(this.db, req, res, id);
            return true;
        }
        const s = await this.policy.session(req, res);
        if (s.ok === false) {
            const { reason } = s;
            if (reason === 'expired') throw new UnauthorizedException('Your session has expired. Sign in again.');
            if (reason === 'type') throw new UnauthorizedException('This endpoint expects a coach account token.');
            const message = this.reflector.getAllAndOverride<string>(SIGN_IN_MESSAGE, [
                context.getHandler(),
                context.getClass(),
            ]);
            throw new UnauthorizedException(message || 'Sign in to continue.');
        }
        // CSRF: a cookie arrives on its own, so cookie-authenticated writes must prove they come from our scripts.
        if (s.via === 'cookie') requireSessionHeader(req);
        await this.policy.ensureLearner(s.id);
        req.coachUser = { id: s.id, account: true, email: s.email } satisfies CoachPrincipal;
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

/**
 * The global per-IP limiter, except for the site's own server: its page renders all come from a few Cloud Run egress
 * addresses, so they would share one IP's quota. The site proves it is the site with X-Site-Key (SITE_INTERNAL_KEY, a
 * secret shared by the two services). Visitors never see the key.
 */
@Injectable()
export class SiteThrottlerGuard extends ThrottlerGuard {
    protected async shouldSkip(context: ExecutionContext): Promise<boolean> {
        const want = (process.env.SITE_INTERNAL_KEY || '').trim();
        if (want.length < 32) return super.shouldSkip(context);
        const got = context.switchToHttp().getRequest()?.headers?.['x-site-key'];
        if (typeof got === 'string' && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want))) return true;
        return super.shouldSkip(context);
    }
}

/**
 * Sets the person every Sarvam call of this request counts toward (budget.ts personContext, for
 * PERSON_SARVAM_CAP_INR): the guards' `request.coachUser` (the signed-in account, else the anonymous learner), else a
 * valid learner cookie, else none. Global; interceptors run after guards. The handler runs inside the context, so
 * streamed answers (Hey Coach's server-sent events, written from the handler) count too.
 */
@Injectable()
export class PersonContextInterceptor implements NestInterceptor {
    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
        if (context.getType() !== 'http') return next.handle();
        const req = context.switchToHttp().getRequest();
        let person: string | null = typeof req?.coachUser?.id === 'string' ? req.coachUser.id : null;
        if (!person) {
            try {
                person = decodeLearner(readCookie(req)) ?? null;
            } catch {
                person = null;
            }
        }
        const store = { person: person ? person.slice(0, 64) : null };
        return new Observable((subscriber) => personContext.run(store, () => next.handle().subscribe(subscriber)));
    }
}
const GUARDS = [LearnerGuard, OptionalLearnerGuard, AccountGuard, LearnerThrottlerGuard, UsageLimits];

/**
 * The learner guards, the per-account usage limits and the access policy, for every module (global). forRoot(true) leaves ACCESS_POLICY to a
 * global module that provides it (the private billing module); forRoot(false) provides OpenAccessPolicy.
 */
@Global()
@Module({})
export class AccessModule {
    static forRoot(policyProvidedElsewhere: boolean): DynamicModule {
        const policy: Provider[] = policyProvidedElsewhere ? [] : [{ provide: ACCESS_POLICY, useClass: OpenAccessPolicy }];
        return {
            module: AccessModule,
            providers: [...GUARDS, ...policy],
            exports: [...GUARDS, ...(policyProvidedElsewhere ? [] : [ACCESS_POLICY])],
        };
    }
}
