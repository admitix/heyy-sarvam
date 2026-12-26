"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Languages } from "lucide-react";
import { PUBLIC_API } from "@/lib/api-base";
import { coachFetch, useCoachUser } from "@/lib/session";

/**
 * "Translate this lesson into हिन्दी". Sarvam Translate runs only when a learner presses this: once per lesson and
 * language, then everyone reads the stored translation. Signed-out visitors are asked to create a free account first.
 */
export function TranslateButton(p: { slug: string; week: number; lesson: string; lang: string; language: string; here: string }) {
  const router = useRouter();
  const user = useCoachUser();
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);
  const box =
    "flex flex-wrap items-center gap-3 rounded-xl border border-[var(--lv2-line)] px-3 py-2 text-[14px] text-[var(--lv2-ink-2)]";
  if (user === null)
    return (
      <p className={box}>
        <Languages aria-hidden size={15} /> Want this lesson in {p.language}?{" "}
        <Link href={`/signup?redirect=${encodeURIComponent(p.here)}`} className="font-semibold underline underline-offset-2">
          Create a free account
        </Link>
      </p>
    );
  const go = async () => {
    setState("busy");
    setMessage(null);
    const url = `${PUBLIC_API}/courses/${encodeURIComponent(p.slug)}/weeks/${p.week}/lessons/${encodeURIComponent(p.lesson)}/translation?lang=${p.lang}`;
    const r = await coachFetch(url, { method: "POST" }).catch(() => null);
    if (r?.ok) {
      router.refresh();
      return;
    }
    const j = r ? await r.json().catch(() => null) : null;
    setState("error");
    setMessage(
      r?.status === 429
        ? "You have translated a lot of lessons this hour. Try again later."
        : (j?.message as string) || "The translation didn't work. Try again in a moment.",
    );
  };
  return (
    <div className={box}>
      <Languages aria-hidden size={15} />
      <span>This lesson is in English.</span>
      <button
        type="button"
        onClick={() => void go()}
        disabled={state === "busy"}
        className="rounded-lg bg-[var(--lv2-ink)] px-3 py-1.5 font-semibold text-[var(--lv2-paper)] hover:bg-[var(--lv2-ember)] disabled:opacity-60"
      >
        {state === "busy" ? `Translating into ${p.language}…` : `Translate into ${p.language}`}
      </button>
      {message && <span role="alert" className="text-[var(--lv2-ember-deep)]">{message}</span>}
    </div>
  );
}
