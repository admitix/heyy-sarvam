import Link from "next/link";
import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";
import { Nav } from "@/components/v2/nav";
import { SiteFooter } from "@/components/v2/site-footer";
import { SiteFrame } from "@/components/v2/site-frame";
import { LostCrate } from "@/components/v2/stickers/lost-crate";

export const metadata: Metadata = {
  title: "Page not found · heyy.coach",
  robots: { index: false, follow: false },
};

const PLACES = [
  { href: "/courses", label: "All courses", note: "Every course learners have asked for" },
  { href: "/#ask", label: "Ask for a course", note: "Any subject, in your language" },
];

/**
 * Any URL the site doesn't have. Renders outside the route groups, so it brings the design system's frame. The lost
 * crate (E1) is the page's one client island; the words and links are server-rendered and usable at once.
 */
export default function NotFound() {
  return (
    <SiteFrame>
      <Nav />
      <main id="main" className="mx-auto max-w-5xl px-5 pb-24 pt-28 sm:px-6 sm:pt-36">
        <div className="grid items-center gap-8 md:grid-cols-[minmax(0,1fr)_auto] md:gap-12">
          <div className="lv2-rise">
            <p className="lv2-t-micro uppercase text-[var(--lv2-ember-deep)]">404 · Page not found</p>
            <h1 className="lv2-t-display-md mt-3 font-semibold">
              This page isn&rsquo;t <span className="lv2-serif">here</span>.
            </h1>
            <p className="mt-4 max-w-[52ch] text-lv2-body text-[var(--lv2-ink-2)]">
              It may have moved, or the link has a typo. These are the places most people are looking for.
            </p>
          </div>
          {/* A fixed box, so the page never moves while the crate lands. */}
          <div className="order-first flex h-[150px] justify-center md:order-none md:h-[195px] md:w-[260px]">
            <LostCrate size={260} className="h-full w-auto" />
          </div>
        </div>
        <ul className="lv2-stagger mt-10 grid gap-3 sm:grid-cols-2">
          {PLACES.map((p) => (
            <li key={p.href}>
              <Link
                href={p.href}
                className="group flex min-h-16 items-center justify-between gap-3 rounded-[var(--lv2-r-md)] border border-[var(--lv2-line)] bg-[var(--lv2-card)] px-5 py-4 transition-colors hover:border-[var(--lv2-ink-2)]"
              >
                <span>
                  <span className="block text-lv2-body font-semibold">{p.label}</span>
                  <span className="block text-lv2-small text-[var(--lv2-muted)]">{p.note}</span>
                </span>
                <ArrowRight size={16} aria-hidden className="shrink-0 transition-transform group-hover:translate-x-0.5" />
              </Link>
            </li>
          ))}
        </ul>
        <Link href="/" className="lv2-cta mt-8 inline-flex h-12 items-center gap-2 rounded-[var(--lv2-r-sm)] px-5 text-lv2-body font-semibold">
          Go to the home page
        </Link>
      </main>
      <SiteFooter />
    </SiteFrame>
  );
}
