"use client";
/**
 * The "Hey Coach" blackboard: a near full-screen modal over the lesson. It shows, in turn, that the coach is
 * listening, what it heard and what it is doing, and then teaches: one scene at a time, the voice plays while the
 * drawing and the side notes appear on the words that name them.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { sceneTrack, type Clarification, type Stage } from "@/lib/v2/clarify/api";
import type { TutorVoice } from "@/lib/v2/learn/tutor-voice";
import { hand } from "../tutor/fonts";
import { ChalkBox, ChalkDefs, Underline, VOLT, Write } from "./chalk";
import { DrawingView } from "./drawings";

export type BoardView =
  | { kind: "listening"; level: number }
  | { kind: "thinking"; transcript: string | null; stage: Stage | null; spoken: boolean }
  | { kind: "declined"; transcript: string | null; message: string }
  | { kind: "teach"; clarification: Clarification; noteId: string | null; reused: boolean; helpful: boolean | null }
  | { kind: "type"; prefill?: string }
  | { kind: "error"; message: string };

const STAGES: { stage: Stage; label: string }[] = [
  { stage: "hearing", label: "Hearing your question" },
  { stage: "checking", label: "Checking it is about this lesson" },
  { stage: "searching", label: "Looking for an answer I gave before" },
  { stage: "writing", label: "Planning the explanation and an example" },
  { stage: "reviewing", label: "Checking it against the lesson" },
  { stage: "voicing", label: "Getting the board ready" },
];

export function Blackboard({
  view,
  audio,
  onClose,
  onDoneSpeaking,
  onCancelListening,
  onAskAgain,
  onType,
  onSubmitText,
  onFeedback,
  micOn,
  voice,
}: {
  view: BoardView;
  /** The page's one unlocked audio element (see hey-coach.tsx). */
  audio: HTMLAudioElement | null;
  /** The learner's tutor voice: scenes recorded in it play in it. */
  voice: TutorVoice;
  onClose: () => void;
  onDoneSpeaking: () => void;
  onCancelListening: () => void;
  onAskAgain: () => void;
  onType: () => void;
  onSubmitText: (text: string) => void;
  onFeedback: (helpful: boolean) => void;
  micOn: boolean;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div className="lv2 fixed inset-0 z-[90] flex items-center justify-center bg-[rgba(5,6,5,0.78)] p-0 backdrop-blur-[3px] sm:p-[2.5vh_2.5vw]" role="dialog" aria-modal="true" aria-label="Hey Coach blackboard">
      <ChalkDefs />
      <div
        className="relative flex h-full w-full flex-col overflow-hidden border-[#3a3326] text-[#f2efe4] shadow-[0_30px_120px_rgba(0,0,0,0.6)] sm:rounded-[22px] sm:border-[10px]"
        style={{
          background:
            "radial-gradient(1200px 600px at 20% 10%, rgba(255,255,255,0.05), transparent 60%), radial-gradient(900px 500px at 85% 90%, rgba(255,255,255,0.035), transparent 60%), linear-gradient(180deg, #1f2e27, #17231d)",
        }}
      >
        {/* Chalk dust */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.07] mix-blend-screen"
          style={{
            backgroundImage:
              "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='220' height='220'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")",
          }}
        />
        <header className="relative flex items-center justify-between gap-4 px-5 pt-4 sm:px-8 sm:pt-6">
          <p className="lv2-mono text-[11.5px] uppercase tracking-[0.14em] text-[rgba(242,239,228,0.55)]">
            Hey Coach{view.kind === "teach" && view.reused ? " · answered before" : ""}
          </p>
          <button
            ref={closeRef}
            onClick={onClose}
            className="lv2-mono rounded-full border border-[rgba(242,239,228,0.25)] px-3.5 py-1.5 text-[12px] uppercase tracking-wide text-[#f2efe4] hover:border-[#d6ff2e] hover:text-[#d6ff2e]"
          >
            <span className="hidden sm:inline">Back to lesson </span>
            <span className="sm:hidden">Back </span>✕
          </button>
        </header>

        <div className="relative min-h-0 flex-1">
          {view.kind === "listening" && <Listening level={view.level} onDone={onDoneSpeaking} onCancel={onCancelListening} />}
          {view.kind === "thinking" && <Thinking transcript={view.transcript} stage={view.stage} spoken={view.spoken} />}
          {view.kind === "declined" && (
            <Centered>
              {view.transcript && <Asked text={view.transcript} />}
              <Write on as="p" ms={1000} className="mx-auto max-w-[30ch] text-center text-[32px] leading-snug sm:text-[40px]">
                {view.message}
              </Write>
              <Actions>
                {micOn && <Btn onClick={onAskAgain}>Ask again</Btn>}
                <Btn onClick={onType} quiet>
                  Type a question
                </Btn>
              </Actions>
            </Centered>
          )}
          {view.kind === "error" && (
            <Centered>
              <Write on as="p" className="mx-auto max-w-[30ch] text-center text-[30px] leading-snug">
                {view.message}
              </Write>
              <Actions>
                {micOn && <Btn onClick={onAskAgain}>Try again</Btn>}
                <Btn onClick={onType} quiet>
                  Type a question
                </Btn>
              </Actions>
            </Centered>
          )}
          {view.kind === "type" && <TypeQuestion onSubmit={onSubmitText} prefill={view.prefill} />}
          {view.kind === "teach" && (
            <Teach
              key={view.clarification.id}
              c={view.clarification}
              audio={audio}
              voice={voice}
              helpful={view.helpful}
              canRate={!!view.noteId}
              onFeedback={onFeedback}
              onAskAgain={micOn ? onAskAgain : onType}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center gap-8 px-6 pb-10">{children}</div>;
}
function Actions({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap justify-center gap-3">{children}</div>;
}
function Btn({ children, onClick, quiet }: { children: React.ReactNode; onClick: () => void; quiet?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`lv2-mono rounded-full px-4 py-2 text-[12.5px] uppercase tracking-wide ${quiet
        ? "border border-[rgba(242,239,228,0.3)] text-[#f2efe4] hover:border-[#f2efe4]"
        : "bg-[#d6ff2e] font-semibold text-[#0a0a08] hover:brightness-105"
        }`}
    >
      {children}
    </button>
  );
}

function Asked({ text }: { text: string }) {
  return (
    <p className={`${hand.className} max-w-[46ch] text-center text-[22px] leading-snug text-[rgba(242,239,228,0.62)] sm:text-[26px]`}>
      You asked: &ldquo;{text}&rdquo;
    </p>
  );
}

function Listening({ level, onDone, onCancel }: { level: number; onDone: () => void; onCancel: () => void }) {
  return (
    <Centered>
      <div className="relative grid size-40 place-items-center">
        <span
          aria-hidden
          className="absolute inset-0 rounded-full border-2 border-[#d6ff2e]"
          style={{ transform: `scale(${0.75 + level * 0.5})`, opacity: 0.35 + level * 0.6, transition: "transform 90ms linear, opacity 90ms linear" }}
        />
        <span aria-hidden className="absolute inset-6 animate-ping rounded-full bg-[rgba(214,255,46,0.08)]" />
        <svg viewBox="0 0 24 24" width="54" height="54" fill="none" stroke={VOLT} strokeWidth="1.6" strokeLinecap="round" aria-hidden>
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      </div>
      <Write on as="p" ms={900} className="text-center text-[36px] sm:text-[44px]">
        I&rsquo;m listening. Ask your question.
      </Write>
      <p className="lv2-mono text-center text-[12px] uppercase tracking-wide text-[rgba(242,239,228,0.5)]">I stop when you pause</p>
      <Actions>
        <Btn onClick={onDone}>I&rsquo;m done</Btn>
        <Btn onClick={onCancel} quiet>
          Cancel
        </Btn>
      </Actions>
    </Centered>
  );
}

function Thinking({ transcript, stage, spoken }: { transcript: string | null; stage: Stage | null; spoken: boolean }) {
  const at = stage ? STAGES.findIndex((s) => s.stage === stage) : -1;
  // "Hearing" only shows for spoken questions.
  const shown = STAGES.filter((s, i) => i <= Math.max(at, 1) && (s.stage !== "hearing" || spoken));
  return (
    <Centered>
      {transcript ? <Asked text={transcript} /> : <p className={`${hand.className} text-[24px] text-[rgba(242,239,228,0.55)]`}>&hellip;</p>}
      <ul className="w-full max-w-[520px] space-y-3">
        {shown.map((s) => {
          const current = s.stage === stage;
          return (
            <li key={s.stage} className="flex items-center gap-3">
              <span className="grid size-6 shrink-0 place-items-center">
                {current ? (
                  <span className="size-2.5 animate-pulse rounded-full bg-[#d6ff2e]" />
                ) : (
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke={VOLT} strokeWidth="2" strokeLinecap="round" aria-hidden>
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                )}
              </span>
              <Write on className={`text-[24px] sm:text-[28px] ${current ? "text-[#f2efe4]" : "text-[rgba(242,239,228,0.5)]"}`}>
                {s.label}
              </Write>
            </li>
          );
        })}
      </ul>
      {stage === "writing" && (
        <p className="lv2-mono text-center text-[11.5px] uppercase tracking-wide text-[rgba(242,239,228,0.45)]">
          A new explanation takes about half a minute. It is saved to your notes.
        </p>
      )}
    </Centered>
  );
}

function TypeQuestion({ onSubmit, prefill }: { onSubmit: (t: string) => void; prefill?: string }) {
  const [text, setText] = useState(prefill ?? "");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    // A prefilled question: the cursor at its end, ready to edit or send.
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <Centered>
      <Write on as="p" className="text-center text-[34px] sm:text-[40px]">
        What would you like me to explain?
      </Write>
      <form
        className="flex w-full max-w-[640px] flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onSubmit(text.trim());
        }}
      >
        <textarea
          ref={ref}
          value={text}
          maxLength={600}
          rows={3}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (text.trim()) onSubmit(text.trim());
            }
          }}
          placeholder="For example: why is an interview not enough on its own?"
          className={`${hand.className} w-full resize-none rounded-xl border border-[rgba(242,239,228,0.25)] bg-[rgba(0,0,0,0.18)] px-4 py-3 text-[26px] text-[#f2efe4] placeholder:text-[rgba(242,239,228,0.35)] focus:border-[#d6ff2e] focus:outline-none`}
        />
        <div className="flex items-center justify-end gap-3">
          {prefill && <p className="mr-auto text-[13px] text-[rgba(242,239,228,0.6)]">Prefilled. Edit it or press Enter.</p>}
          <button type="submit" disabled={!text.trim()} className="lv2-mono rounded-full bg-[#d6ff2e] px-5 py-2 text-[12.5px] font-semibold uppercase tracking-wide text-[#0a0a08] disabled:opacity-40">
            Ask
          </button>
        </div>
      </form>
    </Centered>
  );
}

