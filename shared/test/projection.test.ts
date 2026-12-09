import { describe, expect, it } from "vitest";
import { dollars } from "../src/money.ts";
import { annualCostEstimate } from "../src/costs.ts";
import { breakEven, projectYear, type RacingAssumptions } from "../src/projection.ts";
import { settleRace } from "../src/settlement.ts";
import { costProfile, standardSchedule, terms } from "./fixtures.ts";

const assumptions: RacingAssumptions = {
  startsPerYear: 7,
  averagePurseCents: dollars(50_000),
  fieldSize: 8,
  finishRatesBps: [1_500, 1_500, 1_500],
};

const input = { assumptions, schedule: standardSchedule, terms, costProfile };

describe("projectYear", () => {
  it("weights each finish by its probability", () => {
    const projection = projectYear(input);
    expect(projection.outcomes).toHaveLength(8);
    expect(projection.outcomes.reduce((sum, o) => sum + o.probabilityBps, 0)).toBeCloseTo(10_000);
    // the 55% not assigned to the top three is spread over the other five positions
    expect(projection.outcomes[3]?.probabilityBps).toBeCloseTo(1_100);

    const perStart = (position: number) =>
      settleRace({
        purseCents: assumptions.averagePurseCents,
        schedule: standardSchedule,
        finishPosition: position,
        fieldSize: 8,
        terms,
      });
    let gross = 0;
    let net = 0;
    for (let position = 1; position <= 8; position += 1) {
      const p = position <= 3 ? 0.15 : 0.11;
      gross += perStart(position).grossPurseCents * p;
      net += perStart(position).netToOperatingCents * p;
    }
    expect(projection.expectedGrossPurseCents).toBe(Math.round(gross * 7));
    expect(projection.expectedNetPurseCents).toBe(Math.round(net * 7));
    expect(projection.upkeepCents).toBe(annualCostEstimate(costProfile).totalCents);
    expect(projection.expectedNetCents).toBe(projection.expectedNetPurseCents - projection.upkeepCents);
    expect(projection.expectedRaceDeductionsCents).toBe(
      projection.expectedGrossPurseCents - projection.expectedNetPurseCents,
    );
  });

  it("costs the full upkeep when the horse never runs", () => {
    const idle = projectYear({ ...input, assumptions: { ...assumptions, startsPerYear: 0 } });
    expect(idle.expectedGrossPurseCents).toBe(0);
    expect(idle.expectedNetCents).toBe(-annualCostEstimate(costProfile).totalCents);
  });

  it("rejects impossible assumptions", () => {
    expect(() => projectYear({ ...input, assumptions: { ...assumptions, finishRatesBps: [6_000, 5_000] } })).toThrow(
      RangeError,
    );
    expect(() => projectYear({ ...input, assumptions: { ...assumptions, fieldSize: 1 } })).toThrow(RangeError);
  });
});

describe("breakEven", () => {
  it("finds the purse level where net purse money equals upkeep", () => {
    const result = breakEven(input);
    expect(result).not.toBeNull();
    const atBreakEven = projectYear({
      ...input,
      assumptions: { ...assumptions, averagePurseCents: result!.averagePurseCents },
    });
    expect(atBreakEven.expectedNetCents).toBeGreaterThanOrEqual(0);
    expect(atBreakEven.expectedNetCents).toBeLessThan(dollars(25));
    // one dollar less of average purse and the year is under water
    const justBelow = projectYear({
      ...input,
      assumptions: { ...assumptions, averagePurseCents: result!.averagePurseCents - 100 },
    });
    expect(justBelow.expectedNetCents).toBeLessThan(0);
    // earnings have to exceed upkeep because the jockey, trainer and others are paid first
    expect(result!.grossPurseCents).toBeGreaterThan(atBreakEven.upkeepCents);
    expect(result!.grossPerStartCents).toBe(Math.round(result!.grossPurseCents / 7));
  });

  it("returns null when the horse does not run", () => {
    expect(breakEven({ ...input, assumptions: { ...assumptions, startsPerYear: 0 } })).toBeNull();
  });

  it("needs more earnings when costs rise", () => {
    const cheap = breakEven(input)!;
    const pricey = breakEven({ ...input, costProfile: { ...costProfile, trainingDayRateCents: dollars(140) } })!;
    expect(pricey.grossPurseCents).toBeGreaterThan(cheap.grossPurseCents);
  });
});

import { runningCostBasis } from "../src/projection.ts";

describe("runningCostBasis", () => {
  it("adds unavoidable race-day costs to average upkeep", () => {
    const basis = runningCostBasis({ costProfile, terms, startsPerYear: 6 });
    expect(basis.upkeepMonthlyCents).toBe(annualCostEstimate(costProfile).averageMonthCents);
    // each start costs a $125 mount fee + $30 pony + $35 vet = $190 → 6 starts = $1,140 a year = $95 a month
    expect(basis.raceDayMonthlyCents).toBe(dollars(95));
    expect(basis.totalMonthlyCents).toBe(basis.upkeepMonthlyCents + dollars(95));
  });
});
