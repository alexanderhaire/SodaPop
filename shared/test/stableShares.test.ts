import { describe, expect, it } from "vitest";
import { dollars } from "../src/money.ts";
import {
  feeEntryDate,
  feeMonthsSince,
  issueMonthDays,
  moneyThroughStable,
  stableFeeForMonth,
  stableFeeMonthlyCents,
  stableFeeYearlyCents,
  stableUnitsWhileOpen,
} from "../src/stableShares.ts";

/** The `count` calendar months that follow the month of `issuedOn`. */
function monthsAfter(issuedOn: string, count: number): string[] {
  const year = Number(issuedOn.slice(0, 4));
  const month = Number(issuedOn.slice(5, 7));
  return Array.from({ length: count }, (_, index) => new Date(Date.UTC(year, month + index, 1)).toISOString().slice(0, 7));
}

describe("the stable's fee, month by month", () => {
  // 5% a year of $7,320 paid in: $366 a year, $30.50 for a typical month.
  const yearly = stableFeeYearlyCents(dollars(7_320), 500);

  it("charges whole months that add up to the yearly fee exactly", () => {
    expect(yearly).toBe(36_600);
    expect(stableFeeMonthlyCents(dollars(7_320), 500)).toBe(3_050);
    // Yearly fees that divide by twelve and ones that do not, down to a single cent a year.
    for (const fee of [yearly, 36_601, 5_000, 24_240, 4_999_999_999, 11, 1]) {
      for (const issuedOn of ["2026-01-31", "2025-12-01", "2024-02-29"]) {
        const months = monthsAfter(issuedOn, 40);
        const charged = months.map((month) => stableFeeForMonth(fee, issuedOn, month));
        for (let start = 0; start + 12 <= charged.length; start += 1) {
          const twelve = charged.slice(start, start + 12).reduce((sum, amount) => sum + amount, 0);
          expect(twelve).toBe(fee);
        }
        // No month is more than the cents a twelfth leaves over away from a plain twelfth.
        for (const amount of charged) {
          expect(amount).toBeGreaterThanOrEqual(Math.floor(fee / 12));
          expect(amount).toBeLessThanOrEqual(Math.ceil(fee / 12));
        }
      }
    }
    // $50 a year is $4.1667 a month: twelve charges of $4.17 would come to $50.04.
    const fifty = monthsAfter("2026-01-15", 12).map((month) => stableFeeForMonth(5_000, "2026-01-15", month));
    expect(fifty).toEqual([416, 417, 417, 416, 417, 417, 416, 417, 417, 416, 417, 417]);
  });

  it("charges the month the shares were issued in by the day", () => {
    // Issued on the 30th of a 30-day month: one day of thirty, the issue day itself.
    expect(issueMonthDays("2026-11-30")).toEqual({ charged: 1, inMonth: 30 });
    expect(stableFeeForMonth(yearly, "2026-11-30", "2026-11")).toBe(101); // $30.50 / 30 = $1.0167
    expect(stableFeeForMonth(yearly, "2026-11-16", "2026-11")).toBe(1_525); // the 16th to the 30th: 15 of 30 days
    expect(stableFeeForMonth(yearly, "2026-11-01", "2026-11")).toBe(3_050);
    expect(issueMonthDays("2024-02-29")).toEqual({ charged: 1, inMonth: 29 });
    expect(stableFeeForMonth(yearly, "2024-02-29", "2024-02")).toBe(105); // $30.50 / 29 = $1.0517
    expect(stableFeeForMonth(yearly, "2025-12-31", "2025-12")).toBe(98); // $30.50 / 31 = $0.9839
    // The month after is a whole month, and nothing is owed for a month before the shares existed.
    expect(stableFeeForMonth(yearly, "2026-11-30", "2026-12")).toBe(3_050);
    expect(stableFeeForMonth(yearly, "2026-11-30", "2026-10")).toBe(0);
    expect(() => stableFeeForMonth(yearly, "2026-11-30", "2026-13")).toThrow(RangeError);
    expect(() => stableFeeForMonth(-1, "2026-11-30", "2026-12")).toThrow(RangeError);
  });

  it("never comes to more than the yearly fee in any twelve months", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    for (let round = 0; round < 300; round += 1) {
      const fee = Math.floor(random() * 5_000_000);
      const issuedOn = new Date(Date.UTC(2024, Math.floor(random() * 36), 1 + Math.floor(random() * 28))).toISOString().slice(0, 10);
      const months = [issuedOn.slice(0, 7), ...monthsAfter(issuedOn, 30)];
      const charged = months.map((month) => stableFeeForMonth(fee, issuedOn, month));
      for (let start = 0; start + 12 <= charged.length; start += 1) {
        expect(charged.slice(start, start + 12).reduce((sum, amount) => sum + amount, 0)).toBeLessThanOrEqual(fee);
      }
    }
  });

  it("offers a month for charging only once it has ended", () => {
    expect(feeMonthsSince("2026-01-31", "2026-02-01")).toEqual(["2026-01"]);
    expect(feeMonthsSince("2026-11-30", "2026-12-11")).toEqual(["2026-11"]);
    // The month still running is not offered, so nothing can be charged in the month the shares are issued.
    expect(feeMonthsSince("2026-12-01", "2026-12-11")).toEqual([]);
    expect(feeMonthsSince("2026-12-01", "2026-12-31")).toEqual([]);
    expect(feeMonthsSince("2026-12-01", "2027-01-01")).toEqual(["2026-12"]);
    // A fee is dated the last day of its month.
    expect(feeEntryDate("2026-11", "2026-12-11")).toBe("2026-11-30");
    expect(feeEntryDate("2024-02", "2026-12-11")).toBe("2024-02-29");
  });

  it("charges less than a year's fee for the first 345 days", () => {
    // Issued on 31 December and looked at on 11 December a year later. Thirteen monthly fees used to be offered:
    // $396.50, or 5.4% of the money paid in, against a fee of 5% a year.
    const months = feeMonthsSince("2025-12-31", "2026-12-11");
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("2025-12");
    expect(months.at(-1)).toBe("2026-11");
    const total = months.reduce((sum, month) => sum + stableFeeForMonth(yearly, "2025-12-31", month), 0);
    expect(total).toBe(98 + 33_550); // one day of December, then eleven whole months
    expect(total).toBeLessThanOrEqual(yearly);
  });
});

