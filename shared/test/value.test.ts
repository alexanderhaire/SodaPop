import { describe, expect, it } from "vitest";
import {
  isClaimingRace,
  perShare,
  valueHistory,
  valueOn,
  valueToday,
  type PriceTag,
  type ValueHistory,
  type ValueInputs,
  type ValueLedgerEntry,
  type ValuePoint,
} from "../src/value.ts";

/**
 * The rule written the long way, as the check on the quick one: for each day,
 * the sale money and the last price tag are worked out again from the start.
 */
function valueHistoryTheLongWay(input: ValueInputs): ValueHistory {
  const { closedOn } = input;
  const through = input.through < closedOn ? closedOn : input.through;
  const onBooks = (date: string) => (date < closedOn ? closedOn : date);
  const entries = input.entries
    .map((entry) => ({ ...entry, entryDate: onBooks(entry.entryDate) }))
    .filter((entry) => entry.entryDate <= through)
    .sort((a, b) => (a.entryDate < b.entryDate ? -1 : a.entryDate > b.entryDate ? 1 : 0));
  const claims = input.claimingRaces
    .filter((race) => race.claimingPriceCents > 0)
    .map((race) => ({ date: onBooks(race.raceDate), cents: race.claimingPriceCents }))
    .filter((race) => race.date <= through)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const saleIn = (date: string) =>
    entries.reduce((sum, entry) => (entry.category === "sale_proceeds" && entry.entryDate <= date ? sum + entry.amountCents : sum), 0);
  const cashOn = (date: string) => entries.reduce((sum, entry) => (entry.entryDate <= date ? sum + entry.amountCents : sum), 0);
  const firstSale = entries.find((entry) => entry.category === "sale_proceeds" && saleIn(entry.entryDate) > 0)?.entryDate ?? null;
  const windUpOn = input.windUp ? onBooks(input.windUp.effectiveOn) : null;
  const awaitingSale = Boolean(
    input.windUp && (input.windUp.reason === "sold" || input.windUp.reason === "claimed") && firstSale !== null && windUpOn !== null && firstSale > windUpOn,
  );
  const lastTag = (date: string): PriceTag => {
    let tag: PriceTag = { date: closedOn, cents: input.valuationCents, source: "offering" };
    for (const claim of claims) if (claim.date <= date) tag = { date: claim.date, cents: claim.cents, source: "claiming_race" };
    return tag;
  };
  const gone = (date: string) => saleIn(date) > 0 || (windUpOn !== null && date >= windUpOn && !awaitingSale);
  const dates = [
    ...new Set([closedOn, ...entries.map((entry) => entry.entryDate), ...claims.map((claim) => claim.date), ...(windUpOn && windUpOn <= through ? [windUpOn] : [])]),
  ].sort();
  const points: ValuePoint[] = [];
  const priceTags: PriceTag[] = [];
  for (const date of dates) {
    const cash = cashOn(date);
    const tag = gone(date) ? { date, cents: 0, source: "left" as const } : lastTag(date);
    const previousTag = priceTags.at(-1);
    if (!previousTag || previousTag.cents !== tag.cents || previousTag.source !== tag.source) priceTags.push({ ...tag, date: previousTag ? date : closedOn });
    const previous = points.at(-1);
    if (previous && previous.horseCents === tag.cents && previous.cashCents === cash) continue;
    points.push({ date, horseCents: tag.cents, cashCents: cash, perShareCents: perShare(tag.cents + cash, input.unitsTotal) });
  }
  return { points, priceTags, through };
}

