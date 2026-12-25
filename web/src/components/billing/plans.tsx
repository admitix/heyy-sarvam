"use client";

import { useState } from "react";
import Link from "next/link";
import { m } from "motion/react";
import { ArrowRight, Check, ExternalLink, Loader2, Minus } from "lucide-react";
import { openPortal, rememberUpgradeFrom, useCurrency, useEntitlement, usePlan } from "@/lib/billing/client";
import { OFFERS, annualSaving, isOfferId, money, offerFor, type Currency } from "@/lib/billing/types";
import { cn } from "@/lib/utils";

/** What Pro adds, in one list for the plan card and the billing page. */
const PRO_POINTS = [
  "Every week of every course, to advanced",
  "New weeks written as you progress",
  "The voice tutor and Hey Coach on every lesson",
  "Graded practice every week: drills, a lab and a real-world task",
  "All 11 languages",
];

/**
 * heyy.coach plans: no account, a free account and Pro (monthly or yearly), with a billing-period toggle and a
 * USD/INR switch. Prices from src/lib/billing/types.ts.
 */
export function HeyyPlans({ initialCurrency }: { initialCurrency?: Currency | null }) {
  const [yearly, setYearly] = useState(true);
  const [picked, setCurrency] = useCurrency(initialCurrency);
  const currency = picked ?? "usd";
  const month = offerFor(currency, "month");
  const year = offerFor(currency, "year");
  const pro = yearly ? year : month;
  const perMonth = yearly ? year.amount / 12 : month.amount;
  const { pro: hasPro } = useEntitlement();

  return (
    <div id="plans" className={cn("scroll-mt-28 transition-opacity", picked ? "opacity-100" : "opacity-0")} aria-busy={!picked || undefined}>
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Toggle
          label="Billing period"
          value={yearly}
          onChange={setYearly}
          options={[
            { v: false, label: "Monthly" },
            { v: true, label: `Yearly · save ${annualSaving(currency)}%` },
          ]}
          layoutId="heyy-bill"
        />
        <Toggle
          label="Currency"
          value={currency}
          onChange={setCurrency}
          options={[
            { v: "inr" as const, label: "₹ INR" },
            { v: "usd" as const, label: "$ USD" },
          ]}
          layoutId="heyy-cur"
        />
      </div>

      <div className="mt-10 grid gap-5 lg:grid-cols-3">
        <Plan
          name="No account"
          price={money(0, currency)}
          cadence=""
          blurb="Try any course before you sign up."
          cta={{ href: "/courses", label: "Browse courses" }}
          items={["Lesson 1 of every course", "The voice tutor on lesson 1", "In 11 Indian languages"]}
        />
        <Plan
          name="Free account"
          price={money(0, currency)}
          cadence="forever"
          blurb="Start a subject properly. No card needed."
          cta={{ href: "/signup?redirect=%2F%23ask", label: "Create a free account" }}
          items={[
            "Ask for a course on any subject",
            "All of week 1 of every course",
            "Hey Coach: ask about any lesson",
            "Graded practice for week 1",
            "Progress saved on every device",
          ]}
        />
        <Plan
          featured
          name="Pro"
          price={money(Math.round(perMonth * 100) / 100, currency)}
          cadence="a month"
          note={yearly ? `${money(year.amount, currency)} once for 12 months. Doesn’t renew.` : "Billed monthly. Cancel any time."}
          blurb="Learn a subject from beginner to advanced."
          cta={hasPro ? { href: "/billing", label: "You have Pro" } : { href: `/checkout?offer=${pro.id}`, label: "Get Pro" }}
          items={PRO_POINTS}
        />
      </div>
    </div>
  );
}

