"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { LessonTutor } from "@/components/v2/learn/tutor/tutor";
import { HeyCoach } from "@/components/v2/learn/clarify/hey-coach";
import { ExplainBack } from "@/components/v2/learn/explain-back";
import type { TutorPlan } from "@/lib/v2/learn/tutor-plan";

/** Hey Coach shows on every lesson with a tutor plan. NEXT_PUBLIC_CLARIFY=off hides it everywhere. */
const clarifyOn = (lessonKey: string) => process.env.NEXT_PUBLIC_CLARIFY !== "off" && /^[a-z0-9-]+\/[a-z0-9-]+$/.test(lessonKey);
/**
 * Teach with AI and Hey Coach on a lesson. The plan's lines come with clip URLs in the learner's language; a clip is
 * made the first time anyone plays it (Sarvam Translate, then Bulbul) and kept, so nothing is voiced in advance.
 */
export function CourseTutor({ plan, lessonKey, lang }: { plan: TutorPlan; lessonKey: string; lang: string }) {
  // One voice per language: the "in" track and the main track are the same clip.
  const full = { ...plan, defaultVoice: "in" as const };
  return (
    <>
      <LessonTutor plan={full} lessonKey={lessonKey} lang={lang} />
      {clarifyOn(lessonKey) && (
        <HeyCoach
          lessonKey={lessonKey}
          chapters={plan.chapters.map((c) => ({ id: c.id, title: c.title, section: c.section }))}
          defaultVoice="in"
          lang={lang}
        />
      )}
      {/* "Explain it back": a voice call with a Sarvam Voice Agent; hidden unless the API says it is on for this learner. */}
      {clarifyOn(lessonKey) && <ExplainBack lessonKey={lessonKey} lang={lang} />}
    </>
  );
}
/** Shown while the worker is still writing this lesson's tutor plan; checks back until it is ready. */
export function TutorPending() {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), 12_000);
    return () => clearInterval(t);
  }, [router]);
  return (
    <div className="fixed bottom-5 left-1/2 z-[60] -translate-x-1/2 sm:bottom-7">
      <p className="lv2-mono inline-flex items-center gap-2 rounded-full border border-[var(--lv2-line)] bg-[var(--lv2-card)] px-4 py-2.5 text-[12px] uppercase tracking-wide text-[var(--lv2-ink-2)] shadow-lg">
        <Sparkles aria-hidden size={14} className="heyy-scribble text-[var(--lv2-ember)]" />
        Your AI tutor is preparing this lesson
        <span className="heyy-dots" aria-hidden />
      </p>
    </div>
  );
}
