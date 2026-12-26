"use client";
/**
 * "Hey Coach" voice setup, like Siri's: the learner says "Hey Coach" eight times and reads one sentence, and the wake
 * model's last layer is tuned to their voice in the browser (lib/v2/clarify/wake/voice-profile.ts). About a minute;
 * optional everywhere. Opened from the plan at the end of onboarding and, for learners who skipped it, from the mic
 * prompt the first time they turn the mic on in a lesson.
 *
 * The recordings never leave the browser.
 */
import { useEffect, useRef, useState } from "react";
import { Check, Mic, RotateCcw, X } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { cn } from "@/lib/utils";
import { MODEL_BASE, WakeWordDetector } from "@/lib/v2/clarify/wake/detector";
import { SetupMic, type Take } from "@/lib/v2/clarify/wake/capture";
import { loadVoiceBank, saveVoiceProfile, trainVoice, useVoiceProfile } from "@/lib/v2/clarify/wake/voice-profile";

const BASE = "/hey-coach";

type Prompt = { say: string; hint: string; kind: "wake" | "other"; maxMs?: number };
const PROMPTS: Prompt[] = [
  { say: "Hey Coach", hint: "Say it the way you normally would.", kind: "wake" },
  { say: "Hey Coach", hint: "Once more.", kind: "wake" },
  { say: "Hey Coach", hint: "A little faster.", kind: "wake" },
  { say: "Hey Coach", hint: "A little slower.", kind: "wake" },
  { say: "Hey Coach", hint: "Quietly, as if someone is nearby.", kind: "wake" },
  { say: "Hey Coach", hint: "Lean back from your screen a bit.", kind: "wake" },
  { say: "Hey Coach, what is compound interest?", hint: "As part of a question.", kind: "wake" },
  { say: "Hey Coach", hint: "One last time, normally.", kind: "wake" },
  {
    say: "Shadowing shows how the work is really done, not how the manual says it is.",
    hint: "Now read this aloud, without the wake word. It teaches Hey Coach what not to wake on.",
    kind: "other",
    maxMs: 9000,
  },
];

type Phase =
  | { kind: "intro" }
  | { kind: "starting" }
  | { kind: "record"; i: number; status: "listening" | "retry-silent" | "retry-short" | "retry-long" }
  | { kind: "tuning" }
  | { kind: "done"; tuned: boolean }
  | { kind: "error"; message: string };

