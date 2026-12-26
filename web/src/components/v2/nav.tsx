import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Suspense } from "react";
import { LanguagePicker } from "@/components/language-picker";
import { AccountButton } from "./account";
import { requestLang } from "@/lib/lang-server";
import { Wordmark } from "./logo";
import { NavMenu } from "./nav-menu";
import { ThemeToggle } from "./theme";

/** The site's sections, for the header's current-page mark. */
export type SiteArea =
  "home" | "courses" | "pricing";

export type SiteLink = {
  href: string;
  label: string;
  key?: SiteArea;
  note?: string;
};

/** One list for the header, its phone menu and the footer, so the three never drift apart. */
export const SITE_LINKS: SiteLink[] = [
  { href: "/courses", label: "Courses", key: "courses", note: "Take one or ask for one" },
  { href: "/#how", label: "How it works", key: "home" },
  { href: "/pricing", label: "Pricing", key: "pricing" },
];

/** The site header: sections, the learning language, the account and the call to action. Below 1024 px the sections move into a menu. */
export async function Nav({ active }: { active?: SiteArea }) {
  const lang = await requestLang();
  return (
    <>
      <header className="pointer-events-none fixed inset-x-0 top-0 z-50 px-3 pt-3 sm:px-5 sm:pt-4">
        <nav
          aria-label="Primary"
          className="pointer-events-auto relative mx-auto flex h-14 max-w-6xl items-center 2xl:max-w-7xl justify-between rounded-2xl border border-[var(--lv2-line)] bg-[rgb(var(--lv2-paper-rgb)/0.78)] pl-4 pr-2 shadow-[0_8px_30px_-18px_rgb(var(--lv2-shadow-rgb)/0.35)] backdrop-blur-xl"
        >
          <Link
            href="/"
            aria-label="heyy.coach home"
            aria-current={active === "home" ? "page" : undefined}
            className="rounded-lg"
          >
            <Wordmark />
          </Link>

          <ul className="hidden items-center gap-0.5 lg:flex">
            {SITE_LINKS.map((l) => {
              const current = l.key === active;
              return (
                <li key={l.href}>
                  <Link
                    href={l.href}
                    aria-current={current ? "page" : undefined}
                    className={cn(
                      "flex items-center rounded-lg px-3 py-2 text-[14px] font-medium transition-colors hover:bg-[var(--lv2-paper-2)] hover:text-[var(--lv2-ink)]",
                      current
                        ? "bg-[var(--lv2-paper-2)] text-[var(--lv2-ink)]"
                        : "text-[var(--lv2-ink-2)]",
                    )}
                  >
                    {l.label}
                  </Link>
                </li>
              );
            })}
          </ul>

          <div className="flex items-center gap-1.5">
            <ThemeToggle />
            <Suspense>
              <LanguagePicker current={lang} />
            </Suspense>
            {/* On phones the account and the call to action give way to the menu and the language picker. */}
            <div className="hidden sm:block">
              <AccountButton />
            </div>
            <Link
              href="/#ask"
              className="lv2-cta group hidden h-10 items-center gap-1.5 rounded-xl px-4 text-[14px] font-semibold sm:flex"
            >
              Start learning
              <ArrowUpRight
                size={15}
                strokeWidth={2.4}
                className="lv2-cta-arrow rotate-45"
                aria-hidden
              />
            </Link>
            <NavMenu links={SITE_LINKS} active={active} />
          </div>
        </nav>
      </header>
    </>
  );
}
