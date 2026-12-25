"use client";

/**
 * The site header's menu below 1024 px: a button that opens every section of the site, plus Sign in or Billing.
 * Keyboard: Escape closes it and puts focus back on the button; it also closes when the page changes.
 */
import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { loginHref } from "@/lib/auth-api";
import { signOut, useCoachUser } from "@/lib/session";
import type { SiteLink } from "./nav";

export function NavMenu({ links, active }: { links: SiteLink[]; active?: string }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const account = useCoachUser();
  const [shownFor, setShownFor] = useState(pathname);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();

  // A new page closes the menu (set during render, so there's no flash of the old state).
  if (shownFor !== pathname) {
    setShownFor(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={id}
        className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--lv2-ink-2)] hover:bg-[var(--lv2-paper-2)] hover:text-[var(--lv2-ink)] lg:hidden"
      >
        {open ? <X size={19} aria-hidden /> : <Menu size={19} aria-hidden />}
        <span className="sr-only">{open ? "Close menu" : "Menu"}</span>
      </button>
      <div
        ref={box}
        id={id}
        hidden={!open}
        className="pointer-events-auto absolute inset-x-3 top-[calc(100%+8px)] rounded-2xl border border-[var(--lv2-line-strong)] bg-[var(--lv2-card)] p-2 shadow-[0_20px_50px_-20px_rgb(var(--lv2-shadow-rgb)/0.5)] sm:inset-x-5 lg:hidden"
      >
        <ul>
          {links.map((l) => (
            <li key={l.href}>
              <Link
                href={l.href}
                aria-current={l.key === active ? "page" : undefined}
                className="flex items-baseline justify-between gap-3 rounded-xl px-3 py-3 text-[15px] font-medium text-[var(--lv2-ink)] hover:bg-[var(--lv2-paper-2)] aria-[current=page]:bg-[var(--lv2-paper-2)]"
              >
                {l.label}
                {l.note && <span className="text-[12.5px] font-normal text-[var(--lv2-muted)]">{l.note}</span>}
              </Link>
            </li>
          ))}
          <li className="mt-1 border-t border-[var(--lv2-line)] pt-1">
            {account ? (
              <>
                <Link
                  href="/billing"
                  className="flex items-baseline justify-between gap-3 rounded-xl px-3 py-3 text-[15px] font-medium text-[var(--lv2-ink-2)] hover:bg-[var(--lv2-paper-2)] hover:text-[var(--lv2-ink)]"
                >
                  Billing
                  <span className="truncate text-[12.5px] font-normal text-[var(--lv2-muted)]">{account.email}</span>
                </Link>
                <button
                  type="button"
                  onClick={async () => {
                    await signOut();
                    window.location.reload();
                  }}
                  className="flex w-full rounded-xl px-3 py-3 text-left text-[15px] font-medium text-[var(--lv2-ink-2)] hover:bg-[var(--lv2-paper-2)] hover:text-[var(--lv2-ink)]"
                >
                  Sign out
                </button>
              </>
            ) : (
              <Link
                href={loginHref(pathname || "/")}
                className="flex rounded-xl px-3 py-3 text-[15px] font-medium text-[var(--lv2-ink-2)] hover:bg-[var(--lv2-paper-2)] hover:text-[var(--lv2-ink)]"
              >
                Sign in
              </Link>
            )}
          </li>
        </ul>
      </div>
    </>
  );
}
