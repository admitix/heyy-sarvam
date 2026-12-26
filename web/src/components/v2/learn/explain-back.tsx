"use client";
/**
 * "Explain it back (call)": a live voice call, in the browser, with a Sarvam Voice Agent that asks the learner to explain
 * this lesson's key idea in their language, asks two follow-ups and gives a short verdict. Up to 3 minutes.
 *
 * The API (coach/voice, api/src/modules/coach_clarify/explain-back.ts) checks the switch, the lesson, the daily limit
 * and the rupee budget, and builds the agent's variables from the stored lesson. The Web SDK runs with an empty key and
 * `baseUrl` pointed at the API, which fetches the signed WebSocket URL with the server's key. The SDK is loaded only
 * when the learner presses the button. Hidden when the feature is off for this learner.
 */
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, PhoneOff, X } from "lucide-react";
import { PUBLIC_API } from "@/lib/api-base";
import { SESSION_HEADER, coachFetch } from "@/lib/session";
import { controlTutor } from "@/lib/v2/learn/tutor-control";

type Status = { enabled: boolean; signedIn: boolean; maxSeconds: number };
type Line = { role: "you" | "coach"; text: string };
type Phase = "idle" | "starting" | "connecting" | "live" | "ended" | "error";
type Agent = { stop: () => Promise<void> };

const BASE = `${PUBLIC_API}/coach/voice`;

function message(status: number, fallback?: string) {
  if (status === 401) return "Sign in to explain it back.";
  if (status === 403) return "Explain it back is not available right now.";
  if (status === 402) return "Explain it back on this lesson comes with Pro.";
  if (status === 409) return "You already have a call open. End it first.";
  if (status === 429) return fallback || "You have had today\u2019s calls. Try again tomorrow.";
  if (status === 503) return fallback && !/went wrong/i.test(fallback) ? fallback : "Explain it back is not available right now.";
  return "The call could not start. Try again in a minute.";
}

