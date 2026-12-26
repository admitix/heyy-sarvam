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
            Type a subject. Get a course from beginner to advanced. Learn it out loud, in 11 languages. Doubts welcome.
          </p>
          <p className="mt-3 text-[13px] text-[var(--lv2-muted)]">
            Built on Sarvam AI. Sarvam 105B writes the lessons. Saaras listens. Bulbul speaks. Sarvam Translate translates.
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
                Source code on GitHub
              </a>
            </li>
          </ul>
        </nav>
      </div>
      <div className="mx-auto max-w-6xl border-t border-[var(--lv2-line)] px-5 py-6 text-[14px] text-[var(--lv2-muted)] sm:px-6">
        <span className="flex flex-wrap justify-between gap-2">
          <span>&copy; {new Date().getFullYear()} Admitix. All rights reserved.</span>
          <span>Made in India. Tested on real doubts.</span>
        </span>
      </div>
    </footer>
  );
}
