import type { Metadata } from "next";
import { Nav } from "@/components/v2/nav";
import { SiteFooter } from "@/components/v2/site-footer";
import { ProCheckout } from "@/components/billing/checkout";
import { isOfferId } from "@/lib/billing/types";

export const metadata: Metadata = {
  title: "Get Pro",
  description: "Secure checkout for heyy.coach Pro. Payments are processed by Stripe.",
  alternates: { canonical: "/checkout" },
  robots: { index: false, follow: false },
};

/** /checkout?offer=<id>: one Pro offer (src/lib/billing/types.ts). An unknown offer opens the yearly USD pass. */
export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ offer?: string }> }) {
  const { offer } = await searchParams;
  return (
    <>
      <Nav active="pricing" />
      <main id="main" className="mx-auto max-w-6xl px-5 pb-24 pt-28 sm:px-6 sm:pt-32">
        <ProCheckout offerId={isOfferId(offer) ? offer : "pro_year_usd"} />
      </main>
      <SiteFooter />
    </>
  );
}
