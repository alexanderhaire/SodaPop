import { describe, expect, it } from "vitest";
import { dollars } from "../src/money.ts";
import { raceTermsSchema } from "../src/schemas.ts";
import {
  purseDollarBreakdown,
  purseTakeBps,
  settleRace,
  settlementDollarBreakdown,
  validateRaceTerms,
  type RaceTerms,
} from "../src/settlement.ts";
import { standardSchedule, terms } from "./fixtures.ts";

const settle = (finishPosition: number | null, purse = 100_000, extra: Partial<Parameters<typeof settleRace>[0]> = {}) =>
  settleRace({
    purseCents: dollars(purse),
    schedule: standardSchedule,
    finishPosition,
    fieldSize: 8,
    terms,
    ...extra,
  });

const line = (result: ReturnType<typeof settleRace>, key: string) =>
  result.deductions.find((d) => d.key === key)?.amountCents ?? 0;

describe("settleRace", () => {
  it("runs the full waterfall on a win", () => {
    const result = settle(1);
    expect(result.grossPurseCents).toBe(dollars(60_000));
    expect(line(result, "jockey")).toBe(-dollars(6_000)); // 10%
    expect(line(result, "trainer")).toBe(-dollars(6_000)); // 10%
    expect(line(result, "barn_staff")).toBe(-dollars(600)); // 1%
    expect(line(result, "bookkeeper:dues")).toBe(-dollars(600)); // 1%
    expect(line(result, "bookkeeper:aftercare")).toBe(-dollars(300)); // 0.5%
    expect(line(result, "start:pony")).toBe(-dollars(30));
    expect(line(result, "start:vet")).toBe(-dollars(35));
    // race costs $13,565 → manager takes 10% of the $46,435 left
    expect(line(result, "management")).toBe(-dollars(4_643.5));
    expect(result.totalDeductionsCents).toBe(dollars(18_208.5));
    expect(result.netToOperatingCents).toBe(dollars(41_791.5));
    expect(result.takeRateBps).toBe(3_035);
  });

  it("pays the jockey 5% for third and skips the win-only barn bonus", () => {
    const result = settle(3);
    expect(result.grossPurseCents).toBe(dollars(10_000));
    expect(line(result, "jockey")).toBe(-dollars(500));
    expect(line(result, "trainer")).toBe(-dollars(1_000));
    expect(line(result, "barn_staff")).toBe(0);
    expect(result.netToOperatingCents).toBe(dollars(7_456.5));
  });

  it("charges the flat mount fee when unplaced", () => {
    const result = settle(6); // also-ran share: $666.66
    expect(result.grossPurseCents).toBe(66_666);
    expect(line(result, "jockey")).toBe(-dollars(125));
    expect(line(result, "trainer")).toBe(-6_667);
    expect(line(result, "bookkeeper:dues")).toBe(-667);
    expect(line(result, "bookkeeper:aftercare")).toBe(-333);
    expect(line(result, "management")).toBe(-4_000); // 10% of $399.99
    expect(result.netToOperatingCents).toBe(35_999);
  });

  it("uses the mount fee when it beats the percentage", () => {
    const result = settle(3, 8_000); // third money $800 → 5% is $40, below the $125 mount fee
    expect(line(result, "jockey")).toBe(-dollars(125));
    expect(result.deductions.find((d) => d.key === "jockey")?.detail).toMatch(/mount fee/i);
  });

  it("loses money when the horse does not finish", () => {
    const result = settle(null);
    expect(result.grossPurseCents).toBe(0);
    expect(line(result, "trainer")).toBe(0);
    expect(result.netToOperatingCents).toBe(-dollars(190)); // mount fee + pony + vet
    expect(result.takeRateBps).toBeNull();
  });

  it("uses the actual purse credited when supplied", () => {
    const result = settle(1, 100_000, { grossPurseOverrideCents: dollars(61_500) });
    expect(result.grossPurseCents).toBe(dollars(61_500));
    expect(line(result, "jockey")).toBe(-dollars(6_150));
  });

  it("charges the manager on gross purse when the terms say so", () => {
    const grossBasis: RaceTerms = { ...terms, managementFeeBasis: "gross_purse" };
    const result = settleRace({
      purseCents: dollars(100_000),
      schedule: standardSchedule,
      finishPosition: 1,
      fieldSize: 8,
      terms: grossBasis,
    });
    expect(line(result, "management")).toBe(-dollars(6_000));
  });

  it("stops the trainer percentage past the agreed position", () => {
    const topThree: RaceTerms = { ...terms, trainerThroughPosition: 3 };
    const fourth = settleRace({
      purseCents: dollars(100_000),
      schedule: standardSchedule,
      finishPosition: 4,
      fieldSize: 8,
      terms: topThree,
    });
    expect(line(fourth, "trainer")).toBe(0);
  });

  it("keeps deductions and net consistent with gross", () => {
    for (const position of [1, 2, 3, 4, 5, 6, 7, 8, null]) {
      const result = settle(position, 43_000);
      const fromLines = result.deductions.reduce((sum, d) => sum - d.amountCents, 0);
      expect(fromLines).toBe(result.totalDeductionsCents);
      expect(result.grossPurseCents - result.totalDeductionsCents).toBe(result.netToOperatingCents);
      expect(result.deductions.every((d) => d.amountCents < 0)).toBe(true);
    }
  });

  it("rejects nonsense terms", () => {
    expect(() =>
      settleRace({
        purseCents: 100,
        schedule: standardSchedule,
        finishPosition: 1,
        fieldSize: 8,
        terms: { ...terms, trainerBps: 10_001 },
      }),
    ).toThrow(RangeError);
  });
});

