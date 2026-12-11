/**
 * A horse's recent monthly spending: the average of its last full calendar
 * months of upkeep and administration, on SodaPop's own calendar.
 */

import { describe, expect, it } from "vitest";
import { recentMonthlyBurn } from "../src/offerings/read.ts";

const bill = (entryDate: string, dollars: number) => ({ entryDate, category: "training" as const, amountCents: -dollars * 100 });

const entries = [
  bill("2026-08-20", 3_000),
  bill("2026-09-20", 3_300),
  bill("2026-10-20", 3_600),
  bill("2026-11-20", 9_000),
  { entryDate: "2026-10-25", category: "purse" as const, amountCents: 500_000 },
];

describe("a horse's recent monthly spending", () => {
  it("averages the last three full months", () => {
    expect(recentMonthlyBurn(entries, "2026-07-15", "2026-11-12")).toBe(330_000);
  });

  it("does not count the month still running, even on its last evening", () => {
    // At 9pm in New York on 30 November it is already December in UTC. November is not over on SodaPop's calendar.
    expect(recentMonthlyBurn(entries, "2026-07-15", "2026-11-30")).toBe(330_000);
    expect(recentMonthlyBurn(entries, "2026-07-15", "2026-12-01")).toBe(530_000);
  });

  it("counts only months that began after the books opened", () => {
    expect(recentMonthlyBurn(entries, "2026-09-15", "2026-11-12")).toBe(360_000);
    expect(recentMonthlyBurn(entries, "2026-10-01", "2026-11-12")).toBe(360_000);
    expect(recentMonthlyBurn(entries, "2026-10-02", "2026-11-12")).toBeNull();
    expect(recentMonthlyBurn(entries, null, "2026-11-12")).toBeNull();
  });

  it("works across a new year", () => {
    expect(recentMonthlyBurn([bill("2026-12-10", 3_000), bill("2027-01-10", 9_000)], "2026-11-20", "2027-01-05")).toBe(300_000);
  });
});
