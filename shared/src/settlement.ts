/**
 * Race settlement: from the purse a horse earned to the cash that actually
 * reaches its owners.
 *
 * Order of the waterfall, mirroring a horsemen's bookkeeper statement:
 *   gross purse share
 *   − jockey (percentage when placed, flat mount fee otherwise)
 *   − trainer commission
 *   − barn staff bonus
 *   − track & horsemen deductions (association dues, aftercare, funds)
 *   − per-start costs (pony, race-day vet, jockey insurance …)
 *   − manager's purse fee, if the offering has one
 *   = net to the horse's operating account
 */

import { bpsOf, type Bps, type Cents, BPS_DENOMINATOR, assertCents } from "./money.ts";
import type { LedgerCategory } from "./ledger.ts";
import { purseShareForFinish, ordinal, type PurseSchedule } from "./purse.ts";

export interface PercentDeduction {
  key: string;
  label: string;
  /** Basis points of the gross purse the horse earned. */
  bps: Bps;
}

export interface FlatFee {
  key: string;
  label: string;
  cents: Cents;
}

export type ManagementFeeBasis = "gross_purse" | "net_of_race_costs";

export interface RaceTerms {
  /** Jockey's share of the horse's purse money by finishing position; index 0 is a win. */
  jockeyBpsByPosition: readonly Bps[];
  /** Flat riding fee. Charged whenever it is larger than the percentage (including unplaced runs). */
  jockeyMountFeeCents: Cents;
  /** Trainer's share of the horse's purse money. */
  trainerBps: Bps;
  /** Last finishing position the trainer's percentage applies to. `null` = all purse money. */
  trainerThroughPosition: number | null;
  /** Bonus pool for grooms and other barn staff. */
  barnStaffBps: Bps;
  barnStaffThroughPosition: number | null;
  /** Percentages withheld from purse money by the track or horsemen's group. */
  bookkeeperDeductions: readonly PercentDeduction[];
  /** Flat costs incurred every time the horse starts. */
  perStartFees: readonly FlatFee[];
  /** Managing owner's fee on purse earnings. */
  managementFeeBps: Bps;
  managementFeeBasis: ManagementFeeBasis;
}

export interface SettlementLine {
  key: string;
  category: LedgerCategory;
  label: string;
  /** How the figure was arrived at, e.g. "10% of $60,000.00". */
  detail: string;
  /** Signed: income positive, deductions negative. */
  amountCents: Cents;
}

export interface RaceSettlement {
  grossPurseCents: Cents;
  /** Deductions only (all negative). The gross purse is reported separately. */
  deductions: SettlementLine[];
  totalDeductionsCents: Cents;
  /** Gross minus deductions. Negative when an unplaced run costs more than it earns. */
  netToOperatingCents: Cents;
  /** Deductions as a share of gross purse, or null when nothing was earned. */
  takeRateBps: Bps | null;
}

export interface SettleRaceInput {
  purseCents: Cents;
  schedule: PurseSchedule;
  finishPosition: number | null;
  fieldSize: number;
  deadHeatCount?: number;
  terms: RaceTerms;
  /** Actual gross purse credited, when it differs from the schedule estimate. */
  grossPurseOverrideCents?: Cents | null;
}

function pct(bps: Bps): string {
  return `${(bps / 100).toFixed(2).replace(/\.?0+$/, "")}%`;
}

