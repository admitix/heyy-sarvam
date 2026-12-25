import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CustomExceptionFilter } from './exceptions.filter';
import { CoachClarifyModule } from './modules/coach_clarify/coach-clarify.module';
import { CoursesModule } from './modules/courses/courses.module';
import { HealthController } from './modules/health/health.controller';
import { LearnerModule } from './modules/learner/learner.module';
import { SiteThrottlerGuard } from './modules/learner/site-throttler.guard';
import { AccountModule } from './core/account/account.module';
import { BillingModule } from './core/billing/billing.module';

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
        LearnerModule,
        AccountModule,
        BillingModule,
        CoachClarifyModule,
        CoursesModule,
    ],
    providers: [
        { provide: APP_FILTER, useClass: CustomExceptionFilter },
        { provide: APP_GUARD, useClass: SiteThrottlerGuard },
    ],
})
export class AppModule {}
