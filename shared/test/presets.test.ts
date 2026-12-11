import { describe, expect, it } from "vitest";
import { annualCostEstimate, validateCostProfile } from "../src/costs.ts";
import { dollars } from "../src/money.ts";
import {
  BENCHMARKS,
  COST_TIER_PRESETS,
  DEFAULT_RACING_ASSUMPTIONS,
  JURISDICTION_PRESETS,
  PURSE_PRESETS,
  costProfileFromTier,
  needsRacingLicence,
  presetForJurisdiction,
  purseScheduleFromPreset,
  raceTermsFromPreset,
  unitsBelowThreshold,
  type PursePresetId,
} from "../src/presets.ts";
import { breakEven, projectYear, runningCostBasis, validateRacingAssumptions } from "../src/projection.ts";
import { pursePaidBps, purseRuleProblem, purseTable, validatePurseSchedule } from "../src/purse.ts";
import { costProfileSchema, purseScheduleSchema, raceTermsSchema, racingAssumptionsSchema } from "../src/schemas.ts";
import { settleRace, validateRaceTerms } from "../src/settlement.ts";

describe("purse presets", () => {
  for (const id of Object.keys(PURSE_PRESETS) as PursePresetId[]) {
    it(`${id} is a valid schedule that never pays more than it should`, () => {
      const schedule = purseScheduleFromPreset(id);
      validatePurseSchedule(schedule);
      expect(purseScheduleSchema.safeParse(schedule).success).toBe(true);
      for (const fieldSize of [5, 8, 12]) {
        const paid = purseTable(dollars(100_000), schedule, fieldSize).reduce((sum, row) => sum + row.amountCents, 0);
        // California adds $500 per also-ran on top of the purse; Churchill's 1.5% each reaches 104.5% with twelve starters.
        const ceiling = id === "california" ? dollars(100_000) + (fieldSize - 5) * dollars(500) : dollars(104_500);
        expect(paid).toBeLessThanOrEqual(ceiling);
        expect(paid).toBeGreaterThan(dollars(90_000));
      }
    });
  }

  it("all stay within what a purse split may pay, up to a field of twenty", () => {
    const most = (Object.keys(PURSE_PRESETS) as PursePresetId[]).map((id) => {
      const schedule = purseScheduleFromPreset(id);
      expect(purseRuleProblem(schedule), id).toBeNull();
      return Math.max(...Array.from({ length: 19 }, (_, index) => pursePaidBps(schedule, index + 2)));
    });
    // Churchill's 1.5% to each also-ran is the most any of them pays: 116.5% with twenty starters.
    expect(Math.max(...most)).toBe(11_650);
    // A split that pays far more than the purse is refused where a listing is checked.
    const generous = { ...purseScheduleFromPreset("standard"), alsoRan: { kind: "bps_each" as const, bps: 2_000 } };
    const checked = purseScheduleSchema.safeParse(generous);
    expect(checked.success).toBe(false);
    expect(checked.error?.issues[0]).toMatchObject({
      path: ["placeBps"],
      message: "With 7 starters this pays out 138% of the purse. The most a purse split can pay is 125%",
    });
  });

  it("matches published examples", () => {
    // Saratoga 2026: a dead heat for first in a $120,000 race paid each horse $45,000.
    const nyra = purseScheduleFromPreset("nyra");
    const table = purseTable(dollars(120_000), nyra, 8);
    expect(((table[0]!.amountCents + table[1]!.amountCents) / 2)).toBe(dollars(45_000));
    // Kentucky Derby proportions: 62% of what is left after also-rans are paid.
    const stakes = purseScheduleFromPreset("stakes");
    expect(purseTable(dollars(200_000), stakes, 5)[0]!.amountCents).toBe(dollars(124_000));
  });
});

describe("jurisdiction presets", () => {
  it("have unique ids and valid terms", () => {
    const ids = JURISDICTION_PRESETS.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const preset of JURISDICTION_PRESETS) {
      const terms = raceTermsFromPreset(preset);
      validateRaceTerms(terms);
      expect(raceTermsSchema.safeParse(terms).success).toBe(true);
      expect(PURSE_PRESETS[preset.pursePreset]).toBeDefined();
      expect(preset.sources.length).toBeGreaterThan(0);
      for (const source of preset.sources) expect(source.url).toMatch(/^https:\/\//);
    }
  });

  it("settles a Kentucky win the way the rules describe", () => {
    const kentucky = JURISDICTION_PRESETS.find((preset) => preset.id === "us-ky")!;
    const settlement = settleRace({
      purseCents: dollars(80_000),
      schedule: purseScheduleFromPreset(kentucky.pursePreset),
      finishPosition: 1,
      fieldSize: 8,
      terms: raceTermsFromPreset(kentucky),
    });
    // Winner's share 56% = $44,800. Jockey 10% $4,480; trainer 10% $4,480; barn 1% $448; $50 + $5 per start.
    expect(settlement.grossPurseCents).toBe(dollars(44_800));
    expect(settlement.totalDeductionsCents).toBe(dollars(4_480 + 4_480 + 448 + 55));
    expect(settlement.netToOperatingCents).toBe(dollars(44_800 - 9_463));
  });

  it("pays an unplaced run nothing but still costs the mount fee", () => {
    const newYork = JURISDICTION_PRESETS.find((preset) => preset.id === "us-ny")!;
    const settlement = settleRace({
      purseCents: dollars(80_000),
      schedule: { ...purseScheduleFromPreset(newYork.pursePreset), alsoRan: { kind: "none" } },
      finishPosition: 7,
      fieldSize: 8,
      terms: raceTermsFromPreset(newYork),
    });
    expect(settlement.grossPurseCents).toBe(0);
    expect(settlement.netToOperatingCents).toBe(-dollars(135 + 50 + 10));
  });

  it("suggests a cap just below the licensing threshold", () => {
    expect(unitsBelowThreshold(1_000, 500)).toBe(49);
    expect(unitsBelowThreshold(1_000, 300)).toBe(29);
    expect(unitsBelowThreshold(200, 500)).toBe(9);
    expect(unitsBelowThreshold(100, null)).toBeNull();
  });
});

