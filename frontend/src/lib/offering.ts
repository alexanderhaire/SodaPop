/**
 * An offering's figures for the pages, worked out by the shared engine so
 * every page shows the same numbers the server uses.
 */

import type { OfferingDetailDto, OfferingTerms } from "@sodapop/shared";

/** The offering's terms in the shape the pricing engine takes. */
export function engineTerms(offering: OfferingDetailDto): OfferingTerms {
  const { terms } = offering;
  return {
    structure: terms.structure,
    valuationCents: terms.valuationCents,
    unitsTotal: terms.unitsTotal,
    unitsRetained: terms.unitsRetained,
    reserveMonths: terms.reserveMonths,
    monthlyCostCents: terms.monthlyCostCents,
    setupCostsCents: terms.setupCostsCents,
    placementFeeBps: terms.placementFeeBps,
  };
}

/** What the horse spends in a month: the recent average once there is one, the listing's estimate until then. */
export function monthlySpend(offering: OfferingDetailDto): { cents: number; measured: boolean } {
  const recent = offering.books?.recentMonthlyBurnCents ?? null;
  return recent !== null && recent > 0 ? { cents: recent, measured: true } : { cents: offering.terms.monthlyCostCents, measured: false };
}