/** A small generator with a fixed seed, so a failure can be run again. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Books of every shape: days before the closing and after the last day shown, sale money taken back, horses that left. */
function randomBooks(random: () => number): ValueInputs {
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const day = () => `2026-${pick(["02", "03", "03", "04", "05", "06", "07"])}-${String(1 + Math.floor(random() * 28)).padStart(2, "0")}`;
  const entries: ValueLedgerEntry[] = Array.from({ length: Math.floor(random() * 12) }, () => {
    const sale = random() < 0.25;
    return {
      entryDate: day(),
      // Sale money is sometimes taken back out again, as a correction would.
      amountCents: sale ? (random() < 0.3 ? -1 : 1) * pick([900_000, 2_500_000]) : Math.floor(random() * 400_000) - 250_000 || 1,
      category: sale ? "sale_proceeds" : pick(["training", "veterinary", "purse", "distribution", "capital_call"] as const),
    };
  });
  return {
    unitsTotal: pick([1, 3, 1_000, 2_048]),
    closedOn: "2026-03-01",
    valuationCents: pick([0, 4_000_000, 1_234_567]),
    entries,
    claimingRaces: Array.from({ length: Math.floor(random() * 3) }, () => ({ raceDate: day(), claimingPriceCents: pick([0, 1_600_000, 2_500_000]) })),
    windUp: random() < 0.4 ? { effectiveOn: day(), reason: pick(["sold", "claimed", "retired", "died"] as const) } : null,
    through: pick(["2026-02-20", "2026-03-01", "2026-04-15", "2026-06-30", "2026-12-31"]),
  };
}

const base: ValueInputs = {
  unitsTotal: 1_000,
  closedOn: "2026-03-01",
  valuationCents: 4_000_000,
  entries: [{ entryDate: "2026-03-01", amountCents: 600_000, category: "reserve_funding" }],
  claimingRaces: [],
  windUp: null,
  through: "2026-06-30",
};

describe("one share's part of an amount", () => {
  it("sends half a cent away from zero, for a cost as for a gain", () => {
    expect(perShare(150, 100)).toBe(2);
    expect(perShare(-150, 100)).toBe(-2);
    expect(perShare(149, 100)).toBe(1);
    expect(perShare(-149, 100)).toBe(-1);
    expect(Object.is(perShare(-49, 100), 0)).toBe(true);
    for (let cents = 0; cents <= 5_000; cents += 1) expect(perShare(-cents, 300)).toBe(-perShare(cents, 300) || 0);
  });
});

