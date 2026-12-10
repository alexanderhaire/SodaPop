import { describe, expect, it } from "vitest";
import { auctionPrice, aYearAfter, resaleRule } from "../src/market.ts";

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
