import * as dotenv from 'dotenv';
dotenv.config();

import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { json, urlencoded } from 'body-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { createContextLogger } from './logger/winston.logger';
import { learnerSecret } from './modules/learner/learner-session';

const log = createContextLogger('Bootstrap');

/** The site proxies /api/v1 on its own origin, so production needs no other origin. */
const DEFAULT_ORIGINS = ['http://localhost:3000'];

/**
 * Allowed browser origins for CORS (local development, where the site and the API run on two ports).
 * A '*' entry is dropped (credentials are enabled, so a wildcard is never valid) unless
 * NODE_ENV !== 'production', where it is kept for local development convenience.
 */
function getAllowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
    const list = env.CORS_ORIGINS
        ? env.CORS_ORIGINS.split(',')
              .map((o) => o.trim())
              .filter(Boolean)
        : DEFAULT_ORIGINS;
    return env.NODE_ENV === 'production' ? list.filter((o) => o !== '*') : list;
}

async function bootstrap() {
    // Fail fast on missing secrets instead of serving a half-working API.
    learnerSecret();
    if (!process.env.SARVAM_API_KEY) log.warn('SARVAM_API_KEY is not set: every Sarvam call will answer 503.');

    const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });

    // On Cloud Run: viewer -> Google load balancer -> Cloud Run. Counting hops from the right means a client-sent
    // X-Forwarded-For cannot spoof req.ip (which the rate limiter keys on).
    app.disable('x-powered-by');
    app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 2));
    app.use(
        helmet({
            // A JSON and audio API: nothing it returns should ever run as a page.
            contentSecurityPolicy: {
                useDefaults: false,
                directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"] },
            },
            crossOriginEmbedderPolicy: false,
            // Audio clips are played by the site (same site; kept explicit for local development on two ports).
            crossOriginResourcePolicy: { policy: 'same-site' },
        }),
    );
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    // The Stripe webhook's signature is over the exact bytes, so that route keeps the raw body (req.rawBody).
    app.use(
        json({
            limit: '1mb',
            verify: (req: any, _res, buf) => {
                if (String(req.originalUrl ?? '').startsWith('/api/v1/coach-payment/webhook')) req.rawBody = buf;
            },
        }),
    );
    app.use(urlencoded({ extended: false, limit: '256kb' }));
    app.setGlobalPrefix('api/v1');
    app.enableCors({
        origin: getAllowedOrigins(),
        credentials: true,
        methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Accept', 'Authorization', 'X-Coach-Session'],
    });
    app.enableShutdownHooks();

    const port = Number(process.env.PORT || 8080);
    await app.listen(port);
    log.info(`Application started on port ${port}`);
}
bootstrap();
