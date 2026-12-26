"use client";

import { Suspense, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  Languages,
  Loader2,
  MailCheck,
  MailWarning,
  Mic,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { Wordmark } from "@/components/v2/logo";
import { ThemeToggle } from "@/components/v2/theme";
import {
  AuthError,
  coachAuth,
  getEmailError,
  isBlockedEmailDomain,
  isCheckoutRedirect,
  isStrongEnough,
  isValidEmail,
  passwordChecks,
  peekPendingRedirect,
  readRedirectParam,
  rememberPendingRedirect,
  resolvePostAuthRedirect,
} from "@/lib/auth-api";
import { setCoachUser, type CoachUser } from "@/lib/session";
import { cn } from "@/lib/utils";

/**
 * The account pages: sign in, sign up, verify email, forgot and reset password. They share a focused frame (no site
 * header, so nothing pulls the visitor away mid-form) with a benefits panel beside the form from 1024 px.
 */

/* ── Shared pieces ───────────────────────────────────────────────────── */

const noop = () => () => {};
/**
 * A value only the browser knows (the query string, localStorage), read without a hydration mismatch: the server
 * and the hydration pass see `server`, then the component re-renders with `read()`.
 */
function useClientValue<T extends string | boolean | null>(read: () => T, server: T): T {
  return useSyncExternalStore(noop, read, () => server);
}
const readEffectiveRedirect = () => readRedirectParam() || peekPendingRedirect();

const CTA_CLASS =
  "lv2-cta inline-flex h-12 w-full items-center justify-center gap-2 rounded-[var(--lv2-r-sm)] px-5 text-[16px] font-semibold disabled:cursor-not-allowed disabled:opacity-70";
const GHOST_CLASS =
  "lv2-ghost inline-flex h-12 w-full items-center justify-center gap-2 rounded-[var(--lv2-r-sm)] px-5 text-[16px] font-semibold text-[var(--lv2-ink)]";
/** A link inside a sentence: ink text with an ember underline, so it never relies on colour alone. */
const TEXT_LINK =
  "rounded-sm font-semibold text-[var(--lv2-ink)] underline decoration-[rgb(var(--lv2-ember-rgb)/0.6)] decoration-[length:1.5px] underline-offset-4 transition-colors hover:decoration-[var(--lv2-ember)]";
const INPUT_CLASS =
  "h-11 w-full rounded-[var(--lv2-r-sm)] border bg-[var(--lv2-card)] px-3.5 text-[16px] text-[var(--lv2-ink)] transition-colors placeholder:text-[var(--lv2-muted)] hover:border-[var(--lv2-ink-2)]";
const LABEL = "text-[14px] font-semibold text-[var(--lv2-ink)]";

type AuthPanel = {
  heading: string;
  blurb: string;
  highlights: { icon: React.ElementType; title: string; desc: string }[];
  note?: React.ReactNode;
};

/** What a free account gives today. */
const ACCOUNT_PANEL: AuthPanel = {
  heading: "What a free account gets you",
  blurb: "It costs nothing. We do not ask for a card. Lesson 1 is open to everyone. An account opens the rest of week 1.",
  highlights: [
    {
      icon: Sparkles,
      title: "Ask for any course",
      desc: "Type any subject. We plan it from beginner to advanced. Lesson 1 is usually ready in minutes.",
    },
    {
      icon: Languages,
      title: "All of week 1, in your language",
      desc: "Every lesson of week 1, with the voice tutor and graded practice. Pick from 11 languages.",
    },
    {
      icon: Mic,
      title: "Hey Coach",
      desc: "Say “Hey Coach” or press Ask during a lesson. The coach draws the answer and saves it to your notes.",
    },
    {
      icon: RefreshCw,
      title: "Your progress on every device",
      desc: "We save the lessons you finish and the practice you submit. Even the late-night ones.",
    },
  ],
  note: (
    <>
      Want every week of every course?{" "}
      <Link
        href="/pricing"
        className="font-semibold text-[var(--lv2-moss-text)] underline decoration-[var(--lv2-volt)] decoration-[length:1.5px] underline-offset-4"
      >
        See Pro
      </Link>
    </>
  ),
};

/** Halfway through buying Pro: what the account is for. */
const CHECKOUT_PANEL: AuthPanel = {
  heading: "Pro belongs to your account",
  blurb: "Sign in or create an account. Then pay on the next screen with Stripe.",
  highlights: [
    { icon: Sparkles, title: "Every week of every course", desc: "From beginner to advanced. We write new weeks as you progress." },
    { icon: Mic, title: "The tutor and Hey Coach on every lesson", desc: "In all 11 languages." },
    { icon: Check, title: "Graded practice every week", desc: "Drills, a lab and a real-world task. We grade each one against a rubric." },
  ],
};

function AuthShell({
  eyebrow,
  title,
  subtitle,
  children,
  footer,
  panel = ACCOUNT_PANEL,
}: {
  eyebrow: string;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  panel?: AuthPanel;
}) {
  return (
    <div className="relative flex min-h-screen flex-col">
      <div aria-hidden className="lv2-dots pointer-events-none absolute inset-x-0 top-0 h-[560px]" />
      <header className="relative mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 pt-4 sm:px-6 sm:pt-6">
        <Link href="/" aria-label="heyy.coach home" className="inline-flex min-h-[40px] items-center rounded-lg">
          <Wordmark />
        </Link>
        <ThemeToggle />
      </header>

      <main
        id="main"
        className="relative mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 items-start gap-12 px-5 pb-16 pt-5 sm:px-6 sm:pt-14 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:gap-14 lg:pb-20 lg:pt-16 xl:gap-20"
      >
        <div className="lv2-rise mx-auto w-full max-w-[440px] lg:mx-0">
          <p className="lv2-mono text-[12px] uppercase text-[var(--lv2-ember-deep)]">{eyebrow}</p>
          <h1 className="lv2-t-display-md mt-2 font-semibold text-[var(--lv2-ink)] sm:mt-3">{title}</h1>
          {subtitle && <p className="mt-2 text-[16px] leading-snug text-[var(--lv2-ink-2)] sm:mt-3 sm:leading-relaxed">{subtitle}</p>}
          <div className="mt-6 sm:mt-8">{children}</div>
          {footer && <div className="mt-8 border-t border-[var(--lv2-line)] pt-6 text-[14px] text-[var(--lv2-ink-2)]">{footer}</div>}
        </div>
        <BenefitsPanel panel={panel} />
      </main>

      <footer className="relative border-t border-[var(--lv2-line)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 py-4 text-[14px] text-[var(--lv2-muted)] sm:px-6">
          <p>&copy; Admitix</p>
          <Link href="/pricing" className="inline-flex min-h-[28px] items-center rounded-md underline-offset-4 hover:text-[var(--lv2-ink)] hover:underline">
            Pricing
          </Link>
        </div>
      </footer>
    </div>
  );
}

/** The dark console: what the account gives, in the visitor's terms. */
function BenefitsPanel({ panel }: { panel: AuthPanel }) {
  return (
    <aside
      aria-labelledby="auth-panel-h"
      className="lv2-console relative mx-auto w-full max-w-[440px] overflow-hidden rounded-[var(--lv2-r-lg)] sm:rounded-[var(--lv2-r-xl)] lg:sticky lg:top-8 lg:mx-0 lg:max-w-none"
    >
      <div aria-hidden className="lv2-glow-ember pointer-events-none absolute -right-28 -top-28 h-72 w-72 rounded-full opacity-50" />
      <div className="relative flex items-center gap-3 border-b border-[var(--lv2-moss-line)] px-4 py-3 sm:px-5">
        <span className="flex gap-1.5" aria-hidden>
          <span className="h-2.5 w-2.5 rounded-full bg-[var(--lv2-moss-line)]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[var(--lv2-moss-line)]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[var(--lv2-moss-line)]" />
        </span>
        <span className="lv2-mono min-w-0 truncate text-[12px] text-[var(--lv2-moss-muted)]">heyy.coach · your account</span>
      </div>
      <div className="relative p-5 sm:p-7 xl:p-9">
        <h2 id="auth-panel-h" className="lv2-t-display-sm max-w-[20ch] font-semibold text-[var(--lv2-moss-text)]">
          {panel.heading}
        </h2>
        <p className="mt-3 max-w-[48ch] text-[16px] leading-relaxed text-[var(--lv2-moss-muted)]">{panel.blurb}</p>
        <ul className="mt-7 space-y-2.5">
          {panel.highlights.map((h, i) => (
            <li
              key={h.title}
              className="lv2-console-panel lv2-rise flex items-start gap-3.5 rounded-[var(--lv2-r-md)] p-4"
              style={{ ["--d" as string]: `${150 + i * 90}ms` }}
            >
              <span
                aria-hidden
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--lv2-r-sm)] bg-[rgb(var(--lv2-volt-rgb)/0.12)] text-[var(--lv2-volt)]"
              >
                <h.icon size={17} strokeWidth={2} />
              </span>
              <div className="min-w-0">
                <h3 className="text-[16px] font-semibold leading-snug text-[var(--lv2-moss-text)]">{h.title}</h3>
                <p className="mt-1 text-[14px] leading-relaxed text-[var(--lv2-moss-muted)]">{h.desc}</p>
              </div>
            </li>
          ))}
        </ul>
        {panel.note && (
          <p className="mt-6 border-t border-[var(--lv2-moss-line)] pt-5 text-[14px] leading-relaxed text-[var(--lv2-moss-muted)]">{panel.note}</p>
        )}
      </div>
    </aside>
  );
}

