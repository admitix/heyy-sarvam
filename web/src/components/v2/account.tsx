"use client";

/**
 * The account in the site header: "Sign in" when signed out, or the learner's initial (with a Pro chip on Pro)
 * opening a menu with their plan, Billing and Sign out. Learning lesson 1 of any course needs no account.
 */
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { X } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut, useCoachUser } from "@/lib/session";
import { loginHref } from "@/lib/auth-api";
import { usePlan } from "@/lib/billing/client";

const dateLabel = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function AccountButton() {
  const pathname = usePathname();
  const account = useCoachUser();
  const plan = usePlan();
  const pro = plan.state === "signed-in" && plan.pro;
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Both states keep the same room (the account is only known after hydration), so the header doesn't shift.
  if (!account)
    return (
      <span className="flex min-w-9 justify-end sm:min-w-[4.5rem]">
        {account === null && (
          <Link
            href={loginHref(pathname || "/")}
            className="flex h-9 items-center rounded-xl px-3 text-[14px] font-semibold text-[var(--lv2-ink-2)] hover:bg-[var(--lv2-paper-2)] hover:text-[var(--lv2-ink)]"
          >
            Sign in
          </Link>
        )}
      </span>
    );

  const initial = (account.name || account.email || "?").trim().charAt(0).toUpperCase();
  return (
    <div ref={box} className="relative flex min-w-9 items-center justify-end gap-1.5 sm:min-w-[4.5rem]">
      {pro && (
        <span className="lv2-mono rounded-md bg-[var(--lv2-volt)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--lv2-on-pop)]">Pro</span>
      )}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`Account: ${account.name || account.email}`}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--lv2-chip)] text-[14px] font-semibold text-[var(--lv2-volt)]"
      >
        {initial}
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-[60] w-64 rounded-2xl border border-[var(--lv2-line-strong)] bg-[var(--lv2-card)] p-4 shadow-[0_20px_50px_-20px_rgb(var(--lv2-shadow-rgb)/0.5)]">
          <p className="truncate text-[15px] font-semibold">{account.name || "Signed in"}</p>
          <p className="truncate text-[13.5px] text-[var(--lv2-muted)]">{account.email}</p>
          <PlanLine />
          <Link
            href="/billing"
            onClick={() => setOpen(false)}
            className="mt-3 block rounded-md text-[14px] font-semibold text-[var(--lv2-ink)] underline-offset-4 hover:underline"
          >
            Billing
          </Link>
          <button
            type="button"
            onClick={async () => {
              setOpen(false);
              await signOut();
              window.location.reload();
            }}
            className="mt-3 inline-flex h-9 w-full items-center justify-center rounded-xl border border-[var(--lv2-line-strong)] text-[14px] font-semibold hover:border-[var(--lv2-ink-2)]"
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

/** The plan, once the server has confirmed it: "Pro" with its end date, or a link to the plans. */
function PlanLine() {
  const plan = usePlan();
  if (plan.state !== "signed-in" || !plan.access) return null;
  if (plan.pro) {
    const end = plan.access.currentPeriodEnd;
    return (
      <p className="mt-3 flex items-center gap-2 text-[13.5px] text-[var(--lv2-ink-2)]">
        <span className="lv2-mono rounded-md bg-[var(--lv2-volt)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--lv2-on-pop)]">Pro</span>
        {end ? `${plan.access.renews ? "Renews" : "Until"} ${dateLabel(end)}` : "Active"}
      </p>
    );
  }
  return (
    <p className="mt-3 text-[13.5px] text-[var(--lv2-ink-2)]">
      Free account ·{" "}
      <Link href="/pricing" className="font-semibold text-[var(--lv2-ink)] underline underline-offset-4">
        See Pro
      </Link>
    </p>
  );
}

/**
 * Why a signed-out visitor is asked for an account: the tutor's voice, Hey Coach (Ask or the mic), answering a
 * "Your turn" check out loud, or a used-up allowance.
 */
export type AccountGateReason = "voice" | "ask" | "coach" | "explain" | "allowance";

const GATE_COPY: Record<AccountGateReason, { title: string; body: string; small?: string; later?: string }> = {
  voice: {
    title: "Sign in to hear the tutor",
    body: "A free account turns on the voice. It takes 30 seconds.",
    small: "Your place in the lesson is saved.",
    later: "Read without voice",
  },
  ask: {
    title: "Sign in to ask Hey Coach",
    body: "Hey Coach answers your doubts out loud. It needs a free account.",
    small: "Your place in the lesson is saved.",
    later: "Not now",
  },
  coach: {
    title: "Sign in to ask Hey Coach",
    body: "Hey Coach answers your doubts out loud. It needs a free account.",
    small: "Your place in the lesson is saved.",
    later: "Not now",
  },
  explain: {
    title: "Sign in to answer out loud",
    body: "Speaking your answer needs a free account. Typing works without one.",
    small: "Your place in the lesson is saved.",
    later: "Type my answer instead",
  },
  allowance: { title: "That's today's allowance", body: "" },
};

