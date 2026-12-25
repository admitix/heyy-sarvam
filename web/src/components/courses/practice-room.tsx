"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, m } from "motion/react";
import { Check, ClipboardCheck, FlaskConical, Loader2, Target, X } from "lucide-react";
import { PUBLIC_API } from "@/lib/api-base";
import { coachFetch } from "@/lib/session";
import { Ring, nextWeekText, type WeekProgress } from "./progress";
import { cn } from "@/lib/utils";

type Drill = { id: string; type: "mcq"; q: string; options: string[] } | { id: string; type: "short"; q: string };
type Rubric = { criterion: string; points: number }[];
type Lab = { title: string; goal: string; context: string; steps: string[]; deliverable: string; hints: string[]; rubric: Rubric };
type Residency = { title: string; role: string; scenario: string; task: string; deliverable: string; rubric: Rubric };
type Review = { score: number; passed: boolean; summary: string; strengths: string[]; improve: string[]; criteria?: { criterion: string; points: number; max: number }[]; model_answer?: string };
type DrillResult = { correct: boolean; explain: string; answer?: number; review?: Review & { model_answer?: string } };
type Sub = { kind: string; item: string; answer: string; score: number | null; passed: boolean; feedback: (DrillResult & Review) | null };
type Data = { course: { slug: string; title: string }; week: { n: number; title: string }; practice: { drills: Drill[]; lab: Lab; residency: Residency } | null; submissions: Sub[]; progress: WeekProgress };

const api = (slug: string, week: number, path = "") => `${PUBLIC_API}/courses/${encodeURIComponent(slug)}/weeks/${week}/practice${path}`;

