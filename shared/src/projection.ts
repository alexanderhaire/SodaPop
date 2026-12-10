/**
 * Illustrative year-ahead economics.
 *
 * These functions answer two questions an honest listing has to answer:
 * "what does a year like this look like in dollars?" and "how much purse
 * money does this horse need to earn just to pay its own bills?".
 *
 * They are arithmetic on the assumptions supplied, not forecasts. Racing
 * results are highly uncertain and most horses earn less than they cost.
 */

import { type Bps, type Cents, BPS_DENOMINATOR } from "./money.ts";
import { annualCostEstimate, type CostProfile } from "./costs.ts";
import type { PurseSchedule } from "./purse.ts";
import { settleRace, type RaceTerms } from "./settlement.ts";

export interface RacingAssumptions {
  startsPerYear: number;
  /** Typical purse of the races this horse is expected to contest. */
  averagePurseCents: Cents;
  /** Typical number of starters. */
  fieldSize: number;
  /** Chance of finishing 1st, 2nd, 3rd … per start, in basis points. Remaining probability is spread over the rest of the field. */
  finishRatesBps: readonly Bps[];
}

export interface FinishOutcome {
  position: number;
  probabilityBps: number;
  grossPurseCents: Cents;
  netToOperatingCents: Cents;
}

export interface YearProjection {
  starts: number;
  /** Per-start outcomes for each finishing position. */
  outcomes: FinishOutcome[];
  expectedGrossPurseCents: Cents;
  expectedRaceDeductionsCents: Cents;
  expectedNetPurseCents: Cents;
  upkeepCents: Cents;
  /** Expected net purse minus upkeep. Usually negative. */
  expectedNetCents: Cents;
}

export function validateRacingAssumptions(assumptions: RacingAssumptions): void {
  if (!Number.isFinite(assumptions.startsPerYear) || assumptions.startsPerYear < 0 || assumptions.startsPerYear > 40) {
    throw new RangeError("starts per year must be between 0 and 40");
  }
  if (!Number.isSafeInteger(assumptions.averagePurseCents) || assumptions.averagePurseCents < 0) {
    throw new RangeError("average purse must be a non-negative whole number of cents");
  }
  if (!Number.isInteger(assumptions.fieldSize) || assumptions.fieldSize < 2 || assumptions.fieldSize > 24) {
    throw new RangeError("field size must be between 2 and 24");
  }
  let total = 0;
  for (const rate of assumptions.finishRatesBps) {
    if (!Number.isFinite(rate) || rate < 0) throw new RangeError("finish rates must not be negative");
    total += rate;
  }
  if (total > BPS_DENOMINATOR) throw new RangeError("finish rates add up to more than 100%");
  if (assumptions.finishRatesBps.length > assumptions.fieldSize) {
    throw new RangeError("more finish rates than starters");
  }
  // With a rate for every place there is nowhere for the rest of the chance to go.
  if (assumptions.finishRatesBps.length === assumptions.fieldSize && total !== BPS_DENOMINATOR) {
    throw new RangeError("with a rate for every starter, the finish rates must add up to 100%");
  }
}

function finishProbabilities(assumptions: RacingAssumptions): number[] {
  const listed = assumptions.finishRatesBps;
  const listedTotal = listed.reduce((sum, bps) => sum + bps, 0);
  const rest = assumptions.fieldSize - listed.length;
  const each = rest > 0 ? (BPS_DENOMINATOR - listedTotal) / rest : 0;
  const probabilities: number[] = [];
  for (let position = 1; position <= assumptions.fieldSize; position += 1) {
    probabilities.push(listed[position - 1] ?? each);
  }
  return probabilities;
}

export interface ProjectYearInput {
  assumptions: RacingAssumptions;
  schedule: PurseSchedule;
  terms: RaceTerms;
  costProfile: CostProfile;
}

