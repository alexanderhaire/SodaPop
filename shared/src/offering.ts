/**
 * Offering pricing: what a share costs and where the money goes at closing.
 *
 * A listing sells shares in one horse. 100% of the horse is divided into
 * `unitsTotal` shares; the listing stable keeps `unitsRetained` of them and
 * offers the rest. The share price has to cover three things, pro rata:
 *
 *   1. the horse itself (the stable's valuation),
 *   2. an operating reserve (months of running costs paid up front), and
 *   3. one-off setup costs,
 *
 * grossed up for SodaPop's placement fee on money raised. The stable funds
 * the reserve for the shares it keeps, so every share – sold or retained –
 * has paid the same amount into the horse's operating account.
 */

import { bpsOf, ceilDiv, formatUsd, type Bps, type Cents, BPS_DENOMINATOR, MAX_CENTS } from "./money.ts";

export type DealStructure = "prepaid" | "pay_as_you_go";

export const DEAL_STRUCTURES: Record<DealStructure, { label: string; summary: string }> = {
  prepaid: {
    label: "All-in share price",
    summary:
      "The share price includes the horse and a reserve sized to cover running costs for the planned period. Owners are not billed monthly; if the reserve runs low the manager can make a capital call.",
  },
  pay_as_you_go: {
    label: "Share price plus running costs",
    summary:
      "The share price buys the horse and a small starting float. Owners are then billed their share of actual running costs, usually monthly or quarterly.",
  },
};

export interface OfferingTerms {
  structure: DealStructure;
  /** Value placed on 100% of the horse. */
  valuationCents: Cents;
  /** Shares representing 100% of the horse. */
  unitsTotal: number;
  /** Shares the listing stable keeps for itself. */
  unitsRetained: number;
  /** Months of running costs funded at closing. */
  reserveMonths: number;
  /** Average monthly running cost the reserve is sized on. */
  monthlyCostCents: Cents;
  /** One-off setup costs shared by every share (entity, legal, pre-purchase vet exam). */
  setupCostsCents: Cents;
  /** SodaPop's fee on money raised from buyers. */
  placementFeeBps: Bps;
}

export const OFFERING_LIMITS = {
  minUnitsTotal: 10,
  maxUnitsTotal: 100_000,
  maxReserveMonths: 36,
  maxPlacementFeeBps: 1_500,
} as const;

export function validateOfferingTerms(terms: OfferingTerms): void {
  const nonNegativeCents = (value: number, label: string) => {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`${label} must be a non-negative whole number of cents`);
    }
  };
  nonNegativeCents(terms.valuationCents, "valuation");
  nonNegativeCents(terms.monthlyCostCents, "monthly cost");
  nonNegativeCents(terms.setupCostsCents, "setup costs");
  if (
    !Number.isInteger(terms.unitsTotal) ||
    terms.unitsTotal < OFFERING_LIMITS.minUnitsTotal ||
    terms.unitsTotal > OFFERING_LIMITS.maxUnitsTotal
  ) {
    throw new RangeError(
      `total shares must be between ${OFFERING_LIMITS.minUnitsTotal} and ${OFFERING_LIMITS.maxUnitsTotal}`,
    );
  }
  if (!Number.isInteger(terms.unitsRetained) || terms.unitsRetained < 0 || terms.unitsRetained >= terms.unitsTotal) {
    throw new RangeError("retained shares must be fewer than total shares");
  }
  if (
    !Number.isFinite(terms.reserveMonths) ||
    terms.reserveMonths < 0 ||
    terms.reserveMonths > OFFERING_LIMITS.maxReserveMonths
  ) {
    throw new RangeError(`reserve must be between 0 and ${OFFERING_LIMITS.maxReserveMonths} months`);
  }
  if (
    !Number.isInteger(terms.placementFeeBps) ||
    terms.placementFeeBps < 0 ||
    terms.placementFeeBps > OFFERING_LIMITS.maxPlacementFeeBps
  ) {
    throw new RangeError("placement fee must be between 0% and 15%");
  }
  // Every amount worked out from these terms has to fit in the books (MAX_CENTS). The largest is the price of all
  // the shares together: it covers the valuation, the reserve and the setup costs, and no closing raises more or
  // asks more of the stable. So terms that pass here can be priced and closed on without an amount out of range.
  const most = formatUsd(MAX_CENTS);
  if (terms.valuationCents > MAX_CENTS) throw new RangeError(`the valuation cannot be more than ${most}`);
  if (terms.monthlyCostCents > MAX_CENTS) throw new RangeError(`the monthly cost cannot be more than ${most}`);
  if (terms.setupCostsCents > MAX_CENTS) throw new RangeError(`the setup costs cannot be more than ${most}`);
  if (terms.unitsTotal * priceOfOneShare(terms) > MAX_CENTS) {
    throw new RangeError(
      `with this valuation, reserve and setup costs, all the shares together would cost more than ${most}, which is the most SodaPop keeps books for`,
    );
  }
}

