"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { EmbeddedCheckout, EmbeddedCheckoutProvider } from "@stripe/react-stripe-js";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { ArrowLeft, ArrowRight, Check, Loader2, ShieldCheck } from "lucide-react";
import { checkoutStatus, clearUpgradeFrom, peekUpgradeFrom, refreshPlan, startCheckout, usePlan } from "@/lib/billing/client";
import { OFFERS, money, type OfferId } from "@/lib/billing/types";

/** The Stripe publishable key, inlined at build time (NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY). */
const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || "";
const stripeConfigured = Boolean(PUBLISHABLE_KEY);
let stripePromise: Promise<Stripe | null> | null = null;
/** Stripe.js, loaded once per page. */
function getStripe(): Promise<Stripe | null> {
  if (!PUBLISHABLE_KEY) return Promise.resolve(null);
  stripePromise ??= loadStripe(PUBLISHABLE_KEY);
  return stripePromise;
}

const SUPPORT = "suyash@admitix.in";

/**
 * Pro checkout: Stripe's embedded Checkout for one offer, after a sign-in (Pro belongs to an account). The order
 * summary beside it is display only; the API decides the amount, and Stripe shows the total.
 */
export function ProCheckout({ offerId }: { offerId: OfferId }) {
  const router = useRouter();
  const plan = usePlan();
  const offer = OFFERS[offerId];
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const here = `/checkout?offer=${offerId}`;

  // Signed out: sign in (or sign up) first, then come straight back here.
  useEffect(() => {
    if (plan.state === "signed-out") router.replace(`/login?redirect=${encodeURIComponent(here)}`);
  }, [plan.state, router, here]);

  const alreadyPro = plan.state === "signed-in" && plan.pro && plan.access?.source === "subscription" && plan.access.renews;

  useEffect(() => {
    if (plan.state !== "signed-in" || alreadyPro || secret || error || !stripeConfigured) return;
    let live = true;
    startCheckout(offerId)
      .then((s) => live && setSecret(s))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [plan.state, alreadyPro, secret, error, offerId]);

  const inr = offer.currency === "inr";
  const yearly = offer.interval === "year";

  return (
    <div data-offer-id={offerId} className="mx-auto grid max-w-5xl gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0">
        <Link
          href="/pricing"
          className="inline-flex min-h-6 items-center gap-1.5 rounded text-[13.5px] font-semibold text-[var(--lv2-ink-2)] hover:text-[var(--lv2-ink)] hover:underline"
        >
          <ArrowLeft size={15} aria-hidden /> Back to pricing
        </Link>
        <h1 className="mt-5 text-[34px] font-semibold leading-[1.05] tracking-[-0.035em] sm:text-[42px]">Get Pro</h1>
        <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-[13.5px] text-[var(--lv2-ink-2)]">
          <li className="inline-flex items-center gap-1.5">
            <ShieldCheck size={14} aria-hidden className="text-[var(--lv2-ember-deep)]" /> Paid securely with Stripe
          </li>
          <li className="inline-flex items-center gap-1.5">
            <ShieldCheck size={14} aria-hidden className="text-[var(--lv2-ember-deep)]" />
            {yearly ? "One payment, doesn’t renew" : "Cancel any time"}
          </li>
        </ul>

        <div className="mt-6 overflow-hidden rounded-[24px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-3 shadow-[0_24px_50px_-30px_rgb(var(--lv2-shadow-rgb)/0.45)] sm:p-5">
          {!stripeConfigured ? (
            <Notice>
              Checkout isn&rsquo;t available right now. Please try again shortly, or write to{" "}
              <a href={`mailto:${SUPPORT}`} className="font-semibold text-[var(--lv2-ink)] underline underline-offset-2">
                {SUPPORT}
              </a>
              .
            </Notice>
          ) : alreadyPro ? (
            <Notice>
              You already have Pro, renewing automatically.{" "}
              <Link href="/billing" className="font-semibold text-[var(--lv2-ink)] underline underline-offset-2">
                Manage it in Billing
              </Link>
              .
            </Notice>
          ) : error ? (
            <Notice role="alert">
              <span>{error}</span>
              <span>
                <Link href="/billing" className="font-semibold text-[var(--lv2-ink)] underline underline-offset-2">
                  Billing
                </Link>{" "}
                ·{" "}
                <a href={`mailto:${SUPPORT}`} className="font-semibold text-[var(--lv2-ink)] underline underline-offset-2">
                  {SUPPORT}
                </a>
              </span>
            </Notice>
          ) : secret ? (
            <EmbeddedCheckoutProvider stripe={getStripe()} options={{ clientSecret: secret }}>
              <EmbeddedCheckout />
            </EmbeddedCheckoutProvider>
          ) : (
            <Notice>
              <Loader2 size={18} aria-hidden className="text-[var(--lv2-ember-deep)] motion-safe:animate-spin" />
              <span>{plan.state === "signed-out" ? "Taking you to sign in…" : "Preparing secure checkout…"}</span>
            </Notice>
          )}
        </div>
        <p className="mt-5 text-center text-[12.5px] leading-relaxed text-[var(--lv2-muted)]">
          Payments are processed by Stripe. We never see or store your card details.
        </p>
      </div>

      <aside aria-label="Order summary" className="h-fit rounded-[24px] border border-[var(--lv2-line)] bg-[var(--lv2-card)] p-6 lg:sticky lg:top-28">
        <p className="lv2-mono text-[11.5px] uppercase text-[var(--lv2-muted)]">Your plan</p>
        <p className="mt-2 text-[20px] font-semibold tracking-[-0.02em]">heyy.coach Pro · {yearly ? "1 year" : "monthly"}</p>
        <p className="mt-4 flex flex-wrap items-baseline gap-2">
          {offer.listAmount && (
            <s className="text-[20px] text-[var(--lv2-muted)]">
              <span className="sr-only">Was </span>
              {money(offer.listAmount, offer.currency)}
            </s>
          )}
          <span className="text-[32px] font-semibold leading-none tracking-[-0.04em]">{money(offer.amount, offer.currency)}</span>
          <span className="text-[14px] text-[var(--lv2-ink-2)]">{yearly ? "one time" : "a month"}</span>
        </p>
        <p className="mt-4 border-t border-dashed border-[var(--lv2-line-strong)] pt-4 text-[14px] leading-relaxed text-[var(--lv2-ink-2)]">
          {yearly
            ? `Every week of every course for ${offer.days ?? 365} days. One payment: it does not renew.${inr ? " Your billing address needs to be in India." : ""}`
            : inr
              ? "Every week of every course. Renews each month until you cancel. Your bank asks you to approve the mandate once and sends a notice before each renewal. Cancel any time from Billing. Your billing address needs to be in India."
              : "Every week of every course. Renews each month until you cancel. Cancel any time from Billing; you keep Pro to the end of the month."}
        </p>
        <p className="mt-3 text-[13px] text-[var(--lv2-muted)]">Tax or GST, if due, is shown before you pay.</p>
      </aside>
    </div>
  );
}

function Notice({ children, role = "status" }: { children: React.ReactNode; role?: "status" | "alert" }) {
  return (
    <div role={role} className="flex min-h-[260px] flex-col items-center justify-center gap-3 px-6 text-center text-[14.5px] text-[var(--lv2-ink-2)]">
      {children}
    </div>
  );
}

const WAIT_MS = 30_000;
const EVERY_MS = 2_000;

/**
 * After Stripe's Checkout: wait for the webhook to switch Pro on (usually a second or two), then send the learner
 * back to where they were. If the payment didn't finish, say so and link back to pricing.
 */
export function CheckoutSuccess({ sessionId }: { sessionId: string | null }) {
  const plan = usePlan();
  const [phase, setPhase] = useState<"waiting" | "open" | "slow">("waiting");
  // Read once on the client. It's only shown once Pro is confirmed, which never happens in the server render.
  const [next] = useState(() => peekUpgradeFrom() ?? "/courses");
  const started = useRef(false);
  const pro = plan.state === "signed-in" && plan.pro;

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    clearUpgradeFrom();
    const t0 = Date.now();
    let stop = false;
    const tick = async () => {
      if (stop) return;
      await refreshPlan(true);
      if (stop) return;
      if (sessionId && Date.now() - t0 < EVERY_MS * 2) {
        const s = await checkoutStatus(sessionId);
        if (s.ok && s.data?.status === "open") {
          setPhase("open");
          return;
        }
      }
      if (Date.now() - t0 > WAIT_MS) {
        setPhase("slow");
        return;
      }
      setTimeout(tick, EVERY_MS);
    };
    void tick();
    return () => {
      stop = true;
    };
  }, [sessionId]);

  if (pro) {
    const until = plan.state === "signed-in" ? plan.access?.currentPeriodEnd : null;
    return (
      <div role="status" className="mx-auto max-w-xl text-center">
        <span aria-hidden className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[var(--lv2-volt)] text-[var(--lv2-on-pop)]">
          <Check size={26} strokeWidth={3} />
        </span>
        <h1 className="mt-6 text-[clamp(2rem,4.5vw,3rem)] font-semibold leading-[1.02] tracking-[-0.045em]">You&rsquo;re on Pro.</h1>
        <p className="mt-4 text-[17px] leading-relaxed text-[var(--lv2-ink-2)]">
          Every week of every course is open, with the tutor, Hey Coach and graded practice.
          {until
            ? ` ${plan.state === "signed-in" && plan.access?.renews ? "Next renewal" : "Pro runs until"} ${new Date(until).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.`
            : ""}{" "}
          Stripe has emailed your receipt.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href={next} className="lv2-cta inline-flex h-12 items-center gap-2 rounded-xl px-5 text-[16px] font-semibold">
            {next === "/courses" ? "Go to courses" : "Back to where you were"} <ArrowRight size={16} aria-hidden />
          </Link>
          <Link href="/billing" className="lv2-ghost inline-flex h-12 items-center rounded-xl px-5 text-[16px] font-semibold text-[var(--lv2-ink)]">
            Billing
          </Link>
        </div>
      </div>
    );
  }

  if (phase === "open")
    return (
      <div role="alert" className="mx-auto max-w-xl text-center">
        <h1 className="text-[clamp(2rem,4.5vw,3rem)] font-semibold leading-[1.02] tracking-[-0.045em]">Your payment didn&rsquo;t finish.</h1>
        <p className="mt-4 text-[17px] text-[var(--lv2-ink-2)]">Nothing was charged. You can try again.</p>
        <Link href="/pricing" className="lv2-cta mt-8 inline-flex h-12 items-center gap-2 rounded-xl px-5 text-[16px] font-semibold">
          Back to pricing <ArrowRight size={16} aria-hidden />
        </Link>
      </div>
    );

  return (
    <div role="status" aria-live="polite" className="mx-auto max-w-xl text-center">
      {phase === "waiting" ? (
        <>
          <Loader2 size={28} aria-hidden className="mx-auto text-[var(--lv2-ember-deep)] motion-safe:animate-spin" />
          <h1 className="mt-6 text-[clamp(1.8rem,4vw,2.6rem)] font-semibold tracking-[-0.04em]">Switching Pro on…</h1>
          <p className="mt-3 text-[16px] text-[var(--lv2-ink-2)]">Payment received. This usually takes a second or two.</p>
        </>
      ) : (
        <>
          <h1 className="text-[clamp(1.8rem,4vw,2.6rem)] font-semibold tracking-[-0.04em]">Payment received.</h1>
          <p className="mt-3 text-[16px] leading-relaxed text-[var(--lv2-ink-2)]">
            Pro is taking longer than usual to switch on. It should within a few minutes; reload this page to check. If it
            hasn&rsquo;t after ten minutes, write to{" "}
            <a href={`mailto:${SUPPORT}`} className="font-semibold text-[var(--lv2-ink)] underline underline-offset-2">
              {SUPPORT}
            </a>{" "}
            with your receipt.
          </p>
          {plan.state === "signed-in" && plan.access?.pendingReview && (
            <p className="mt-3 text-[16px] leading-relaxed text-[var(--lv2-ink-2)]">
              Your rupee pass is waiting for a quick check, because the billing address isn&rsquo;t in India. Reply to your receipt
              and we&rsquo;ll switch it on.
            </p>
          )}
        </>
      )}
    </div>
  );
}
