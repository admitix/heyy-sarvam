"use client";
import { useEffect, useSyncExternalStore } from "react";
import { PUBLIC_API } from "@/lib/api-base";

/**
 * The learner session in the browser.
 *
 * The API keeps the session in an HttpOnly cookie (`coach_session` once signed in; an anonymous learner cookie
 * before that), so page scripts never see a token and nothing about the account is stored in the browser. API calls
 * go through coachFetch(), which sends the cookie and X-Coach-Session: 1. A cross-site form cannot set that header,
 * so the API can refuse forged writes. Whether the visitor is signed in comes from GET /coach-auth/me, asked once per
 * page and shared by every component through a small store.
 */
export const SESSION_HEADER = "X-Coach-Session";

/** fetch() for the API: sends the cookie and the session header. */
export async function coachFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set(SESSION_HEADER, "1");
  return fetch(input, { ...init, headers, credentials: "same-origin" });
}

export type CoachUser = {
  id: string;
  name: string;
  email: string;
  isEmailVerified?: boolean;
};

/** undefined until GET /coach-auth/me answers, then the account or null (signed out). */
let me: CoachUser | null | undefined;
let meRequest: Promise<CoachUser | null> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function setMe(next: CoachUser | null) {
  me = next;
  emit();
}

/** The signed-in account, fetched once per page (or again with `force`). Null when signed out or unreachable. */
export function coachMe(force = false): Promise<CoachUser | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (force) meRequest = null;
  meRequest ??= coachFetch(`${PUBLIC_API}/coach-auth/me`, { cache: "no-store" })
    .then(async (r) => {
      if (!r.ok) return null;
      const j = (await r.json().catch(() => null)) as
        | { data?: CoachUser }
        | CoachUser
        | null;
      const u = (j && "data" in j ? j.data : j) as CoachUser | null | undefined;
      return u?.id ? u : null;
    })
    .catch(() => null)
    .then((u) => {
      setMe(u);
      return u;
    });
  return meRequest;
}

/** Signed in, as far as this page knows: false until GET /coach-auth/me has answered. */
export function hasCoachSession(): boolean {
  return Boolean(me);
}

/** Whether GET /coach-auth/me has answered on this page. */
export function sessionKnown(): boolean {
  return me !== undefined;
}

export function subscribeSession(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** After a sign-in: the API has set the cookie; remember the account for this page. */
export function setCoachUser(user: CoachUser) {
  meRequest = Promise.resolve(user);
  setMe(user);
}

/** The API said the session is over (a 401): forget the account on this page. */
export function clearCoachAuth(): void {
  if (typeof window === "undefined" || me === null) return;
  meRequest = Promise.resolve(null);
  setMe(null);
}

/** Sign out: only the API can clear the HttpOnly cookie. */
export async function signOut(): Promise<void> {
  await coachFetch(`${PUBLIC_API}/coach-auth/logout`, { method: "POST" }).catch(
    () => undefined,
  );
  meRequest = Promise.resolve(null);
  setMe(null);
}

const getMe = () => me;
const serverMe = () => undefined;

/** The signed-in account in a client component: undefined while unknown (and on the server), null when signed out. */
export function useCoachUser(): CoachUser | null | undefined {
  const user = useSyncExternalStore(subscribeSession, getMe, serverMe);
  useEffect(() => {
    void coachMe();
  }, []);
  return user;
}
