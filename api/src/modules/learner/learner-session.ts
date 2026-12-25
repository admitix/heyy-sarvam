import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';

/**
 * Anonymous learner sessions. No account and no personal data: the first time a learner does something that is kept
 * (asks for a course, marks a lesson done, asks Hey Coach), the API gives the browser a random learner id in a
 * signed cookie.
 *
 *   heyy_learner   "<uuid>.<HMAC-SHA256(uuid)>", base64url. HttpOnly (page scripts and XSS can't read it), Secure in
 *                  production, SameSite=Lax, path /, one year. The site and the API share one origin (the site
 *                  proxies /api/v1), so it is a first-party cookie.
 *
 * Writes made with the cookie must send `X-Coach-Session: 1`. A custom header can't be sent cross-site without a CORS
 * preflight, which no other origin passes: CSRF defence on top of SameSite=Lax.
 *
 * LEARNER_SECRET signs the cookie (at least 32 characters; the API refuses to start in production without one).
 */
export const LEARNER_COOKIE = 'heyy_learner';
export const SESSION_HEADER = 'x-coach-session';
const MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function learnerSecret(env: NodeJS.ProcessEnv = process.env): string {
    const s = (env.LEARNER_SECRET || '').trim();
    if (s.length >= 32) return s;
    if (env.NODE_ENV === 'production') throw new Error('LEARNER_SECRET must be set (32+ characters) in production');
    return 'local-development-only-learner-secret-0000';
}

const sign = (id: string, secret = learnerSecret()) => createHmac('sha256', secret).update(id).digest('base64url');

export const newLearnerId = () => randomUUID();

export function encodeLearner(id: string, secret = learnerSecret()): string {
    return `${id}.${sign(id, secret)}`;
}

/** The learner id in a cookie value, or null when it is malformed or its signature does not match. */
export function decodeLearner(value: string | null | undefined, secret = learnerSecret()): string | null {
    if (!value) return null;
    const dot = value.indexOf('.');
    if (dot <= 0) return null;
    const id = value.slice(0, dot);
    const mac = value.slice(dot + 1);
    if (!UUID.test(id)) return null;
    const want = Buffer.from(sign(id, secret));
    const got = Buffer.from(mac);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
    return id;
}

/** The cookie's raw value, read from the header (the app has no cookie parser). */
export function readCookie(req: Request, name = LEARNER_COOKIE): string | null {
    const header = req.headers?.cookie;
    if (!header) return null;
    for (const part of header.split(';')) {
        const i = part.indexOf('=');
        if (i > 0 && part.slice(0, i).trim() === name) {
            try {
                return decodeURIComponent(part.slice(i + 1).trim()) || null;
            } catch {
                return null;
            }
        }
    }
    return null;
}

export function clearLearnerCookie(res: Response) {
    res.clearCookie(LEARNER_COOKIE, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
    });
}
export function setLearnerCookie(res: Response, id: string) {
    res.cookie(LEARNER_COOKIE, encodeLearner(id), {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: MAX_AGE_MS,
    });
}
