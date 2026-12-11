/**
 * What a share is worth on the books, day by day: the line on a horse's chart.
 *
 * The estimate is plain, and the page says how it is made: the horse at its
 * last price tag, plus the money in its operating account, divided by the
 * number of shares. A price tag is
 *   - the horse's value in the offering, from the day the offering closed;
 *   - then the claiming price of any claiming race it ran in, the price at
 *     which anyone with a licence could have claimed it that day;
 *   - nothing once it has left: sold or claimed (the money is then in the
 *     account), retired or dead.
 * Bills take the value down, purses and owners' money put it up, and a payout
 * takes it down by what each share was paid. Nothing else moves it: no model,
 * and no view of the horse's form.
 */

import { CLAIMING_RACE_CLASSES, type RaceClass, type WindUpReason } from "./domain.ts";
import type { LedgerCategory } from "./ledger.ts";
import type { Cents } from "./money.ts";

export type PriceTagSource = "offering" | "claiming_race" | "left";

/** What the horse itself is counted at, from `date` until the next tag. */
export interface PriceTag {
  date: string;
  cents: Cents;
  source: PriceTagSource;
}

export interface ValueLedgerEntry {
  entryDate: string;
  amountCents: Cents;
  category: LedgerCategory;
}

export interface ValueInputs {
  unitsTotal: number;
  /** The calendar date the offering closed and the books opened. */
  closedOn: string;
  /** The horse's value in the offering. */
  valuationCents: Cents;
  /** Every ledger entry, in any order. */
  entries: readonly ValueLedgerEntry[];
  /** Claiming races the horse ran in, with the price it ran for. */
  claimingRaces: readonly { raceDate: string; claimingPriceCents: Cents }[];
  windUp: { effectiveOn: string; reason: WindUpReason } | null;
  /** The last day to show: today, or the day the books closed. */
  through: string;
}

/** The value from `date` until the next point. */
export interface ValuePoint {
  date: string;
  horseCents: Cents;
  cashCents: Cents;
  perShareCents: Cents;
}

export interface ValueHistory {
  points: ValuePoint[];
  priceTags: PriceTag[];
  through: string;
}

export function isClaimingRace(raceClass: RaceClass): boolean {
  return (CLAIMING_RACE_CLASSES as readonly RaceClass[]).includes(raceClass);
}

/**
 * A whole-horse amount as one share's part of it, to the nearest cent. Half a
 * cent goes away from zero, the same for a cost as for a gain (as bpsOf
 * rounds), so a bill and the money that pays it come to the same figure.
 */
export function perShare(totalCents: Cents, unitsTotal: number): Cents {
  const each = Math.round(Math.abs(totalCents) / unitsTotal);
  return totalCents < 0 && each !== 0 ? -each : each;
}

export function valueHistory(input: ValueInputs): ValueHistory {
  if (!Number.isInteger(input.unitsTotal) || input.unitsTotal < 1) throw new RangeError("a horse needs at least one share");
  const { closedOn } = input;
  const through = input.through < closedOn ? closedOn : input.through;
  // Nothing on the books predates the closing; anything dated earlier counts from it.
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

  // The first day on which the sale money received so far, that day's included, comes to more than nothing.
  let firstSale: string | null = null;
  let saleSoFar = 0;
  for (const [index, entry] of entries.entries()) {
    if (entry.category === "sale_proceeds") saleSoFar += entry.amountCents;
    const dayDone = entries[index + 1]?.entryDate !== entry.entryDate;
    if (dayDone && saleSoFar > 0) {
      firstSale = entry.entryDate;
      break;
    }
  }
  const windUpOn = input.windUp ? onBooks(input.windUp.effectiveOn) : null;
  // Sold or claimed, with the money still to arrive: the horse is counted until it does.
  const awaitingSale = Boolean(
    input.windUp && (input.windUp.reason === "sold" || input.windUp.reason === "claimed") && firstSale !== null && windUpOn !== null && firstSale > windUpOn,
  );

  const dates = [
    ...new Set([closedOn, ...entries.map((entry) => entry.entryDate), ...claims.map((claim) => claim.date), ...(windUpOn && windUpOn <= through ? [windUpOn] : [])]),
  ].sort();

  // One walk through the days, carrying the account, the sale money and the last price tag along, so a long
  // history costs its length and not its length times its days.
  const points: ValuePoint[] = [];
  const priceTags: PriceTag[] = [];
  let cash = 0;
  let sale = 0;
  let index = 0;
  let claimIndex = 0;
  let lastTag: PriceTag = { date: closedOn, cents: input.valuationCents, source: "offering" };
  for (const date of dates) {
    for (; index < entries.length && entries[index]!.entryDate <= date; index += 1) {
      const entry = entries[index]!;
      cash += entry.amountCents;
      if (entry.category === "sale_proceeds") sale += entry.amountCents;
    }
    for (; claimIndex < claims.length && claims[claimIndex]!.date <= date; claimIndex += 1) {
      const claim = claims[claimIndex]!;
      lastTag = { date: claim.date, cents: claim.cents, source: "claiming_race" };
    }
    const left = sale > 0 || (windUpOn !== null && date >= windUpOn && !awaitingSale);
    const tag = left ? { date, cents: 0, source: "left" as const } : lastTag;
    const previousTag = priceTags.at(-1);
    if (!previousTag || previousTag.cents !== tag.cents || previousTag.source !== tag.source) {
      priceTags.push({ ...tag, date: previousTag ? date : closedOn });
    }
    const previous = points.at(-1);
    if (previous && previous.horseCents === tag.cents && previous.cashCents === cash) continue;
    points.push({ date, horseCents: tag.cents, cashCents: cash, perShareCents: perShare(tag.cents + cash, input.unitsTotal) });
  }
  return { points, priceTags, through };
}

/**
 * The books added up, for a caller that wants the value today and not the
 * line. Money from a sale changes what the horse itself is counted at, so it
 * stays dated; every other entry reaches the last point as part of one sum.
 */
export interface ValueTotals extends Omit<ValueInputs, "entries"> {
  /** Every entry dated on or before `through`, other than money from a sale, added up. */
  otherCents: Cents;
  /** Money from a sale or a claim, by the day it came in. */
  sales: readonly { entryDate: string; amountCents: Cents }[];
}

/** The last point `valueHistory` would give for the same books, from their totals. */
export function valueToday(input: ValueTotals): ValuePoint {
  const { otherCents, sales, ...books } = input;
  const history = valueHistory({
    ...books,
    entries: [
      // The sum stands in for the entries it adds up: any kind that is not money from a sale counts the same way.
      { entryDate: input.closedOn, amountCents: otherCents, category: "other_income" },
      ...sales.map((sale) => ({ ...sale, category: "sale_proceeds" as const })),
    ],
  });
  return history.points.at(-1)!;
}

/** The value in effect on a date: the last point on or before it. Null before the books opened. */
export function valueOn(points: readonly ValuePoint[], date: string): ValuePoint | null {
  let found: ValuePoint | null = null;
  for (const point of points) {
    if (point.date > date) break;
    found = point;
  }
  return found;
}
