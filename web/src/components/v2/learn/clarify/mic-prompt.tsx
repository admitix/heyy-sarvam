"use client";
/**
 * Asks the learner to turn on the mic for Hey Coach, above the tutor's pill or dock (rendered by tutor.tsx). Shown
 * when a lesson with Hey Coach opens, until the mic is on or the learner says "Not now" (remembered for the
 * session). Also shows mic errors. The button is the click the browser needs before it allows the microphone.
 * Once the mic is on, a learner who hasn't set up their voice (skipped it after onboarding, or on a new browser) is
 * asked once per session to do it (./voice-setup.tsx).
 */
import { useCallback, useSyncExternalStore } from "react";
import { AudioLines, Mic, X } from "lucide-react";
import { clarify, micOn, useClarify } from "@/lib/v2/clarify/bus";

/** "Not now" to the Hey Coach mic prompt, and to the voice setup prompt once the mic is on. Session only; the
 * `lv2ui-` prefix keeps them out of a learner's synced progress. */
const MIC_PROMPT_KEY = "lv2ui-hc-mic-prompt";
const VOICE_PROMPT_KEY = "lv2ui-hc-voice-prompt";

/**
 * A boolean UI flag ("1" or absent) in localStorage or sessionStorage, read without a hydration mismatch (false on
 * the server and in the first client render). Writes notify every component using the same key.
 */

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

function useFlag(key: string, where: Where = "local"): [boolean, (v: boolean) => void] {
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

export function MicPrompt() {
  const c = useClarify();
  const [dismissed, setDismissed] = useFlag(MIC_PROMPT_KEY, "session");
  const [voiceLater, setVoiceLater] = useFlag(VOICE_PROMPT_KEY, "session");
  if (!c.available) return null;

  if (c.micError)
    return (
      <p role="alert" className="pointer-events-auto mb-2 max-w-[420px] rounded-xl border border-[#ff8a5c]/40 bg-[rgb(10_10_8/0.92)] px-3.5 py-2 text-[13px] leading-snug text-[#ffb08f] backdrop-blur-xl">
        {c.micError}
      </p>
    );
  if (micOn(c.mic) && c.voice === "untuned" && !voiceLater)
    return (
      <div role="status" className={BOX}>
        <span className="hidden size-8 shrink-0 place-items-center rounded-full bg-[rgba(214,255,46,0.14)] text-[#d6ff2e] sm:grid">
          <AudioLines size={16} aria-hidden />
        </span>
        <p className="min-w-0 text-[13px] leading-snug sm:text-[13.5px]">
          Hey Coach wakes more reliably once it knows your voice. <span className="hidden sm:inline">About a minute.</span>
        </p>
        <button type="button" onClick={() => clarify.setupVoice()} className={PRIMARY}>
          Set up my voice
        </button>
        <button type="button" onClick={() => setVoiceLater(true)} aria-label="Not now" title="Not now" className={CLOSE}>
          <X size={15} aria-hidden />
        </button>
      </div>
    );
  if (dismissed || micOn(c.mic) || c.mic === "loading") return null;

  const notNow = () => setDismissed(true);
  return (
    <div
      role="status"
      className="pointer-events-auto mb-2 flex max-w-[min(520px,calc(100vw-2rem))] items-center gap-2 rounded-2xl border border-[rgb(255_255_255/0.08)] bg-[rgb(10_10_8/0.92)] py-1.5 pl-3 pr-1.5 text-[#f3f0e4] sm:gap-3 sm:py-2 sm:pr-2 shadow-[0_20px_50px_-20px_rgba(0,0,0,0.6)] backdrop-blur-xl"
    >
      <span className="hidden size-8 shrink-0 place-items-center rounded-full sm:grid bg-[rgba(214,255,46,0.14)] text-[#d6ff2e]">
        <Mic size={16} aria-hidden />
      </span>
      <p className="min-w-0 text-[13px] leading-snug sm:text-[13.5px]">
        {c.signedIn ? (
          <>
            <span className="hidden sm:inline">Turn on the mic, then say </span>
            <span className="sm:hidden">Say </span>
            <span className="font-semibold">&ldquo;Hey Coach&rdquo;</span> any time to ask about this lesson.
          </>
        ) : (
          <>Sign in to ask Hey Coach about this lesson by voice.</>
        )}
      </p>
      <button
        type="button"
        onClick={() => clarify.toggleMic()}
        className="shrink-0 rounded-full bg-[#d6ff2e] px-3 py-1.5 text-[12.5px] font-semibold text-[#0a0a08]"
      >
        {c.signedIn ? "Turn on mic" : "Sign in"}
      </button>
      <button type="button" onClick={notNow} aria-label="Not now" title="Not now" className="grid size-8 shrink-0 place-items-center rounded-full text-[#8f8b80] hover:text-white">
        <X size={15} aria-hidden />
      </button>
    </div>
  );
}

const BOX =
  "pointer-events-auto mb-2 flex max-w-[min(520px,calc(100vw-2rem))] items-center gap-2 rounded-2xl border border-[rgb(255_255_255/0.08)] bg-[rgb(10_10_8/0.92)] py-1.5 pl-3 pr-1.5 text-[#f3f0e4] shadow-[0_20px_50px_-20px_rgba(0,0,0,0.6)] backdrop-blur-xl sm:gap-3 sm:py-2 sm:pr-2";
const PRIMARY = "shrink-0 rounded-full bg-[#d6ff2e] px-3 py-1.5 text-[12.5px] font-semibold text-[#0a0a08]";
const CLOSE = "grid size-8 shrink-0 place-items-center rounded-full text-[#8f8b80] hover:text-white";
