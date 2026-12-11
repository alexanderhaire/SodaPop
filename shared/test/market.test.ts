import { describe, expect, it } from "vitest";
import { auctionPrice, aYearAfter, marketOrderLimit, marketOrderTooFar, resaleRule, sweepBook } from "../src/market.ts";

describe("who may buy shares after the offering", () => {
  it("lets anyone buy Regulation A shares at once", () => {
    expect(resaleRule("reg_a", "2026-07-01", "2026-07-02")).toMatchObject({ tradable: true, buyers: "anyone", changesOn: null });
  });

  it("keeps Regulation Crowdfunding shares to accredited buyers for a year", () => {
    const early = resaleRule("reg_cf", "2026-07-01", "2027-06-30");
    expect(early).toMatchObject({ tradable: true, buyers: "accredited", changesOn: "2027-07-01" });
    expect(early.explanation).toMatch(/July 1, 2027/);
    expect(resaleRule("reg_cf", "2026-07-01", "2027-07-01")).toMatchObject({ tradable: true, buyers: "anyone" });
  });

  it("locks Regulation D shares for a year, then opens them to accredited buyers", () => {
    expect(resaleRule("reg_d_506c", "2026-07-01", "2026-12-01")).toMatchObject({ tradable: false, changesOn: "2027-07-01" });
    expect(resaleRule("reg_d_506b", "2026-07-01", "2027-07-01")).toMatchObject({ tradable: true, buyers: "accredited" });
  });

  it("does not trade shares whose route is not settled", () => {
    for (const path of ["undetermined", "not_a_security", "outside_us"] as const) {
      expect(resaleRule(path, "2026-07-01", "2028-01-01").tradable).toBe(false);
    }
  });

  it("counts a year to the same calendar date", () => {
    expect(aYearAfter("2026-03-15")).toBe("2027-03-15");
    expect(aYearAfter("2028-02-29")).toBe("2029-03-01");
  });
});

describe("the price that reopens a paused market", () => {
  it("picks the price at which the most shares change hands", () => {
    const bids = [
      { limitPriceCents: 5_000, units: 10 },
      { limitPriceCents: 4_800, units: 10 },
      { limitPriceCents: 4_500, units: 20 },
    ];
    const asks = [
      { limitPriceCents: 4_600, units: 15 },
      { limitPriceCents: 4_900, units: 10 },
    ];
    // At $46: 20 wanted, 15 offered. At $48: 20 wanted, 15 offered. At $49: 10 wanted, 25 offered.
    expect(auctionPrice(bids, asks, 4_700)).toEqual({ priceCents: 4_700, units: 15 });
    expect(auctionPrice(bids, asks, null)).toEqual({ priceCents: 4_600, units: 15 });
  });

  it("leaves the fewest shares unmatched when volumes tie", () => {
    const bids = [{ limitPriceCents: 5_000, units: 10 }];
    const asks = [
      { limitPriceCents: 4_000, units: 10 },
      { limitPriceCents: 4_500, units: 10 },
    ];
    // $40 matches 10 with nothing left over; $45 and $50 match 10 with 10 unmatched.
    expect(auctionPrice(bids, asks, 5_000)).toEqual({ priceCents: 4_000, units: 10 });
  });

  it("settles on the reference price when it lies between the orders", () => {
    expect(auctionPrice([{ limitPriceCents: 5_000, units: 5 }], [{ limitPriceCents: 4_000, units: 5 }], 4_400)).toEqual({
      priceCents: 4_400,
      units: 5,
    });
  });

  it("finds no price when nobody will pay what sellers ask", () => {
    expect(auctionPrice([{ limitPriceCents: 4_000, units: 5 }], [{ limitPriceCents: 4_100, units: 5 }], 4_050)).toBeNull();
    expect(auctionPrice([], [{ limitPriceCents: 4_100, units: 5 }], null)).toBeNull();
  });
});

describe("a market order", () => {
  it("goes no more than 5% past the best price, in the member's favour when rounding", () => {
    expect(marketOrderLimit("buy", 7_000)).toBe(7_350);
    expect(marketOrderLimit("sell", 7_000)).toBe(6_650);
    // $0.33: a buyer may pay up to 35 cents (34.65 rounded up), a seller take down to 31 (31.35 rounded down).
    expect(marketOrderLimit("buy", 33)).toBe(35);
    expect(marketOrderLimit("sell", 33)).toBe(31);
    expect(marketOrderLimit("sell", 1)).toBe(1);
  });

  it("does not take a best price more than 20% from the last one", () => {
    expect(marketOrderTooFar("buy", 12_000, 10_000)).toBe(false);
    expect(marketOrderTooFar("buy", 12_001, 10_000)).toBe(true);
    expect(marketOrderTooFar("sell", 8_000, 10_000)).toBe(false);
    expect(marketOrderTooFar("sell", 7_999, 10_000)).toBe(true);
    // A low price is never too far for a buyer, nor a high one for a seller.
    expect(marketOrderTooFar("buy", 1, 10_000)).toBe(false);
    expect(marketOrderTooFar("sell", 100_000_000, 10_000)).toBe(false);
  });

  it("is estimated by walking the book from the best price to the limit", () => {
    const asks = [
      { priceCents: 7_000, units: 2 },
      { priceCents: 7_200, units: 3 },
      { priceCents: 8_000, units: 5 },
    ];
    expect(sweepBook("buy", asks, 4, 7_350)).toEqual({ units: 4, valueCents: 2 * 7_000 + 2 * 7_200, averagePriceCents: 7_100, worstPriceCents: 7_200 });
    // Past the $73.50 limit the $80 offer is out of reach: five of ten trade.
    expect(sweepBook("buy", asks, 10, 7_350)).toEqual({ units: 5, valueCents: 2 * 7_000 + 3 * 7_200, averagePriceCents: 7_120, worstPriceCents: 7_200 });
    const bids = [
      { priceCents: 6_500, units: 1 },
      { priceCents: 6_000, units: 4 },
    ];
    expect(sweepBook("sell", bids, 3, 6_000)).toEqual({ units: 3, valueCents: 6_500 + 2 * 6_000, averagePriceCents: 6_167, worstPriceCents: 6_000 });
    expect(sweepBook("sell", bids, 3, 6_200)).toEqual({ units: 1, valueCents: 6_500, averagePriceCents: 6_500, worstPriceCents: 6_500 });
    expect(sweepBook("buy", [], 3, 9_999)).toEqual({ units: 0, valueCents: 0, averagePriceCents: null, worstPriceCents: null });
  });
});