const describe = (...ids: (string | false | null | undefined)[]) => ids.filter(Boolean).join(" ") || undefined;
const borderFor = (error?: string | null) => (error ? "border-[var(--lv2-ember-deep)]" : "border-[var(--lv2-line-strong)]");

/** An inline error line: icon and words, never colour alone. */
function FieldError({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <p id={id} role="alert" className="mt-1.5 flex items-start gap-1.5 text-[14px] leading-snug text-[var(--lv2-ember-deep)]">
      <AlertCircle size={14} aria-hidden className="mt-[1.5px] shrink-0" />
      <span>{children}</span>
    </p>
  );
}

type FieldProps = {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  error?: string | null;
  autoComplete?: string;
  rightSlot?: React.ReactNode;
  /** Id of a hint or status line under the field, read out with it. */
  describedBy?: string;
  required?: boolean;
};

function Field({ label, type = "text", value, onChange, placeholder, error, autoComplete, rightSlot, describedBy, required }: FieldProps & { type?: string }) {
  const inputId = `f${useId()}`;
  const errorId = `${inputId}-error`;
  return (
    <div>
      <div className="mb-1.5 flex min-h-[24px] items-center justify-between gap-3">
        <label htmlFor={inputId} className={LABEL}>
          {label}
        </label>
        {rightSlot}
      </div>
      <input
        id={inputId}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={describe(error && errorId, describedBy)}
        className={cn(INPUT_CLASS, borderFor(error))}
      />
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}

function PasswordField({ label, value, onChange, placeholder, error, autoComplete, rightSlot, describedBy, required }: FieldProps) {
  const [show, setShow] = useState(false);
  const inputId = `f${useId()}`;
  const errorId = `${inputId}-error`;
  return (
    <div>
      <div className="mb-1.5 flex min-h-[24px] items-center justify-between gap-3">
        <label htmlFor={inputId} className={LABEL}>
          {label}
        </label>
        {rightSlot}
      </div>
      <div className="relative">
        <input
          id={inputId}
          type={show ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={describe(error && errorId, describedBy)}
          className={cn(INPUT_CLASS, "pr-12", borderFor(error))}
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          aria-label={show ? "Hide password" : "Show password"}
          aria-controls={inputId}
          className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--lv2-muted)] transition-colors hover:bg-[var(--lv2-paper-2)] hover:text-[var(--lv2-ink)]"
        >
          {show ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
        </button>
      </div>
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}

/** The primary submit button. While busy it stays labelled ("Signing in…"), so it never reads as an empty button. */
function SubmitButton({ loading, busyLabel, children }: { loading: boolean; busyLabel: string; children: React.ReactNode }) {
  return (
    <button type="submit" disabled={loading} aria-busy={loading || undefined} className={CTA_CLASS}>
      {loading ? (
        <>
          <Loader2 size={17} aria-hidden className="animate-spin" />
          {busyLabel}
        </>
      ) : (
        <>
          {children}
          <ArrowRight size={16} aria-hidden className="lv2-cta-arrow" />
        </>
      )}
    </button>
  );
}

/** A form-level message from the server (or a missing token), announced as it appears. */
function FormAlert({ children, icon: Icon = AlertCircle }: { children: React.ReactNode; icon?: React.ElementType }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-[var(--lv2-r-sm)] border border-[rgb(var(--lv2-ember-rgb)/0.55)] bg-[var(--lv2-card)] px-3.5 py-3 text-[14px] leading-snug text-[var(--lv2-ink)]"
    >
      <Icon size={16} aria-hidden className="mt-[1px] shrink-0 text-[var(--lv2-ember-deep)]" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** The three password rules, ticked off as they are met. Link it to the input with `describedBy`. */
function PasswordChecklist({ id, password }: { id: string; password: string }) {
  const c = passwordChecks(password);
  const rules = [
    { ok: c.length, label: "8+ characters" },
    { ok: c.letter, label: "A letter" },
    { ok: c.number, label: "A number" },
  ];
  return (
    <ul id={id} aria-label="Password needs" className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
      {rules.map((r) => (
        <li key={r.label} className={cn("flex items-center gap-1.5 text-[12px]", r.ok ? "font-medium text-[var(--lv2-ink)]" : "text-[var(--lv2-muted)]")}>
          <span
            aria-hidden
            className={cn(
              "flex h-4 w-4 items-center justify-center rounded-[5px]",
              r.ok ? "bg-[var(--lv2-volt)] text-[var(--lv2-on-pop)]" : "border border-[var(--lv2-line-strong)]",
            )}
          >
            {r.ok && <Check size={11} strokeWidth={3} />}
          </span>
          {r.label}
          <span className="sr-only">{r.ok ? ": done" : ": not yet"}</span>
        </li>
      ))}
    </ul>
  );
}

/** The big icon at the top of a result screen (email sent, verified, link failed). */
function StatusBadge({ icon: Icon, tone }: { icon: React.ElementType; tone: "ok" | "info" | "error" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex h-14 w-14 items-center justify-center rounded-[var(--lv2-r-md)]",
        tone === "ok" && "bg-[var(--lv2-volt)] text-[var(--lv2-on-pop)]",
        tone === "info" && "bg-[var(--lv2-chip)] text-[var(--lv2-volt)]",
        tone === "error" && "border border-[rgb(var(--lv2-ember-rgb)/0.45)] bg-[var(--lv2-card)] text-[var(--lv2-ember-deep)]",
      )}
    >
      <Icon size={26} strokeWidth={2} />
    </span>
  );
}

function Working({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-2.5 text-[16px] text-[var(--lv2-ink-2)]">
      <Loader2 size={20} aria-hidden className="animate-spin text-[var(--lv2-ember-deep)]" />
      {children}
    </p>
  );
}

/** Drop a single-use token from the address bar and history as soon as it is read. */
function stripQuery() {
  if (typeof window !== "undefined" && window.location.search) window.history.replaceState(null, "", window.location.pathname);
}

/* ── Sign in ─────────────────────────────────────────────────────────── */

export function LoginView() {
  const effective = useClientValue(readEffectiveRedirect, null);
  useEffect(() => {
    rememberPendingRedirect(readRedirectParam());
  }, []);
  // Halfway through buying Pro: the sign-in is the step before payment.
  const checkout = isCheckoutRedirect(effective);
  const signupHref = effective ? `/signup?redirect=${encodeURIComponent(effective)}` : "/signup";

  return (
    <AuthShell
      eyebrow={checkout ? "Get Pro" : "Sign in"}
      title={checkout ? "Sign in to get Pro" : "Welcome back"}
      subtitle={
        checkout
          ? "Pro belongs to your account. Sign in. Then pay on the next screen with Stripe."
          : "Your courses are where you left them. They did not study without you."
      }
      panel={checkout ? CHECKOUT_PANEL : undefined}
      footer={
        <>
          New here?{" "}
          <Link href={signupHref} className={TEXT_LINK}>
            Create a free account
          </Link>
        </>
      }
    >
      <UserLoginForm submitLabel={checkout ? "Sign in and continue" : "Sign in"} />
    </AuthShell>
  );
}

function UserLoginForm({ submitLabel }: { submitLabel: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [needsVerify, setNeedsVerify] = useState(false);
  const [resent, setResent] = useState(false);
  const [loading, setLoading] = useState(false);

  function validate(): boolean {
    const next: Record<string, string> = {};
    if (!email.trim()) next.email = "Enter your email address.";
    else if (!isValidEmail(email)) next.email = "Enter a valid email address.";
    else if (isBlockedEmailDomain(email)) next.email = "Use a real email address. We need to send you a link.";
    if (!password) next.password = "Enter your password.";
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setServerError(null);
    setNeedsVerify(false);
    if (!validate()) return;
    setLoading(true);
    try {
      const result = await coachAuth.login({ email, password });
      const user = (result?.user ?? result) as CoachUser;
      if (user?.id) setCoachUser(user);
      // A same-site ?redirect= wins, then a target parked before the email-verification hop, then home. A full
      // load, so the server renders the next page with the new session.
      window.location.replace(resolvePostAuthRedirect());
    } catch (err) {
      if (err instanceof AuthError && (err.code === "EMAIL_NOT_VERIFIED" || /verif/i.test(err.message))) setNeedsVerify(true);
      else setServerError(err instanceof AuthError ? err.message : "Something went wrong on our side. Try again.");
      setLoading(false);
    }
  }

  async function resend() {
    try {
      await coachAuth.resendVerification(email);
      setResent(true);
      setTimeout(() => setResent(false), 4000);
    } catch {
      /* silent */
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      <Field label="Email" type="email" value={email} onChange={setEmail} placeholder="you@email.com" autoComplete="email" error={errors.email} required />
      <PasswordField
        label="Password"
        value={password}
        onChange={setPassword}
        placeholder="Your password"
        autoComplete="current-password"
        error={errors.password}
        required
        rightSlot={
          <Link
            href="/forgot-password"
            className="inline-flex min-h-[24px] items-center rounded-sm text-[14px] font-semibold text-[var(--lv2-ember-deep)] underline-offset-4 hover:underline"
          >
            Forgot password?
          </Link>
        }
      />
      {needsVerify && (
        <FormAlert icon={MailWarning}>
          <p className="font-semibold">Email not verified</p>
          <p className="mt-1 text-[var(--lv2-ink-2)]">
            Check your inbox for the verification link, or{" "}
            <button type="button" onClick={resend} className={TEXT_LINK}>
              {resent ? "email sent" : "resend it"}
            </button>
            .
          </p>
          <span aria-live="polite" className="sr-only">
            {resent ? "Verification email sent." : ""}
          </span>
        </FormAlert>
      )}
      {serverError && <FormAlert>{serverError}</FormAlert>}
      <SubmitButton loading={loading} busyLabel="Signing in…">
        {submitLabel}
      </SubmitButton>
    </form>
  );
}

/* ── Sign up ─────────────────────────────────────────────────────────── */

export function SignupView() {
  const uid = useId();
  const ids = { pwRules: `${uid}-pw`, updates: `${uid}-updates`, updatesHint: `${uid}-updates-hint` };
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  // Marketing consent: optional and never pre-ticked, so a tick is a real opt-in.
  const [updates, setUpdates] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [resent, setResent] = useState(false);

  // Keep the ?redirect= target on the sign-in link, and park it: the verification email lands on /verify-email
  // with no query string to carry it.
  const effective = useClientValue(readEffectiveRedirect, null);
  useEffect(() => {
    rememberPendingRedirect(readRedirectParam());
  }, []);
  const loginHref = effective ? `/login?redirect=${encodeURIComponent(effective)}` : "/login";
  const checkout = isCheckoutRedirect(effective);
  const panel = checkout ? CHECKOUT_PANEL : undefined;

  function validate(): boolean {
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = "Enter your name.";
    const emailErr = getEmailError(email);
    if (emailErr) next.email = emailErr;
    if (!isStrongEnough(password)) next.password = "Use at least 8 characters with a letter and a number.";
    if (confirm !== password) next.confirm = "The passwords do not match.";
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setServerError(null);
    if (!validate()) return;
    setLoading(true);
    try {
      await coachAuth.register({ name, email, password, marketingConsent: updates });
      setSubmitted(true);
    } catch (err) {
      setServerError(err instanceof AuthError ? err.message : "Something went wrong on our side. Try again.");
    } finally {
      setLoading(false);
    }
  }

  async function resend() {
    try {
      await coachAuth.resendVerification(email);
      setResent(true);
      setTimeout(() => setResent(false), 4000);
    } catch {
      /* silent */
    }
  }

  if (submitted) {
    return (
      <AuthShell
        eyebrow="Almost there"
        title="Confirm your email"
        subtitle={
          checkout
            ? "Open the link we sent you. Sign in. Then you go to payment."
            : "Open the link we sent you to turn on your account. Check spam if it is shy."
        }
        panel={panel}
      >
        <StatusBadge icon={MailCheck} tone="info" />
        <p role="status" className="mt-5 text-[16px] leading-relaxed text-[var(--lv2-ink-2)]">
          We sent a verification link to <span className="break-words font-semibold text-[var(--lv2-ink)]">{email}</span>. Click it to
          activate your account, then sign in{effective ? " and we'll take you back to where you were." : "."}
        </p>
        <div className="mt-7 space-y-2.5">
          <a href="https://mail.google.com" target="_blank" rel="noopener noreferrer" className={CTA_CLASS}>
            Open Gmail
            <ExternalLink size={15} aria-hidden />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
          <button type="button" onClick={resend} className={GHOST_CLASS}>
            {resent ? "Verification email sent" : "Resend the email"}
          </button>
          <span aria-live="polite" className="sr-only">
            {resent ? "Verification email sent." : ""}
          </span>
        </div>
        <p className="mt-6 text-[14px] text-[var(--lv2-ink-2)]">
          Wrong address?{" "}
          <button type="button" onClick={() => setSubmitted(false)} className={TEXT_LINK}>
            Go back and fix it
          </button>
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      eyebrow="Free account"
      title={checkout ? "Create an account to get Pro" : "Create a free account"}
      subtitle={
        checkout
          ? "Pro belongs to your account. Confirm your email. Then pay on the next screen with Stripe."
          : "Open week 1 of any course and ask Hey Coach your doubts. It takes one minute. We timed it."
      }
      panel={panel}
      footer={
        <>
          Already have an account?{" "}
          <Link href={loginHref} className={TEXT_LINK}>
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-5" noValidate>
        <Field label="Full name" value={name} onChange={setName} placeholder="Your name" autoComplete="name" error={errors.name} required />
        <Field label="Email" type="email" value={email} onChange={setEmail} placeholder="you@email.com" autoComplete="email" error={errors.email} required />
        <div>
          <PasswordField
            label="Password"
            value={password}
            onChange={setPassword}
            placeholder="Create a password"
            autoComplete="new-password"
            error={errors.password}
            describedBy={ids.pwRules}
            required
          />
          <PasswordChecklist id={ids.pwRules} password={password} />
        </div>
        <PasswordField
          label="Confirm password"
          value={confirm}
          onChange={setConfirm}
          placeholder="Re-enter your password"
          autoComplete="new-password"
          error={errors.confirm}
          required
        />
        <div className="flex items-start gap-3">
          <input
            id={ids.updates}
            type="checkbox"
            checked={updates}
            onChange={(e) => setUpdates(e.target.checked)}
            aria-describedby={ids.updatesHint}
            className="mt-[1px] h-5 w-5 shrink-0 cursor-pointer accent-[var(--lv2-ember-deep)]"
          />
          <div>
            <label htmlFor={ids.updates} className="cursor-pointer text-[14px] leading-snug text-[var(--lv2-ink-2)]">
              Email me heyy.coach updates: new features and occasional offers (optional).
            </label>
            <p id={ids.updatesHint} className="mt-0.5 text-[13px] leading-snug text-[var(--lv2-muted)]">
              Unsubscribe any time from any email.
            </p>
          </div>
        </div>
        {serverError && <FormAlert>{serverError}</FormAlert>}
        <SubmitButton loading={loading} busyLabel="Creating your account…">
          {checkout ? "Create account and continue" : "Create free account"}
        </SubmitButton>
      </form>
    </AuthShell>
  );
}

/* ── Verify email ────────────────────────────────────────────────────── */

function VerifyInner() {
  const params = useSearchParams();
  // Captured once: the effect below strips the query string.
  const [token] = useState(() => params.get("token"));
  const [result, setResult] = useState<{ status: "verifying" | "success" | "error"; message: string }>({ status: "verifying", message: "" });
  // A link without a token fails straight away; no request is made.
  const { status, message } = token ? result : { status: "error" as const, message: "This link is not complete. Open it again from the email." };
  // The verification link has no query string of its own, so the target comes from what signup parked.
  const parked = useClientValue(peekPendingRedirect, null);
  const loginHref = parked ? `/login?redirect=${encodeURIComponent(parked)}` : "/login";
  const checkout = isCheckoutRedirect(parked);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    stripQuery();
    if (!token) return;
    coachAuth
      .verifyEmail(token)
      .then(() => setResult({ status: "success", message: "" }))
      .catch((err) => setResult({ status: "error", message: err instanceof AuthError ? err.message : "We could not check this link. Try again." }));
  }, [token]);

  if (status === "verifying")
    return (
      <AuthShell eyebrow="Email verification" title="Verifying your email">
        <Working>Checking the link. This takes a second.</Working>
      </AuthShell>
    );

  if (status === "success")
    return (
      <AuthShell eyebrow="You're all set" title="Email verified" subtitle="Your account is on.">
        <StatusBadge icon={Check} tone="ok" />
        <p role="status" className="mt-5 text-[16px] leading-relaxed text-[var(--lv2-ink-2)]">
          {checkout
            ? "Thank you. Sign in to go to payment for Pro."
            : "Thank you. Sign in. From now on, we save your progress to your account."}
        </p>
        <Link href={loginHref} className={`${CTA_CLASS} mt-7`}>
          {checkout ? "Sign in and continue to payment" : "Sign in"}
        </Link>
      </AuthShell>
    );

  return (
    <AuthShell eyebrow="Email verification" title="That link did not work" subtitle="It expired, or someone already used it. Probably you.">
      <StatusBadge icon={X} tone="error" />
      <p role="alert" className="mt-5 text-[16px] leading-relaxed text-[var(--lv2-ink-2)]">
        {message}
      </p>
      <div className="mt-7 space-y-2.5">
        <Link href={loginHref} className={CTA_CLASS}>
          Go to sign in
        </Link>
        <Link href="/signup" className={GHOST_CLASS}>
          Create a new account
        </Link>
      </div>
    </AuthShell>
  );
}

export function VerifyEmailView() {
  return (
    <Suspense
      fallback={
        <AuthShell eyebrow="Email verification" title="Loading">
          <Working>Loading…</Working>
        </AuthShell>
      }
    >
      <VerifyInner />
    </Suspense>
  );
}

/* ── Forgot password ─────────────────────────────────────────────────── */

export function ForgotPasswordView() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setServerError(null);
    if (!email.trim()) return setError("Enter your email address.");
    if (!isValidEmail(email)) return setError("Enter a valid email address.");
    setError(null);
    setLoading(true);
    try {
      await coachAuth.forgotPassword(email);
      setSent(true);
    } catch (err) {
      setServerError(err instanceof AuthError ? err.message : "Something went wrong on our side. Try again.");
    } finally {
      setLoading(false);
    }
  }

  if (sent)
    return (
      <AuthShell eyebrow="Check your email" title="Reset link sent" subtitle="If we have an account for that address, the link is on its way.">
        <StatusBadge icon={MailCheck} tone="info" />
        <p role="status" className="mt-5 text-[16px] leading-relaxed text-[var(--lv2-ink-2)]">
          We sent a password reset link to <span className="break-words font-semibold text-[var(--lv2-ink)]">{email}</span>. The link
          expires in 1 hour.
        </p>
        <Link href="/login" className={`${CTA_CLASS} mt-7`}>
          Back to sign in
        </Link>
      </AuthShell>
    );

  return (
    <AuthShell
      eyebrow="Forgot password"
      title="Reset your password"
      subtitle="Enter your email. We send you a link to set a new password."
      footer={
        <>
          Remembered it?{" "}
          <Link href="/login" className={TEXT_LINK}>
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-5" noValidate>
        <Field label="Email" type="email" value={email} onChange={setEmail} placeholder="you@email.com" autoComplete="email" error={error} required />
        {serverError && <FormAlert>{serverError}</FormAlert>}
        <SubmitButton loading={loading} busyLabel="Sending link…">
          Send reset link
        </SubmitButton>
      </form>
    </AuthShell>
  );
}

/* ── Reset password ──────────────────────────────────────────────────── */

function ResetInner() {
  const params = useSearchParams();
  const rulesId = useId();
  // Capture the token once, then remove it from the URL and history.
  const [token] = useState(() => params.get("token") ?? "");
  useEffect(stripQuery, []);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setServerError(null);
    if (!token) return setServerError("This link is not complete. Open it again from the email.");
    const next: Record<string, string> = {};
    if (!isStrongEnough(password)) next.password = "Use at least 8 characters with a letter and a number.";
    if (confirm !== password) next.confirm = "The passwords do not match.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setLoading(true);
    try {
      await coachAuth.resetPassword({ token, password });
      setDone(true);
    } catch (err) {
      setServerError(err instanceof AuthError ? err.message : "Something went wrong on our side. Try again.");
    } finally {
      setLoading(false);
    }
  }

  if (done)
    return (
      <AuthShell eyebrow="All set" title="Password updated" subtitle="Sign in with your new password.">
        <StatusBadge icon={Check} tone="ok" />
        <p role="status" className="sr-only">
          Password updated.
        </p>
        <Link href="/login" className={`${CTA_CLASS} mt-7`}>
          Sign in
        </Link>
      </AuthShell>
    );

  return (
    <AuthShell
      eyebrow="Reset password"
      title="Choose a new password"
      subtitle="Pick one you will remember. Not “password123”."
      footer={
        <Link href="/login" className={TEXT_LINK}>
          Back to sign in
        </Link>
      }
    >
      <form onSubmit={onSubmit} className="space-y-5" noValidate>
        <div>
          <PasswordField
            label="New password"
            value={password}
            onChange={setPassword}
            placeholder="Create a new password"
            autoComplete="new-password"
            error={errors.password}
            describedBy={rulesId}
            required
          />
          <PasswordChecklist id={rulesId} password={password} />
        </div>
        <PasswordField
          label="Confirm new password"
          value={confirm}
          onChange={setConfirm}
          placeholder="Re-enter your new password"
          autoComplete="new-password"
          error={errors.confirm}
          required
        />
        {serverError && <FormAlert>{serverError}</FormAlert>}
        <SubmitButton loading={loading} busyLabel="Saving password…">
          Reset password
        </SubmitButton>
      </form>
    </AuthShell>
  );
}

export function ResetPasswordView() {
  return (
    <Suspense
      fallback={
        <AuthShell eyebrow="Reset password" title="Loading">
          <Working>Loading the reset form…</Working>
        </AuthShell>
      }
    >
      <ResetInner />
    </Suspense>
  );
}
