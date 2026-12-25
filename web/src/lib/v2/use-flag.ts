"use client";
/**
 * A boolean UI flag ("1" or absent) in localStorage or sessionStorage, read without a hydration mismatch (false on
 * the server and in the first client render). Writes notify every component using the same key.
 */
import { useCallback, useSyncExternalStore } from "react";

const EVENT = "lv2ui-flag";
type Where = "local" | "session";
const store = (w: Where) => (w === "local" ? localStorage : sessionStorage);

function read(w: Where, key: string) {
  try {
    return store(w).getItem(key) === "1";
  } catch {
    return false;
  }
}

export function useFlag(key: string, where: Where = "local"): [boolean, (v: boolean) => void] {
  const subscribe = useCallback((cb: () => void) => {
    const on = (e: Event) => (!(e instanceof CustomEvent) || e.detail === key) && cb();
    window.addEventListener(EVENT, on);
    window.addEventListener("storage", on);
    return () => {
      window.removeEventListener(EVENT, on);
      window.removeEventListener("storage", on);
    };
  }, [key]);
  const value = useSyncExternalStore(subscribe, () => read(where, key), () => false);
  const set = useCallback(
    (v: boolean) => {
      try {
        if (v) store(where).setItem(key, "1");
        else store(where).removeItem(key);
      } catch {}
      window.dispatchEvent(new CustomEvent(EVENT, { detail: key }));
    },
    [key, where],
  );
  return [value, set];
}
