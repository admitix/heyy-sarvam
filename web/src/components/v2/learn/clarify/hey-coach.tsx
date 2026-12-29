"use client";
/**
 * "Hey Coach" on a lesson page.
 *
 * The learner turns on the microphone once. From then on, saying "Hey Coach" pauses the recorded tutor, opens the
 * blackboard and records the question until they stop talking. The API (coach_clarify: Saaras hears it, Sarvam 105B answers,
 * Bulbul speaks) checks the question is about this lesson, replays an earlier answer when one fully answers it, or writes and voices a new
 * one. The answer plays on the board and is saved to the learner's notes. Closing the board resumes the tutor, but
 * only if Hey Coach paused it.
 *
 * Without a microphone, "Ask" opens the board with a text box. Answers are in the learner's language (`lang`), or the
 * language they spoke in when it is "auto". Signed-out learners who press Ask or the mic get the "needs an account"
 * modal (answers are saved per account and capped per day); the tutor keeps playing unless they go to sign in.
 */
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import { AccountGate } from "@/components/v2/account";
import {
  ClarifyError,
  addNote,
  ask,
  clarifyStatus,
  listNotes,
  removeNote,
  sendFeedback,
  signedIn as hasSession,
  type ClarifyStatus,
  type Note,
} from "@/lib/v2/clarify/api";
import { HeyCoachListener, micSupported, type ListenerState } from "@/lib/v2/clarify/listener";
import { TUTOR_STATE_EVENT, controlTutor, type TutorStateDetail } from "@/lib/v2/learn/tutor-control";
import { Blackboard, type BoardView } from "./blackboard";
import { NotesPanel } from "./notes-panel";
import { useTutorVoice, type TutorVoice } from "@/lib/v2/learn/tutor-voice";
import { VoiceSetup } from "./voice-setup";
import { useVoiceProfile } from "@/lib/v2/clarify/wake/voice-profile";
import { micOn as isMicOn, registerClarify, setClarify, type AnswerOptions, type RecordedAnswer } from "@/lib/v2/clarify/bus";

const SILENT_WAV = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
const NOT_HEARD = "I did not hear a question. Ask again when you are ready.";

export type HeyCoachChapter = { id: string; title: string; section: string };