function usd(cents: Cents): string {
  const abs = Math.abs(cents);
  const whole = Math.trunc(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `$${whole}.${(abs % 100).toString().padStart(2, "0")}`;
}

function applies(throughPosition: number | null, finishPosition: number | null): boolean {
  if (finishPosition === null) return false;
  return throughPosition === null || finishPosition <= throughPosition;
}

/**
 * The most the percentage deductions can take from one start's purse money: the
 * largest jockey share, the trainer and barn staff, the track's deductions and,
 * when it is worked out on all purse money, the manager's fee. Flat fees are not
 * counted; they can rightly come to more than a small purse.
 */
export function purseTakeBps(terms: Pick<
  RaceTerms,
  "jockeyBpsByPosition" | "trainerBps" | "barnStaffBps" | "bookkeeperDeductions" | "managementFeeBps" | "managementFeeBasis"
>): Bps {
  const jockey = Math.max(0, ...terms.jockeyBpsByPosition);
  const track = terms.bookkeeperDeductions.reduce((sum, deduction) => sum + deduction.bps, 0);
  const manager = terms.managementFeeBasis === "gross_purse" ? terms.managementFeeBps : 0;
  return jockey + terms.trainerBps + terms.barnStaffBps + track + manager;
}

export function validateRaceTerms(terms: RaceTerms): void {
  const checkBps = (value: number, label: string) => {
    if (!Number.isInteger(value) || value < 0 || value > BPS_DENOMINATOR) {
      throw new RangeError(`${label} must be between 0% and 100%`);
    }
  };
  terms.jockeyBpsByPosition.forEach((bps, i) => checkBps(bps, `jockey share for ${ordinal(i + 1)}`));
  checkBps(terms.trainerBps, "trainer commission");
  checkBps(terms.barnStaffBps, "barn staff bonus");
  checkBps(terms.managementFeeBps, "management fee");
  terms.bookkeeperDeductions.forEach((d) => checkBps(d.bps, d.label));
  if (purseTakeBps(terms) > BPS_DENOMINATOR) {
    throw new RangeError("the percentages taken from purse money add up to more than 100%");
  }
  assertCents(terms.jockeyMountFeeCents, "jockey mount fee");
  if (terms.jockeyMountFeeCents < 0) throw new RangeError("jockey mount fee must not be negative");
  terms.perStartFees.forEach((f) => {
    assertCents(f.cents, f.label);
    if (f.cents < 0) throw new RangeError(`${f.label} must not be negative`);
  });
}

/** Compute the full waterfall for one start. */
export function settleRace(input: SettleRaceInput): RaceSettlement {
  const { terms, finishPosition } = input;
  validateRaceTerms(terms);

  const scheduleGross = purseShareForFinish({
    purseCents: input.purseCents,
    schedule: input.schedule,
    finishPosition,
    fieldSize: input.fieldSize,
    deadHeatCount: input.deadHeatCount,
  });
  const override = input.grossPurseOverrideCents;
  if (override !== undefined && override !== null) {
    assertCents(override, "gross purse");
    if (override < 0) throw new RangeError("gross purse must not be negative");
  }
  const gross = override ?? scheduleGross;

  const deductions: SettlementLine[] = [];
  const push = (line: Omit<SettlementLine, "amountCents"> & { cents: Cents }) => {
    if (line.cents <= 0) return;
    deductions.push({
      key: line.key,
      category: line.category,
      label: line.label,
      detail: line.detail,
      amountCents: -line.cents,
    });
  };

  // Jockey: percentage of the horse's purse money when placed, never less than the mount fee.
  const jockeyBps = finishPosition === null ? 0 : (terms.jockeyBpsByPosition[finishPosition - 1] ?? 0);
  const jockeyPercentCents = bpsOf(gross, jockeyBps);
  if (jockeyPercentCents >= terms.jockeyMountFeeCents && jockeyPercentCents > 0) {
    push({
      key: "jockey",
      category: "jockey_fee",
      label: "Jockey",
      detail: `${pct(jockeyBps)} of ${usd(gross)}`,
      cents: jockeyPercentCents,
    });
  } else {
    push({
      key: "jockey",
      category: "jockey_fee",
      label: "Jockey",
      detail: jockeyBps > 0 ? "Mount fee (larger than the percentage)" : "Mount fee",
      cents: terms.jockeyMountFeeCents,
    });
  }

  if (applies(terms.trainerThroughPosition, finishPosition)) {
    push({
      key: "trainer",
      category: "trainer_commission",
      label: "Trainer commission",
      detail: `${pct(terms.trainerBps)} of ${usd(gross)}`,
      cents: bpsOf(gross, terms.trainerBps),
    });
  }

  if (applies(terms.barnStaffThroughPosition, finishPosition)) {
    push({
      key: "barn_staff",
      category: "barn_staff_bonus",
      label: "Barn staff bonus",
      detail: `${pct(terms.barnStaffBps)} of ${usd(gross)}`,
      cents: bpsOf(gross, terms.barnStaffBps),
    });
  }

  for (const deduction of terms.bookkeeperDeductions) {
    push({
      key: `bookkeeper:${deduction.key}`,
      category: "bookkeeper_deduction",
      label: deduction.label,
      detail: `${pct(deduction.bps)} of ${usd(gross)}`,
      cents: bpsOf(gross, deduction.bps),
    });
  }

  for (const fee of terms.perStartFees) {
    push({
      key: `start:${fee.key}`,
      category: "race_day",
      label: fee.label,
      detail: "Per start",
      cents: fee.cents,
    });
  }

  const raceCosts = deductions.reduce((sum, line) => sum - line.amountCents, 0);
  if (terms.managementFeeBps > 0) {
    const basis = terms.managementFeeBasis === "gross_purse" ? gross : Math.max(gross - raceCosts, 0);
    push({
      key: "management",
      category: "management_fee",
      label: "Manager's purse fee",
      detail:
        terms.managementFeeBasis === "gross_purse"
          ? `${pct(terms.managementFeeBps)} of ${usd(gross)}`
          : `${pct(terms.managementFeeBps)} of ${usd(basis)} after race costs`,
      cents: bpsOf(basis, terms.managementFeeBps),
    });
  }

  const totalDeductionsCents = deductions.reduce((sum, line) => sum - line.amountCents, 0);
  return {
    grossPurseCents: gross,
    deductions,
    totalDeductionsCents,
    netToOperatingCents: gross - totalDeductionsCents,
    takeRateBps: gross > 0 ? Math.round((totalDeductionsCents * BPS_DENOMINATOR) / gross) : null,
  };
}

export interface PurseDollarSlice {
  key: "jockey" | "trainer" | "barn_staff" | "track_funds" | "manager" | "owners";
  label: string;
  bps: Bps;
}

/**
 * Where each dollar of purse money goes for a given finish, counting only the
 * percentage-based deductions (flat fees depend on the size of the purse).
 */
export function purseDollarBreakdown(terms: RaceTerms, finishPosition: number): PurseDollarSlice[] {
  validateRaceTerms(terms);
  const jockey = terms.jockeyBpsByPosition[finishPosition - 1] ?? 0;
  const trainer = applies(terms.trainerThroughPosition, finishPosition) ? terms.trainerBps : 0;
  const barn = applies(terms.barnStaffThroughPosition, finishPosition) ? terms.barnStaffBps : 0;
  const track = terms.bookkeeperDeductions.reduce((sum, d) => sum + d.bps, 0);
  const raceCostBps = jockey + trainer + barn + track;
  const manager =
    terms.managementFeeBasis === "gross_purse"
      ? terms.managementFeeBps
      : Math.round((Math.max(BPS_DENOMINATOR - raceCostBps, 0) * terms.managementFeeBps) / BPS_DENOMINATOR);
  const owners = Math.max(BPS_DENOMINATOR - raceCostBps - manager, 0);
  return [
    { key: "owners", label: "Owners", bps: owners },
    { key: "jockey", label: "Jockey", bps: jockey },
    { key: "trainer", label: "Trainer", bps: trainer },
    { key: "barn_staff", label: "Barn staff", bps: barn },
    { key: "track_funds", label: "Track & horsemen funds", bps: track },
    { key: "manager", label: "Manager", bps: manager },
  ];
}

type DeductionSlice = Exclude<PurseDollarSlice["key"], "owners">;

/** Where each kind of deduction goes in the bar. Charges made at every start count with the track's funds. */
const DEDUCTION_SLICES: { key: DeductionSlice; categories: readonly LedgerCategory[] }[] = [
  { key: "jockey", categories: ["jockey_fee"] },
  { key: "trainer", categories: ["trainer_commission"] },
  { key: "barn_staff", categories: ["barn_staff_bonus"] },
  { key: "track_funds", categories: ["bookkeeper_deduction", "race_day"] },
  { key: "manager", categories: ["management_fee"] },
];

/**
 * Where each dollar of one race's purse money goes, as its settlement has it:
 * the flat charges and the jockey's mount fee included, so the owners' part is
 * the one the settlement leaves them. Null when the race earned nothing, or
 * cost more than it earned.
 */
export function settlementDollarBreakdown(settlement: RaceSettlement): PurseDollarSlice[] | null {
  const gross = settlement.grossPurseCents;
  if (gross <= 0 || settlement.netToOperatingCents < 0 || settlement.takeRateBps === null) return null;
  const cents = DEDUCTION_SLICES.map(() => 0);
  for (const line of settlement.deductions) {
    const index = DEDUCTION_SLICES.findIndex((slice) => slice.categories.includes(line.category));
    if (index < 0) throw new Error(`A ${line.category} deduction has no place in the purse bar`);
    cents[index]! -= line.amountCents;
  }
  // Each part is rounded down, and the basis points still missing go to the largest remainders, so the parts add
  // up to the settlement's take and the owners keep exactly what it leaves them.
  const exact = cents.map((amount) => (amount * BPS_DENOMINATOR) / gross);
  const parts = exact.map(Math.floor);
  let missing = settlement.takeRateBps - parts.reduce((sum, bps) => sum + bps, 0);
  const byRemainder = exact
    .map((value, index) => ({ index, remainder: value - parts[index]! }))
    .sort((a, b) => b.remainder - a.remainder);
  for (const { index } of byRemainder) {
    if (missing <= 0) break;
    parts[index]! += 1;
    missing -= 1;
  }
  const has = (category: LedgerCategory) => settlement.deductions.some((line) => line.category === category);
  const trackLabel = !has("race_day")
    ? "Track & horsemen funds"
    : has("bookkeeper_deduction")
      ? "Track funds & race-day charges"
      : "Race-day charges";
  const labels: Record<DeductionSlice, string> = {
    jockey: "Jockey",
    trainer: "Trainer",
    barn_staff: "Barn staff",
    track_funds: trackLabel,
    manager: "Manager",
  };
  return [
    { key: "owners", label: "Owners", bps: BPS_DENOMINATOR - settlement.takeRateBps },
    ...DEDUCTION_SLICES.map((slice, index) => ({ key: slice.key, label: labels[slice.key], bps: parts[index]! })),
  ];
}
