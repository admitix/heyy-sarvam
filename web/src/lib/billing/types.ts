/**
 * Pro: what GET /coach-billing/me returns, who is looking, and what each offer costs (for display). The API's
 * billing catalogue is the authority on what is charged. Plain constants (no "use client"), so server pages and
 * client islands read the same numbers.
 */

/** What GET /coach-billing/me returns. */
export type CoachAccess = {
  plan: "free" | "pro";
  source: "subscription" | "pass" | "grant" | null;
  status: string | null;
  offer: string | null;
  currency: string | null;
  interval: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  renews: boolean;
  pendingReview?: boolean;
  canManage: boolean;
};

/** Who is looking: signed out, or signed in with what they can use. `error` means the check itself failed. */
export type Viewer =
  | { signedIn: false; pro: false; access: null; error?: false }
  | { signedIn: true; pro: boolean; access: CoachAccess | null; error?: boolean };

export const ANONYMOUS: Viewer = { signedIn: false, pro: false, access: null };

export type Currency = "usd" | "inr";
export type Interval = "month" | "year";
export type OfferId = "pro_month_usd" | "pro_year_usd" | "pro_month_inr" | "pro_year_inr";

export type Offer = {
  id: OfferId;
  currency: Currency;
  interval: Interval;
  /** In whole units (dollars, rupees). */
  amount: number;
  /** Monthly plans renew until cancelled; yearly plans are a one-time pass of `days`. */
  renews: boolean;
  days?: number;
  /** Twelve monthly payments, shown struck through beside the yearly price. Display only. */
  listAmount?: number;
};

export const OFFERS: Record<OfferId, Offer> = {
  pro_month_usd: { id: "pro_month_usd", currency: "usd", interval: "month", amount: 15, renews: true },
  pro_year_usd: { id: "pro_year_usd", currency: "usd", interval: "year", amount: 120, renews: false, days: 365, listAmount: 180 },
  pro_month_inr: { id: "pro_month_inr", currency: "inr", interval: "month", amount: 799, renews: true },
  pro_year_inr: { id: "pro_year_inr", currency: "inr", interval: "year", amount: 5999, renews: false, days: 365, listAmount: 9588 },
};

export const offerFor = (currency: Currency, interval: Interval): Offer => OFFERS[`pro_${interval}_${currency}` as OfferId];

export const isOfferId = (v: unknown): v is OfferId => typeof v === "string" && v in OFFERS;

export const isCurrency = (v: unknown): v is Currency => v === "usd" || v === "inr";

/** "$15" or "₹5,999", in the buyer's own number style. */
export function money(amount: number, currency: Currency): string {
  return new Intl.NumberFormat(currency === "inr" ? "en-IN" : "en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
    maximumFractionDigits: amount % 1 ? 2 : 0,
  }).format(amount);
}

/** How much the yearly pass saves against twelve monthly payments, as a whole percentage. */
export const annualSaving = (currency: Currency) =>
  Math.round((1 - offerFor(currency, "year").amount / (offerFor(currency, "month").amount * 12)) * 100);
