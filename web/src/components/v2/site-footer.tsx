import Link from "next/link";
import { Wordmark } from "./logo";
const LINK_CLASS =
  "inline-flex min-h-[28px] items-center rounded-md text-[14px] text-[var(--lv2-ink-2)] underline-offset-4 hover:text-[var(--lv2-ink)] hover:underline";
/** The footer for every page. */
export function SiteFooter() {
  return (
    <footer className="border-t border-[var(--lv2-line)] bg-[var(--lv2-paper)]">
      <div className="mx-auto flex max-w-6xl flex-col gap-8 px-5 pb-10 pt-14 sm:flex-row sm:justify-between sm:px-6">
        <div>
          <Link href="/" aria-label="heyy.coach home" className="inline-flex rounded-lg">
            <Wordmark />
          </Link>
          <p className="mt-4 max-w-[38ch] text-[14px] leading-relaxed text-[var(--lv2-ink-2)]">
            Ask for any course in your language. Lessons, a voice tutor and graded practice every week, in 11 Indian
            languages.
          </p>
          <p className="mt-3 text-[13px] text-[var(--lv2-muted)]">
            Built on Sarvam AI: Sarvam 105B, Saaras, Bulbul, Sarvam Translate, Gemma 4 and EmbeddingGemma.
          </p>
        </div>
        <nav aria-label="Site">
          <ul className="space-y-1">
            <li>
              <Link href="/courses" className={LINK_CLASS}>
                Courses
              </Link>
            </li>
            <li>
              <Link href="/#how" className={LINK_CLASS}>
                How it works
              </Link>
            </li>
            <li>
              <Link href="/pricing" className={LINK_CLASS}>
                Pricing
              </Link>
            </li>
            <li>
              <a href="https://github.com/admitix/heyy-sarvam" rel="noopener" className={LINK_CLASS}>
                Source on GitHub
              </a>
            </li>
          </ul>
        </nav>
      </div>
      <div className="mx-auto max-w-6xl border-t border-[var(--lv2-line)] px-5 py-6 text-[14px] text-[var(--lv2-muted)] sm:px-6">
        &copy; {new Date().getFullYear()} Admitix. All rights reserved.
      </div>
    </footer>
  );
}