export function VoiceSetup({ onClose }: { signedIn?: boolean; onClose: (tuned: boolean) => void }) {
  const profile = useVoiceProfile();
  const [phase, setPhase] = useState<Phase>({ kind: "intro" });
  const [level, setLevel] = useState(0);
  const mic = useRef<SetupMic | null>(null);
  const detector = useRef<Promise<WakeWordDetector> | null>(null);
  const takes = useRef<{ take: Take; kind: Prompt["kind"] }[]>([]);
  const alive = useRef(true);
  /** Each recording loop's token: a redo starts a new loop and the old one stops at its next await. */
  const run = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      mic.current?.close();
    };
  }, []);

  const close = (tuned = false) => {
    run.current++;
    mic.current?.close();
    mic.current = null;
    onClose(tuned);
  };

  const recordFrom = async (i: number) => {
    const token = ++run.current;
    const stale = () => token !== run.current || !alive.current || !mic.current;
    for (let at = i; at < PROMPTS.length;) {
      const p = PROMPTS[at];
      setPhase({ kind: "record", i: at, status: "listening" });
      // A new take also ends the previous loop's pending one (SetupMic.next resolves it with null).
      const take = await mic.current?.next(9000, p.maxMs ?? 4500, p.kind === "other" ? 700 : 300);
      if (stale()) return;
      const retry = (status: "retry-silent" | "retry-short" | "retry-long") => setPhase({ kind: "record", i: at, status });
      if (!take) {
        retry("retry-silent");
        await pause(1400);
        if (stale()) return;
        continue;
      }
      if (take.spokeMs < (p.kind === "other" ? 1800 : 300)) {
        retry("retry-short");
        await pause(1400);
        if (stale()) return;
        continue;
      }
      if (p.kind === "wake" && p.say === "Hey Coach" && take.spokeMs > 3000) {
        retry("retry-long");
        await pause(1600);
        if (stale()) return;
        continue;
      }
      takes.current[at] = { take, kind: p.kind };
      at++;
      await pause(350);
      if (stale()) return;
    }
    await tune();
  };

  const start = async () => {
    setPhase({ kind: "starting" });
    takes.current = [];
    const m = new SetupMic();
    m.onLevel = (v) => alive.current && setLevel(v);
    mic.current = m;
    detector.current ??= WakeWordDetector.load(BASE);
    try {
      await m.open();
      await detector.current;
    } catch (e) {
      const name = (e as { name?: string })?.name;
      m.close();
      mic.current = null;
      detector.current = null;
      setPhase({
        kind: "error",
        message:
          name === "NotAllowedError" || name === "SecurityError"
            ? "Microphone access is blocked. Allow it in the browser's address bar, then try again."
            : name === "NotFoundError"
              ? "No microphone found."
              : "Voice setup could not start. Try again, or skip it: Hey Coach still works without it.",
      });
      return;
    }
    void recordFrom(0);
  };

  const tune = async () => {
    mic.current?.close();
    mic.current = null;
    setPhase({ kind: "tuning" });
    await pause(50);
    let tuned = false;
    try {
      const d = await detector.current!;
      const meta = d.wakeMeta;
      if (d.canPersonalise && meta.head && meta.voice_bank && meta.model_id) {
        const bank = await loadVoiceBank(MODEL_BASE, meta.voice_bank);
        const wake: Float32Array[][] = [];
        const other: Float32Array[] = [];
        for (const t of takes.current) {
          const e = await d.embedClip(t.take.chunks);
          if (t.kind === "wake") wake.push(e);
          else other.push(...e);
        }
        const r = trainVoice(wake.filter((e) => e.length), other, bank, meta.head);
        if (r) {
          saveVoiceProfile({
            ...r.head,
            modelId: meta.model_id,
            clips: wake.length,
            at: new Date().toISOString(),
          });
          tuned = true;
        }
      }
    } catch {
      // Tuning failed: the standard model stays, and the dialog says so ("tuned" stays false).
    }
    if (alive.current) setPhase({ kind: "done", tuned });
  };

  const redo = (i: number) => void recordFrom(i);


  const recording = phase.kind === "record" ? phase : null;
  const p = recording ? PROMPTS[recording.i] : null;
  const wakeCount = PROMPTS.filter((x) => x.kind === "wake").length;

  return (
    <Modal
      onClose={() => close(false)}
      label="Set up Hey Coach for your voice"
      overlayClassName="items-end justify-center bg-[rgb(10_10_8/0.72)] p-3 sm:items-center sm:p-6"
      panelClassName="relative w-full max-w-[520px] rounded-[24px] border border-[rgb(255_255_255/0.08)] bg-[#0b0b09] p-6 text-[#f3f0e4] shadow-[0_40px_120px_-30px_rgba(0,0,0,0.8)] sm:p-8"
    >
      <button
        type="button"
        onClick={() => close(false)}
        aria-label="Close voice setup"
        className="absolute right-3 top-3 grid size-10 place-items-center rounded-full text-[#8f8b80] hover:bg-[rgb(255_255_255/0.06)] hover:text-white"
      >
        <X size={18} aria-hidden />
      </button>

      {(phase.kind === "intro" || phase.kind === "starting") && (
        <div>
          <span className="grid size-12 place-items-center rounded-full bg-[rgba(214,255,46,0.14)] text-[#d6ff2e]">
            <Mic size={22} aria-hidden />
          </span>
          <h2 className="mt-4 text-[22px] font-semibold leading-tight tracking-[-0.02em]">Teach Hey Coach your voice</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-[#c6c2b4]">
            Say &ldquo;Hey Coach&rdquo; {wakeCount} times and read one sentence. It takes about a minute, and Hey Coach
            then wakes more reliably for you in lessons.
          </p>
          <p className="mt-3 text-[13.5px] leading-relaxed text-[#8f8b80]">
            Your recordings are only used to tune Hey Coach and stay on this device.{profile ? " This replaces your current voice setup." : ""}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void start()}
              disabled={phase.kind === "starting"}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[#d6ff2e] px-5 text-[15px] font-semibold text-[#0a0a08] disabled:opacity-60"
            >
              <Mic size={16} aria-hidden /> {phase.kind === "starting" ? "Starting the mic…" : "Turn on mic and start"}
            </button>
            <button type="button" onClick={() => close(false)} className="min-h-11 px-2 text-[15px] font-semibold text-[#c6c2b4] hover:text-white">
              Not now
            </button>
          </div>
        </div>
      )}

      {recording && p && (
        <div>
          <p className="lv2-mono text-[11.5px] uppercase text-[#8f8b80]">
            {recording.i + 1} of {PROMPTS.length}
          </p>
          <div aria-hidden className="mt-2 flex gap-1">
            {PROMPTS.map((_, k) => (
              <span key={k} className={cn("h-1 flex-1 rounded-full", k < recording.i ? "bg-[#d6ff2e]" : k === recording.i ? "bg-[#ff5a26]" : "bg-[rgb(255_255_255/0.12)]")} />
            ))}
          </div>
          <p className="mt-6 text-[14px] text-[#c6c2b4]">{p.hint}</p>
          <p className={cn("mt-2 font-semibold leading-tight tracking-[-0.02em]", p.say.length > 30 ? "text-[21px]" : "text-[32px]")}>
            &ldquo;{p.say}&rdquo;
          </p>
          <div className="mt-6 flex items-center gap-3" aria-hidden>
            <span className="relative grid size-11 place-items-center rounded-full bg-[rgba(214,255,46,0.14)] text-[#d6ff2e]">
              <span className="absolute inset-0 rounded-full bg-[rgba(214,255,46,0.25)]" style={{ transform: `scale(${1 + level * 0.6})`, transition: "transform 90ms linear" }} />
              <Mic size={18} className="relative" />
            </span>
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[rgb(255_255_255/0.1)]">
              <span className="block h-full rounded-full bg-[#d6ff2e]" style={{ width: `${Math.round(level * 100)}%`, transition: "width 90ms linear" }} />
            </span>
          </div>
          <p role="status" className="mt-3 min-h-5 text-[13.5px] text-[#c6c2b4]">
            {recording.status === "listening"
              ? "Listening…"
              : recording.status === "retry-silent"
                ? "I didn't hear anything. Say it again."
                : recording.status === "retry-short"
                  ? p.kind === "other"
                    ? "Read the whole sentence, please."
                    : "That was very short. Say it again."
                  : "That was long. Say just \u201cHey Coach\u201d."}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-4 text-[14px]">
            {recording.i > 0 && (
              <button type="button" onClick={() => redo(recording.i - 1)} className="inline-flex items-center gap-1.5 font-semibold text-[#c6c2b4] hover:text-white">
                <RotateCcw size={14} aria-hidden /> Redo the last one
              </button>
            )}
            <button type="button" onClick={() => close(false)} className="font-semibold text-[#8f8b80] hover:text-white">
              Stop
            </button>
          </div>
        </div>
      )}

      {phase.kind === "tuning" && (
        <div role="status">
          <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.02em]">Tuning to your voice…</h2>
          <p className="mt-2 text-[15px] text-[#c6c2b4]">A few seconds.</p>
        </div>
      )}

      {phase.kind === "done" && (
        <div>
          <span className="grid size-12 place-items-center rounded-full bg-[rgba(214,255,46,0.14)] text-[#d6ff2e]">
            <Check size={22} aria-hidden />
          </span>
          <h2 className="mt-4 text-[22px] font-semibold leading-tight tracking-[-0.02em]">
            {phase.tuned ? "Hey Coach knows your voice" : "Hey Coach is ready"}
          </h2>
          <p className="mt-2 text-[15px] leading-relaxed text-[#c6c2b4]">
            {phase.tuned
              ? "Turn on the mic in a lesson and say \u201cHey Coach\u201d to ask about it."
              : "We couldn't tune it from these recordings, so Hey Coach keeps its standard setting. You can run the setup again from the mic prompt in a lesson."}
          </p>
          <button
            type="button"
            onClick={() => close(phase.tuned)}
            className="mt-6 inline-flex min-h-11 items-center rounded-full bg-[#d6ff2e] px-5 text-[15px] font-semibold text-[#0a0a08]"
          >
            Done
          </button>
        </div>
      )}

      {phase.kind === "error" && (
        <div role="alert">
          <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.02em]">The mic didn&rsquo;t start</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-[#ffb08f]">{phase.message}</p>
          <div className="mt-6 flex gap-3">
            <button type="button" onClick={() => void start()} className="inline-flex min-h-11 items-center rounded-full bg-[#d6ff2e] px-5 text-[15px] font-semibold text-[#0a0a08]">
              Try again
            </button>
            <button type="button" onClick={() => close(false)} className="min-h-11 px-2 text-[15px] font-semibold text-[#c6c2b4] hover:text-white">
              Skip
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The optional step after onboarding (the plan, onboarding.tsx): turn on the mic and set up Hey Coach. Hidden once
 * this browser has a voice profile, after "Skip", and where the browser can't record. A learner who skips is asked
 * again by the mic prompt the first time they turn the mic on in a lesson.
 */
export function VoiceSetupOffer({ signedIn }: { signedIn: boolean }) {
  const profile = useVoiceProfile();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"unknown" | "show" | "skipped" | "done">("unknown");
  useEffect(() => {
    const ok =
      !!navigator.mediaDevices?.getUserMedia && typeof window.AudioWorkletNode !== "undefined" && typeof WebAssembly !== "undefined";
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser capabilities are only known on the client
    setState(ok ? "show" : "skipped");
  }, []);
  // The dialog lives inside this card: never hide the card while it is open (saving the profile would close it).
  if (state === "unknown" || state === "skipped" || (profile && state !== "done" && !open)) return null;

  return (
    <div className="mt-6 rounded-[var(--lv2-r-md)] border-2 border-dashed border-[var(--lv2-line-strong)] bg-[var(--lv2-card)] p-5">
      <div className="flex items-start gap-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--lv2-ink)] text-[var(--lv2-volt)]">
          {state === "done" ? <Check size={18} aria-hidden /> : <Mic size={18} aria-hidden />}
        </span>
        <div className="min-w-0">
          <p className="lv2-t-micro uppercase text-[var(--lv2-muted)]">Optional · about a minute</p>
          {state === "done" ? (
            <>
              <p className="mt-1 text-[18px] font-semibold leading-snug">Hey Coach knows your voice</p>
              <p className="mt-1 text-[14px] leading-relaxed text-[var(--lv2-ink-2)]">
                In a lesson, turn on the mic and say &ldquo;Hey Coach&rdquo; to ask a question.
              </p>
            </>
          ) : (
            <>
              <p className="mt-1 text-[18px] font-semibold leading-snug">Turn on your mic for Hey Coach</p>
              <p className="mt-1 text-[14px] leading-relaxed text-[var(--lv2-ink-2)]">
                In a lesson, say &ldquo;Hey Coach&rdquo; to stop the tutor and ask about what it&rsquo;s teaching. Say it a
                few times now so it learns your voice. You can do this later from a lesson.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                <button
                  type="button"
                  onClick={() => setOpen(true)}
                  className="inline-flex min-h-11 items-center gap-2 rounded-[var(--lv2-r-sm)] bg-[var(--lv2-ink)] px-4 text-[15px] font-semibold text-[var(--lv2-paper)]"
                >
                  <Mic size={16} aria-hidden /> Set up my voice
                </button>
                <button
                  type="button"
                  onClick={() => setState("skipped")}
                  className="min-h-11 text-[15px] font-semibold text-[var(--lv2-ink-2)] underline-offset-4 hover:text-[var(--lv2-ink)] hover:underline"
                >
                  Skip
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      {open && (
        <VoiceSetup
          signedIn={signedIn}
          onClose={(tuned) => {
            setOpen(false);
            if (tuned) setState("done");
          }}
        />
      )}
    </div>
  );
}
