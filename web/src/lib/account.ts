"use client";
import { useEffect, useState } from "react";
import { PUBLIC_API } from "@/lib/api-base";
import { coachFetch } from "@/lib/session";

export type Account = { email: string; name: string | null };
const EVENT = "heyy-account";

/** The signed-in account, or null (most learners never sign in: the anonymous session keeps their progress). */
export function useAccount(): Account | null | undefined {
  const [a, setA] = useState<Account | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch(`${PUBLIC_API}/account/me`, { credentials: "same-origin", cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => alive && setA((j?.data as Account | null) ?? null))
        .catch(() => alive && setA(null));
    void load();
    window.addEventListener(EVENT, load);
    return () => {
      alive = false;
      window.removeEventListener(EVENT, load);
    };
  }, []);
  return a;
}

export async function signIn(email: string, password: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const r = await coachFetch(`${PUBLIC_API}/account/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  }).catch(() => null);
  if (!r) return { ok: false, message: "We could not reach heyy.coach. Check your connection." };
  if (r.ok) {
    window.dispatchEvent(new Event(EVENT));
    return { ok: true };
  }
  if (r.status === 429) return { ok: false, message: "Too many tries. Wait a few minutes and try again." };
  if (r.status === 401) return { ok: false, message: "That email and password do not match an account." };
  return { ok: false, message: "Something went wrong. Try again in a moment." };
}

export async function signOut() {
  await coachFetch(`${PUBLIC_API}/account/logout`, { method: "POST" }).catch(() => null);
  window.dispatchEvent(new Event(EVENT));
}

/** A same-site path to go back to after signing in; anything else goes home. */
export const safeRedirect = (v: string | null | undefined) => (v && /^\/(?!\/)[^\s\\]*$/.test(v) ? v : "/");
