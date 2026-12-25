"use client";

/**
 * The tutor's "show me this" request, for practise pages whose sections sit in tabs, folded panes and folded
 * Disclosures. Before each practise target, the tutor fires TUTOR_REVEAL_EVENT on window with the target's selector,
 * waits for the page to settle and looks again. A tab owner (a workspace with tabs or
 * folded panels) listens with useTutorReveal and switches to the tab that holds it; a Disclosure
 * opens when the target is inside it or holds it. Lessons never
 * fire it.
 */
import { useEffect, useRef } from "react";
import {
  TUTOR_REVEAL_EVENT,
  type TutorRevealDetail,
} from "@/lib/v2/learn/practise-tutor/targets";

export { TUTOR_REVEAL_EVENT };

/** Ask the page to show the element `selector` points at. */
export function requestReveal(selector: string) {
  window.dispatchEvent(
    new CustomEvent<TutorRevealDetail>(TUTOR_REVEAL_EVENT, {
      detail: { selector },
    }),
  );
}

/** Call `fn(selector)` on each reveal request, for as long as the component is mounted. */
export function useTutorReveal(fn: (selector: string) => void) {
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  useEffect(() => {
    const on = (e: Event) => {
      const sel = (e as CustomEvent<TutorRevealDetail>).detail?.selector;
      if (typeof sel === "string" && sel) latest.current(sel);
    };
    window.addEventListener(TUTOR_REVEAL_EVENT, on);
    return () => window.removeEventListener(TUTOR_REVEAL_EVENT, on);
  }, []);
}