/** The week's practice room: drills (instant feedback), the lab and the real-world task (AI-reviewed against rubrics). */
export function PracticeRoom({ slug, week }: { slug: string; week: number }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<{ status: number; message: string } | null>(null);
  const [tab, setTab] = useState<"drills" | "lab" | "residency">("drills");
  useEffect(() => {
    void (async () => {
      const r = await coachFetch(api(slug, week));
      const j = await r.json().catch(() => null);
      if (!r.ok) setErr({ status: r.status, message: j?.message ?? "Practice is not available." });
      else setD(j.data);
    })();
  }, [slug, week]);

  if (err)
    return (
      <div className="rounded-[var(--lv2-r-lg)] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] p-8">
        <p className="text-[18px] font-semibold">{err.message}</p>
        <Link
          href={err.status === 402 ? "/pricing" : err.status === 401 ? `/signup?redirect=${encodeURIComponent(`/c/${slug}/${week}/practice`)}` : `/c/${slug}`}
          className="mt-4 inline-flex h-11 items-center rounded-[14px] bg-[var(--lv2-ink)] px-5 font-semibold text-[var(--lv2-paper)]"
        >
          {err.status === 402 ? "See Pro" : err.status === 401 ? "Create a free account" : "Back to the course"}
        </Link>
        {err.status === 401 && (
          <p className="mt-3 text-[14px] text-[var(--lv2-muted)]">
            Already have one?{" "}
            <Link href={`/login?redirect=${encodeURIComponent(`/c/${slug}/${week}/practice`)}`} className="underline">
              Log in
            </Link>
          </p>
        )}
      </div>
    );
  if (!d) return <p className="lv2-mono text-[13px] uppercase text-[var(--lv2-muted)]">Loading practice…</p>;
  if (!d.practice)
    return <p className="rounded-[var(--lv2-r-lg)] border border-dashed border-[var(--lv2-line-strong)] p-6 text-[var(--lv2-ink-2)]">This week&rsquo;s practice is being written. Check back in a few minutes.</p>;
  const latest = (kind: string, item: string) => d.submissions.find((s) => s.kind === kind && s.item === item);
  const onProgress = (p: WeekProgress) => setD((x) => (x ? { ...x, progress: p } : x));
  const nx = nextWeekText(d.progress.next);
  const tabs = [
    { k: "drills" as const, label: "Drills", icon: Target, done: d.progress.done.includes(`w${week}:drills`) },
    { k: "lab" as const, label: "Lab", icon: FlaskConical, done: d.progress.done.includes(`w${week}:lab`) },
    { k: "residency" as const, label: "Real-world task", icon: ClipboardCheck, done: d.progress.done.includes(`w${week}:residency`) },
  ];
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-5 rounded-[var(--lv2-r-lg)] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-5">
        <Ring pct={d.progress.percent} size={64} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-[var(--lv2-ink)]">Week {week} progress</p>
          {nx && (
            <p className="text-[15px] text-[var(--lv2-ink-2)]">
              {nx.text}{" "}
              {nx.href && (
                <Link href={nx.href} className="font-semibold underline">
                  {nx.cta}
                </Link>
              )}
            </p>
          )}
        </div>
      </div>
      <div role="tablist" aria-label="Practice" className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.k}
            role="tab"
            aria-selected={tab === t.k}
            type="button"
            onClick={() => setTab(t.k)}
            className={cn("relative isolate inline-flex items-center gap-2 rounded-full border px-4 py-2 text-[14px] font-semibold", tab === t.k ? "border-[var(--lv2-ink)] text-[var(--lv2-paper)]" : "border-[var(--lv2-line)] text-[var(--lv2-ink-2)]")}
          >
            {tab === t.k && <m.span layoutId="practice-tab" className="absolute inset-0 -z-10 rounded-full bg-[var(--lv2-ink)]" />}
            <t.icon aria-hidden size={15} /> {t.label} {t.done && <Check aria-label="done" size={14} className={tab === t.k ? "text-[var(--lv2-volt)]" : "text-[var(--lv2-moss)]"} />}
          </button>
        ))}
      </div>
      <AnimatePresence mode="wait">
        <m.div key={tab} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.25 }}>
          {tab === "drills" && (
            <ol className="space-y-4">
              {d.practice.drills.map((q, i) => (
                <DrillCard key={q.id} n={i + 1} drill={q} slug={slug} week={week} prior={latest("drill", q.id)} onProgress={onProgress} />
              ))}
            </ol>
          )}
          {tab === "lab" && <TaskCard kind="lab" slug={slug} week={week} task={d.practice.lab} prior={latest("lab", "lab")} onProgress={onProgress} />}
          {tab === "residency" && <TaskCard kind="residency" slug={slug} week={week} task={d.practice.residency} prior={latest("residency", "residency")} onProgress={onProgress} />}
        </m.div>
      </AnimatePresence>
    </div>
  );
}

