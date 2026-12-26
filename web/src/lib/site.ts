/** Site-wide constants: the canonical origin, the brand line and the default share image. */

/**
 * The one trusted origin for absolute URLs the server hands back to browsers (redirect Locations).
 *
 * Never build these from the request (`req.url`, `nextUrl.origin`, Host, X-Forwarded-Host). Behind a CDN and the
 * origin proxy, `next start` sees `Host: localhost:3010`, so request-derived URLs point at localhost in production; and
 * those headers are client-influenced, so trusting them is host-header injection / open redirect. The origin comes from
 * NEXT_PUBLIC_SITE_URL (inlined at build) when it is a valid http(s) origin, else a fixed default.
 *
 * This is the ONLY reader of NEXT_PUBLIC_SITE_URL. Canonical/OG/sitemap URLs use it via `SITE_URL` below.
 */
export const PROD_ORIGIN = "https://heyy.coach";
const DEV_ORIGIN = "http://localhost:3010";

type Env = { NEXT_PUBLIC_SITE_URL?: string; NODE_ENV?: string };

export function resolvePublicOrigin(env: Env): string {
  const fallback = env.NODE_ENV === "production" ? PROD_ORIGIN : DEV_ORIGIN;
  const raw = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) return fallback;
  try {
    const u = new URL(raw);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol === "https:" || (u.protocol === "http:" && local))
      return u.origin;
  } catch {
    /* not a URL: use the default */
  }
  return fallback;
}

export const PUBLIC_ORIGIN = resolvePublicOrigin({
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  NODE_ENV: process.env.NODE_ENV,
});

/**
 * An absolute URL on the public origin for a same-site path. Throws on anything else (`//host`, `https://…`, `/\host`,
 * control characters), so it can never become an open redirect. Same rule as isSafeRedirect in auth-intent.ts.
 */
export function publicUrl(path: string, origin: string = PUBLIC_ORIGIN): string {
  if (
    !path.startsWith("/") ||
    path.startsWith("//") ||
    /[\\\u0000-\u001f\u007f]/.test(path)
  )
    throw new Error("publicUrl: not a same-site path");
  return origin + path;
}

/** The canonical origin: the one validated public origin (https; falls back to https://heyy.coach). */
export const SITE_URL = PUBLIC_ORIGIN;

export const SITE_NAME = "heyy.coach";

/** One line that says what the site is, for search results and shares. Plain words, no claims we can't back. */
export const SITE_DESCRIPTION =
  "Ask for any course in your language and start learning in minutes. Lessons, a voice tutor and graded practice in 11 Indian languages, built on Sarvam AI.";

export const OG_IMAGE = "/icon-512.png";

/** An absolute URL for a site path. */
export const absoluteUrl = (path: string) => `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}`;