const GATE_BTN =
  "inline-flex min-h-11 w-full items-center justify-center rounded-xl px-4 text-[15px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--lv2-ink)]";

/**
 * "This needs an account": one modal for the tutor's voice, Hey Coach and the daily allowance. Render it inside an
 * <AnimatePresence>. Focus moves to the main button and goes back to whatever had it when the modal closes; Tab
 * stays inside. The sign-in links come back to this page (`?redirect=` with its query and hash).
 */
export function AccountGate({
  reason,
  message,
  onClose,
  onLater,
}: {
  reason: AccountGateReason;
  /** The allowance variant's body: the server's own words. */
  message?: string;
  /** Escape, ✕, the tertiary button, or OK: the caller carries on (captions-only, or the lesson as it was). */
  onClose: () => void;
  /** The tertiary button ("Read without voice", "Not now") or OK, when it means more than closing. */
  onLater?: () => void;
}) {
  const later = onLater ?? onClose;
  const copy = GATE_COPY[reason];
  const primary = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [here, setHere] = useState("/");
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setHere(window.location.pathname + window.location.search + window.location.hash);
    const t = window.setTimeout(() => primary.current?.focus(), 30);
    return () => {
      window.clearTimeout(t);
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  const trap = (e: ReactKeyboardEvent) => {
    if (e.key !== "Tab" || !panel.current) return;
    const els = Array.from(panel.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])"));
    if (!els.length) return;
    const first = els[0];
    const last = els[els.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  const allowance = reason === "allowance";
  const body = allowance ? message || "You've used today's voice allowance. Lessons you've already heard still play." : copy.body;
  return (
    <Modal
      onClose={onClose}
      label={copy.title}
      overlayClassName="items-end justify-center bg-[rgb(10_10_8/0.55)] sm:items-center sm:p-6"
      panelClassName="relative w-full max-w-[440px] rounded-t-[24px] border border-[var(--lv2-line-strong)] bg-[var(--lv2-card)] p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-[var(--lv2-ink)] shadow-[0_30px_80px_-30px_rgb(var(--lv2-shadow-rgb)/0.6)] sm:rounded-[24px] sm:p-7"
    >
      <div ref={panel} onKeyDown={trap}>
        <span aria-hidden className="mx-auto mb-4 block h-1 w-10 rounded-full bg-[var(--lv2-line-strong)] sm:hidden" />
        {!allowance && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-3 top-3 grid size-10 place-items-center rounded-full text-[var(--lv2-muted)] hover:bg-[var(--lv2-paper-2)] hover:text-[var(--lv2-ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--lv2-ink)]"
          >
            <X size={18} aria-hidden />
          </button>
        )}
        <h2 className="pr-10 text-[21px] font-semibold leading-tight tracking-tight">{copy.title}</h2>
        <p className="mt-2 text-[15.5px] leading-relaxed text-[var(--lv2-ink-2)]">{body}</p>
        {copy.small && <p className="mt-2 text-[13.5px] text-[var(--lv2-muted)]">{copy.small}</p>}
        <div className="mt-6 flex flex-col gap-2.5">
          {allowance ? (
            <button
              type="button"
              ref={(el) => {
                primary.current = el;
              }}
              onClick={later}
              className={`${GATE_BTN} bg-[var(--lv2-ink)] text-[var(--lv2-paper)] hover:bg-[var(--lv2-ember)] hover:text-[var(--lv2-on-ember)]`}
            >
              OK
            </button>
          ) : (
            <>
              <Link
                href={loginHref(here, "signup")}
                ref={(el) => {
                  primary.current = el;
                }}
                className={`${GATE_BTN} bg-[var(--lv2-ink)] text-[var(--lv2-paper)] hover:bg-[var(--lv2-ember)] hover:text-[var(--lv2-on-ember)]`}
              >
                Create a free account
              </Link>
              <Link
                href={loginHref(here)}
                className={`${GATE_BTN} border border-[var(--lv2-line-strong)] text-[var(--lv2-ink)] hover:border-[var(--lv2-ink-2)]`}
              >
                Sign in
              </Link>
              <button
                type="button"
                onClick={later}
                className="mx-auto mt-1 min-h-10 rounded-md px-3 text-[14px] font-semibold text-[var(--lv2-ink-2)] underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--lv2-ink)]"
              >
                {copy.later}
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
