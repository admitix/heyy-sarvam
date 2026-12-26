"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { m, AnimatePresence } from "motion/react";
import { CheckCircle2, X } from "lucide-react";

/**
 * One-shot "flash" message that survives a client-side navigation. Set it
 * before routing, then the <FlashToast /> mounted in the layout reads and
 * clears it on the destination page.
 */
const KEY = "heyy_flash";

export function setFlash(message: string) {
  try {
    sessionStorage.setItem(KEY, message);
  } catch {
    /* ignore */
  }
}

export function takeFlash(): string | null {
  try {
    const m = sessionStorage.getItem(KEY);
    if (m) sessionStorage.removeItem(KEY);
    return m;
  } catch {
    return null;
  }
}

const EASE = [0.22, 1, 0.36, 1] as const;

/**
 * A short confirmation after a redirect ("Email verified", "Signed in"). Reads the flash message on each route
 * change and dismisses itself after a few seconds. Rendered inside the site frame (components/v2/site-frame.tsx)
 * so it takes the design tokens and the theme. The status region is always in the page, so screen readers
 * announce the message when it arrives.
 */
export function FlashToast() {
    const pathname = usePathname();
    const [message, setMessage] = useState<string | null>(null);

    useEffect(() => {
        const msg = takeFlash();
        if (!msg) return;
        // A message parked by the page we came from: show it once, here.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setMessage(msg);
        const t = setTimeout(() => setMessage(null), 4000);
        return () => clearTimeout(t);
    }, [pathname]);

    return (
        <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 top-[84px] z-[200] flex justify-center px-4">
            <AnimatePresence>
                {message && (
                    <m.div
                        initial={{ opacity: 0, y: -16, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -16, scale: 0.96 }}
                        transition={{ duration: 0.3, ease: EASE }}
                        className="pointer-events-auto flex items-center gap-2.5 rounded-2xl border border-[var(--lv2-line-strong)] bg-[var(--lv2-card)] px-4 py-3 shadow-[0_20px_50px_-20px_rgb(var(--lv2-shadow-rgb)/0.5)]"
                    >
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--lv2-chip)] text-[var(--lv2-volt)]">
                            <CheckCircle2 size={16} strokeWidth={2.2} aria-hidden />
                        </span>
                        <span className="text-[14px] font-semibold text-[var(--lv2-ink)]">{message}</span>
                        <button
                            type="button"
                            onClick={() => setMessage(null)}
                            aria-label="Dismiss"
                            className="ml-1 flex h-7 w-7 items-center justify-center rounded-lg text-[var(--lv2-muted)] transition-colors hover:bg-[var(--lv2-paper-2)] hover:text-[var(--lv2-ink)]"
                        >
                            <X size={14} aria-hidden />
                        </button>
                    </m.div>
                )}
            </AnimatePresence>
        </div>
    );
}
