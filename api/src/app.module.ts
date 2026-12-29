import { ArgumentsHost, Catch, Controller, DynamicModule, ExceptionFilter, Get, HttpException, HttpStatus, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { SkipThrottle, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CoachClarifyModule } from './modules/coach_clarify/coach-clarify.module';
import { CoursesModule } from './modules/courses/courses.module';
import { AccessModule, PersonContextInterceptor, SiteThrottlerGuard } from './modules/access/access.guard';
import { createContextLogger } from './logger/winston.logger';
import { sarvamConfigured } from './services/sarvam/sarvam';
import { BudgetError, SarvamLedgerStore } from './services/sarvam/budget';
import { logRoute } from './services/ai/router';

/**
 * Accounts and Pro billing live in the private submodule src/core. When it is checked out, its AccountModule and
 * BillingModule load and BillingModule provides the access policy; without it every feature is open to the anonymous
 * learner (OpenAccessPolicy). Only a missing submodule falls back: an error inside it still fails the start.
 */
function privateModules(): DynamicModule['imports'] {
    const load = (path: string, name: string) => {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            return require(path)[name];
        } catch (err: any) {
            if (err?.code === 'MODULE_NOT_FOUND' && String(err.message).includes(`'${path}'`)) return null;
            throw err;
        }
    };
    const account = load('./core/account/account.module', 'AccountModule');
    const billing = load('./core/billing/billing.module', 'BillingModule');
    const log = createContextLogger('Access');
    if (account && billing) {
        log.info('Accounts and billing are on (private modules loaded).');
        return [account, billing];
    }
    log.warn('Accounts and billing are off (src/core is not present): every lesson is open to anonymous learners.');
    return [];
}
const PRIVATE = privateModules();
// Which provider answers model calls (AI_ROUTE, and the fallback the private core registers), logged once.
logRoute();

const errorLog = createContextLogger('ExceptionFilter');

/**
 * One JSON shape for every HTTP error. The client gets the message the code chose to show; 5xx bodies never carry
 * internal detail. The log gets method, path and status (never the request body, which can hold a learner's words).
 */
@Catch(HttpException)
export class CustomExceptionFilter implements ExceptionFilter {
    catch(exception: HttpException, host: ArgumentsHost) {
        const ctx = host.switchToHttp();
        const response = ctx.getResponse();
        const request = ctx.getRequest();
        const status = exception.getStatus() || HttpStatus.INTERNAL_SERVER_ERROR;
        const body = exception.getResponse();
        const raw =
            typeof body === 'object' && body && 'message' in body ? (body as { message: unknown }).message : body;
        // A Sarvam budget refusal (503) keeps its plain message; other 5xx bodies never carry detail.
        const budget = exception instanceof BudgetError;
        const message = status >= 500 && !budget ? 'Something went wrong. Try again.' : String(Array.isArray(raw) ? raw[0] : raw);

        if (budget) errorLog.warn(`${request.method} ${request.path} ${status}`, { reason: (exception as BudgetError).reason });
        else if (status >= 500) errorLog.error(`${request.method} ${request.path} ${status}`, { stack: exception.stack });
        else if (status !== 404) errorLog.warn(`${request.method} ${request.path} ${status}`, { message });

        // A route's own refusal code (e.g. "signin", "budget") is kept: the site decides what to show by it.
        const code = typeof body === 'object' && body && typeof (body as { code?: unknown }).code === 'string' ? (body as { code: string }).code : null;
        response.status(status).json({
            error: true,
            statusCode: status,
            messageCode: HttpStatus[status] || 'DEFAULT',
            message,
            ...(code && /^[a-z_]{1,32}$/.test(code) ? { code } : {}),
        });
    }
}

/** Liveness for Cloud Run and the uptime check. Says whether Sarvam is configured, never the key. */
@Controller('health')
export class HealthController {
    @Get()
    @SkipThrottle()
    health() {
        return { ok: true, sarvam: sarvamConfigured() };
    }
}

@Module({
    controllers: [HealthController],
    imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        // The course worker and other timers run only where CRON_ENABLED isn't 'false' (one instance).
        ...(process.env.CRON_ENABLED === 'false' ? [] : [ScheduleModule.forRoot()]),
        // One global limiter per IP, tightened per route with @Throttle({ default: ... }). Do not add a second named
        // limiter: ThrottlerGuard applies every registered one to every route.
        ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 120 }]),
        TypeOrmModule.forRoot({
            type: 'postgres',
            host: process.env.DB_HOST,
            port: Number(process.env.DB_PORT || 5432),
            username: process.env.DB_USERNAME,
            password: process.env.DB_PASSWORD,
            database: process.env.DB_NAME,
            entities: [__dirname + '/**/*.entity{.ts,.js}'],
            migrations: [__dirname + '/migrations/*{.ts,.js}'],
            // The schema comes from migrations only.
            synchronize: false,
            ssl:
                process.env.DB_SSL === 'true'
                    ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' }
                    : false,
            logging: false,
        }),
        ...PRIVATE,
        AccessModule.forRoot(PRIVATE.length > 0),
        CoachClarifyModule,
        CoursesModule,
    ],
    providers: [
        // Points the Sarvam rupee ledger at Postgres, in the API and the worker alike.
        SarvamLedgerStore,
        { provide: APP_FILTER, useClass: CustomExceptionFilter },
        { provide: APP_GUARD, useClass: SiteThrottlerGuard },
        // The person each request's Sarvam calls count toward (PERSON_SARVAM_CAP_INR); after the guards.
        { provide: APP_INTERCEPTOR, useClass: PersonContextInterceptor },
    ],
})
export class AppModule {}
