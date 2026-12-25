"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { PUBLIC_API } from "@/lib/api-base";
import { clearCoachAuth, coachFetch, coachMe, subscribeSession } from "@/lib/session";
import { isCurrency, type CoachAccess, type Currency, type OfferId } from "./types";

/**
 * The browser's view of the learner's plan, for showing locks and prices. Never the access decision: the server
 * decides what it sends (src/lib/billing/viewer.ts) and the API decides what it charges and runs.
 *
 * One fetch of GET /coach-billing/me per page load once GET /coach-auth/me says who is signed in, again when the
 * tab regains focus (at most once a minute), and on demand after checkout.
 */

export type ClientPlan =
  | { state: "loading" }
  | { state: "signed-out" }
  | { state: "signed-in"; access: CoachAccess | null; pro: boolean; error?: boolean };

const REFRESH_MS = 60_000;

let current: ClientPlan = { state: "loading" };
let lastFetch = 0;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Mirror the plan on <html data-plan> (v2.css reads it for every `.lv2-pro-lock`). Loading and errors leave it. */
function mirror(next: ClientPlan) {
  if (typeof document === "undefined") return;
  const v =
    next.state === "signed-out"
      ? "anon"
      : next.state === "signed-in" && next.pro
        ? "pro"
        : next.state === "signed-in" && !next.error
          ? "free"
          : null;
  if (v) document.documentElement.dataset.plan = v;
}
function set(next: ClientPlan) {
  current = next;
  mirror(next);
  listeners.forEach((l) => l());
}

async function authed<T>(
  path: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; data: T | null; message: string | null }> {
  let res: Response;
  try {
    res = await coachFetch(`${PUBLIC_API}${path}`, {
      cache: "no-store",
      ...init,
      headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
  } catch {
    return { ok: false, status: 0, data: null, message: "We couldn’t reach the server. Check your connection and try again." };
  }
  let json: { data?: T; message?: string } = {};
  try {
    json = await res.json();
  } catch {
    /* not JSON */
  }
  if (res.status === 401) clearCoachAuth();
  return { ok: res.ok, status: res.status, data: (json?.data ?? null) as T | null, message: json?.message ?? null };
}

/** Fetch the plan now (deduplicated). */
export function refreshPlan(force = false): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (inflight) return inflight;
  if (!force && current.state !== "loading" && !(current.state === "signed-in" && current.error) && Date.now() - lastFetch < REFRESH_MS)
    return Promise.resolve();
  inflight = (async () => {
    const user = await coachMe(force);
    if (!user) {
      lastFetch = Date.now();
      set({ state: "signed-out" });
      return;
    }
    const r = await authed<CoachAccess>("/coach-billing/me");
    lastFetch = Date.now();
    if (r.status === 401) set({ state: "signed-out" });
    else if (!r.ok || !r.data)
      // Keep whatever we showed, marked as unconfirmed.
      set(current.state === "signed-in" ? { ...current, error: true } : { state: "signed-in", access: null, pro: false, error: true });
    else set({ state: "signed-in", access: r.data, pro: r.data.plan === "pro" });
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onFocus = () => void refreshPlan();
  window.addEventListener("focus", onFocus);
  // A sign-in or sign-out on this page: ask again.
  const offSession = subscribeSession(() => void refreshPlan(true));
  return () => {
    listeners.delete(cb);
    window.removeEventListener("focus", onFocus);
    offSession();
  };
}

const LOADING: ClientPlan = { state: "loading" };

/** The learner's plan in a client component. "loading" on the server and the first paint. */
export function usePlan(): ClientPlan {
  const plan = useSyncExternalStore(subscribe, () => current, () => LOADING);
  useEffect(() => {
    void refreshPlan();
  }, []);
  return plan;
}

/**
 * What a component needs to choose between "locked" and "open": `known` is false until the plan is confirmed
 * (render a placeholder, never the free state), `pro` is true only for a live Pro plan.
 */
export function useEntitlement(): { known: boolean; pro: boolean } {
  const plan = usePlan();
  if (plan.state === "signed-out") return { known: true, pro: false };
  if (plan.state === "signed-in" && (plan.access || !plan.error)) return { known: true, pro: plan.pro };
  return { known: false, pro: false };
}

/* ── Billing actions ────────────────────────────────────────────────── */

/** Opens a Stripe embedded Checkout session for one offer; resolves to its client secret. */
export async function startCheckout(offer: OfferId): Promise<string> {
  const r = await authed<{ id: string; clientSecret: string }>("/coach-billing/checkout", {
    method: "POST",
    body: JSON.stringify({ offer }),
  });
  if (!r.ok || !r.data?.clientSecret) {
    throw new Error(
      r.status === 401
        ? "Your session has ended. Sign in again to continue."
        : r.message || "We couldn’t start checkout. Please try again.",
    );
  }
  return r.data.clientSecret;
}

export async function openPortal(): Promise<void> {
  const r = await authed<{ url: string }>("/coach-billing/portal", { method: "POST" });
  if (!r.ok || !r.data?.url) throw new Error(r.message || "We couldn’t open billing. Please try again.");
  window.location.assign(r.data.url);
}

export async function checkoutStatus(id: string) {
  return authed<{ status: string | null; paymentStatus: string | null; offer: string | null }>(
    `/coach-billing/session/${encodeURIComponent(id)}`,
  );
}

/* ── Currency ───────────────────────────────────────────────────────── */

const CURRENCY_KEY = "heyy-currency";

/** Rupees for a browser on Indian time, US dollars elsewhere. Only the default: the visitor can switch. */
function guessCurrency(): Currency {
  try {
    const saved = localStorage.getItem(CURRENCY_KEY);
    if (isCurrency(saved)) return saved;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz === "Asia/Kolkata" || tz === "Asia/Calcutta" ? "inr" : "usd";
  } catch {
    return "usd";
  }
}

/**
 * The currency prices are shown and charged in, with a setter for the USD/INR switch. `initial` (from ?c=) wins
 * over the guess. This only picks the offer; Stripe charges what the API's catalogue says for it.
 */
export function useCurrency(initial?: Currency | null): [Currency | null, (c: Currency) => void] {
  const [currency, setCurrency] = useState<Currency | null>(initial ?? null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the guess reads the browser (timezone, storage)
    if (!initial) setCurrency(guessCurrency());
  }, [initial]);
  const choose = (c: Currency) => {
    setCurrency(c);
    try {
      localStorage.setItem(CURRENCY_KEY, c);
    } catch {
      /* ignore */
    }
  };
  return [currency, choose];
}

/* ── Where to go back to after upgrading ────────────────────────────── */

const FROM_KEY = "heyy-upgrade-from";

/** Remember the page that sent the learner to pricing, so success can send them back. */
export function rememberUpgradeFrom(path: string) {
  try {
    if (path.startsWith("/") && !path.startsWith("//")) sessionStorage.setItem(FROM_KEY, path);
  } catch {
    /* ignore */
  }
}

/** The remembered page, without clearing it. */
export function peekUpgradeFrom(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const v = sessionStorage.getItem(FROM_KEY);
    return v && v.startsWith("/") && !v.startsWith("//") ? v : null;
  } catch {
    return null;
  }
}

export function clearUpgradeFrom() {
  try {
    sessionStorage.removeItem(FROM_KEY);
  } catch {
    /* ignore */
  }
}
