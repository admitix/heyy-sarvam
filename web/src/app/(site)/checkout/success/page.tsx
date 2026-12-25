import type { Metadata } from "next";
import { Nav } from "@/components/v2/nav";
import { SiteFooter } from "@/components/v2/site-footer";
import { CheckoutSuccess } from "@/components/billing/checkout";

export const metadata: Metadata = {
  title: "Welcome to Pro",
  robots: { index: false, follow: false },
};

/** Stripe's embedded Checkout returns here (the return_url the API sets on the session). */
export default async function CheckoutSuccessPage({ searchParams }: { searchParams: Promise<{ session_id?: string }> }) {
  const { session_id } = await searchParams;
  return (
    <>
      <Nav active="pricing" />
      <main id="main" className="mx-auto max-w-6xl px-5 pb-24 pt-36 sm:px-6 sm:pt-40">
        <CheckoutSuccess sessionId={session_id && /^cs_[A-Za-z0-9_]+$/.test(session_id) ? session_id : null} />
      </main>
      <SiteFooter />
    </>
  );
}