/* ── Teaching: scenes, synced audio, captions ─────────────────────────── */

function wordsSpoken(times: number[] | undefined, ms: number, total: number) {
  if (!times || times.length !== total) return Math.min(total, Math.floor((ms / 1000) * 2.6));
  let n = 0;
  while (n < total && times[n] <= ms + 40) n++;
  return n;
}

function Teach({
  c,
  audio,
  voice,
  helpful,
  canRate,
  onFeedback,
  onAskAgain,
}: {
  c: Clarification;
  audio: HTMLAudioElement | null;
  voice: TutorVoice;
  helpful: boolean | null;
  canRate: boolean;
  onFeedback: (helpful: boolean) => void;
  onAskAgain: () => void;
}) {
  const [scene, setScene] = useState(0);
  const [spoken, setSpoken] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [done, setDone] = useState(false);
  const run = useRef(0);
  // Read when a scene starts: a voice changed mid-scene takes effect from the next scene, like the tutor's lines.
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  // The clip each scene is playing (kept so a resumed scene keeps timing against the same recording).
  const tracks = useRef<ReturnType<typeof sceneTrack>[]>([]);
  const s = c.scenes[scene];
  const words = useMemo(() => s.say.split(/\s+/), [s.say]);

  // Play scene `i` from the start; when it ends, a short pause, then the next.
  const playScene = (i: number) => {
    const token = ++run.current;
    setScene(i);
    setSpoken(0);
    setDone(false);
    const sc = c.scenes[i];
    const track = sceneTrack(sc, voiceRef.current);
    tracks.current[i] = track;
    if (!audio || !track) {
      setPlaying(false);
      setSpoken(Infinity);
      return;
    }
    const total = sc.say.split(/\s+/).length;
    audio.pause();
    audio.src = track.file;
    audio.currentTime = 0;
    let raf = 0;
    const tick = () => {
      if (run.current !== token) return;
      setSpoken(wordsSpoken(track.w, audio.currentTime * 1000, total));
      raf = requestAnimationFrame(tick);
    };
    audio.onended = () => {
      if (run.current !== token) return;
      cancelAnimationFrame(raf);
      setSpoken(Infinity);
      setPlaying(false);
      if (i + 1 < c.scenes.length) window.setTimeout(() => run.current === token && playScene(i + 1), 650);
      else setDone(true);
    };
    audio.onplay = () => run.current === token && setPlaying(true);
    audio.onpause = () => run.current === token && setPlaying(false);
    audio.play().then(
      () => (raf = requestAnimationFrame(tick)),
      () => {
        // Autoplay refused (no gesture yet): show the scene and wait for the play button.
        setPlaying(false);
      },
    );
  };

  useEffect(() => {
    const t = window.setTimeout(() => playScene(0), 450);
    const cur = run;
    return () => {
      window.clearTimeout(t);
      cur.current++;
      audio?.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id]);

  const toggle = () => {
    if (!audio) return;
    if (done) return playScene(0);
    if (audio.paused) {
      if (!audio.src || spoken === 0) return playScene(scene);
      void audio.play();
      const token = run.current;
      const sc = c.scenes[scene];
      const total = sc.say.split(/\s+/).length;
      const tick = () => {
        if (run.current !== token || audio.paused) return;
        setSpoken(wordsSpoken((tracks.current[scene] ?? sc.audio)?.w, audio.currentTime * 1000, total));
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } else audio.pause();
  };

  const seen = (w: number) => spoken > w || spoken === Infinity;
  // Side notes: every earlier scene's notes, then this scene's as they are said.
  const notes = c.scenes.flatMap((sc, i) =>
    i > scene ? [] : sc.notes.map((n, k) => ({ key: `${i}-${k}`, text: n.text, on: i < scene || seen(n.w) })),
  );

  return (
    <div className="flex h-full flex-col">
      {/* Phones: one scrolling column (drawing, then notes). Wide screens: drawing and notes side by side. */}
      <div className="grid min-h-0 flex-1 grid-cols-1 content-start gap-6 overflow-y-auto px-5 pb-4 pt-2 sm:px-8 lg:grid-cols-[1fr_minmax(260px,320px)] lg:content-stretch lg:gap-10">
        <section className="flex flex-col lg:min-h-0">
          <Write on as="h2" ms={900} className="text-[34px] leading-tight sm:text-[46px]">
            {c.title}
          </Write>
          <p className={`${hand.className} mt-1 text-[19px] text-[rgba(242,239,228,0.55)] sm:text-[22px]`}>
            You asked: &ldquo;{c.question}&rdquo;
          </p>
          <div className="mt-6 sm:mt-8">
            <Write key={`h-${scene}`} on as="h3" delay={150} className="inline-block text-[27px] text-[#d6ff2e] sm:text-[33px]">
              {s.heading}
            </Write>
            <div className="max-w-[420px]">
              <Underline key={`u-${scene}`} on delay={500} />
            </div>
          </div>
          <div key={`d-${scene}`} className="flex min-h-[220px] items-center py-6 sm:min-h-[300px] lg:flex-1">
            <DrawingView d={s.drawing} seen={seen} />
          </div>
        </section>
        <aside className="border-[rgba(242,239,228,0.14)] pb-2 lg:border-l lg:pl-8">
          <p className="lv2-mono mb-3 text-[11px] uppercase tracking-[0.14em] text-[rgba(242,239,228,0.45)]">Notes</p>
          <ul className="space-y-3">
            {notes.map((n) => (
              <li key={n.key}>
                <Write on={n.on} className="text-[22px] leading-snug sm:text-[25px]">
                  <span className="text-[#d6ff2e]">→</span> {n.text}
                </Write>
              </li>
            ))}
          </ul>
          {c.takeaway && (
            <div className="mt-6">
              <ChalkBox on={done} color={VOLT} className="px-4 py-3">
                <Write on={done} delay={500} className="text-[23px] leading-snug text-[#d6ff2e] sm:text-[26px]">
                  {c.takeaway}
                </Write>
              </ChalkBox>
            </div>
          )}
        </aside>
      </div>

      {/* Captions and controls */}
      <footer className="relative border-t border-[rgba(242,239,228,0.12)] bg-[rgba(0,0,0,0.18)] px-5 py-3 sm:px-8 sm:py-4">
        <p aria-live="polite" className="mb-3 line-clamp-3 text-[15.5px] leading-relaxed sm:text-[17px]">
          {words.map((w, i) => (
            <span key={i} className={i < spoken ? "text-[#f2efe4]" : "text-[rgba(242,239,228,0.38)]"}>
              {w}{" "}
            </span>
          ))}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={toggle}
            aria-label={playing ? "Pause" : done ? "Replay" : "Play"}
            className="grid size-10 place-items-center rounded-full bg-[#d6ff2e] text-[#0a0a08]"
          >
            {playing ? (
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden>
                <rect x="6" y="5" width="4" height="14" rx="1" />
                <rect x="14" y="5" width="4" height="14" rx="1" />
              </svg>
            ) : done ? (
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
                <path d="M4 12a8 8 0 1 0 2.5-5.8M4 4v5h5" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden>
                <path d="M8 5l11 7l-11 7z" />
              </svg>
            )}
          </button>
          <div className="flex items-center gap-1.5" role="tablist" aria-label="Scenes">
            {c.scenes.map((sc, i) => (
              <button
                key={i}
                role="tab"
                aria-selected={i === scene}
                aria-label={`Scene ${i + 1}: ${sc.heading}`}
                onClick={() => playScene(i)}
                className={`h-2 rounded-full transition-all ${i === scene ? "w-8 bg-[#d6ff2e]" : i < scene ? "w-3 bg-[rgba(242,239,228,0.6)]" : "w-3 bg-[rgba(242,239,228,0.22)]"}`}
              />
            ))}
          </div>
          <span className="lv2-mono text-[11px] uppercase tracking-wide text-[rgba(242,239,228,0.45)]">
            {scene + 1}/{c.scenes.length}
          </span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {canRate && (
              <>
                <span className="lv2-mono hidden text-[11px] uppercase tracking-wide text-[rgba(242,239,228,0.45)] sm:inline">Did this help?</span>
                <Rate on={helpful === true} label="Helpful" onClick={() => onFeedback(true)}>
                  <path d="M7 11v9H4v-9zM7 11l4-7c1.5 0 2.5 1 2.2 2.6L12.6 10H19a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 17.8 20H7" />
                </Rate>
                <Rate on={helpful === false} label="Not helpful" onClick={() => onFeedback(false)}>
                  <path d="M7 13V4H4v9zM7 13l4 7c1.5 0 2.5-1 2.2-2.6L12.6 14H19a2 2 0 0 0 2-2.3l-1.2-6A2 2 0 0 0 17.8 4H7" />
                </Rate>
              </>
            )}
            <span className="lv2-mono hidden text-[11px] uppercase tracking-wide text-[rgba(214,255,46,0.8)] md:inline">Saved to your notes</span>
            <button
              onClick={onAskAgain}
              className="lv2-mono rounded-full border border-[rgba(242,239,228,0.3)] px-3.5 py-1.5 text-[12px] uppercase tracking-wide hover:border-[#f2efe4]"
            >
              Ask another
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

function Rate({ on, label, onClick, children }: { on: boolean; label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      aria-pressed={on}
      className={`grid size-8 place-items-center rounded-full border ${on ? "border-[#d6ff2e] text-[#d6ff2e]" : "border-[rgba(242,239,228,0.25)] text-[rgba(242,239,228,0.75)] hover:border-[#f2efe4]"}`}
    >
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  );
}
