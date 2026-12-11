/**
 * Shares in a stable.
 *
 * A stable keeps part of each horse it lists. When it sells shares in itself,
 * a share in the stable is a share of all of that: its part of each horse and
 * the money in its account. These are the rules and the arithmetic. The
 * backend stores and enforces them, and the pages show what they return.
 */

import { assertCents, divideRounded, MAX_CENTS, type Bps, type Cents } from "./money.ts";

export const STABLE_SHARE_LIMITS = {
  minUnits: 10,
  maxUnits: 1_000_000,
  /** The stable's yearly fee, at most 5% of the money members paid in. */
  maxFeeBps: 500,
} as const;

export type StableFundStatus = "draft" | "in_review" | "changes_requested" | "live" | "active" | "withdrawn";

export const STABLE_FUND_STATUSES: Record<StableFundStatus, string> = {
  draft: "Draft",
  in_review: "With SodaPop for review",
  changes_requested: "Changes requested",
  live: "Open for reservations",
  active: "Closed and running",
  withdrawn: "Withdrawn",
};

export interface StableFundTerms {
  unitsTotal: number;
  /** Shares the stable's principals keep. Shares that do not sell are theirs too. */
  unitsRetained: number;
  unitPriceCents: Cents;
  /** The stable's yearly fee, as basis points of the money members paid in. */
  feeBps: Bps;
  minUnitsToClose: number;
  maxUnitsPerMember: number | null;
}

/** Throws a RangeError naming the first term that does not make sense. */
export function validateStableFundTerms(terms: StableFundTerms): void {
  const { unitsTotal, unitsRetained, unitPriceCents, feeBps, minUnitsToClose, maxUnitsPerMember } = terms;
  if (!Number.isSafeInteger(unitsTotal) || unitsTotal < STABLE_SHARE_LIMITS.minUnits || unitsTotal > STABLE_SHARE_LIMITS.maxUnits) {
    throw new RangeError(
      `the number of shares must be between ${STABLE_SHARE_LIMITS.minUnits} and ${STABLE_SHARE_LIMITS.maxUnits.toLocaleString("en-US")}`,
    );
  }
  if (!Number.isSafeInteger(unitsRetained) || unitsRetained < 0 || unitsRetained >= unitsTotal) {
    throw new RangeError("the principals must keep fewer shares than there are in total");
  }
  assertCents(unitPriceCents, "share price");
  if (unitPriceCents < 1) throw new RangeError("the share price must be more than zero");
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > STABLE_SHARE_LIMITS.maxFeeBps) {
    throw new RangeError(`the yearly fee must be between 0% and ${STABLE_SHARE_LIMITS.maxFeeBps / 100}%`);
  }
  const offered = unitsTotal - unitsRetained;
  if (!Number.isSafeInteger(minUnitsToClose) || minUnitsToClose < 0 || minUnitsToClose > offered) {
    throw new RangeError("the minimum to close cannot be more than the shares offered");
  }
  if (maxUnitsPerMember !== null && (!Number.isSafeInteger(maxUnitsPerMember) || maxUnitsPerMember < 1 || maxUnitsPerMember > offered)) {
    throw new RangeError("the most one member may hold must be between 1 and the shares offered");
  }
  if (offered * unitPriceCents > MAX_CENTS) throw new RangeError("the amount raised would be too large");
}

/** The stable's fee for one year, rounded to the cent. */
export function stableFeeYearlyCents(paidInCents: Cents, feeBps: Bps): Cents {
  assertCents(paidInCents, "money paid in");
  return Math.round((paidInCents * feeBps) / 10_000);
}

/**
 * The stable's fee for a typical month: a plain twelfth of the yearly fee, rounded to the cent.
 *
 * This is an illustration, for pages that say what the fee comes to. What a given month is charged is
 * `stableFeeForMonth`: it can differ from this by a cent, so that twelve months never come to more than the
 * yearly fee, and the month the shares were issued in is charged by the day.
 */
export function stableFeeMonthlyCents(paidInCents: Cents, feeBps: Bps): Cents {
  assertCents(paidInCents, "money paid in");
  return Math.round((paidInCents * feeBps) / 120_000);
}

export interface StableFundPricing {
  unitsOffered: number;
  /** Raised if every share offered sells. */
  raiseIfSoldCents: Cents;
  feeYearlyIfSoldCents: Cents;
  feeMonthlyIfSoldCents: Cents;
}

