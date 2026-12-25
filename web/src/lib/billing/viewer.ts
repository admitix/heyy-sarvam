import "server-only";

import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { SERVER_API } from "@/lib/api-base";
import { ANONYMOUS, type CoachAccess, type Viewer } from "./types";

/**
 * Who is asking, on the server: the coach session cookie, checked against the API's GET /coach-billing/me. It fails
 * closed: no cookie, a bad token or an unreachable API all mean "not Pro". The API makes the real access decision
 * on every lesson, practice and Hey Coach request; this is for what the page shows.
 *
 * Answers are cached per token for 60 seconds in this process, so a learner moving between lessons costs the API
 * one call a minute.
 */

/** The HttpOnly session cookie the API sets on sign-in. */
const SESSION_COOKIE = "coach_session";
const TTL_MS = 60_000;
const MAX_ENTRIES = 5_000;
const TIMEOUT_MS = 2_500;

// One cache per server process (pages and route handlers are separate bundles, so it lives on globalThis).
const shared = globalThis as typeof globalThis & { __coachViewerCache?: Map<string, { at: number; viewer: Viewer }> };
const cache = (shared.__coachViewerCache ??= new Map<string, { at: number; viewer: Viewer }>());

/** Headers for a server call to the API on behalf of the viewer: their session, and the site's own key. */
export function apiHeaders(token: string | null): Record<string, string> {
  const h: Record<string, string> = {};
  if (token) h.Authorization = `Bearer ${token}`;
  // The site's own server is not rate-limited like a visitor (SITE_INTERNAL_KEY, shared with the API).
  if (process.env.SITE_INTERNAL_KEY) h["X-Site-Key"] = process.env.SITE_INTERNAL_KEY;
  return h;
}

/** Ask the API, with the cache in front. */
export async function viewerForToken(token: string | null): Promise<Viewer> {
  if (!token) return ANONYMOUS;
  const key = createHash("sha256").update(token).digest("hex");
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.viewer;

  let viewer: Viewer;
  try {
    const res = await fetch(`${SERVER_API}/coach-billing/me`, {
      headers: apiHeaders(token),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 401 || res.status === 403) {
      // An expired or forged token: treat as signed out, and remember it like any other answer.
      viewer = ANONYMOUS;
    } else if (!res.ok) {
      // Don't cache a failure: the next request tries again.
      return { signedIn: true, pro: false, access: null, error: true };
    } else {
      const json = (await res.json()) as { data?: CoachAccess };
      const access = json?.data ?? null;
      viewer = { signedIn: true, pro: access?.plan === "pro", access };
    }
  } catch {
    return { signedIn: true, pro: false, access: null, error: true };
  }

  if (cache.size >= MAX_ENTRIES) {
    // Drop the oldest tenth; a Map iterates in insertion order.
    let n = Math.ceil(MAX_ENTRIES / 10);
    for (const k of cache.keys()) {
      cache.delete(k);
      if (--n <= 0) break;
    }
  }
  cache.set(key, { at: Date.now(), viewer });
  return viewer;
}

/** The session token on the current request, or null. Reading the cookie makes the route dynamic. */
export async function requestToken(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value || null;
}

/** The viewer for the current request. */
export async function getViewer(): Promise<Viewer> {
  return viewerForToken(await requestToken());
}

/** Headers for anything personal the site sends: never stored by the browser cache or a CDN. */
export const PRIVATE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" } as const;