export function projectYear(input: ProjectYearInput): YearProjection {
  const { assumptions, schedule, terms, costProfile } = input;
  validateRacingAssumptions(assumptions);
  const probabilities = finishProbabilities(assumptions);

  const outcomes: FinishOutcome[] = [];
  let grossPerStart = 0;
  let netPerStart = 0;
  probabilities.forEach((probabilityBps, index) => {
    const settlement = settleRace({
      purseCents: assumptions.averagePurseCents,
      schedule,
      finishPosition: index + 1,
      fieldSize: assumptions.fieldSize,
      terms,
    });
    outcomes.push({
      position: index + 1,
      probabilityBps,
      grossPurseCents: settlement.grossPurseCents,
      netToOperatingCents: settlement.netToOperatingCents,
    });
    grossPerStart += (settlement.grossPurseCents * probabilityBps) / BPS_DENOMINATOR;
    netPerStart += (settlement.netToOperatingCents * probabilityBps) / BPS_DENOMINATOR;
  });

  const expectedGrossPurseCents = Math.round(grossPerStart * assumptions.startsPerYear);
  const expectedNetPurseCents = Math.round(netPerStart * assumptions.startsPerYear);
  const upkeepCents = annualCostEstimate(costProfile).totalCents;
  return {
    starts: assumptions.startsPerYear,
    outcomes,
    expectedGrossPurseCents,
    expectedRaceDeductionsCents: expectedGrossPurseCents - expectedNetPurseCents,
    expectedNetPurseCents,
    upkeepCents,
    expectedNetCents: expectedNetPurseCents - upkeepCents,
  };
}

export interface BreakEven {
  /** Gross purse earnings in a year at which net purse money equals upkeep. */
  grossPurseCents: Cents;
  /** The average purse level, at the assumed finish rates, that produces those earnings. */
  averagePurseCents: Cents;
  /** Gross earnings needed per start. */
  grossPerStartCents: Cents;
}

/**
 * How much the horse has to earn in a year to cover its own costs, holding the
 * assumed number of starts and finish rates fixed and scaling the purse level.
 * Returns null when no purse level gets there (for example, zero starts).
 */
export function breakEven(input: ProjectYearInput): BreakEven | null {
  const { assumptions } = input;
  validateRacingAssumptions(assumptions);
  if (assumptions.startsPerYear <= 0) return null;

  const netAt = (averagePurseCents: Cents) =>
    projectYear({ ...input, assumptions: { ...assumptions, averagePurseCents } }).expectedNetCents;

  const ceiling = 100_000_000_00; // a $100M average purse: far beyond any real race
  if (netAt(ceiling) < 0) return null;
  if (netAt(0) >= 0) {
    return { grossPurseCents: 0, averagePurseCents: 0, grossPerStartCents: 0 };
  }

  let low = 0;
  let high = ceiling;
  while (high - low > 100) {
    const mid = Math.floor((low + high) / 2 / 100) * 100;
    if (mid === low) break;
    if (netAt(mid) >= 0) high = mid;
    else low = mid;
  }
  const projection = projectYear({ ...input, assumptions: { ...assumptions, averagePurseCents: high } });
  return {
    grossPurseCents: projection.expectedGrossPurseCents,
    averagePurseCents: high,
    grossPerStartCents: Math.round(projection.expectedGrossPurseCents / assumptions.startsPerYear),
  };
}

export interface RunningCostBasis {
  /** Average month of upkeep across the year (training and lay-up months mixed). */
  upkeepMonthlyCents: Cents;
  /** Mount fees and per-start costs for the expected number of starts, spread over twelve months. */
  raceDayMonthlyCents: Cents;
  totalMonthlyCents: Cents;
}

/**
 * What the horse costs per month if it earns nothing at all: upkeep plus the
 * unavoidable cost of running (a mount fee and race-day charges every start).
 * This is the figure an operating reserve should be sized on.
 */
export function runningCostBasis(input: {
  costProfile: CostProfile;
  terms: RaceTerms;
  startsPerYear: number;
}): RunningCostBasis {
  const upkeepMonthlyCents = annualCostEstimate(input.costProfile).averageMonthCents;
  const perStart =
    input.terms.jockeyMountFeeCents + input.terms.perStartFees.reduce((sum, fee) => sum + fee.cents, 0);
  const raceDayMonthlyCents = Math.round((perStart * Math.max(input.startsPerYear, 0)) / 12);
  return {
    upkeepMonthlyCents,
    raceDayMonthlyCents,
    totalMonthlyCents: upkeepMonthlyCents + raceDayMonthlyCents,
  };
}