describe("percentages taken from the purse", () => {
  const greedy: RaceTerms = {
    ...terms,
    jockeyBpsByPosition: [3_000, 1_000, 500],
    trainerBps: 3_000,
    barnStaffBps: 1_000,
    bookkeeperDeductions: [
      { key: "a", label: "Fund A", bps: 1_000 },
      { key: "b", label: "Fund B", bps: 1_000 },
      { key: "c", label: "Fund C", bps: 1_000 },
      { key: "d", label: "Fund D", bps: 1_000 },
    ],
    managementFeeBps: 1_000,
    managementFeeBasis: "net_of_race_costs",
  };

  it("adds up the most a start can lose to them", () => {
    expect(purseTakeBps(terms)).toBe(1_000 + 1_000 + 100 + 150);
    expect(purseTakeBps(greedy)).toBe(11_000);
    expect(purseTakeBps({ ...terms, managementFeeBasis: "gross_purse", managementFeeBps: 500 })).toBe(2_750);
  });

  it("refuses terms that take more than all of the purse", () => {
    expect(() => validateRaceTerms(greedy)).toThrow(/more than 100%/);
    const parsed = raceTermsSchema.safeParse(greedy);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual(["bookkeeperDeductions"]);
    // Exactly all of it is allowed, if unwise.
    const all = { ...greedy, bookkeeperDeductions: greedy.bookkeeperDeductions.slice(0, 3) };
    expect(purseTakeBps(all)).toBe(10_000);
    expect(() => validateRaceTerms(all)).not.toThrow();
    expect(purseDollarBreakdown(all, 1).every((slice) => slice.bps >= 0)).toBe(true);
  });
});

describe("purseDollarBreakdown", () => {
  it("accounts for every basis point of a win", () => {
    const slices = purseDollarBreakdown(terms, 1);
    expect(slices.reduce((sum, s) => sum + s.bps, 0)).toBe(10_000);
    const get = (key: string) => slices.find((s) => s.key === key)?.bps;
    expect(get("jockey")).toBe(1_000);
    expect(get("trainer")).toBe(1_000);
    expect(get("barn_staff")).toBe(100);
    expect(get("track_funds")).toBe(150);
    expect(get("manager")).toBe(775); // 10% of the 77.5% left after race costs
    expect(get("owners")).toBe(6_975);
  });

  it("shows the jockey taking nothing by percentage when unplaced", () => {
    const slices = purseDollarBreakdown(terms, 6);
    expect(slices.find((s) => s.key === "jockey")?.bps).toBe(0);
  });
});

describe("settlementDollarBreakdown", () => {
  it("splits one race's purse money as its settlement does, the flat charges included", () => {
    // $60,000 for the win: $65 of per-start charges, and the manager's $4,643.50 after race costs.
    expect(settlementDollarBreakdown(settle(1))).toEqual([
      { key: "owners", label: "Owners", bps: 6_965 }, // the 69.65% the settlement leaves the owners
      { key: "jockey", label: "Jockey", bps: 1_000 },
      { key: "trainer", label: "Trainer", bps: 1_000 },
      { key: "barn_staff", label: "Barn staff", bps: 100 },
      { key: "track_funds", label: "Track funds & race-day charges", bps: 161 }, // $900 of funds and $65 of charges
      { key: "manager", label: "Manager", bps: 774 }, // $4,643.50 of $60,000 is 7.739%
    ]);
  });

  it("shows the jockey's mount fee when the horse is unplaced", () => {
    // $666.66 for sixth: the $125 mount fee, $66.67 to the trainer, $10 of dues, $65 of charges and $40 to the manager.
    expect(settlementDollarBreakdown(settle(6))).toEqual([
      { key: "owners", label: "Owners", bps: 5_400 },
      { key: "jockey", label: "Jockey", bps: 1_875 },
      { key: "trainer", label: "Trainer", bps: 1_000 },
      { key: "barn_staff", label: "Barn staff", bps: 0 },
      { key: "track_funds", label: "Track funds & race-day charges", bps: 1_125 },
      { key: "manager", label: "Manager", bps: 600 },
    ]);
  });

  it("names the track's part by what is in it", () => {
    const label = (extra: Partial<RaceTerms>) =>
      settlementDollarBreakdown(settle(1, 100_000, { terms: { ...terms, ...extra } }))!.find((slice) => slice.key === "track_funds")!.label;
    expect(label({ perStartFees: [] })).toBe("Track & horsemen funds");
    expect(label({ bookkeeperDeductions: [] })).toBe("Race-day charges");
  });

  it("has nothing to split when the race earned nothing", () => {
    expect(settlementDollarBreakdown(settle(null))).toBeNull();
  });
});
