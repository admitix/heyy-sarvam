"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import { THEME_ATTR, THEME_EVENT, THEME_KEY, THEME_SCRIPT } from "./theme-script";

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
