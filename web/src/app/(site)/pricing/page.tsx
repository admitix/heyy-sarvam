import type { Metadata } from "next";
import { RefreshCcw, ShieldCheck, Sparkles } from "lucide-react";
import { Nav } from "@/components/v2/nav";
import { SiteFooter } from "@/components/v2/site-footer";
import { CompareTable, HeyyPlans } from "@/components/billing/plans";
import { isCurrency } from "@/lib/billing/types";
import "../heyy.css";

export const metadata: Metadata = {
  title: "Pricing",
  description:
    "Lesson 1 of every course is open to everyone. A free account opens week 1 and Hey Coach. Pro opens every week of every course, in 11 Indian languages.",
  alternates: { canonical: "/pricing" },
};

const FAQ = [
  {
    q: "What do I get without paying?",
    a: "Lesson 1 of every course is open to everyone, with the voice tutor. A free account opens the rest of week 1, graded practice and Hey Coach, and lets you ask for new courses. You do not need a card.",
  },
  {
    q: "What does Pro add?",
    a: "Pro opens every week of every course, from beginner to advanced, with the tutor, Hey Coach and graded practice on every lesson, in all 11 languages.",
  },
  {
    q: "How are new weeks made?",
    a: "Each lesson is written when someone finishes the one before it, and each week's practice when someone first opens it. Anyone who takes the course after you gets them at once.",
  },
  {
    q: "Can I cancel?",
    a: "Yes. A monthly plan stops at the end of the period you paid for. A yearly plan is one payment for 12 months and does not renew.",
  },
  {
    q: "Which currency do I pay in?",
    a: "Rupees or US dollars: pick one above. Rupee plans need a billing address in India. Tax or GST, if due, is shown before you pay.",
  },
];

type Props = { searchParams: Promise<{ c?: string }> };

/** heyy.coach pricing: three plans, a comparison, plain answers. The currency follows the visitor's choice (or ?c=). */
export default async function PricingPage({ searchParams }: Props) {
  const { c } = await searchParams;
  return (
    <>
      <Nav active="pricing" />
      <main id="main" className="heyy relative overflow-hidden">
        <div aria-hidden className="heyy-hero-glow" />
        <section className="relative mx-auto max-w-6xl px-5 pb-16 pt-32 sm:px-6 sm:pt-40">
          <div className="mx-auto max-w-3xl text-center">
            <p className="lv2-mono inline-flex items-center gap-2 rounded-full border border-[var(--lv2-line)] bg-[var(--lv2-card)] px-3 py-1.5 text-[11px] uppercase tracking-[0.1em] text-[var(--lv2-ink-2)]">
              <Sparkles aria-hidden size={12} className="text-[var(--lv2-ember)]" /> Pricing
            </p>
            <h1 className="heyy-h2 mt-6 text-[var(--lv2-ink)]">
              Start at no cost.
              <br />
              <em className="heyy-serif">Go further with Pro.</em>
            </h1>
            <p className="mx-auto mt-5 max-w-xl text-[18px] leading-relaxed text-[var(--lv2-ink-2)]">
              Every course opens with a free first lesson. A free account opens week 1 and Hey Coach. Pro opens the whole course.
            </p>
          </div>
          <div className="mt-12">
            <HeyyPlans initialCurrency={isCurrency(c) ? c : null} />
          </div>
          <ul className="mt-10 flex flex-wrap justify-center gap-x-8 gap-y-3 text-[14px] text-[var(--lv2-ink-2)]">
            <li className="inline-flex items-center gap-2">
              <ShieldCheck aria-hidden size={16} className="text-[var(--lv2-moss)]" /> Secure payment by Stripe
            </li>
            <li className="inline-flex items-center gap-2">
              <RefreshCcw aria-hidden size={16} className="text-[var(--lv2-moss)]" /> Monthly plans cancel any time
            </li>
          </ul>
        </section>

        <section className="mx-auto max-w-4xl px-5 pb-20 sm:px-6">
          <h2 className="heyy-h2 text-[var(--lv2-ink)]">Compare plans</h2>
          <div className="mt-6">
            <CompareTable />
          </div>
        </section>

        <section className="mx-auto max-w-3xl px-5 pb-24 sm:px-6">
          <h2 className="heyy-h2 text-[var(--lv2-ink)]">Questions</h2>
          <div className="mt-6 divide-y divide-[var(--lv2-line)] border-y border-[var(--lv2-line)]">
            {FAQ.map((f) => (
              <details key={f.q} className="group py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-semibold text-[var(--lv2-ink)]">
                  {f.q}
                  <span aria-hidden className="text-[22px] leading-none text-[var(--lv2-muted)] transition group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="mt-2 leading-relaxed text-[var(--lv2-ink-2)]">{f.a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
