"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, m } from "motion/react";
import { ArrowRight, FileUp, Loader2, Sparkles } from "lucide-react";
import { PUBLIC_API } from "@/lib/api-base";
import { coachFetch, coachMe } from "@/lib/session";
import type { RequestResult } from "@/lib/courses/types";
import { cn } from "@/lib/utils";

const EXAMPLES = [
  "Carnatic music for beginners",
  "Kubernetes for data engineers",
  "Personal finance in India",
  "Conversational Japanese",
  "Product management",
  "Sourdough baking",
  "Linear algebra for machine learning",
  "Watercolour painting",
];

const THINKING = ["Reading your request", "Checking it is safe to teach", "Looking through the catalogue", "Matching it to a course"];
const READING = ["Reading your document", "Finding the subject", "Checking it is safe to teach", "Matching it to a course"];
/** Uploads the API accepts for "Start a course from your syllabus or notes" (it also checks pages and content). */
const DOC_TYPES = ["application/pdf", "image/png", "image/jpeg"];
const DOC_MAX_BYTES = 5 * 1024 * 1024;

/**
 * The one input on heyy.coach: ask for a subject. Signed-out visitors go through sign-up and come back with the topic
 * in ?ask=, which is sent automatically. A match opens the course; a new course opens its build tracker.
 */
