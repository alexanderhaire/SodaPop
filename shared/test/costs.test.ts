import { describe, expect, it } from "vitest";
import { dollars } from "../src/money.ts";
import { annualCostEstimate, monthlyCostBreakdown, monthlyFromDayRate } from "../src/costs.ts";
import { costProfile } from "./fixtures.ts";

describe("monthlyFromDayRate", () => {
  it("averages a day rate over the year", () => {
    expect(monthlyFromDayRate(dollars(95))).toBe(288_958); // $95 × 365 ÷ 12 = $2,889.58
    expect(monthlyFromDayRate(dollars(120))).toBe(dollars(3_650));
  });
});

describe("monthlyCostBreakdown", () => {
  it("adds up a month in training", () => {
    const month = monthlyCostBreakdown(costProfile, "training");
    const get = (key: string) => month.lines.find((l) => l.key === key)?.amountCents;
    expect(get("training")).toBe(288_958);
    expect(get("insurance")).toBe(dollars(250)); // 5% of $60,000 ÷ 12
    expect(get("management")).toBeUndefined(); // zero lines are left out
    expect(month.totalCents).toBe(dollars(4_199.58));
    expect(month.lines.reduce((sum, l) => sum + l.amountCents, 0)).toBe(month.totalCents);
  });

  it("swaps the day rate for farm board on lay-up and drops vanning", () => {
    const month = monthlyCostBreakdown(costProfile, "layup");
    const keys = month.lines.map((l) => l.key);
    expect(keys).toContain("layup");
    expect(keys).not.toContain("training");
    expect(keys).not.toContain("transport");
    expect(month.totalCents).toBe(dollars(2_376.67));
  });

  it("rejects negative or absurd inputs", () => {
    expect(() => monthlyCostBreakdown({ ...costProfile, vetMonthlyCents: -1 })).toThrow(RangeError);
    expect(() => monthlyCostBreakdown({ ...costProfile, insuranceRateBps: 5_000 })).toThrow(RangeError);
    expect(() => monthlyCostBreakdown({ ...costProfile, expectedLayupMonthsPerYear: 13 })).toThrow(RangeError);
  });
});

describe("annualCostEstimate", () => {
  it("mixes training and lay-up months", () => {
    const year = annualCostEstimate(costProfile);
    expect(year.trainingMonths).toBe(10);
    expect(year.layupMonths).toBe(2);
    expect(year.totalCents).toBe(dollars(46_749.14)); // 10 × $4,199.58 + 2 × $2,376.67
    expect(year.averageMonthCents).toBe(Math.round(dollars(46_749.14) / 12));
  });
});
