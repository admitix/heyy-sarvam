"use client";

import "@/app/(site)/v2.css";
import Link from "next/link";

/**
 * What a page shows when it fails to render. Progress lives in the browser, so nothing is lost.
 */
function ErrorView({ reset }: { reset: () => void }) {
  return (
    <main id="main" className="mx-auto flex min-h-[70vh] max-w-xl flex-col justify-center px-5 py-24 sm:px-6">
      <p className="lv2-mono text-[12px] uppercase text-[var(--lv2-ember-deep)]">Something went wrong</p>
      <h1 className="lv2-t-display-md mt-3 font-semibold">
        This page didn&rsquo;t load.
      </h1>
      <p className="mt-4 text-[16px] leading-relaxed text-[var(--lv2-ink-2)]">
        It&rsquo;s on our side, not yours. Try again, or go back to the home page. Your progress is saved.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="lv2-cta inline-flex h-12 items-center rounded-[var(--lv2-r-sm)] px-5 text-[16px] font-semibold"
        >
          Try again
        </button>
        <Link
          href="/"
          className="lv2-ghost inline-flex h-12 items-center rounded-[var(--lv2-r-sm)] px-5 text-[16px] font-semibold text-[var(--lv2-ink)]"
        >
          Go to the home page
        </Link>
      </div>
    </main>
  );
}

/**
 * A page outside the site frame failed. It still gets the design system's tokens (the fonts fall back to the
 * system sans, since they load with the frame).
 */
export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="lv2 min-h-screen">
      <ErrorView reset={reset} />
    </div>
  );
}
