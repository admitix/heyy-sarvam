import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Nav } from "@/components/v2/nav";
import { SiteFooter } from "@/components/v2/site-footer";
import { LoginForm } from "./login-form";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
  alternates: { canonical: "/login" },
};

/** Sign in to an existing heyy.coach account. New learners don't need one. */
export default function LoginPage() {
  return (
    <>
      <Nav />
      <main id="main" className="mx-auto max-w-md px-5 pb-24 pt-32 sm:px-6">
        <h1 className="lv2-t-display-sm text-[var(--lv2-ink)]">Sign in</h1>
        <p className="mt-3 text-[16px] leading-relaxed text-[var(--lv2-ink-2)]">
          Have a heyy.coach account? Sign in to bring your courses and progress to this browser. You don&rsquo;t need an
          account to learn.{" "}
          <Link href="/" className="underline underline-offset-2">
            Start a course
          </Link>
        </p>
        <Suspense>
          <LoginForm />
        </Suspense>
        <p className="mt-6 text-[14px] text-[var(--lv2-muted)]">
          Forgot your password? Email{" "}
          <a className="underline" href="mailto:suyash@admitix.in?subject=heyy.coach%20password">
            suyash@admitix.in
          </a>
          .
        </p>
      </main>
      <SiteFooter />
    </>
  );
}
