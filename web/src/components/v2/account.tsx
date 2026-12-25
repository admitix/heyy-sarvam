"use client";

/**
 * The account in the site header: "Sign in" when signed out, or the learner's initial (with a Pro chip on Pro)
 * opening a menu with their plan, Billing and Sign out. Learning lesson 1 of any course needs no account.
 */
import { useEffect, useRef, useState } from "react";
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
