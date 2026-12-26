"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";

/** The theme's storage key, change event and <html> attribute, and the inline script that applies a saved dark theme. */
const THEME_KEY = "lv2-theme";
const THEME_EVENT = "lv2-theme";
const THEME_ATTR = "data-lv2-theme";

/** Must stay dependency-free; it is stringified into a <script>. */
const THEME_SCRIPT = `(function(){try{if(localStorage.getItem("${THEME_KEY}")==="dark")document.documentElement.setAttribute("${THEME_ATTR}","dark");}catch(e){}})();`;

const noop = () => () => { };

/**
 * The inline script that applies a saved dark theme before the first paint. It's rendered in the server HTML (and
 * kept while hydrating, so the markup matches), then dropped: it has already run. When Next renders the root
 * layout afresh in the browser (a not-found or error from a streamed page), the script is left out, because React
 * never runs a script it creates, and ThemeSync does the job instead.
 */
export function ThemeScript() {
  // True on the server and while hydrating; false once mounted, and on a fresh client render.
  const fromServer = useSyncExternalStore(noop, () => false, () => true);
  return fromServer ? <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /> : null;
}

/** Re-applies the saved theme when the root layout mounts in the browser, before paint. Renders nothing. */
export function ThemeSync() {
  useLayoutEffect(() => {
    let dark = false;
    try {
      dark = localStorage.getItem(THEME_KEY) === "dark";
    } catch { }
    const el = document.documentElement;
    if (dark === (el.getAttribute(THEME_ATTR) === "dark")) return;
    if (dark) el.setAttribute(THEME_ATTR, "dark");
    else el.removeAttribute(THEME_ATTR);
    window.dispatchEvent(new Event(THEME_EVENT));
  }, []);
  return null;
}

/**
 * Light / dark switch. Sets data-lv2-theme="dark" on <html> (the tokens in app/(site)/v2.css read it through
 * `html[data-lv2-theme="dark"] .lv2`) and remembers the choice in localStorage. Light is the default for everyone;
 * dark applies only once chosen. Living on <html> rather than the .lv2 root means the theme survives client-side
 * navigation between the old and new designs, and the script that sets it runs once, in the root layout's <head>.
 */

type Theme = "light" | "dark";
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
