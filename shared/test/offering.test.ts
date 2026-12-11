import { describe, expect, it } from "vitest";
import { dollars, MAX_CENTS } from "../src/money.ts";
import {
  closingStatement,
  priceOffering,
  stakeSummary,
  unitPrice,
  validateOfferingTerms,
  type OfferingTerms,
} from "../src/offering.ts";

const base: OfferingTerms = {
  structure: "prepaid",
  valuationCents: dollars(60_000),
  unitsTotal: 1_000,
  unitsRetained: 300,
  reserveMonths: 12,
  monthlyCostCents: dollars(4_150),
  setupCostsCents: dollars(2_000),
  placementFeeBps: 500,
};

describe("unitPrice", () => {
  it("covers horse, reserve and setup after the placement fee, rounded up to a dollar", () => {
    // ($60,000 + $49,800 + $2,000) ÷ 1,000 = $111.80 per share net → ÷ 0.95 = $117.69 → $118
    expect(unitPrice(base)).toBe(dollars(118));
  });

  it("is just the horse when there is no reserve, setup or fee", () => {
    const bare: OfferingTerms = { ...base, reserveMonths: 0, setupCostsCents: 0, placementFeeBps: 0 };
    expect(unitPrice(bare)).toBe(dollars(60));
  });

  it("never prices a share below one dollar", () => {
    const tiny: OfferingTerms = { ...base, valuationCents: 100, reserveMonths: 0, setupCostsCents: 0 };
    expect(unitPrice(tiny)).toBe(100);
  });

  it("always nets at least each share's cost after the fee", () => {
    for (const fee of [0, 250, 500, 1_000, 1_500]) {
      for (const units of [10, 97, 1_000, 33_333, 100_000]) {
        const terms: OfferingTerms = { ...base, unitsTotal: units, unitsRetained: 0, placementFeeBps: fee };
        const price = unitPrice(terms);
        const capitalization = dollars(60_000 + 49_800 + 2_000);
        expect(price * units * (10_000 - fee)).toBeGreaterThanOrEqual(capitalization * 10_000);
      }
    }
  });
});

describe("priceOffering", () => {
  it("breaks the share price into its parts", () => {
    const pricing = priceOffering(base);
    expect(pricing.unitsOffered).toBe(700);
    expect(pricing.unitPriceCents).toBe(dollars(118));
    expect(pricing.percentPerUnit).toBeCloseTo(0.1);
    expect(pricing.reserveTargetCents).toBe(dollars(49_800));
    expect(pricing.capitalizationCents).toBe(dollars(111_800));
    expect(pricing.perUnit).toEqual({
      horseCents: dollars(60),
      setupCents: dollars(2),
      placementFeeCents: dollars(5.9),
      reserveCents: dollars(50.1),
    });
    const parts = pricing.perUnit;
    expect(parts.horseCents + parts.setupCents + parts.placementFeeCents + parts.reserveCents).toBe(
      pricing.unitPriceCents,
    );
  });
});