export function AskBox({ size = "lg", autoFocus = false, id = "ask" }: { size?: "lg" | "md"; autoFocus?: boolean; id?: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const [topic, setTopic] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "warn" | "info"; text: string; href?: string } | null>(null);
  const [hint, setHint] = useState(0);
  const [think, setThink] = useState(0);
  const [reading, setReading] = useState(false);
  const sent = useRef(false);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setInterval(() => setHint((h) => (h + 1) % EXAMPLES.length), 2600);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!busy) return;
    setThink(0);
    const t = setInterval(() => setThink((h) => Math.min(h + 1, THINKING.length - 1)), 1800);
    return () => clearInterval(t);
  }, [busy]);

  async function submit(raw: string) {
    const value = raw.replace(/\s+/g, " ").trim();
    if (value.length < 3) {
      setNote({ tone: "warn", text: "Tell us a little more: a subject, a skill or a goal." });
      return;
    }
    // Asking for a course needs a (free) account: sign up first, then come back with the topic filled in.
    const back = `/?ask=${encodeURIComponent(value)}#${id}`;
    if (!(await coachMe())) {
      router.push(`/signup?redirect=${encodeURIComponent(back)}`);
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const res = await coachFetch(`${PUBLIC_API}/courses/requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: value.slice(0, 200) }),
      });
      await handle(res, back);
    } catch {
      setNote({ tone: "warn", text: "Something went wrong on our side. Try again in a moment." });
    } finally {
      setBusy(false);
    }
  }

  /** "Start a course from your syllabus or notes": the file goes to the API (Document AI), never anywhere else. */
  async function upload(f: File | undefined) {
    if (!f) return;
    if (!DOC_TYPES.includes(f.type)) return setNote({ tone: "warn", text: "Upload a PDF, PNG or JPEG file." });
    if (f.size > DOC_MAX_BYTES) return setNote({ tone: "warn", text: "That file is over 5 MB. Upload up to 3 pages." });
    if (!(await coachMe())) {
      router.push(`/signup?redirect=${encodeURIComponent(`/#${id}`)}`);
      return;
    }
    setBusy(true);
    setReading(true);
    setNote(null);
    try {
      const form = new FormData();
      form.set("file", f, f.name);
      await handle(await coachFetch(`${PUBLIC_API}/courses/requests/document`, { method: "POST", body: form }), `/#${id}`);
    } catch {
      setNote({ tone: "warn", text: "We could not read that file. Try again, or type the topic." });
    } finally {
      setBusy(false);
      setReading(false);
      if (file.current) file.current.value = "";
    }
  }

  async function handle(res: Response, back: string) {
    if (res.status === 401) {
      router.push(`/login?redirect=${encodeURIComponent(back)}`);
      return;
    }
    const j = await res.json().catch(() => null);
    // 429 (a per-account limit) and 503 (paused for today) carry a message for the learner.
    if (res.status === 429 || res.status === 503 || res.status === 400 || res.status === 413) {
      setNote({ tone: "warn", text: j?.message || "Slow down a little. Try again in a minute." });
      return;
    }
    const r = (j?.data ?? null) as RequestResult | null;
    if (!res.ok || !r) throw new Error(j?.message || `status ${res.status}`);
    if (r.status === "matched" || r.status === "queued") {
      router.push(`/c/${r.slug}${r.status === "queued" ? "?new=1" : ""}`);
      return;
    }
    if (r.status === "busy") {
      setNote({ tone: "info", text: `You already have courses waiting behind “${r.title}”. Ask again once one of them starts.`, href: `/c/${r.slug}` });
      return;
    }
    setNote({ tone: "warn", text: r.message });
  }

  // Back from sign-up (or a suggestion chip) with ?ask=: send it once, from the box the link points at (#id; the
  // hero box when there is no hash), so a page with several boxes sends one request, not one per box.
  useEffect(() => {
    const ask = params.get("ask")?.slice(0, 200);
    if (!ask || sent.current) return;
    const target = window.location.hash.slice(1) || "ask";
    if (target !== id) return;
    // Prefill only: a link must never spend a learner's requests without them pressing the button.
    sent.current = true;
    setTopic(ask);
  }, [params]);

  const lg = size === "lg";
  return (
    <div className="w-full">
      <form
        id={id}
        onSubmit={(e) => {
          e.preventDefault();
          void submit(topic);
        }}
        className={cn(
          "heyy-ask group relative flex items-center gap-2 rounded-[20px] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] shadow-[var(--lv2-elev-stamp)] transition-transform focus-within:-translate-y-0.5 focus-within:ring-4 focus-within:ring-[rgb(var(--lv2-volt-rgb)/0.45)]",
          lg ? "p-2 pl-5" : "p-1.5 pl-4",
        )}
      >
        <Sparkles aria-hidden size={lg ? 20 : 16} className="shrink-0 text-[var(--lv2-ember)]" />
        <label htmlFor={`${id}-input`} className="sr-only">
          What do you want to learn?
        </label>
        <div className="relative min-w-0 flex-1">
          <input
            id={`${id}-input`}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            maxLength={200}
            autoFocus={autoFocus}
            autoComplete="off"
            disabled={busy}
            className={cn(
              // The form shows focus (ring + lift), so the input's own outline stays off.
              "heyy-ask-input w-full bg-transparent font-medium text-[var(--lv2-ink)] outline-none placeholder:text-transparent",
              lg ? "h-12 text-[17px] sm:text-[19px]" : "h-10 text-[15px]",
            )}
            placeholder="What do you want to learn?"
          />
          {!topic && (
            <span aria-hidden className={cn("pointer-events-none absolute inset-y-0 left-0 right-0 flex items-center gap-1.5 overflow-hidden whitespace-nowrap text-[var(--lv2-muted)]", lg ? "text-[17px] sm:text-[19px]" : "text-[15px]")}>
              <span className="hidden sm:inline">Teach me</span>
              <AnimatePresence mode="wait" initial={false}>
                <m.span
                  key={hint}
                  initial={{ y: 14, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: -14, opacity: 0 }}
                  transition={{ duration: 0.28 }}
                  className="text-[var(--lv2-ink-2)]"
                >
                  {EXAMPLES[hint]}
                </m.span>
              </AnimatePresence>
            </span>
          )}
        </div>
        <button
          type="submit"
          disabled={busy}
          className={cn(
            "inline-flex shrink-0 items-center gap-2 rounded-[14px] bg-[var(--lv2-ink)] font-semibold text-[var(--lv2-paper)] transition hover:bg-[var(--lv2-ember)] disabled:opacity-80",
            lg ? "h-12 px-5 text-[15px]" : "h-10 px-4 text-[14px]",
          )}
        >
          {busy ? <Loader2 aria-hidden size={16} className="animate-spin" /> : null}
          {busy ? <span>Checking</span> : (<><span className="sm:hidden">Build</span><span className="hidden sm:inline">Build my course</span></>)}
          {!busy && <ArrowRight aria-hidden size={16} />}
        </button>
      </form>
      <div aria-live="polite" className="min-h-7 pt-3 text-[14px]">
        {busy ? (
          <p className="lv2-mono text-[12px] uppercase tracking-wide text-[var(--lv2-muted)]">
            {(reading ? READING : THINKING)[think]}
            <span className="heyy-dots" aria-hidden />
          </p>
        ) : note ? (
          <p className={note.tone === "warn" ? "text-[var(--lv2-ember)]" : "text-[var(--lv2-ink-2)]"}>
            {note.text}{" "}
            {note.href && (
              <a href={note.href} className="font-semibold underline underline-offset-2">
                Watch it being built
              </a>
            )}
          </p>
        ) : null}
      </div>
      {lg && (
        <p className="text-[14px] text-[var(--lv2-ink-2)]">
          <input ref={file} type="file" accept={DOC_TYPES.join(",")} className="sr-only" id={`${id}-file`} onChange={(e) => void upload(e.target.files?.[0])} disabled={busy} />
          <label htmlFor={`${id}-file`} className={cn("inline-flex cursor-pointer items-center gap-1.5 font-semibold underline underline-offset-2", busy && "pointer-events-none opacity-60")}>
            <FileUp aria-hidden size={15} /> Start a course from your syllabus or notes
          </label>{" "}
          <span className="text-[var(--lv2-muted)]">PDF or photo, up to 3 pages. Sarvam Document AI reads it; we don&rsquo;t store it.</span>
        </p>
      )}
    </div>
  );
}

/** Example subjects as chips that fill and send the box. */
export function AskChips({ onPick }: { onPick?: (t: string) => void }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {EXAMPLES.slice(0, 6).map((e) => (
        <li key={e}>
          <a
            href={`/?ask=${encodeURIComponent(e)}#ask`}
            onClick={onPick ? (ev) => (ev.preventDefault(), onPick(e)) : undefined}
            className="lv2-mono inline-flex rounded-full border border-[var(--lv2-line)] bg-[var(--lv2-card)] px-3 py-1.5 text-[12px] text-[var(--lv2-ink-2)] transition hover:border-[var(--lv2-ink)] hover:text-[var(--lv2-ink)]"
          >
            {e}
          </a>
        </li>
      ))}
    </ul>
  );
}