export function priceStableFund(terms: StableFundTerms): StableFundPricing {
  validateStableFundTerms(terms);
  const unitsOffered = terms.unitsTotal - terms.unitsRetained;
  const raiseIfSoldCents = unitsOffered * terms.unitPriceCents;
  return {
    unitsOffered,
    raiseIfSoldCents,
    feeYearlyIfSoldCents: stableFeeYearlyCents(raiseIfSoldCents, terms.feeBps),
    feeMonthlyIfSoldCents: stableFeeMonthlyCents(raiseIfSoldCents, terms.feeBps),
  };
}

export interface StableFundClosing {
  unitsSold: number;
  /** The shares kept plus any that did not sell. */
  unitsKeptByPrincipals: number;
  paidInCents: Cents;
  unitPriceCents: Cents;
  feeBps: Bps;
  feeYearlyCents: Cents;
  feeMonthlyCents: Cents;
}

export function closeStableFund(terms: StableFundTerms, unitsSold: number): StableFundClosing {
  validateStableFundTerms(terms);
  const offered = terms.unitsTotal - terms.unitsRetained;
  if (!Number.isSafeInteger(unitsSold) || unitsSold < 1 || unitsSold > offered) {
    throw new RangeError(`shares sold must be between 1 and ${offered}`);
  }
  if (unitsSold < terms.minUnitsToClose) {
    throw new RangeError(`at least ${terms.minUnitsToClose} shares must be paid for before the offering can close`);
  }
  const paidInCents = unitsSold * terms.unitPriceCents;
  return {
    unitsSold,
    unitsKeptByPrincipals: terms.unitsTotal - unitsSold,
    paidInCents,
    unitPriceCents: terms.unitPriceCents,
    feeBps: terms.feeBps,
    feeYearlyCents: stableFeeYearlyCents(paidInCents, terms.feeBps),
    feeMonthlyCents: stableFeeMonthlyCents(paidInCents, terms.feeBps),
  };
}

// --- owning a horse through the stable -----------------------------------------------

/**
 * A member's part of a horse through the stable, counted in the horse's own
 * shares: their part of the stable times the stable's shares in the horse.
 * Usually not a whole number.
 */
export function horseSharesThroughStable(memberStableUnits: number, fundUnitsTotal: number, stableUnitsInHorse: number): number {
  if (fundUnitsTotal <= 0) return 0;
  return (memberStableUnits * stableUnitsInHorse) / fundUnitsTotal;
}

export interface LookThrough {
  /** Shares of the horse the member holds or has reserved in their own name. */
  directUnits: number;
  /** Shares of the stable the member holds or has reserved. */
  memberStableUnits: number;
  fundUnitsTotal: number;
  /** The stable's shares in the horse, or the most it could end up with. */
  stableUnitsInHorse: number;
  /** The most shares of the horse one member may hold. */
  cap: number;
}

/**
 * The most of a horse its stable could end up holding while the horse's shares are still on sale: every share
 * members need not buy for the listing to close. A listing closes only once its minimum, and at least one share,
 * is paid for. Shares already paid for do not lower it, because a paid reservation can still be refunded.
 */
export function stableUnitsWhileOpen(unitsTotal: number, minUnitsToClose: number): number {
  return unitsTotal - Math.max(minUnitsToClose, 1);
}

/**
 * A member's part of an amount of a horse's money through the stable, to the nearest cent: the amount, times their
 * part of the stable, times the stable's part of the horse. Whole-number arithmetic, a half cent rounding away
 * from zero, so no figure is a cent off the way a product of fractions can be.
 */
export function moneyThroughStable(
  amountCents: Cents,
  memberStableUnits: number,
  fundUnitsTotal: number,
  stableUnitsInHorse: number,
  horseUnitsTotal: number,
): Cents {
  if (fundUnitsTotal <= 0 || horseUnitsTotal <= 0) return 0;
  const numerator = BigInt(amountCents) * BigInt(memberStableUnits) * BigInt(stableUnitsInHorse);
  return Number(divideRounded(numerator, BigInt(fundUnitsTotal) * BigInt(horseUnitsTotal)));
}

/** Whether direct shares plus shares through the stable stay within the horse's limit. Exact: no rounding. */
export function withinHorseLimit(look: LookThrough): boolean {
  return look.directUnits * look.fundUnitsTotal + look.memberStableUnits * look.stableUnitsInHorse <= look.cap * look.fundUnitsTotal;
}

/** How many more shares of the stable the member could reserve and stay within this horse's limit. */
export function stableRoomUnderHorseLimit(look: LookThrough): number {
  if (look.stableUnitsInHorse <= 0) return Number.POSITIVE_INFINITY;
  const allowed = Math.floor(((look.cap - look.directUnits) * look.fundUnitsTotal) / look.stableUnitsInHorse);
  return Math.max(allowed - look.memberStableUnits, 0);
}