describe("closingStatement", () => {
  it("accounts for every dollar when fully subscribed", () => {
    const closing = closingStatement(base, 700);
    expect(closing.grossRaisedCents).toBe(dollars(82_600));
    expect(closing.placementFeeCents).toBe(dollars(4_130));
    expect(closing.horseEquitySoldCents).toBe(dollars(42_000));
    expect(closing.setupFromBuyersCents).toBe(dollars(1_400));
    expect(closing.reserveFromBuyersCents).toBe(dollars(35_070));
    expect(closing.unitsHeldBySeller).toBe(300);
    expect(closing.setupFromSellerCents).toBe(dollars(600));
    // The stable pays $50.10 a share into the reserve, as the buyers did ($35,070 ÷ 700).
    expect(closing.reserveFromSellerCents).toBe(dollars(15_030));
    expect(closing.reserveFundedCents).toBe(dollars(50_100));
    expect(closing.netCashToSellerCents).toBe(dollars(26_370));
    expect(closing.runwayMonths).toBeCloseTo(12.07, 2);

    // buyers' money is fully accounted for
    expect(
      closing.placementFeeCents +
        closing.horseEquitySoldCents +
        closing.setupFromBuyersCents +
        closing.reserveFromBuyersCents,
    ).toBe(closing.grossRaisedCents);
    // setup costs are fully funded
    expect(closing.setupFromBuyersCents + closing.setupFromSellerCents).toBe(base.setupCostsCents);
  });

  it("makes the stable pay in when few shares sell", () => {
    const closing = closingStatement(base, 350);
    expect(closing.unitsHeldBySeller).toBe(650);
    expect(closing.reserveFromBuyersCents).toBe(dollars(17_535));
    expect(closing.reserveFromSellerCents).toBe(dollars(32_565));
    expect(closing.netCashToSellerCents).toBe(-dollars(12_865));
  });

  it("charges the stable's shares the same reserve as the buyers', even when the price rounds up a long way", () => {
    // $60,000 horse in 100,000 shares: $1.18 needed a share, priced at $2.
    const cheap: OfferingTerms = { ...base, unitsTotal: 100_000, unitsRetained: 30_000 };
    expect(unitPrice(cheap)).toBe(dollars(2));
    for (const sold of [1, 7_000, 70_000]) {
      const closing = closingStatement(cheap, sold);
      const buyersPerShare = closing.reserveFromBuyersCents / sold;
      const stablePerShare = closing.reserveFromSellerCents / closing.unitsHeldBySeller;
      expect(stablePerShare).toBeGreaterThanOrEqual(buyersPerShare);
      expect(stablePerShare - buyersPerShare).toBeLessThan(1 / closing.unitsHeldBySeller + 1e-9);
      expect(closing.reserveFundedCents).toBeGreaterThanOrEqual(dollars(49_800));
    }
  });

  it("always funds at least the reserve target", () => {
    for (const sold of [0, 1, 13, 350, 699, 700]) {
      const closing = closingStatement(base, sold);
      expect(closing.reserveFundedCents).toBeGreaterThanOrEqual(dollars(49_800));
      expect(closing.reserveFundedCents).toBeLessThan(dollars(49_800) + dollars(700));
    }
  });

  it("rejects selling more than was offered", () => {
    expect(() => closingStatement(base, 701)).toThrow(RangeError);
  });
});

describe("stakeSummary", () => {
  it("describes a stake in dollars and percent", () => {
    const stake = stakeSummary(base, 10);
    expect(stake.costCents).toBe(dollars(1_180));
    expect(stake.percent).toBeCloseTo(1);
    expect(stake.monthlyCostShareCents).toBe(dollars(41.5));
  });
});

describe("validation", () => {
  it("rejects impossible terms", () => {
    expect(() => unitPrice({ ...base, unitsRetained: 1_000 })).toThrow(RangeError);
    expect(() => unitPrice({ ...base, unitsTotal: 5 })).toThrow(RangeError);
    expect(() => unitPrice({ ...base, placementFeeBps: 2_000 })).toThrow(RangeError);
    expect(() => unitPrice({ ...base, reserveMonths: 40 })).toThrow(RangeError);
    expect(() => unitPrice({ ...base, valuationCents: -1 })).toThrow(RangeError);
  });

  it("refuses terms whose amounts would be too large to keep books for", () => {
    // The valuation is the most a single amount can be; the reserve, the setup costs and the fee then take the
    // price of all the shares together past it.
    const huge: OfferingTerms = { ...base, valuationCents: MAX_CENTS, placementFeeBps: 100 };
    const tooMuch = "all the shares together would cost more than $50,000,000,000";
    expect(() => validateOfferingTerms(huge)).toThrow(tooMuch);
    expect(() => unitPrice(huge)).toThrow(tooMuch);
    expect(() => priceOffering(huge)).toThrow(tooMuch);
    expect(() => closingStatement(huge, 1)).toThrow(tooMuch);
    expect(() => validateOfferingTerms({ ...base, monthlyCostCents: MAX_CENTS + 1 })).toThrow(
      "the monthly cost cannot be more than $50,000,000,000",
    );
    // Terms that pass can always be priced and closed on, however few shares sell.
    const large: OfferingTerms = { ...base, valuationCents: dollars(49_000_000_000), reserveMonths: 0, setupCostsCents: 0, placementFeeBps: 100 };
    validateOfferingTerms(large);
    expect(priceOffering(large).fullySubscribed.grossRaisedCents).toBeLessThanOrEqual(MAX_CENTS);
    for (const unitsSold of [0, 1, 350, 700]) {
      const statement = closingStatement(large, unitsSold);
      expect(statement.reserveFundedCents).toBeGreaterThanOrEqual(0);
      expect(Math.abs(statement.netCashToSellerCents)).toBeLessThanOrEqual(MAX_CENTS);
    }
  });
});