export interface ClosingStatement {
  unitsSold: number;
  /** Shares left with the stable: retained plus any that did not sell. */
  unitsHeldBySeller: number;
  grossRaisedCents: Cents;
  placementFeeCents: Cents;
  /** Paid to the stable for the part of the horse it sold. */
  horseEquitySoldCents: Cents;
  setupFromBuyersCents: Cents;
  setupFromSellerCents: Cents;
  reserveFromBuyersCents: Cents;
  reserveFromSellerCents: Cents;
  /**
   * The reserve paid in at closing. The operating account opens with this and
   * the setup costs (setupFromBuyersCents + setupFromSellerCents), which then
   * pay the setup bills.
   */
  reserveFundedCents: Cents;
  /**
   * Cash to the stable after funding its own share of the reserve and setup
   * costs. Negative means the stable must pay in at closing.
   */
  netCashToSellerCents: Cents;
  /** Months of running costs the funded reserve covers. */
  runwayMonths: number;
}

export interface OfferingPricing {
  unitsOffered: number;
  unitPriceCents: Cents;
  /** Percentage of the horse one share represents. */
  percentPerUnit: number;
  reserveTargetCents: Cents;
  /** Valuation + reserve + setup: what 100% of the shares must fund between them. */
  capitalizationCents: Cents;
  /** What one share's price pays for. The four parts add up to the share price. */
  perUnit: {
    horseCents: Cents;
    reserveCents: Cents;
    setupCents: Cents;
    placementFeeCents: Cents;
  };
  /** Closing statement if every offered share sells. */
  fullySubscribed: ClosingStatement;
}

function reserveTarget(terms: OfferingTerms): Cents {
  return Math.round(terms.monthlyCostCents * terms.reserveMonths);
}

/**
 * The lowest whole-dollar share price that covers each share's portion of the
 * horse, reserve and setup costs after the placement fee is taken.
 */
export function unitPrice(terms: OfferingTerms): Cents {
  validateOfferingTerms(terms);
  return priceOfOneShare(terms);
}

/** The share price itself. The terms are checked by the callers: `validateOfferingTerms` uses it for its last check. */
function priceOfOneShare(terms: OfferingTerms): Cents {
  const capitalization = terms.valuationCents + reserveTarget(terms) + terms.setupCostsCents;
  const numerator = BigInt(capitalization) * BigInt(BPS_DENOMINATOR);
  const denominator = BigInt(terms.unitsTotal) * BigInt(BPS_DENOMINATOR - terms.placementFeeBps);
  const exactCents = Number((numerator + denominator - 1n) / denominator);
  const dollarsRoundedUp = ceilDiv(exactCents, 100) * 100;
  return Math.max(dollarsRoundedUp, 100);
}