/** How many more shares of the horse the member could reserve, counting what they own through the stable. */
export function horseRoomUnderLimit(look: LookThrough): number {
  if (look.fundUnitsTotal <= 0) return Math.max(look.cap - look.directUnits, 0);
  const allowed = Math.floor((look.cap * look.fundUnitsTotal - look.memberStableUnits * look.stableUnitsInHorse) / look.fundUnitsTotal);
  return Math.max(allowed - look.directUnits, 0);
}

/** "12.4", "0.6", "under 0.1": shares of a horse held through a stable. */
export function formatShareCount(shares: number): string {
  if (shares <= 0) return "0";
  if (shares < 0.1) return "under 0.1";
  const rounded = Math.round(shares * 10) / 10;
  return Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1);
}

/** A fraction as a percentage with enough places to show small stakes: 0.0725 → "7.25%", 0.00041 → "0.041%". */
export function formatFraction(fraction: number): string {
  if (fraction <= 0) return "0%";
  const percent = fraction * 100;
  const places = percent >= 10 ? 1 : percent >= 1 ? 2 : percent >= 0.1 ? 3 : 4;
  return `${Number(percent.toFixed(places))}%`;
}

// --- the stable's account -------------------------------------------------------

export type StableAccountCategory =
  | "paid_in"
  | "horse_payout"
  | "horse_fee"
  | "member_call"
  | "other_income"
  | "horse_call"
  | "stable_fee"
  | "stable_cost"
  | "payout";

export interface StableAccountCategoryInfo {
  label: string;
  direction: "in" | "out";
  hint: string;
}

export const STABLE_ACCOUNT_CATEGORIES: Record<StableAccountCategory, StableAccountCategoryInfo> = {
  paid_in: {
    label: "Paid in for shares",
    direction: "in",
    hint: "What members paid for their shares in the stable, put in when the offering closed.",
  },
  horse_payout: {
    label: "Payouts from its horses",
    direction: "in",
    hint: "The stable's part of a payout from one of its horses.",
  },
  horse_fee: {
    label: "Fees from its horses",
    direction: "in",
    hint: "The management fees the stable takes from its horses come into this account, so owners of the stable are not charged twice.",
  },
  member_call: {
    label: "Owners' contributions",
    direction: "in",
    hint: "Each owner's part of a call for more money.",
  },
  other_income: {
    label: "Other income",
    direction: "in",
    hint: "Anything else the stable's account receives.",
  },
  horse_call: {
    label: "Its part of horses' calls",
    direction: "out",
    hint: "The stable's part of a call for money by one of its horses.",
  },
  stable_fee: {
    label: "The stable's fee",
    direction: "out",
    hint: "The yearly fee in the terms, charged one month at a time.",
  },
  stable_cost: {
    label: "Running the stable",
    direction: "out",
    hint: "Legal, accounting, filings and insurance for the stable itself, not for one horse.",
  },
  payout: {
    label: "Payouts to owners",
    direction: "out",
    hint: "Money paid out to the stable's owners in proportion to their shares.",
  },
};

export const STABLE_ACCOUNT_CATEGORY_KEYS = Object.keys(STABLE_ACCOUNT_CATEGORIES) as StableAccountCategory[];

/** What the stable records by hand. Everything else is posted by SodaPop as money moves. */
export const MANUAL_STABLE_ACCOUNT_CATEGORIES = ["stable_cost", "other_income"] as const satisfies readonly StableAccountCategory[];

/** Entries the stable may reverse by hand: its own records and the monthly fee. */
export const REVERSIBLE_STABLE_ACCOUNT_CATEGORIES: readonly StableAccountCategory[] = ["stable_cost", "other_income", "stable_fee"];

export function signedStableAmount(category: StableAccountCategory, positiveAmountCents: Cents): Cents {
  return STABLE_ACCOUNT_CATEGORIES[category].direction === "in" ? positiveAmountCents : -positiveAmountCents;
}

// --- the monthly fee --------------------------------------------------------------

const MONTH = /^(\d{4})-(\d{2})$/;

export function isFeeMonth(value: string): boolean {
  const match = MONTH.exec(value);
  return match !== null && Number(match[2]) >= 1 && Number(match[2]) <= 12;
}

