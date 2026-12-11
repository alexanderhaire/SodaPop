/**
 * Purse distribution: how a race's purse is divided by finishing position.
 *
 * The split is set by each track's condition book, not by SodaPop. These
 * functions estimate what a finish is worth; the horsemen's bookkeeper
 * statement is always the source of truth and can override the estimate.
 */

import { bpsOf, formatBps, type Bps, type Cents, BPS_DENOMINATOR, assertCents } from "./money.ts";

export type AlsoRanRule =
  /** Nothing is paid beyond the listed places. */
  | { kind: "none" }
  /** Each remaining starter receives this share of the purse. */
  | { kind: "bps_each"; bps: Bps }
  /**
   * Each remaining starter receives this share of the purse, taken off the top;
   * the listed places then divide what is left (Keeneland, most stakes races).
   */
  | { kind: "bps_each_off_top"; bps: Bps }
  /** Each remaining starter receives a flat participation payment. */
  | { kind: "flat_each"; cents: Cents }
  /** Whatever the listed places leave over is split equally among the remaining starters. */
  | { kind: "split_remainder" };

export interface PurseSchedule {
  id: string;
  label: string;
  /** Share of the purse for 1st, 2nd, 3rd … in basis points. */
  placeBps: readonly Bps[];
  alsoRan: AlsoRanRule;
  note?: string;
}

export function validatePurseSchedule(schedule: PurseSchedule): void {
  if (schedule.placeBps.length === 0) throw new RangeError("a purse schedule needs at least one paid place");
  let total = 0;
  for (const bps of schedule.placeBps) {
    if (!Number.isInteger(bps) || bps < 0) throw new RangeError("purse shares must be whole basis points");
    total += bps;
  }
  if (total > BPS_DENOMINATOR) throw new RangeError("purse shares add up to more than 100%");
  if (
    (schedule.alsoRan.kind === "bps_each" || schedule.alsoRan.kind === "bps_each_off_top") &&
    (schedule.alsoRan.bps < 0 || !Number.isInteger(schedule.alsoRan.bps))
  ) {
    throw new RangeError("also-ran share must be whole basis points");
  }
  if (schedule.alsoRan.kind === "flat_each" && (schedule.alsoRan.cents < 0 || !Number.isSafeInteger(schedule.alsoRan.cents))) {
    throw new RangeError("also-ran payment must be a non-negative whole number of cents");
  }
}

/** What a purse split a stable sets is held to. */
export const PURSE_RULE_LIMITS = {
  /**
   * The most a split may pay out in all, as a share of the purse: 125%. Some tracks add money for the also-rans on
   * top of the purse (Churchill's 1.5% each comes to 116.5% with twenty starters), so the ceiling is above 100%.
   */
  maxPaidBps: 12_500,
  /** The ceiling is checked for every field from two starters to a full gate of twenty. */
  minStarters: 2,
  maxStarters: 20,
  /** The largest field a race result can have. The winner must be paid in every field up to this. */
  largestField: 30,
} as const;

type PurseRule = Pick<PurseSchedule, "placeBps" | "alsoRan">;

/**
 * The share of the purse a split pays out in all with that many starters, in basis points. A flat payment to each
 * also-ran is money on top of the purse, not a share of it, and is not counted.
 */
export function pursePaidBps(schedule: PurseRule, fieldSize: number): number {
  const listed = schedule.placeBps.slice(0, fieldSize).reduce((sum, bps) => sum + bps, 0);
  const alsoRans = Math.max(fieldSize - schedule.placeBps.length, 0);
  switch (schedule.alsoRan.kind) {
    case "bps_each":
      return listed + alsoRans * schedule.alsoRan.bps;
    case "bps_each_off_top": {
      const offTheTop = alsoRans * schedule.alsoRan.bps;
      return offTheTop + Math.ceil((Math.max(BPS_DENOMINATOR - offTheTop, 0) * listed) / BPS_DENOMINATOR);
    }
    case "split_remainder":
      return alsoRans > 0 ? Math.max(listed, BPS_DENOMINATOR) : listed;
    case "none":
    case "flat_each":
      return listed;
  }
}

/** Whether the winner is paid anything with that many starters. */
function winnerIsPaid(schedule: PurseRule, fieldSize: number): boolean {
  if ((schedule.placeBps[0] ?? 0) <= 0) return false;
  if (schedule.alsoRan.kind !== "bps_each_off_top") return true;
  const alsoRans = Math.max(fieldSize - schedule.placeBps.length, 0);
  return alsoRans * schedule.alsoRan.bps < BPS_DENOMINATOR;
}

/**
 * What is wrong with a purse split a stable sets, in words for the person setting it; null when nothing is.
 *
 * This is checked when a split is set, on a listing. `validatePurseSchedule` below stays as it was, so a result can
 * still be recorded for a horse whose split was saved before this check existed.
 */