/** What happens to the money when the offering closes with `unitsSold` shares sold. */
export function closingStatement(terms: OfferingTerms, unitsSold: number): ClosingStatement {
  validateOfferingTerms(terms);
  const unitsOffered = terms.unitsTotal - terms.unitsRetained;
  if (!Number.isInteger(unitsSold) || unitsSold < 0 || unitsSold > unitsOffered) {
    throw new RangeError(`shares sold must be between 0 and ${unitsOffered}`);
  }
  const price = unitPrice(terms);
  const target = reserveTarget(terms);
  const unitsHeldBySeller = terms.unitsTotal - unitsSold;

  const proRata = (amount: Cents, units: number): Cents =>
    Number((BigInt(amount) * BigInt(units)) / BigInt(terms.unitsTotal));

  const grossRaisedCents = unitsSold * price;
  const placementFeeCents = bpsOf(grossRaisedCents, terms.placementFeeBps);
  const netFromBuyers = grossRaisedCents - placementFeeCents;

  const horseEquitySoldCents = proRata(terms.valuationCents, unitsSold);
  const setupFromBuyersCents = proRata(terms.setupCostsCents, unitsSold);
  // Everything else the buyers paid goes into the reserve, including rounding from the whole-dollar price.
  const reserveFromBuyersCents = Math.max(netFromBuyers - horseEquitySoldCents - setupFromBuyersCents, 0);

  const setupFromSellerCents = terms.setupCostsCents - setupFromBuyersCents;
  // The stable pays the same reserve per share as the buyers did, the rounding of the price to
  // the dollar included: every share then owns the same part of a reserve it paid the same for.
  // Rounded up, and never less than the target needs.
  const ceilShare = (amount: Cents, units: number, of: number): Cents =>
    Number((BigInt(amount) * BigInt(units) + BigInt(of) - 1n) / BigInt(of));
  const reservePerShareBasis =
    unitsSold > 0 ? ceilShare(reserveFromBuyersCents, unitsHeldBySeller, unitsSold) : ceilShare(target, unitsHeldBySeller, terms.unitsTotal);
  const reserveFromSellerCents = Math.max(reservePerShareBasis, target - reserveFromBuyersCents, 0);
  const reserveFundedCents = reserveFromBuyersCents + reserveFromSellerCents;

  return {
    unitsSold,
    unitsHeldBySeller,
    grossRaisedCents,
    placementFeeCents,
    horseEquitySoldCents,
    setupFromBuyersCents,
    setupFromSellerCents,
    reserveFromBuyersCents,
    reserveFromSellerCents,
    reserveFundedCents,
    netCashToSellerCents: horseEquitySoldCents - reserveFromSellerCents - setupFromSellerCents,
    runwayMonths: terms.monthlyCostCents > 0 ? reserveFundedCents / terms.monthlyCostCents : 0,
  };
}

export function priceOffering(terms: OfferingTerms): OfferingPricing {
  validateOfferingTerms(terms);
  const unitsOffered = terms.unitsTotal - terms.unitsRetained;
  const price = unitPrice(terms);
  const target = reserveTarget(terms);
  const placementFeeCents = bpsOf(price, terms.placementFeeBps);
  const horseCents = Math.floor(terms.valuationCents / terms.unitsTotal);
  const setupCents = Math.floor(terms.setupCostsCents / terms.unitsTotal);
  const reserveCents = Math.max(price - placementFeeCents - horseCents - setupCents, 0);

  return {
    unitsOffered,
    unitPriceCents: price,
    percentPerUnit: 100 / terms.unitsTotal,
    reserveTargetCents: target,
    capitalizationCents: terms.valuationCents + target + terms.setupCostsCents,
    perUnit: { horseCents, reserveCents, setupCents, placementFeeCents },
    fullySubscribed: closingStatement(terms, unitsOffered),
  };
}

export interface StakeSummary {
  units: number;
  costCents: Cents;
  /** Percentage of the horse. */
  percent: number;
  /** This stake's share of an average month's running costs. */
  monthlyCostShareCents: Cents;
}

/** What buying `units` shares means in dollars and percentage. */
export function stakeSummary(terms: OfferingTerms, units: number): StakeSummary {
  validateOfferingTerms(terms);
  if (!Number.isInteger(units) || units < 0 || units > terms.unitsTotal) {
    throw new RangeError("shares must be between 0 and the total number of shares");
  }
  return {
    units,
    costCents: units * unitPrice(terms),
    percent: (units / terms.unitsTotal) * 100,
    monthlyCostShareCents: Math.round((terms.monthlyCostCents * units) / terms.unitsTotal),
  };
}