describe("the value of a share on the books", () => {
  it("starts at the horse's value in the offering plus the account, split across every share", () => {
    const history = valueHistory(base);
    expect(history.points).toEqual([{ date: "2026-03-01", horseCents: 4_000_000, cashCents: 600_000, perShareCents: 4_600 }]);
    expect(history.priceTags).toEqual([{ date: "2026-03-01", cents: 4_000_000, source: "offering" }]);
    expect(history.through).toBe("2026-06-30");
  });

  it("goes down with bills and payouts and up with purses and owners' money", () => {
    const history = valueHistory({
      ...base,
      entries: [
        ...base.entries,
        { entryDate: "2026-03-31", amountCents: -250_000, category: "training" },
        { entryDate: "2026-04-12", amountCents: 1_800_000, category: "purse" },
        { entryDate: "2026-04-12", amountCents: -180_000, category: "trainer_commission" },
        { entryDate: "2026-04-20", amountCents: -1_000_000, category: "distribution" },
        { entryDate: "2026-05-02", amountCents: 300_000, category: "capital_call" },
      ],
    });
    expect(history.points.map((point) => [point.date, point.perShareCents])).toEqual([
      ["2026-03-01", 4_600],
      ["2026-03-31", 4_350],
      ["2026-04-12", 5_970],
      ["2026-04-20", 4_970],
      ["2026-05-02", 5_270],
    ]);
  });

  it("counts the horse at the claiming price of a claiming race it ran in", () => {
    const history = valueHistory({ ...base, claimingRaces: [{ raceDate: "2026-04-12", claimingPriceCents: 2_500_000 }] });
    expect(history.points.map((point) => [point.date, point.horseCents, point.perShareCents])).toEqual([
      ["2026-03-01", 4_000_000, 4_600],
      ["2026-04-12", 2_500_000, 3_100],
    ]);
    expect(history.priceTags.map((tag) => tag.source)).toEqual(["offering", "claiming_race"]);
  });

  it("stops counting the horse once the money for it is in the account", () => {
    const history = valueHistory({
      ...base,
      claimingRaces: [{ raceDate: "2026-05-09", claimingPriceCents: 2_000_000 }],
      entries: [...base.entries, { entryDate: "2026-05-09", amountCents: 2_000_000, category: "sale_proceeds" }],
    });
    const last = history.points.at(-1)!;
    expect(last).toEqual({ date: "2026-05-09", horseCents: 0, cashCents: 2_600_000, perShareCents: 2_600 });
    expect(history.priceTags.at(-1)).toEqual({ date: "2026-05-09", cents: 0, source: "left" });
  });

  it("counts a sold horse until the money arrives, then the money", () => {
    const history = valueHistory({
      ...base,
      windUp: { effectiveOn: "2026-05-01", reason: "sold" },
      entries: [
        ...base.entries,
        { entryDate: "2026-05-04", amountCents: 3_500_000, category: "sale_proceeds" },
        { entryDate: "2026-05-20", amountCents: -4_100_000, category: "distribution" },
      ],
      through: "2026-05-21",
    });
    expect(history.points.map((point) => [point.date, point.horseCents, point.perShareCents])).toEqual([
      ["2026-03-01", 4_000_000, 4_600],
      ["2026-05-04", 0, 4_100],
      ["2026-05-20", 0, 0],
    ]);
  });

  it("stops counting a retired horse from the day it retired", () => {
    const history = valueHistory({ ...base, windUp: { effectiveOn: "2026-06-01", reason: "retired" } });
    expect(history.points.at(-1)).toEqual({ date: "2026-06-01", horseCents: 0, cashCents: 600_000, perShareCents: 600 });
  });

  it("ignores what is dated after the last day shown and counts earlier dates from the closing", () => {
    const history = valueHistory({
      ...base,
      entries: [
        { entryDate: "2026-02-20", amountCents: 600_000, category: "reserve_funding" },
        { entryDate: "2026-07-15", amountCents: -100_000, category: "veterinary" },
      ],
    });
    expect(history.points).toEqual([{ date: "2026-03-01", horseCents: 4_000_000, cashCents: 600_000, perShareCents: 4_600 }]);
  });

  it("adds no point where an entry and its reversal cancel out", () => {
    const history = valueHistory({
      ...base,
      entries: [
        ...base.entries,
        { entryDate: "2026-04-01", amountCents: -50_000, category: "veterinary" },
        { entryDate: "2026-04-01", amountCents: 50_000, category: "veterinary" },
      ],
    });
    expect(history.points).toHaveLength(1);
  });

  it("finds the value in effect on any day", () => {
    const { points } = valueHistory({ ...base, entries: [...base.entries, { entryDate: "2026-04-01", amountCents: -100_000, category: "veterinary" }] });
    expect(valueOn(points, "2026-02-28")).toBeNull();
    expect(valueOn(points, "2026-03-31")?.perShareCents).toBe(4_600);
    expect(valueOn(points, "2026-04-01")?.perShareCents).toBe(4_500);
    expect(valueOn(points, "2026-06-30")?.perShareCents).toBe(4_500);
  });

  it("draws the same line in one pass as the rule gives when every day is worked out from the start", () => {
    const random = seeded(1211);
    let left = 0;
    for (let round = 0; round < 4_000; round += 1) {
      const books = randomBooks(random);
      const history = valueHistory(books);
      expect(history, JSON.stringify(books)).toEqual(valueHistoryTheLongWay(books));
      if (history.priceTags.at(-1)!.source === "left") left += 1;
    }
    // Enough horses were sold, claimed or retired for the comparison to cover the days a horse stops counting.
    expect(left).toBeGreaterThan(500);
  });

  it("gives the same value today from the books' totals as from every entry", () => {
    const random = seeded(20261211);
    for (let round = 0; round < 3_000; round += 1) {
      const books = randomBooks(random);
      const { entries } = books;
      const lastDay = books.through < books.closedOn ? books.closedOn : books.through;
      const counted = entries.filter((entry) => entry.entryDate <= lastDay);
      const today = valueToday({
        ...books,
        otherCents: counted.reduce((sum, entry) => (entry.category === "sale_proceeds" ? sum : sum + entry.amountCents), 0),
        sales: counted.filter((entry) => entry.category === "sale_proceeds"),
      });
      const last = valueHistory(books).points.at(-1)!;
      expect({ horseCents: today.horseCents, cashCents: today.cashCents, perShareCents: today.perShareCents }, JSON.stringify(books)).toEqual({
        horseCents: last.horseCents,
        cashCents: last.cashCents,
        perShareCents: last.perShareCents,
      });
    }
  });

  it("knows which races put a price on the horse", () => {
    expect(isClaimingRace("claiming")).toBe(true);
    expect(isClaimingRace("allowance_optional_claiming")).toBe(true);
    expect(isClaimingRace("allowance")).toBe(false);
  });
});