export function purseRuleProblem(schedule: PurseRule): string | null {
  if (schedule.placeBps.reduce((sum, bps) => sum + bps, 0) > BPS_DENOMINATOR) {
    return "The places add up to more than 100% of the purse";
  }
  if ((schedule.placeBps[0] ?? 0) <= 0) return "The winner's share of the purse must be more than zero";
  const { minStarters, maxStarters, largestField, maxPaidBps } = PURSE_RULE_LIMITS;
  for (let starters = minStarters; starters <= largestField; starters += 1) {
    if (!winnerIsPaid(schedule, starters)) {
      return `With ${starters} starters the also-rans would take the whole purse and leave the winner nothing`;
    }
    const paid = pursePaidBps(schedule, starters);
    if (starters <= maxStarters && paid > maxPaidBps) {
      return `With ${starters} starters this pays out ${formatBps(paid)} of the purse. The most a purse split can pay is ${formatBps(maxPaidBps)}`;
    }
  }
  return null;
}

function amountForPosition(
  purseCents: Cents,
  schedule: PurseSchedule,
  position: number,
  fieldSize: number,
): Cents {
  if (position > fieldSize) return 0;
  const listed = schedule.placeBps[position - 1];
  const alsoRans = Math.max(fieldSize - schedule.placeBps.length, 0);
  if (listed !== undefined) {
    if (schedule.alsoRan.kind !== "bps_each_off_top") return bpsOf(purseCents, listed);
    const offTheTop = bpsOf(purseCents, schedule.alsoRan.bps) * alsoRans;
    return bpsOf(Math.max(purseCents - offTheTop, 0), listed);
  }

  if (alsoRans === 0) return 0;
  switch (schedule.alsoRan.kind) {
    case "none":
      return 0;
    case "bps_each":
    case "bps_each_off_top":
      return bpsOf(purseCents, schedule.alsoRan.bps);
    case "flat_each":
      return schedule.alsoRan.cents;
    case "split_remainder": {
      const paid = schedule.placeBps.reduce((sum, bps) => sum + bps, 0);
      const remainder = bpsOf(purseCents, BPS_DENOMINATOR - paid);
      return Math.floor(remainder / alsoRans);
    }
  }
}

export interface PurseShareInput {
  purseCents: Cents;
  schedule: PurseSchedule;
  /** 1 = winner. `null` means the horse did not finish (pulled up, lost rider, etc.). */
  finishPosition: number | null;
  /** Number of horses that started. */
  fieldSize: number;
  /**
   * How many horses tied for this position, including this one. In a dead heat
   * the money for the tied positions is pooled and split equally.
   */
  deadHeatCount?: number;
}

/** Gross purse money earned by one horse for a finish. */
export function purseShareForFinish(input: PurseShareInput): Cents {
  const { purseCents, schedule, finishPosition, fieldSize } = input;
  const tied = input.deadHeatCount ?? 1;
  assertCents(purseCents, "purse");
  validatePurseSchedule(schedule);
  if (purseCents < 0) throw new RangeError("purse must not be negative");
  if (!Number.isInteger(fieldSize) || fieldSize < 1) throw new RangeError("field size must be at least 1");
  if (finishPosition === null) return 0;
  if (!Number.isInteger(finishPosition) || finishPosition < 1) {
    throw new RangeError("finish position must be 1 or greater");
  }
  if (finishPosition > fieldSize) throw new RangeError("finish position cannot exceed the field size");
  if (!Number.isInteger(tied) || tied < 1) throw new RangeError("dead-heat count must be 1 or greater");
  if (finishPosition + tied - 1 > fieldSize) throw new RangeError("dead heat extends past the field size");

  let pooled = 0;
  for (let offset = 0; offset < tied; offset += 1) {
    pooled += amountForPosition(purseCents, schedule, finishPosition + offset, fieldSize);
  }
  return Math.floor(pooled / tied);
}

export interface PurseTableRow {
  position: number;
  amountCents: Cents;
  /** Share of the purse actually paid for this position, in basis points (rounded). */
  shareBps: Bps;
}

/** The full payout table for a race: one row per starter. */
export function purseTable(purseCents: Cents, schedule: PurseSchedule, fieldSize: number): PurseTableRow[] {
  const rows: PurseTableRow[] = [];
  for (let position = 1; position <= fieldSize; position += 1) {
    const amountCents = purseShareForFinish({ purseCents, schedule, finishPosition: position, fieldSize });
    const shareBps = purseCents > 0 ? Math.round((amountCents * BPS_DENOMINATOR) / purseCents) : 0;
    rows.push({ position, amountCents, shareBps });
  }
  return rows;
}

export function ordinal(position: number): string {
  const mod100 = position % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${position}th`;
  switch (position % 10) {
    case 1:
      return `${position}st`;
    case 2:
      return `${position}nd`;
    case 3:
      return `${position}rd`;
    default:
      return `${position}th`;
  }
}
