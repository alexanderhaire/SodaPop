import { describe, expect, it } from "vitest";
import { dollars } from "../src/money.ts";
import { ordinal, purseShareForFinish, purseTable, type PurseSchedule } from "../src/purse.ts";

const standard: PurseSchedule = {
  id: "test-standard",
  label: "60/20/10/5/3, remainder split",
  placeBps: [6_000, 2_000, 1_000, 500, 300],
  alsoRan: { kind: "split_remainder" },
};

const share = (finishPosition: number | null, fieldSize = 8, extra: Partial<Parameters<typeof purseShareForFinish>[0]> = {}) =>
  purseShareForFinish({ purseCents: dollars(100_000), schedule: standard, finishPosition, fieldSize, ...extra });

describe("purseShareForFinish", () => {
  it("pays the listed places", () => {
    expect(share(1)).toBe(dollars(60_000));
    expect(share(2)).toBe(dollars(20_000));
    expect(share(3)).toBe(dollars(10_000));
    expect(share(4)).toBe(dollars(5_000));
    expect(share(5)).toBe(dollars(3_000));
  });

  it("splits the remainder among the also-rans", () => {
    // 2% of $100,000 = $2,000 across 6th, 7th and 8th
    expect(share(6)).toBe(66_666);
    expect(share(8)).toBe(66_666);
  });

  it("pays nothing to a horse that did not finish", () => {
    expect(share(null)).toBe(0);
  });

  it("pools and splits money in a dead heat", () => {
    expect(share(1, 8, { deadHeatCount: 2 })).toBe(dollars(40_000)); // (60k + 20k) / 2
    expect(share(2, 8, { deadHeatCount: 3 })).toBe(1_166_666); // (20k + 10k + 5k) / 3
  });

  it("supports flat and percentage also-ran rules", () => {
    const flat: PurseSchedule = { ...standard, alsoRan: { kind: "flat_each", cents: dollars(500) } };
    const pct: PurseSchedule = { ...standard, alsoRan: { kind: "bps_each", bps: 100 } };
    const none: PurseSchedule = { ...standard, alsoRan: { kind: "none" } };
    const at = (schedule: PurseSchedule) =>
      purseShareForFinish({ purseCents: dollars(100_000), schedule, finishPosition: 7, fieldSize: 10 });
    expect(at(flat)).toBe(dollars(500));
    expect(at(pct)).toBe(dollars(1_000));
    expect(at(none)).toBe(0);
  });

  it("takes also-ran payments off the top when the condition book says so", () => {
    // Keeneland: 6th and lower get 1.25% each; 62/20/10/5/3 of what remains.
    const keeneland: PurseSchedule = {
      id: "test-keeneland",
      label: "Keeneland",
      placeBps: [6_200, 2_000, 1_000, 500, 300],
      alsoRan: { kind: "bps_each_off_top", bps: 125 },
    };
    const at = (finishPosition: number, fieldSize: number) =>
      purseShareForFinish({ purseCents: dollars(100_000), schedule: keeneland, finishPosition, fieldSize });
    // 8 starters: three also-rans take $1,250 each, leaving $96,250 for the first five.
    expect(at(6, 8)).toBe(dollars(1_250));
    expect(at(1, 8)).toBe(dollars(59_675));
    expect(at(2, 8)).toBe(dollars(19_250));
    // Every dollar of the purse is paid out.
    const total = purseTable(dollars(100_000), keeneland, 8).reduce((sum, row) => sum + row.amountCents, 0);
    expect(total).toBe(dollars(100_000));
    // With five or fewer starters nothing comes off the top.
    expect(at(1, 5)).toBe(dollars(62_000));
  });

  it("rejects impossible finishes", () => {
    expect(() => share(9, 8)).toThrow(RangeError);
    expect(() => share(0, 8)).toThrow(RangeError);
    expect(() => share(8, 8, { deadHeatCount: 2 })).toThrow(RangeError);
  });

  it("rejects schedules that pay more than the purse", () => {
    const broken: PurseSchedule = { ...standard, placeBps: [7_000, 4_000] };
    expect(() =>
      purseShareForFinish({ purseCents: 100, schedule: broken, finishPosition: 1, fieldSize: 5 }),
    ).toThrow(RangeError);
  });
});

describe("purseTable", () => {
  it("never pays out more than the purse", () => {
    for (const fieldSize of [2, 5, 6, 8, 12, 14]) {
      const rows = purseTable(dollars(87_000), standard, fieldSize);
      expect(rows).toHaveLength(fieldSize);
      const total = rows.reduce((sum, row) => sum + row.amountCents, 0);
      expect(total).toBeLessThanOrEqual(dollars(87_000));
    }
  });
});

describe("ordinal", () => {
  it("names positions", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual([
      "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd",
    ]);
  });
});