function micMessage(err: unknown) {
  const name = (err as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "Microphone blocked. Allow the mic for this site and try again.";
  if (name === "NotFoundError") return "No microphone found.";
  if (name === "NotReadableError") return "Your microphone is busy in another app.";
  return null;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, s % 60)).padStart(2, "0")}`;

export function ExplainBack({ lessonKey, lang }: { lessonKey: string; lang: string }) {
  const pathname = usePathname();
  const [status, setStatus] = useState<Status | null>(null);
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [speaking, setSpeaking] = useState<"coach" | "you" | null>(null);
  const [left, setLeft] = useState(180);
  const agent = useRef<Agent | null>(null);
  const session = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const scroller = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let live = true;
    coachFetch(`${BASE}/status`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => live && j?.data && setStatus(j.data as Status))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const finish = useCallback(async (next: Phase = "ended") => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    const a = agent.current;
    agent.current = null;
    await a?.stop().catch(() => undefined);
    const s = session.current;
    session.current = null;
    if (s)
      await coachFetch(`${BASE}/end`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session: s }),
        keepalive: true,
      }).catch(() => undefined);
    setSpeaking(null);
    setPhase((p) => (p === "error" ? p : next));
  }, []);

  // Leaving the page ends the call (and records it).
  useEffect(() => {
    const onHide = () => {
      if (session.current) void finish();
    };
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      void finish();
    };
  }, [finish]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [lines]);

  const start = async () => {
    if (!status) return;
    if (!status.signedIn) {
      window.location.href = `/login?redirect=${encodeURIComponent(pathname || "/")}`;
      return;
    }
    setOpen(true);
    setError(null);
    setLines([]);
    setPhase("starting");
    // Ask for the mic first, from the click, so a refusal costs nothing.
    try {
      const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
      probe.getTracks().forEach((t) => t.stop());
    } catch (err) {
      setError(micMessage(err) ?? "This browser cannot use the microphone.");
      setPhase("error");
      return;
    }
    let data: { session: string; maxSeconds: number; config: Record<string, unknown> };
    try {
      const r = await coachFetch(`${BASE}/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lessonKey, lang }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.data) {
        setError(message(r.status, j?.message));
        setPhase("error");
        return;
      }
      data = j.data;
    } catch {
      setError(message(0));
      setPhase("error");
      return;
    }
    session.current = data.session;
    controlTutor("pause");
    setPhase("connecting");
    try {
      const sdk = await import("@sarvam/voice-agents-sdk/browser");
      const audio = new sdk.BrowserAudioInterface(16000);
      const a = new sdk.ConversationAgent({
        apiKey: "",
        baseUrl: `${window.location.origin}${BASE}/s/${encodeURIComponent(data.session)}/`,
        customHeaders: { [SESSION_HEADER]: "1" },
        config: {
          ...(data.config as object),
          interaction_type: sdk.InteractionType.CALL,
          input_sample_rate: 16000,
          output_sample_rate: 16000,
        } as never,
        audioInterface: audio,
        transcriptCallback: async (m: { role: string; content: string }) => {
          const role = String(m.role).toLowerCase() === "user" ? "you" : "coach";
          const text = String(m.content ?? "").trim();
          if (text) setLines((prev) => [...prev, { role, text }]);
        },
        stateCallback: (s: string) => {
          if (s === sdk.AgentState.SPEAKING) setSpeaking("coach");
          else if (s === sdk.AgentState.LISTENING) setSpeaking("you");
          else if (s === sdk.AgentState.ERROR) {
            setError("The call dropped. You can try again.");
            setPhase("error");
          }
        },
        endCallback: async () => {
          if (session.current) void finish();
        },
      } as never) as unknown as Agent & { start: () => Promise<void>; waitForConnect: (t?: number) => Promise<boolean> };
      agent.current = a;
      await a.start();
      if (!(await a.waitForConnect(15))) throw new Error("timeout");
      setPhase("live");
      const max = data.maxSeconds || 180;
      const t0 = Date.now();
      setLeft(max);
      timer.current = setInterval(() => {
        const rest = max - Math.floor((Date.now() - t0) / 1000);
        setLeft(rest);
        if (rest <= 0) void finish();
      }, 500);
    } catch (err) {
      setError(micMessage(err) ?? "The call could not connect. Try again in a minute.");
      setPhase("error");
      await finish("error");
    }
  };

  const close = () => {
    void finish();
    setOpen(false);
    setPhase("idle");
    controlTutor("resume");
  };

  if (!status?.enabled) return null;
  const busy = phase === "starting" || phase === "connecting" || phase === "live";
  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => void start()}
          className="lv2-mono fixed bottom-24 right-4 z-[61] inline-flex items-center gap-2 rounded-full border border-[var(--lv2-line)] bg-[var(--lv2-card)] px-4 py-2.5 text-[12px] uppercase tracking-wide text-[var(--lv2-ink)] shadow-lg hover:border-[#d6ff2e] sm:bottom-7 sm:right-6"
          aria-label="Explain it back: a short voice call about this lesson"
        >
          <Mic aria-hidden size={14} className="text-[#d6ff2e]" />
          Explain it back (call)
        </button>
      )}
      {open && (
        <div className="lv2 fixed inset-0 z-[88] flex items-end justify-center bg-[rgba(5,6,5,0.6)] p-0 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="Explain it back call">
          <div className="flex max-h-[85vh] w-full max-w-[520px] flex-col rounded-t-2xl border border-[#2a2a24] bg-[#11110e] text-[#ecebe4] shadow-2xl sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-[#2a2a24] px-5 py-3.5">
              <div>
                <p className="lv2-mono text-[11px] uppercase tracking-[0.14em] text-[#8f8b80]">Explain it back</p>
                <p className="text-[14px]">
                  {phase === "starting" && "Getting the mic ready\u2026"}
                  {phase === "connecting" && "Calling your examiner\u2026"}
                  {phase === "live" && (speaking === "coach" ? "Examiner is speaking" : "Your turn: explain it")}
                  {phase === "ended" && "Call ended"}
                  {phase === "error" && "Could not call"}
                </p>
              </div>
              <div className="flex items-center gap-3">
                {phase === "live" && (
                  <span className={`lv2-mono text-[13px] tabular-nums ${left <= 30 ? "text-[#ff8a5c]" : "text-[#d6ff2e]"}`} aria-label="Time left">
                    {clock(Math.max(0, left))}
                  </span>
                )}
                <button type="button" onClick={close} aria-label="Close" className="rounded-full p-1.5 text-[#8f8b80] hover:text-[#ecebe4]">
                  <X size={16} />
                </button>
              </div>
            </div>
            <div ref={scroller} className="min-h-[180px] flex-1 space-y-3 overflow-y-auto px-5 py-4" aria-live="polite">
              {phase === "live" && (
                <div className="flex items-center gap-2 text-[12px] text-[#8f8b80]">
                  <span className={`inline-block h-2.5 w-2.5 rounded-full ${speaking === "coach" ? "animate-pulse bg-[#d6ff2e]" : "bg-[#3a3a32]"}`} aria-hidden />
                  Examiner
                  <span className={`ml-3 inline-block h-2.5 w-2.5 rounded-full ${speaking === "you" ? "animate-pulse bg-[#7cc4ff]" : "bg-[#3a3a32]"}`} aria-hidden />
                  You
                </div>
              )}
              {lines.map((l, i) => (
                <p key={i} className={`text-[14px] leading-relaxed ${l.role === "you" ? "text-[#bcd9ff]" : "text-[#ecebe4]"}`}>
                  <span className="lv2-mono mr-2 text-[10.5px] uppercase tracking-wide text-[#8f8b80]">{l.role === "you" ? "You" : "Coach"}</span>
                  {l.text}
                </p>
              ))}
              {phase === "error" && error && <p className="text-[14px] text-[#ff8a5c]">{error}</p>}
              {(phase === "starting" || phase === "connecting") && <p className="text-[13px] text-[#8f8b80]">Allow the microphone when the browser asks. The call lasts up to 3 minutes.</p>}
              {phase === "ended" && lines.length === 0 && <p className="text-[13px] text-[#8f8b80]">The call ended before anyone spoke.</p>}
            </div>
            <div className="flex items-center justify-end gap-3 border-t border-[#2a2a24] px-5 py-3.5">
              {busy ? (
                <button
                  type="button"
                  onClick={() => void finish()}
                  className="lv2-mono inline-flex items-center gap-2 rounded-full bg-[#ff5c3a] px-4 py-1.5 text-[12px] font-semibold uppercase text-[#0a0a08]"
                >
                  <PhoneOff size={14} aria-hidden /> End call
                </button>
              ) : (
                <button type="button" onClick={close} className="lv2-mono rounded-full bg-[#d6ff2e] px-4 py-1.5 text-[12px] font-semibold uppercase text-[#0a0a08]">
                  Back to the lesson
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