function Toggle<T extends string | boolean>({
  label,
  value,
  onChange,
  options,
  layoutId,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { v: T; label: string }[];
  layoutId: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="relative inline-flex rounded-full border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-1">
      {options.map((o) => (
        <button
          key={o.label}
          type="button"
          role="radio"
          aria-checked={value === o.v}
          onClick={() => onChange(o.v)}
          className={cn(
            "relative z-10 rounded-full px-4 py-2 text-[14px] font-semibold transition-colors",
            value === o.v ? "text-[var(--lv2-paper)]" : "text-[var(--lv2-ink-2)]",
          )}
        >
          {value === o.v && (
            <m.span layoutId={layoutId} className="absolute inset-0 -z-10 rounded-full bg-[var(--lv2-ink)]" transition={{ type: "spring", stiffness: 400, damping: 32 }} />
          )}
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Plan({
  name,
  price,
  cadence,
  note,
  blurb,
  items,
  cta,
  featured = false,
}: {
  name: string;
  price: string;
  cadence: string;
  note?: string;
  blurb: string;
  items: string[];
  cta: { href: string; label: string };
  featured?: boolean;
}) {
  return (
    <m.div
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: 0.45 }}
      className={cn(
        "relative flex flex-col rounded-[28px] border p-7",
        featured
          ? "border-2 border-[var(--lv2-ink)] bg-[var(--lv2-ink)] text-[var(--lv2-paper)] shadow-[var(--lv2-elev-stamp)] lg:-translate-y-3"
          : "border-[var(--lv2-line)] bg-[var(--lv2-card)]",
      )}
    >
      {featured && (
        <span className="lv2-mono absolute -top-3 left-7 rounded-full bg-[var(--lv2-volt)] px-3 py-1 text-[11px] uppercase tracking-wide text-[var(--lv2-ink)]">
          Full course
        </span>
      )}
      <p className={cn("lv2-mono text-[12px] uppercase tracking-[0.12em]", featured ? "text-[var(--lv2-volt)]" : "text-[var(--lv2-muted)]")}>{name}</p>
      <p className="mt-3 flex items-baseline gap-2">
        <m.span key={price} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="text-[44px] font-semibold tracking-[-0.03em]">
          {price}
        </m.span>
        {cadence && <span className={featured ? "text-white/60" : "text-[var(--lv2-muted)]"}>{cadence}</span>}
      </p>
      <p className={cn("min-h-5 text-[13px]", featured ? "text-white/60" : "text-[var(--lv2-muted)]")}>{note ?? "\u00a0"}</p>
      <p className={cn("mt-3 text-[15px]", featured ? "text-white/85" : "text-[var(--lv2-ink-2)]")}>{blurb}</p>
      <ul className="mt-6 flex-1 space-y-2.5">
        {items.map((x) => (
          <li key={x} className="flex gap-2.5 text-[15px]">
            <Check aria-hidden size={18} className={cn("mt-0.5 shrink-0", featured ? "text-[var(--lv2-volt)]" : "text-[var(--lv2-moss)]")} />
            {x}
          </li>
        ))}
      </ul>
      <Link
        href={cta.href}
        className={cn(
          "mt-8 inline-flex h-12 items-center justify-center rounded-[14px] font-semibold transition",
          featured
            ? "bg-[var(--lv2-volt)] text-[var(--lv2-ink)] hover:brightness-95"
            : "border-2 border-[var(--lv2-ink)] text-[var(--lv2-ink)] hover:bg-[var(--lv2-paper)]",
        )}
      >
        {cta.label}
      </Link>
    </m.div>
  );
}

type Cell = boolean | string;
const ROWS: { label: string; anon: Cell; free: Cell; pro: Cell }[] = [
  { label: "Lesson 1 of every course", anon: true, free: true, pro: true },
  { label: "The rest of week 1", anon: false, free: true, pro: true },
  { label: "Weeks 2 onward, to advanced", anon: false, free: false, pro: true },
  { label: "Ask for a new course", anon: false, free: true, pro: true },
  { label: "Voice tutor", anon: "Lesson 1", free: "Week 1", pro: "Every week" },
  { label: "Hey Coach", anon: false, free: "Week 1", pro: "Every week" },
  { label: "Graded practice", anon: false, free: "Week 1", pro: "Every week" },
  { label: "11 Indian languages", anon: true, free: true, pro: true },
];

export function CompareTable() {
  const cell = (v: Cell) =>
    v === true ? (
      <Check aria-label="Included" size={18} className="mx-auto text-[var(--lv2-moss)]" />
    ) : v === false ? (
      <Minus aria-label="Not included" size={18} className="mx-auto text-[var(--lv2-muted)]" />
    ) : (
      <span className="text-[14px]">{v}</span>
    );
  return (
    <div className="overflow-x-auto rounded-[22px] border border-[var(--lv2-line)] bg-[var(--lv2-card)]">
      <table className="w-full min-w-[560px] text-left">
        <thead>
          <tr className="border-b border-[var(--lv2-line)]">
            <th scope="col" className="px-5 py-4 text-[14px] font-semibold text-[var(--lv2-muted)]">
              What you get
            </th>
            <th scope="col" className="px-5 py-4 text-center text-[14px] font-semibold">
              No account
            </th>
            <th scope="col" className="px-5 py-4 text-center text-[14px] font-semibold">
              Free account
            </th>
            <th scope="col" className="px-5 py-4 text-center text-[14px] font-semibold">
              Pro
            </th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.label} className="border-b border-[var(--lv2-line)] last:border-0">
              <th scope="row" className="px-5 py-3.5 text-[15px] font-medium text-[var(--lv2-ink)]">
                {r.label}
              </th>
              <td className="px-5 py-3.5 text-center text-[var(--lv2-ink-2)]">{cell(r.anon)}</td>
              <td className="px-5 py-3.5 text-center text-[var(--lv2-ink-2)]">{cell(r.free)}</td>
              <td className="px-5 py-3.5 text-center text-[var(--lv2-ink-2)]">{cell(r.pro)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ── Billing ─────────────────────────────────────────────────────────── */

const date = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

const SOURCE: Record<string, string> = {
  subscription: "Subscription",
  pass: "Pass",
  grant: "Given by the heyy.coach team",
};

/**
 * The learner's plan: what they have, where it comes from, when it renews or ends, and what they can do next
 * (manage a subscription in Stripe's portal, buy another pass, or upgrade). Read from GET /coach-billing/me.
 */
export function BillingPanel() {
  const plan = usePlan();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const manage = async () => {
    setBusy(true);
    setError(null);
    try {
      await openPortal();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const head = (
    <header>
      <p className="lv2-mono text-[12px] uppercase text-[var(--lv2-ember-deep)]">Account</p>
      <h1 className="mt-2 text-[clamp(1.9rem,4vw,2.8rem)] font-semibold leading-[1.02] tracking-[-0.045em]">Plan and billing</h1>
    </header>
  );

  if (plan.state === "loading")
    return (
      <div>
        {head}
        <p role="status" className="mt-8 flex items-center gap-2 text-[16px] text-[var(--lv2-ink-2)]">
          <Loader2 size={16} aria-hidden className="motion-safe:animate-spin" /> Loading your plan…
        </p>
      </div>
    );

  if (plan.state === "signed-out")
    return (
      <div>
        {head}
        <div className="mt-8 rounded-[24px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-7">
          <h2 className="text-[22px] font-semibold tracking-[-0.03em]">Sign in to see your plan.</h2>
          <p className="mt-2 text-[16px] text-[var(--lv2-ink-2)]">Pro belongs to your account, so it follows you to any browser.</p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href="/login?redirect=%2Fbilling" className="lv2-cta inline-flex h-12 items-center rounded-xl px-5 text-[16px] font-semibold">
              Sign in
            </Link>
            <Link href="/pricing" className="lv2-ghost inline-flex h-12 items-center rounded-xl px-5 text-[16px] font-semibold text-[var(--lv2-ink)]">
              See pricing
            </Link>
          </div>
        </div>
      </div>
    );

  const a = plan.access;
  if (!a)
    return (
      <div>
        {head}
        <p role="alert" className="mt-8 rounded-[20px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-5 text-[16px] text-[var(--lv2-ink-2)]">
          We couldn&rsquo;t load your plan just now. Reload in a moment.
        </p>
      </div>
    );

  const offer = a.offer && isOfferId(a.offer) ? OFFERS[a.offer] : null;
  const currency = (a.currency === "inr" || a.currency === "usd" ? a.currency : null) ?? offer?.currency ?? "usd";

  return (
    <div>
      {head}
      <section
        aria-labelledby="plan-h"
        className={
          plan.pro
            ? "mt-8 rounded-[24px] border-2 border-[var(--lv2-ink)] bg-[var(--lv2-card)] p-7 shadow-[6px_6px_0_var(--lv2-ink)]"
            : "mt-8 rounded-[24px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-7"
        }
      >
        <p className="lv2-mono inline-flex items-center gap-1.5 rounded-md bg-[var(--lv2-chip)] px-2 py-1 text-[11.5px] uppercase text-[var(--lv2-volt)]">
          {plan.pro ? <Check size={11} strokeWidth={3} aria-hidden /> : null}
          {plan.pro ? "Pro" : "Free account"}
        </p>
        <h2 id="plan-h" className="mt-3 text-[26px] font-semibold tracking-[-0.035em]">
          {plan.pro ? "You have Pro." : "You’re on a free account."}
        </h2>

        {plan.pro ? (
          <dl className="mt-5 grid gap-4 sm:grid-cols-3">
            <Fact k="From">{a.source ? (SOURCE[a.source] ?? a.source) : "Pro"}</Fact>
            {offer && <Fact k="Price">{`${money(offer.amount, currency)} ${offer.renews ? `a ${offer.interval}` : `for ${offer.days} days`}`}</Fact>}
            {a.currentPeriodEnd && (
              <Fact k={a.renews ? "Renews" : "Ends"}>
                {date(a.currentPeriodEnd)}
                {a.status === "past_due" ? " · payment failed, update your card" : ""}
              </Fact>
            )}
          </dl>
        ) : (
          <>
            <p className="mt-2 max-w-[56ch] text-[16px] text-[var(--lv2-ink-2)]">
              Week 1 of every course, the tutor and Hey Coach are yours. Pro opens the rest:
            </p>
            <ul className="mt-5 grid gap-1.5 sm:grid-cols-2">
              {PRO_POINTS.map((p) => (
                <li key={p} className="flex items-start gap-2 text-[15px] leading-snug text-[var(--lv2-ink-2)]">
                  <Check size={15} aria-hidden className="mt-0.5 shrink-0 text-[var(--lv2-ember-deep)]" />
                  {p}
                </li>
              ))}
            </ul>
          </>
        )}

        {a.pendingReview && (
          <p role="note" className="mt-5 rounded-xl border border-[var(--lv2-line-strong)] bg-[var(--lv2-paper)] px-4 py-3 text-[15px] text-[var(--lv2-ink)]">
            A rupee pass on your account is waiting for a quick check, because its billing address isn&rsquo;t in India. Reply to your
            Stripe receipt and we&rsquo;ll switch it on.
          </p>
        )}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          {plan.pro && a.source === "subscription" && a.canManage && (
            <button
              type="button"
              onClick={() => void manage()}
              disabled={busy}
              className="lv2-cta inline-flex h-12 items-center gap-2 rounded-xl px-5 text-[16px] font-semibold disabled:opacity-60"
            >
              {busy ? <Loader2 size={16} aria-hidden className="motion-safe:animate-spin" /> : <ExternalLink size={16} aria-hidden />}
              Manage subscription
              <span className="sr-only">(opens Stripe)</span>
            </button>
          )}
          {plan.pro && a.source === "pass" && (
            <Link
              href={`/checkout?offer=${offer?.id ?? (currency === "inr" ? "pro_year_inr" : "pro_year_usd")}`}
              className="lv2-cta inline-flex h-12 items-center gap-2 rounded-xl px-5 text-[16px] font-semibold"
            >
              Add another pass <ArrowRight size={16} aria-hidden />
            </Link>
          )}
          {!plan.pro && (
            <Link
              href="/pricing"
              onClick={() => rememberUpgradeFrom("/billing")}
              className="lv2-cta inline-flex h-12 items-center gap-2 rounded-xl px-5 text-[16px] font-semibold"
            >
              See Pro plans <ArrowRight size={16} aria-hidden />
            </Link>
          )}
          {!plan.pro && a.canManage && (
            <button
              type="button"
              onClick={() => void manage()}
              disabled={busy}
              className="lv2-ghost inline-flex h-12 items-center gap-2 rounded-xl px-5 text-[16px] font-semibold text-[var(--lv2-ink)] disabled:opacity-60"
            >
              Past invoices
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="mt-3 text-[15px] text-[var(--lv2-ink)]">
            {error}
          </p>
        )}
        {plan.pro && a.source === "subscription" && (
          <p className="mt-4 text-[14px] text-[var(--lv2-muted)]">
            Cancel, change your card or download invoices in Stripe&rsquo;s billing portal. If you cancel, Pro stays until the end of the
            period you&rsquo;ve paid for.
          </p>
        )}
        {plan.pro && a.source === "pass" && (
          <p className="mt-4 text-[14px] text-[var(--lv2-muted)]">
            A pass doesn&rsquo;t renew. A new one starts when the current one ends, so you never lose days. Invoices are in your Stripe
            receipts.
          </p>
        )}
      </section>
    </div>
  );
}

function Fact({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-[var(--lv2-line)] bg-[var(--lv2-paper)] px-4 py-3">
      <dt className="lv2-mono text-[11.5px] uppercase text-[var(--lv2-muted)]">{k}</dt>
      <dd className="mt-1 text-[16px] font-semibold">{children}</dd>
    </div>
  );
}