/** "2026-12" → "December 2026". */
export function formatFeeMonth(month: string): string {
  const match = MONTH.exec(month);
  if (!match) return month;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  return date.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** The days in a calendar month: 29 for "2024-02". */
function daysInMonth(month: string): number {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
}

/** Whole calendar months from one month to another: 1 from "2026-11" to "2026-12". */
function monthsBetween(from: string, to: string): number {
  return (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
}

/**
 * The days of the month the shares were issued in that the fee is charged for: from the issue day to the month's
 * last day, counting both, out of the days in that month.
 */
export function issueMonthDays(issuedOn: string): { charged: number; inMonth: number } {
  const inMonth = daysInMonth(issuedOn.slice(0, 7));
  return { charged: inMonth - Number(issuedOn.slice(8, 10)) + 1, inMonth };
}

/**
 * The stable's fee for one calendar month ("2026-12"), given its fee for a year and the day its shares were issued.
 *
 * A stable is never charged more than its yearly fee in any twelve months:
 *  - the month the shares were issued in is charged by the day, for the days in `issueMonthDays`;
 *  - each whole month after that is a twelfth of the yearly fee, with the cents a twelfth leaves over placed so
 *    that any twelve months in a row add up to the yearly fee exactly;
 *  - a month before the shares were issued costs nothing.
 *
 * Every figure is rounded down, in whole numbers, so the months together never come to more than the fee.
 */
export function stableFeeForMonth(feeYearlyCents: Cents, issuedOn: string, month: string): Cents {
  assertCents(feeYearlyCents, "yearly fee");
  if (feeYearlyCents < 0) throw new RangeError("yearly fee must not be negative");
  if (!isFeeMonth(month)) throw new RangeError(`month must be written like 2026-12, got ${month}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issuedOn)) throw new RangeError(`issue day must be written like 2026-12-11, got ${issuedOn}`);
  const yearly = BigInt(feeYearlyCents);
  const wholeMonths = monthsBetween(issuedOn.slice(0, 7), month);
  if (wholeMonths < 0) return 0;
  if (wholeMonths === 0) {
    const days = issueMonthDays(issuedOn);
    return Number((yearly * BigInt(days.charged)) / BigInt(12 * days.inMonth));
  }
  const through = (months: number) => (yearly * BigInt(months)) / 12n;
  return Number(through(wholeMonths) - through(wholeMonths - 1));
}

/**
 * The months whose fee can be charged, oldest first: from the month the shares were issued in to the last month
 * that has ended. A month is charged once it is over, so the month still running is not among them.
 */
export function feeMonthsSince(issuedOn: string, today: string): string[] {
  const months: string[] = [];
  let year = Number(issuedOn.slice(0, 4));
  let month = Number(issuedOn.slice(5, 7));
  const lastYear = Number(today.slice(0, 4));
  const lastMonth = Number(today.slice(5, 7));
  while (year < lastYear || (year === lastYear && month < lastMonth)) {
    months.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

/** The date a month's fee is booked on: the last day of the month. A month is charged once it has ended, so this is never after today. */
export function feeEntryDate(month: string, today: string): string {
  const year = Number(month.slice(0, 4));
  const monthIndex = Number(month.slice(5, 7));
  const lastDay = new Date(Date.UTC(year, monthIndex, 0)).toISOString().slice(0, 10);
  return lastDay < today ? lastDay : today;
}

// --- what members accept ------------------------------------------------------------

export const STABLE_SHARE_ACKNOWLEDGEMENT_VERSION = "2026-12-09";

export const STABLE_SHARE_ACKNOWLEDGEMENTS = [
  {
    key: "can_lose_all",
    text: "I can lose everything I put in. Most racehorses earn less in purses than they cost to keep, and owning part of several does not change that.",
  },
  {
    key: "spread_not_better",
    text: "Owning part of several horses narrows the range of outcomes. It does not make a better outcome more likely.",
  },
  {
    key: "stable_decides",
    text: "The stable decides which horses it keeps, buys and sells, and how they are run. Shares in the stable carry no vote on any horse's races.",
  },
  {
    key: "fee",
    text: "The stable charges its yearly fee whether or not its horses earn anything.",
  },
  {
    key: "illiquid",
    text: "I may not be able to sell or transfer my shares, and there is no market for them.",
  },
  {
    key: "more_money",
    text: "If the stable's account runs short, owners can be asked for more money.",
  },
  {
    key: "structure",
    text: "How the stable is set up under securities law is still being settled with its lawyers, which is why its shares are offered only by invitation.",
  },
  {
    key: "not_advice",
    text: "Figures on this page are records and illustrations, not promises or advice. I have read the terms.",
  },
] as const;

export const STABLE_SHARE_ACKNOWLEDGEMENT_KEYS: string[] = STABLE_SHARE_ACKNOWLEDGEMENTS.map((a) => a.key);
