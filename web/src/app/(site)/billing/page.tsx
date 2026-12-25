import type { Metadata } from "next";
import { Nav } from "@/components/v2/nav";
import { SiteFooter } from "@/components/v2/site-footer";
import { BillingPanel } from "@/components/billing/plans";

export const metadata: Metadata = {
  title: "Plan and billing",
  description: "Your heyy.coach plan: what you have, when it renews or ends, and where to manage it.",
  alternates: { canonical: "/billing" },
  robots: { index: false, follow: false },
};

/** /billing: the learner's plan. Everything on it is the learner's own, so it's read in the browser. */
export default function BillingPage() {
  return (
    <>
      <Nav />
      <main id="main" className="mx-auto w-full max-w-[1100px] px-5 pb-24 pt-28 sm:px-8 sm:pt-32">
        <BillingPanel />
      </main>
      <SiteFooter />
    </>
  );
}
