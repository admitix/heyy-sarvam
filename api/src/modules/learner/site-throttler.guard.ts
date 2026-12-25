import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';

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