describe("a stable's part of a horse still on sale", () => {
  it("is every share members need not buy for the listing to close", () => {
    expect(stableUnitsWhileOpen(1_000, 100)).toBe(900);
    expect(stableUnitsWhileOpen(100, 20)).toBe(80);
    // A listing closes only once at least one share is paid for.
    expect(stableUnitsWhileOpen(1_000, 0)).toBe(999);
  });
});

describe("money owned through a stable", () => {
  it("is worked out in whole numbers, half a cent rounding away from zero", () => {
    // $34,150 of purses, 90 of the stable's 1,000 shares, and the stable holds 445 of the horse's 500:
    // exactly $2,735.415. Multiplying by the fraction 0.0801 in floating point gives $2,735.41.
    expect(Math.round(3_415_000 * ((90 * 445) / 1_000 / 500))).toBe(273_541);
    expect(moneyThroughStable(3_415_000, 90, 1_000, 445, 500)).toBe(273_542);
    expect(moneyThroughStable(-3_415_000, 90, 1_000, 445, 500)).toBe(-273_542);
    expect(moneyThroughStable(100_000, 61, 1_000, 800, 1_000)).toBe(4_880);
    expect(moneyThroughStable(0, 61, 1_000, 800, 1_000)).toBe(0);
    expect(moneyThroughStable(100_000, 61, 1_000, 800, 0)).toBe(0);
  });
});