describe("cost tiers and defaults", () => {
  it("produce valid profiles", () => {
    for (const tier of COST_TIER_PRESETS) {
      const profile = costProfileFromTier(tier.id, {
        insuredValueCents: dollars(30_000),
        managementMonthlyCents: 0,
        platformMonthlyCents: dollars(75),
      });
      validateCostProfile(profile);
      expect(costProfileSchema.safeParse(profile).success).toBe(true);
    }
  });

  it("put a mid-level horse at about $50,000 a year, in line with published estimates", () => {
    const profile = costProfileFromTier("mid", {
      insuredValueCents: dollars(30_000),
      managementMonthlyCents: 0,
      platformMonthlyCents: 0,
    });
    const upkeep = annualCostEstimate({ ...profile, expectedLayupMonthsPerYear: 0 }).totalCents;
    const other = JURISDICTION_PRESETS.find((preset) => preset.id === "us-other")!;
    const basis = runningCostBasis({
      costProfile: { ...profile, expectedLayupMonthsPerYear: 0 },
      terms: raceTermsFromPreset(other),
      startsPerYear: 6,
    });
    expect(upkeep).toBeGreaterThan(dollars(47_000));
    expect(basis.totalMonthlyCents * 12).toBeGreaterThan(dollars(48_000));
    expect(basis.totalMonthlyCents * 12).toBeLessThan(dollars(53_000));
  });

  it("show that an average horse on average terms loses money", () => {
    validateRacingAssumptions(DEFAULT_RACING_ASSUMPTIONS);
    expect(racingAssumptionsSchema.safeParse(DEFAULT_RACING_ASSUMPTIONS).success).toBe(true);
    const other = JURISDICTION_PRESETS.find((preset) => preset.id === "us-other")!;
    const input = {
      assumptions: DEFAULT_RACING_ASSUMPTIONS,
      schedule: purseScheduleFromPreset(other.pursePreset),
      terms: raceTermsFromPreset(other),
      costProfile: costProfileFromTier("mid", {
        insuredValueCents: dollars(30_000),
        managementMonthlyCents: 0,
        platformMonthlyCents: dollars(75),
      }),
    };
    const year = projectYear(input);
    // Six starts in $40,000 races at chance finish rates: about $29,700 gross, close to the national average per starter.
    expect(year.expectedGrossPurseCents).toBeGreaterThan(dollars(26_000));
    expect(year.expectedGrossPurseCents).toBeLessThan(dollars(34_000));
    expect(year.expectedNetCents).toBeLessThan(-dollars(15_000));
    const needed = breakEven(input);
    expect(needed).not.toBeNull();
    expect(needed!.grossPurseCents).toBeGreaterThan(year.expectedGrossPurseCents);
  });

  it("finds a preset by its id or by the name a listing stores", () => {
    expect(presetForJurisdiction("us-ny")?.label).toBe("New York");
    expect(presetForJurisdiction("New York")?.id).toBe("us-ny");
    expect(presetForJurisdiction("Mars")).toBeUndefined();
  });

  it("knows New York's line spares owners only on horses with more than 35 of them", () => {
    const newYork = presetForJurisdiction("us-ny")!;
    expect(newYork.licensingOwnersOver).toBe(35);
    const owner = (units: number, owners: number) =>
      needsRacingLicence({
        units,
        unitsTotal: 1_000,
        thresholdBps: newYork.licensingThresholdBps,
        owners,
        ownersOver: newYork.licensingOwnersOver,
      });
    expect(owner(10, 35)).toBe(true); // 1% of a horse with 35 owners
    expect(owner(10, 36)).toBe(false); // 1% of a horse with 36
    expect(owner(29, 36)).toBe(false);
    expect(owner(30, 36)).toBe(true); // 3% or more always
    expect(owner(0, 10)).toBe(false);
    // Elsewhere the line is the line, however few the owners.
    const kentucky = presetForJurisdiction("us-ky")!;
    expect(kentucky.licensingOwnersOver).toBeNull();
    expect(
      needsRacingLicence({ units: 10, unitsTotal: 1_000, thresholdBps: kentucky.licensingThresholdBps, owners: 3, ownersOver: null }),
    ).toBe(kentucky.licensingThresholdBps !== null && 10 * 10_000 >= kentucky.licensingThresholdBps * 1_000);
    expect(needsRacingLicence({ units: 500, unitsTotal: 1_000, thresholdBps: null, owners: 3, ownersOver: 35 })).toBe(false);
  });

  it("cite a source for every benchmark", () => {
    for (const benchmark of BENCHMARKS) {
      expect(benchmark.source.url).toMatch(/^https:\/\//);
      expect(benchmark.figure.length).toBeGreaterThan(0);
    }
  });
});