function DrillCard({ n, drill, slug, week, prior, onProgress }: { n: number; drill: Drill; slug: string; week: number; prior?: Sub; onProgress: (p: WeekProgress) => void }) {
  const [pick, setPick] = useState<number | null>(prior && drill.type === "mcq" ? Number(prior.answer) : null);
  const [text, setText] = useState(prior && drill.type === "short" ? prior.answer : "");
  const [res, setRes] = useState<DrillResult | null>(prior?.feedback ?? null);
  const [busy, setBusy] = useState(false);
  const submit = async (answer: string) => {
    setBusy(true);
    try {
      const r = await coachFetch(api(slug, week, `/drills/${drill.id}`), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answer }) });
      const j = await r.json();
      if (r.ok) {
        setRes(j.data.result);
        onProgress(j.data.progress);
      } else setRes({ correct: false, explain: j?.message ?? "Try again." });
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="rounded-[var(--lv2-r-lg)] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-5">
      <p className="font-semibold text-[var(--lv2-ink)]">
        <span className="lv2-mono mr-2 text-[12px] text-[var(--lv2-muted)]">{String(n).padStart(2, "0")}</span>
        {drill.q}
      </p>
      {drill.type === "mcq" ? (
        <div className="mt-4 grid gap-2">
          {drill.options.map((o, i) => {
            const chosen = pick === i;
            const right = res && res.answer === i;
            const wrong = res && chosen && !res.correct;
            return (
              <button
                key={o}
                type="button"
                disabled={busy}
                onClick={() => {
                  setPick(i);
                  void submit(String(i));
                }}
                className={cn(
                  "flex items-center gap-3 rounded-2xl border px-4 py-3 text-left text-[15px] transition",
                  right ? "border-[var(--lv2-moss)] bg-[rgb(var(--lv2-volt-rgb)/0.18)]" : wrong ? "border-[var(--lv2-ember)] bg-[color-mix(in_srgb,var(--lv2-ember)_10%,transparent)]" : chosen ? "border-[var(--lv2-ink)]" : "border-[var(--lv2-line)] hover:border-[var(--lv2-ink)]",
                )}
              >
                <span className="lv2-mono grid h-6 w-6 shrink-0 place-items-center rounded-full border border-current text-[11px]">{String.fromCharCode(65 + i)}</span>
                {o}
                {right && <Check aria-label="correct" size={16} className="ml-auto text-[var(--lv2-moss)]" />}
                {wrong && <X aria-label="incorrect" size={16} className="ml-auto text-[var(--lv2-ember)]" />}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="mt-4">
          <label htmlFor={`drill-${drill.id}`} className="sr-only">
            Your answer
          </label>
          <textarea id={`drill-${drill.id}`} value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={3000} className="w-full rounded-2xl border border-[var(--lv2-line)] bg-[var(--lv2-paper)] p-3 text-[15px] outline-none focus:border-[var(--lv2-ink)]" placeholder="Answer in one to three sentences" />
          <button type="button" disabled={busy || !text.trim()} onClick={() => void submit(text)} className="mt-2 inline-flex h-10 items-center gap-2 rounded-[12px] bg-[var(--lv2-ink)] px-4 text-[14px] font-semibold text-[var(--lv2-paper)] disabled:opacity-50">
            {busy && <Loader2 aria-hidden size={14} className="animate-spin" />} Check my answer
          </button>
        </div>
      )}
      <AnimatePresence>
        {res && (
          <m.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} className="mt-4 overflow-hidden rounded-2xl bg-[var(--lv2-paper)] p-4 text-[14px] text-[var(--lv2-ink-2)]" role="status">
            <p className={cn("font-semibold", res.correct ? "text-[var(--lv2-moss)]" : "text-[var(--lv2-ember)]")}>{res.correct ? "Correct." : "Not quite."}</p>
            {res.review?.summary && <p className="mt-1">{res.review.summary}</p>}
            <p className="mt-1">{res.explain}</p>
            {res.review?.model_answer && !res.correct && <p className="mt-2"><b>A complete answer:</b> {res.review.model_answer}</p>}
          </m.div>
        )}
      </AnimatePresence>
    </li>
  );
}

function TaskCard({ kind, slug, week, task, prior, onProgress }: { kind: "lab" | "residency"; slug: string; week: number; task: Lab | Residency; prior?: Sub; onProgress: (p: WeekProgress) => void }) {
  const [text, setText] = useState(prior?.answer ?? "");
  const [review, setReview] = useState<Review | null>(prior?.feedback ?? null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await coachFetch(api(slug, week, `/${kind}`), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answer: text }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.message);
      setReview(j.data.review);
      onProgress(j.data.progress);
    } catch (e) {
      setErr(e instanceof Error && e.message ? e.message : "The review did not finish. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const lab = kind === "lab" ? (task as Lab) : null;
  const res = kind === "residency" ? (task as Residency) : null;
  return (
    <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
      <div className="rounded-[var(--lv2-r-lg)] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] p-6">
        <p className="lv2-mono text-[11px] uppercase text-[var(--lv2-ember)]">{kind === "lab" ? "Hands-on lab" : "Real-world task"}</p>
        <h2 className="mt-2 text-[22px] font-semibold text-[var(--lv2-ink)]">{task.title}</h2>
        {lab && (
          <>
            <p className="mt-3 text-[15px] text-[var(--lv2-ink-2)]"><b>Goal.</b> {lab.goal}</p>
            <p className="mt-2 text-[15px] text-[var(--lv2-ink-2)]">{lab.context}</p>
            <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-[15px] text-[var(--lv2-ink-2)]">
              {lab.steps.map((s) => <li key={s}>{s}</li>)}
            </ol>
            {lab.hints.length > 0 && (
              <details className="mt-4 text-[14px] text-[var(--lv2-ink-2)]">
                <summary className="cursor-pointer font-semibold">Hints</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5">{lab.hints.map((h) => <li key={h}>{h}</li>)}</ul>
              </details>
            )}
          </>
        )}
        {res && (
          <>
            <p className="mt-3 text-[15px] text-[var(--lv2-ink-2)]"><b>You are</b> {res.role}.</p>
            <p className="mt-2 text-[15px] text-[var(--lv2-ink-2)]">{res.scenario}</p>
            <p className="mt-3 text-[15px] text-[var(--lv2-ink)]"><b>Your task.</b> {res.task}</p>
          </>
        )}
        <p className="mt-4 text-[15px] text-[var(--lv2-ink)]"><b>Submit.</b> {task.deliverable}</p>
        <p className="lv2-mono mt-5 text-[11px] uppercase text-[var(--lv2-muted)]">How it is reviewed</p>
        <ul className="mt-2 space-y-1 text-[14px] text-[var(--lv2-ink-2)]">
          {task.rubric.map((r) => (
            <li key={r.criterion} className="flex justify-between gap-3"><span>{r.criterion}</span><span className="lv2-mono">{r.points}</span></li>
          ))}
        </ul>
      </div>
      <div>
        <label htmlFor={`task-${kind}`} className="text-[15px] font-semibold text-[var(--lv2-ink)]">Your work</label>
        <textarea id={`task-${kind}`} value={text} onChange={(e) => setText(e.target.value)} rows={12} maxLength={12000} className="mt-2 w-full rounded-2xl border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-4 text-[15px] outline-none focus:border-[var(--lv2-ink)]" placeholder="Write or paste your work here" />
        <button type="button" disabled={busy || text.trim().length < 20} onClick={() => void submit()} className="mt-3 inline-flex h-12 items-center gap-2 rounded-[14px] bg-[var(--lv2-ink)] px-5 font-semibold text-[var(--lv2-paper)] disabled:opacity-50">
          {busy ? <Loader2 aria-hidden size={16} className="animate-spin" /> : <ClipboardCheck aria-hidden size={16} />} {busy ? "Reviewing your work" : "Submit for review"}
        </button>
        {err && <p className="mt-2 text-[14px] text-[var(--lv2-ember)]">{err}</p>}
        <AnimatePresence>
          {review && (
            <m.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-5 rounded-[var(--lv2-r-lg)] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-5" role="status">
              <div className="flex items-center gap-4">
                <Ring pct={review.score} size={60} label={`Score ${review.score} out of 100`} />
                <p className={cn("text-[17px] font-semibold", review.passed ? "text-[var(--lv2-moss)]" : "text-[var(--lv2-ember)]")}>{review.passed ? "Passed" : "Not yet: 60 passes"}</p>
              </div>
              <p className="mt-3 text-[15px] text-[var(--lv2-ink-2)]">{review.summary}</p>
              {review.criteria && (
                <ul className="mt-3 space-y-1 text-[14px]">
                  {review.criteria.map((c) => (
                    <li key={c.criterion} className="flex justify-between gap-3"><span>{c.criterion}</span><span className="lv2-mono">{c.points}/{c.max}</span></li>
                  ))}
                </ul>
              )}
              {review.strengths.length > 0 && <p className="mt-3 text-[14px]"><b>Strengths:</b> {review.strengths.join(" ")}</p>}
              {review.improve.length > 0 && <p className="mt-1 text-[14px]"><b>To improve:</b> {review.improve.join(" ")}</p>}
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
