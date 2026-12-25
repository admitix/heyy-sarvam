"use client";
/**
 * The learner's notes on this lesson page: every question they asked Hey Coach (replayable on the board) and their
 * own typed notes. Stored on the server (coach_lesson_notes), so they follow the account across devices.
 */
import { useEffect, useRef, useState } from "react";
import type { Note } from "@/lib/v2/clarify/api";
import { hand } from "../tutor/fonts";

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function NotesPanel({
  notes,
  loading,
  error,
  chapterTitle,
  onClose,
  onReplay,
  onAdd,
  onRemove,
}: {
  notes: Note[];
  loading: boolean;
  error: string | null;
  chapterTitle: (id: string | null) => string | null;
  onClose: () => void;
  onReplay: (n: Note) => void;
  onAdd: (text: string) => Promise<boolean>;
  onRemove: (n: Note) => void;
}) {
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="lv2 fixed inset-0 z-[85] flex justify-end bg-[rgba(5,6,5,0.5)]" onClick={onClose}>
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-label="Your notes on this lesson"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-[440px] flex-col border-l border-[var(--lv2-line)] bg-[#0f100d] text-[#f3f0e4] shadow-2xl outline-none"
      >
        <header className="flex items-center justify-between border-b border-[var(--lv2-line)] px-5 py-4">
          <div>
            <p className="lv2-mono text-[11px] uppercase tracking-[0.14em] text-[#8f8b80]">This lesson</p>
            <h2 className="text-[18px] font-semibold">Your notes</h2>
          </div>
          <button onClick={onClose} aria-label="Close notes" className="rounded-full p-2 text-[#8f8b80] hover:text-[#f3f0e4]">
            ✕
          </button>
        </header>

        <form
          className="border-b border-[var(--lv2-line)] px-5 py-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!text.trim() || saving) return;
            setSaving(true);
            if (await onAdd(text.trim())) setText("");
            setSaving(false);
          }}
        >
          <label htmlFor="hc-note" className="lv2-mono mb-2 block text-[11px] uppercase tracking-wide text-[#8f8b80]">
            Write a note
          </label>
          <textarea
            id="hc-note"
            value={text}
            maxLength={2000}
            rows={2}
            onChange={(e) => setText(e.target.value)}
            placeholder="Something to remember from this lesson"
            className="w-full resize-y rounded-lg border border-[var(--lv2-line)] bg-[#16170f] px-3 py-2 text-[14.5px] placeholder:text-[#6f6b60] focus:border-[#d6ff2e] focus:outline-none"
          />
          <div className="mt-2 flex justify-end">
            <button
              type="submit"
              disabled={!text.trim() || saving}
              className="lv2-mono rounded-full bg-[#d6ff2e] px-4 py-1.5 text-[12px] font-semibold uppercase text-[#0a0a08] disabled:opacity-40"
            >
              {saving ? "Saving" : "Save note"}
            </button>
          </div>
        </form>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {loading && <p className="text-[14px] text-[#8f8b80]">Loading your notes…</p>}
          {error && <p className="text-[14px] text-[#ff8a5c]">{error}</p>}
          {!loading && !error && notes.length === 0 && (
            <p className="text-[14px] leading-relaxed text-[#8f8b80]">
              No notes yet. Say &ldquo;Hey Coach&rdquo; during the lesson and ask about anything in it. Each answer is saved here.
            </p>
          )}
          <ul className="space-y-3">
            {notes.map((n) => {
              const ch = chapterTitle(n.chapterId);
              return (
                <li key={n.id} className="group rounded-xl border border-[var(--lv2-line)] bg-[#14150f] p-4">
                  <p className="lv2-mono mb-1.5 text-[10.5px] uppercase tracking-wide text-[#8f8b80]">
                    {n.kind === "clarification" ? "You asked" : "Your note"} · {when(n.createdAt)}
                    {ch ? ` · ${ch}` : ""}
                  </p>
                  {n.kind === "clarification" ? (
                    <>
                      <p className="text-[14.5px] text-[#f3f0e4]">&ldquo;{n.text}&rdquo;</p>
                      {n.clarification ? (
                        <>
                          <p className={`${hand.className} mt-2 text-[21px] leading-tight text-[#d6ff2e]`}>{n.clarification.title}</p>
                          <p className="mt-1 text-[13.5px] leading-relaxed text-[#b9b5a8]">{n.clarification.summary}</p>
                        </>
                      ) : (
                        <p className="mt-2 text-[13px] text-[#8f8b80]">This explanation was withdrawn after feedback.</p>
                      )}
                    </>
                  ) : (
                    <p className="whitespace-pre-wrap text-[14.5px] leading-relaxed text-[#f3f0e4]">{n.text}</p>
                  )}
                  <div className="mt-3 flex items-center gap-2">
                    {n.clarification && (
                      <button
                        onClick={() => onReplay(n)}
                        className="lv2-mono rounded-full bg-[#d6ff2e] px-3 py-1 text-[11.5px] font-semibold uppercase text-[#0a0a08]"
                      >
                        Replay on the board
                      </button>
                    )}
                    <button
                      onClick={() => onRemove(n)}
                      className="lv2-mono ml-auto rounded-full px-2 py-1 text-[11px] uppercase text-[#8f8b80] hover:text-[#ff8a5c]"
                    >
                      Remove
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>
  );
}
