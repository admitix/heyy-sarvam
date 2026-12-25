"use client";
/**
 * The learner session is an HttpOnly cookie the API sets on the first write (no account needed). Writes carry
 * X-Coach-Session: 1, which a cross-site form cannot set, so the API can refuse forged requests.
 */
export const SESSION_HEADER = "X-Coach-Session";
/** fetch() for the API: sends the cookie and the session header. */
export async function coachFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set(SESSION_HEADER, "1");
  return fetch(input, { ...init, headers, credentials: "same-origin" });
}
/** Every visitor can learn: the API creates an anonymous learner when needed. */
export function hasCoachSession(): boolean {
  return true;
}
/** Nothing is stored in the browser for the session, so there is nothing to clear. */
export function clearCoachAuth(): void {}
