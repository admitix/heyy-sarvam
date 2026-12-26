"use client";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Languages } from "lucide-react";
import { LANGUAGES, LANG_COOKIE, langOf, type Lang } from "@/lib/lang";
/** Picks the learning language. Saved in a cookie for a year; the page re-renders on the server in that language. */
export function LanguagePicker({ current, className }: { current: Lang; className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const choose = (v: string) => {
    const lang = langOf(v);
    document.cookie = `${LANG_COOKIE}=${lang}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    const next = new URLSearchParams(params.toString());
    next.delete("lang");
    const qs = next.toString();
    start(() => {
      router.replace(`${pathname}${qs ? `?${qs}` : ""}`, { scroll: false });
      router.refresh();
    });
  };
  return (
    <label className={`flex h-10 items-center gap-1.5 rounded-xl border border-[var(--lv2-line)] px-2 text-[14px] text-[var(--lv2-ink-2)] sm:px-2.5 ${className ?? ""}`}>
      <Languages size={16} aria-hidden className={`hidden sm:block ${pending ? "animate-pulse" : ""}`} />
      <span className="sr-only">Learning language</span>
      <select
        value={current}
        onChange={(e) => choose(e.target.value)}
        className="max-w-[112px] truncate bg-transparent font-medium text-[var(--lv2-ink)] outline-none sm:max-w-none"
        aria-label="Learning language"
      >
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.mix}
          </option>
        ))}
      </select>
    </label>
  );
}
