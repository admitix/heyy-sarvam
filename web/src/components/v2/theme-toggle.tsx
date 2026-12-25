"use client";

import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";
import { THEME_ATTR, THEME_EVENT, THEME_KEY } from "./theme-script";

/**
 * Light / dark switch. Sets data-lv2-theme="dark" on <html> (the tokens in app/(site)/v2.css read it through
 * `html[data-lv2-theme="dark"] .lv2`) and remembers the choice in localStorage. Light is the default for everyone;
 * dark applies only once chosen. Living on <html> rather than the .lv2 root means the theme survives client-side
 * navigation between the old and new designs, and the script that sets it runs once, in the root layout's <head>.
 */

type Theme = "light" | "dark";
// The inline script that applies the saved theme before paint lives in ./theme-script (server-safe).
const KEY = THEME_KEY;
const EVENT = THEME_EVENT;
const ATTR = THEME_ATTR;

function root() {
  return document.documentElement;
}

function apply(theme: Theme) {
  const el = root();
  if (theme === "dark") el.setAttribute(ATTR, "dark");
  else el.removeAttribute(ATTR);
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

const getSnapshot = (): Theme => (root().getAttribute(ATTR) === "dark" ? "dark" : "light");
const getServerSnapshot = (): Theme => "light";

export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const next: Theme = theme === "dark" ? "light" : "dark";

  const toggle = () => {
    try {
      localStorage.setItem(KEY, next);
    } catch { }
    apply(next);
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      className="group relative flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl text-[var(--lv2-ink-2)] transition-colors hover:bg-[var(--lv2-paper-2)] hover:text-[var(--lv2-ink)]"
    >
      {/* Both icons are always mounted; they swap with a rotate + fade. */}
      <Sun
        size={18}
        strokeWidth={2}
        aria-hidden
        className={`absolute transition-all duration-500 ease-[cubic-bezier(0.2,0.8,0.2,1)] ${theme === "dark" ? "rotate-0 scale-100 opacity-100" : "-rotate-90 scale-50 opacity-0"
          }`}
      />
      <Moon
        size={18}
        strokeWidth={2}
        aria-hidden
        className={`absolute transition-all duration-500 ease-[cubic-bezier(0.2,0.8,0.2,1)] ${theme === "dark" ? "rotate-90 scale-50 opacity-0" : "rotate-0 scale-100 opacity-100"
          }`}
      />
    </button>
  );
}