export function HeyCoach({
  lessonKey,
  chapters,
  defaultVoice = "us",
  lang = "auto",
}: {
  lessonKey: string;
  chapters: HeyCoachChapter[];
  /** The learner's language (a Sarvam code such as "hi-IN"), or "auto" to answer in the language they speak. */
  lang?: string;
  /** The tutor plan's voice before the learner picks one (the visitor's country): answers play in the same voice. */
  defaultVoice?: TutorVoice;
}) {
  const tutorVoice = useTutorVoice(defaultVoice);
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);
  const [signed, setSigned] = useState(false);
  const [status, setStatus] = useState<ClarifyStatus | null>(null);
  const [mic, setMic] = useState<ListenerState>("off");
  const [micError, setMicError] = useState<string | null>(null);
  const [view, setView] = useState<BoardView | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  /** Voice setup is open; the listener holds (so "Hey Coach" during setup opens no board). */
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voice, setVoice] = useState<"tuned" | "untuned" | "n/a">("n/a");
  const profile = useVoiceProfile();
  const [notes, setNotes] = useState<Note[]>([]);
  /** The "needs an account" modal: from Ask, or from the mic. */
  const [gate, setGate] = useState<"ask" | "coach" | null>(null);
  const [notesState, setNotesState] = useState<{ loading: boolean; error: string | null }>({ loading: false, error: null });

  const listener = useRef<HeyCoachListener | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const pausedTutor = useRef(false);
  const tutorChapter = useRef<string | null>(null);
  const tutorPlaying = useRef(false);
  const seq = useRef(0);
  const noteRef = useRef<string | null>(null);
  const viewRef = useRef<BoardView | null>(null);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  useEffect(() => {
    setMounted(true);
    let live = true;
    void hasSession().then((s) => {
      if (!live) return;
      setSigned(s);
      if (s)
        clarifyStatus()
          .then((st) => {
            if (!live) return;
            setStatus(st);
            if (st.signedIn === false) setSigned(false);
          })
          .catch((e) => live && e instanceof ClarifyError && e.kind === "signed-out" && setSigned(false));
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<TutorStateDetail>).detail;
      tutorChapter.current = d?.chapterId ?? null;
      tutorPlaying.current = d?.phase === "playing";
      listener.current?.setStrict(tutorPlaying.current);
    };
    window.addEventListener(TUTOR_STATE_EVENT, on);
    return () => window.removeEventListener(TUTOR_STATE_EVENT, on);
  }, []);

  useEffect(
    () => () => {
      listener.current?.stop();
      audio.current?.pause();
    },
    [],
  );

  /** The chapter being taught: the tutor's, or else the section at the top of the screen. */
  const currentChapter = useCallback((): string | null => {
    if (tutorChapter.current) return tutorChapter.current;
    const secs = Array.from(document.querySelectorAll<HTMLElement>("article section[id]"));
    let id: string | null = null;
    for (const s of secs) if (s.getBoundingClientRect().top < window.innerHeight * 0.4) id = s.id;
    return chapters.find((c) => c.section === id)?.id ?? null;
  }, [chapters]);

  /** One audio element for every clip, started inside a click so iOS lets it play later without one. */
  const ensureAudio = () => {
    if (audio.current) return audio.current;
    const a = new Audio();
    a.preload = "auto";
    a.src = SILENT_WAV;
    void a.play().catch(() => undefined);
    audio.current = a;
    return a;
  };

  const pauseTutor = () => {
    if (!pausedTutor.current) pausedTutor.current = controlTutor("pause");
  };

  const close = useCallback(() => {
    seq.current++;
    audio.current?.pause();
    listener.current?.finish(false);
    setView(null);
    noteRef.current = null;
    listener.current?.release();
    if (pausedTutor.current) {
      pausedTutor.current = false;
      controlTutor("resume");
    }
  }, []);

  const refreshNotes = useCallback(async () => {
    setNotesState({ loading: true, error: null });
    try {
      setNotes(await listNotes(lessonKey));
      setNotesState({ loading: false, error: null });
    } catch (e) {
      setNotesState({ loading: false, error: e instanceof Error ? e.message : "Could not load your notes." });
    }
  }, [lessonKey]);

  const playClip = (url: string | null) => {
    if (!url || !audio.current) return;
    audio.current.pause();
    audio.current.onended = audio.current.onplay = audio.current.onpause = null;
    audio.current.src = url;
    void audio.current.play().catch(() => undefined);
  };

  const send = async (input: { audio?: Blob; text?: string }) => {
    const my = ++seq.current;
    const live = () => seq.current === my;
    setView({ kind: "thinking", transcript: input.text ?? null, stage: input.audio ? "hearing" : "checking", spoken: !!input.audio });
    let transcript: string | null = input.text ?? null;
    let finished = false;
    try {
      for await (const ev of ask({ lessonKey, chapterId: currentChapter(), lang, ...input })) {
        if (ev.event === "result") void refreshNotes();
        if (ev.event === "result" || ev.event === "declined" || ev.event === "error") finished = true;
        if (!live()) continue;
        if (ev.event === "stage") setView((v) => (v?.kind === "thinking" ? { ...v, stage: ev.data.stage } : v));
        else if (ev.event === "transcript") {
          transcript = ev.data.text;
          setView((v) => (v?.kind === "thinking" ? { ...v, transcript } : v));
        } else if (ev.event === "declined") {
          setView({ kind: "declined", transcript, message: ev.data.message });
          playClip(ev.data.audio);
        } else if (ev.event === "result") {
          noteRef.current = ev.data.noteId;
          setView({ kind: "teach", clarification: ev.data.clarification, noteId: ev.data.noteId, reused: ev.data.reused, helpful: null });
        } else if (ev.event === "error") setView({ kind: "error", message: ev.data.message });
      }
      if (live() && !finished) setView({ kind: "error", message: "Hey Coach could not answer that. Try again." });
    } catch (e) {
      if (!live()) return;
      if (e instanceof ClarifyError && e.kind === "signed-out") {
        // The session ended: same modal as a signed-out Ask; the tutor carries on meanwhile.
        setSigned(false);
        listener.current?.stop();
        listener.current = null;
        setMic("off");
        close();
        setGate(input.audio ? "coach" : "ask");
        return;
      }
      setView({ kind: "error", message: e instanceof Error ? e.message : "Hey Coach could not answer that. Try again." });
    }
  };

  /** Listens for one question (after the wake word, or the Ask button with the mic on). */
  const listen = async () => {
    const l = listener.current;
    if (!l || (l.state !== "listening" && l.state !== "held")) {
      setView({ kind: "type" });
      return;
    }
    seq.current++;
    audio.current?.pause();
    pauseTutor();
    l.hold();
    l.chime();
    setView({ kind: "listening", level: 0 });
    const { blob, end } = await l.record();
    if (viewRef.current?.kind !== "listening") return; // closed meanwhile
    if (blob) void send({ audio: blob });
    else if (end === "cancelled") close();
    else setView({ kind: "declined", transcript: null, message: NOT_HEARD });
  };
  const listenRef = useRef(listen);
  useEffect(() => {
    listenRef.current = listen;
  });

  const startMic = async () => {
    ensureAudio();
    if (!micSupported()) {
      setMicError("This browser cannot record audio. Use Ask to type a question.");
      setMic("error");
      return;
    }
    listener.current?.stop();
    const l = new HeyCoachListener({
      state: (s) => {
        setMic(s);
        if (s === "error") setMicError(l.error);
      },
      wake: () => {
        // A second "Hey Coach" while the board is open is ignored (the listener holds while it is open).
        if (!viewRef.current) void listenRef.current();
      },
      level: (v) => setView((cur) => (cur?.kind === "listening" ? { ...cur, level: v } : cur)),
      duck: (on) => void controlTutor(on ? "duck" : "unduck"),
    });
    listener.current = l;
    l.setStrict(tutorPlaying.current);
    setMicError(null);
    await l.start();
    setVoice(l.voice);
  };

  // A profile saved after the mic started (voice setup here, or in another tab) takes effect at once.
  useEffect(() => {
    listener.current?.reloadVoice();
     
    setVoice(listener.current?.voice ?? "n/a");
  }, [profile]);

  const openVoiceSetup = () => {
    pauseTutor();
    listener.current?.hold();
    setVoiceOpen(true);
  };
  const closeVoiceSetup = () => {
    setVoiceOpen(false);
    listener.current?.reloadVoice();
    setVoice(listener.current?.voice ?? "n/a");
    listener.current?.release();
    if (pausedTutor.current) {
      pausedTutor.current = false;
      controlTutor("resume");
    }
  };

  const stopMic = () => {
    listener.current?.stop();
    listener.current = null;
    setMic("off");
  };

  const onAsk = () => {
    ensureAudio();
    pauseTutor();
    if (listener.current && (listener.current.state === "listening" || listener.current.state === "held")) void listen();
    else setView({ kind: "type" });
  };

  const onFeedback = async (helpful: boolean) => {
    const id = noteRef.current;
    if (!id) return;
    setView((v) => (v?.kind === "teach" ? { ...v, helpful } : v));
    try {
      await sendFeedback(id, helpful);
      setNotes((ns) => ns.map((n) => (n.id === id ? { ...n, helpful } : n)));
    } catch {
      // Feedback is best-effort.
    }
  };

  const chapterTitle = (id: string | null) => chapters.find((c) => c.id === id)?.title ?? null;
  const micOn = isMicOn(mic);
  // Signed in and the server says no (switched off, or not on this lesson): nothing anywhere.
  const known = (s: ClarifyStatus) => s.lessons.includes(lessonKey) || (Boolean(s.courses) && lessonKey.startsWith("c-"));
  const available = mounted && !(signed && status && (!status.enabled || !known(status)));

  // Publish to the tutor's pill/dock (mic, Ask) and the journey bar (Notes); they live outside this component.
  useEffect(() => {
    setClarify({
      available,
      signedIn: signed,
      mic,
      wakeReady: !!listener.current?.wakeReady,
      micError: mic === "error" ? micError : null,
      notes: notes.length,
      voice,
    });
  }, [available, signed, mic, micError, notes.length, voice]);
  const actionsRef = useRef<{
    toggleMic: () => void;
    ask: (prefill?: string) => void;
    openNotes: () => void;
    setupVoice: () => void;
    recordAnswer: (opts?: AnswerOptions) => Promise<RecordedAnswer | null>;
    finishAnswer: (keep: boolean) => void;
  }>({
    toggleMic: () => {},
    ask: () => {},
    openNotes: () => {},
    setupVoice: () => {},
    recordAnswer: async () => null,
    finishAnswer: () => {},
  });
  useEffect(() => {
    // Hey Coach needs an account (answers are saved to it): Ask and the mic open the modal (its links come back here);
    // Notes go straight to sign in.
    const toLogin = () => {
      window.location.href = `/login?redirect=${encodeURIComponent(pathname || "/")}`;
    };
    actionsRef.current = {
      toggleMic: () => {
        if (!signed) return setGate("coach");
        if (isMicOn(mic) || mic === "loading") stopMic();
        else void startMic();
      },
      ask: (prefill?: string) => {
        if (!signed) return setGate("ask");
        if (!prefill) return onAsk();
        // "Explain again" from the tutor: the board opens typed, the question ready to edit or send.
        ensureAudio();
        pauseTutor();
        listener.current?.hold();
        setView({ kind: "type", prefill });
      },
      // The tutor's "Your turn" check borrows the mic for one answer. The wake word holds meanwhile.
      recordAnswer: async (opts?: AnswerOptions) => {
        if (!signed || viewRef.current) return null;
        if ((!listener.current || !isMicOn(listener.current.state)) && opts?.start) await startMic();
        const l = listener.current;
        if (!l || (l.state !== "listening" && l.state !== "held")) return null;
        l.hold();
        l.chime();
        const r = await l.record(opts);
        l.release();
        return r;
      },
      finishAnswer: (keep: boolean) => {
        if (!viewRef.current) listener.current?.finish(keep);
      },
      openNotes: () => {
        if (!signed) return toLogin();
        setNotesOpen(true);
        void refreshNotes();
      },
      setupVoice: openVoiceSetup,
    };
  });
  useEffect(
    () =>
      registerClarify({
        toggleMic: () => actionsRef.current.toggleMic(),
        ask: (prefill?: string) => actionsRef.current.ask(prefill),
        openNotes: () => actionsRef.current.openNotes(),
        setupVoice: () => actionsRef.current.setupVoice(),
        recordAnswer: (opts?: AnswerOptions) => actionsRef.current.recordAnswer(opts),
        finishAnswer: (keep: boolean) => actionsRef.current.finishAnswer(keep),
      }),
    [],
  );
  // The notes count shows on the Notes button from the start.
  useEffect(() => {
    if (signed && available) void refreshNotes();
  }, [signed, available, refreshNotes]);

  if (!available) return null;

  return (
    <>
      {view && (
        <Blackboard
          view={view}
          audio={audio.current}
          voice={tutorVoice}
          micOn={micOn}
          onClose={close}
          onDoneSpeaking={() => listener.current?.finish(true)}
          onCancelListening={() => listener.current?.finish(false)}
          onAskAgain={() => void listen()}
          onType={() => {
            listener.current?.finish(false);
            setView({ kind: "type" });
          }}
          onSubmitText={(text) => void send({ text })}
          onFeedback={(h) => void onFeedback(h)}
        />
      )}

      <AnimatePresence>{gate && <AccountGate reason={gate} onClose={() => setGate(null)} />}</AnimatePresence>

      {voiceOpen && <VoiceSetup signedIn={signed} onClose={closeVoiceSetup} />}

      {notesOpen && (
        <NotesPanel
          notes={notes}
          loading={notesState.loading}
          error={notesState.error}
          chapterTitle={chapterTitle}
          onClose={() => setNotesOpen(false)}
          onReplay={(n) => {
            if (!n.clarification) return;
            ensureAudio();
            setNotesOpen(false);
            pauseTutor();
            listener.current?.hold();
            noteRef.current = n.id;
            setView({ kind: "teach", clarification: n.clarification, noteId: n.id, reused: false, helpful: n.helpful });
          }}
          onAdd={async (text) => {
            try {
              await addNote(lessonKey, text, currentChapter());
              await refreshNotes();
              return true;
            } catch (e) {
              setNotesState({ loading: false, error: e instanceof Error ? e.message : "Could not save the note." });
              return false;
            }
          }}
          onRemove={async (n) => {
            setNotes((ns) => ns.filter((x) => x.id !== n.id));
            try {
              await removeNote(n.id);
            } catch {
              void refreshNotes();
            }
          }}
        />
      )}
    </>
  );
}
