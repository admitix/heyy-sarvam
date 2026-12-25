"use client";
import { PUBLIC_API } from "@/lib/api-base";
import { coachFetch, type CoachUser } from "@/lib/session";

/** The account API (/coach-auth/*), the form checks the auth pages share, and where to go after signing in. */

export class AuthError extends Error {
  code?: string;
  status?: number;
  constructor(message: string, code?: string, status?: number) {
    super(message);
    this.name = "AuthError";
    this.code = code;
    this.status = status;
  }
}

async function request<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    // X-Coach-Session (coachFetch): sign-in sets the HttpOnly session cookie and keeps the token out of the body.
    res = await coachFetch(`${PUBLIC_API}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AuthError("We're having trouble connecting. Please check your internet and try again.");
  }

  let json: Record<string, unknown> = {};
  try {
    json = await res.json();
  } catch {
    /* empty / non-json body */
  }

  const data = (json?.data ?? json) as Record<string, unknown>;

  if (!res.ok || json?.error) {
    const message =
      (data?.error as string) ||
      (data?.message as string) ||
      (json?.message as string) ||
      (res.status === 429 ? "Too many tries. Wait a few minutes and try again." : "Something went wrong. Please try again.");
    throw new AuthError(message, data?.code as string, res.status);
  }

  return data as T;
}

/** The token is in the HttpOnly session cookie, not the body. */
export type LoginResult = { user: CoachUser };

export const coachAuth = {
  register(input: { name: string; email: string; password: string; marketingConsent?: boolean }) {
    return request<{ message: string }>("coach-auth/register", {
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      password: input.password,
      account_type: "professional",
      marketing_consent: input.marketingConsent === true,
    });
  },

  login(input: { email: string; password: string }) {
    return request<LoginResult>("coach-auth/login", {
      email: input.email.trim().toLowerCase(),
      password: input.password,
    });
  },

  verifyEmail(token: string) {
    return request<{ message: string }>("coach-auth/verify-email", { token });
  },

  resendVerification(email: string) {
    return request<{ message: string }>("coach-auth/resend-verification", { email: email.trim().toLowerCase() });
  },

  forgotPassword(email: string) {
    return request<{ message: string }>("coach-auth/forgot-password", { email: email.trim().toLowerCase() });
  },

  resetPassword(input: { token: string; password: string }) {
    return request<{ message: string }>("coach-auth/reset-password", { token: input.token, password: input.password });
  },
};

/* ── Form checks ─────────────────────────────────────────────────────── */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Domains that resolve but never accept real mail (RFC 2606 names and common placeholders). The API checks too. */
const BLOCKED_EMAIL_DOMAINS = new Set([
  "example.com",
  "example.net",
  "example.org",
  "example.edu",
  "test.com",
  "domain.com",
  "email.com",
  "sample.com",
  "mydomain.com",
  "yourdomain.com",
  "yourcompany.com",
  "company.com",
  "abc.com",
  "xyz.com",
  "fake.com",
]);
/** Non-routable / reserved TLDs (RFC 2606 & 6761). */
const BLOCKED_EMAIL_TLDS = new Set(["test", "example", "invalid", "localhost", "local"]);

export const isValidEmail = (email: string) => EMAIL_RE.test(email.trim());

export function isBlockedEmailDomain(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@")[1] ?? "";
  if (!domain) return false;
  return BLOCKED_EMAIL_TLDS.has(domain.split(".").pop() ?? "") || BLOCKED_EMAIL_DOMAINS.has(domain);
}

export function getEmailError(value: string): string | null {
  if (!value.trim()) return "Email is required.";
  if (!isValidEmail(value)) return "Enter a valid email address.";
  if (isBlockedEmailDomain(value)) return "Please use a real email address we can send mail to.";
  return null;
}

export const passwordChecks = (pw: string) => ({
  length: pw.length >= 8,
  letter: /[a-zA-Z]/.test(pw),
  number: /[0-9]/.test(pw),
});

export function isStrongEnough(pw: string): boolean {
  const c = passwordChecks(pw);
  return c.length && c.letter && c.number;
}

/* ── Where to go after signing in ────────────────────────────────────── */

/**
 * The `?redirect=` target, and a short-lived copy of it in localStorage: signing up sends a verification email,
 * and the link in it lands on /verify-email with no memory of where the visitor started.
 */
const PENDING_KEY = "heyy-post-auth-redirect";
/** Long enough for "sign up now, click the email after lunch", short enough not to hijack tomorrow's sign-in. */
const PENDING_TTL_MS = 6 * 60 * 60 * 1000;

/** Only same-site absolute paths are ever honoured as a redirect target. */
export function isSafeRedirect(value: string | null | undefined): value is string {
  return Boolean(
    value &&
      value.startsWith("/") &&
      !value.startsWith("//") &&
      // Browsers treat `\` as `/` and strip tab/newline, so these can become `//host`.
      !/[\\\u0000-\u001f\u007f]/.test(value),
  );
}

/** The `?redirect=` target from the current URL, if it is safe to use. */
export function readRedirectParam(): string | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("redirect");
  return isSafeRedirect(raw) ? raw : null;
}

/** Halfway through buying Pro (/checkout?offer=…): the auth pages say so. */
export const isCheckoutRedirect = (redirect: string | null) => Boolean(redirect && /^\/checkout(\?|$)/.test(redirect));

export function rememberPendingRedirect(redirect: string | null): void {
  if (typeof window === "undefined" || !isSafeRedirect(redirect)) return;
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ redirect, at: Date.now() }));
  } catch {
    /* storage unavailable: the funnel falls back to "/" */
  }
}

/** The parked target, without clearing it (for building a link). */
export function peekPendingRedirect(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(PENDING_KEY) ?? "null");
    if (!isSafeRedirect(parsed?.redirect)) return null;
    if (!parsed?.at || Date.now() - parsed.at > PENDING_TTL_MS) {
      localStorage.removeItem(PENDING_KEY);
      return null;
    }
    return parsed.redirect as string;
  } catch {
    return null;
  }
}

/**
 * Where to go after signing in: an explicit `?redirect=` wins, then a target parked earlier, then home. The parked
 * value is always cleared, so a finished funnel never redirects a later, unrelated sign-in.
 */
export function resolvePostAuthRedirect(): string {
  const fromParam = readRedirectParam();
  const parked = peekPendingRedirect();
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {
    /* ignore */
  }
  return fromParam || parked || "/";
}

/** The current page as a `?redirect=` value for a sign-in link. */
export const loginHref = (path: string, page: "login" | "signup" = "login") =>
  `/${page}?redirect=${encodeURIComponent(isSafeRedirect(path) ? path : "/")}`;
