"use client";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { safeRedirect, signIn } from "@/lib/account";

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="mt-8 space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true);
        setError(null);
        const r = await signIn(String(f.get("email") ?? "").trim(), String(f.get("password") ?? ""));
        setBusy(false);
        if (!r.ok) return setError(r.message);
        router.replace(safeRedirect(params.get("redirect")));
        router.refresh();
      }}
    >
      <label className="block">
        <span className="text-[14px] font-medium text-[var(--lv2-ink)]">Email</span>
        <input
          name="email"
          type="email"
          required
          maxLength={320}
          autoComplete="email"
          className="mt-1 h-12 w-full rounded-xl border border-[var(--lv2-line-strong)] bg-[var(--lv2-card)] px-3 text-[16px] outline-none focus:border-[var(--lv2-ink)]"
        />
      </label>
      <label className="block">
        <span className="text-[14px] font-medium text-[var(--lv2-ink)]">Password</span>
        <input
          name="password"
          type="password"
          required
          maxLength={200}
          autoComplete="current-password"
          className="mt-1 h-12 w-full rounded-xl border border-[var(--lv2-line-strong)] bg-[var(--lv2-card)] px-3 text-[16px] outline-none focus:border-[var(--lv2-ink)]"
        />
      </label>
      {error && (
        <p role="alert" className="text-[14px] text-[var(--lv2-ember-deep)]">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="inline-flex h-12 w-full items-center justify-center rounded-[14px] bg-[var(--lv2-ink)] font-semibold text-[var(--lv2-paper)] hover:bg-[var(--lv2-ember)] disabled:opacity-60"
      >
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
