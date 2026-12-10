/**
 * The stable's own account, once it has sold shares in itself.
 *
 * From the day those shares are issued, money between the stable and its
 * horses goes through this account: its part of each horse's payouts comes
 * in, its part of each horse's calls goes out, and the management fees it
 * takes from its horses come in, so the stable's owners are not charged twice
 * for the same work. The horse books call the hooks below as money moves.
 */

import { formatUsd, type StableAccountCategory } from "@sodapop/shared";
import { one, type Queryable, type Row } from "../db/index.ts";
import { calendarDate, today } from "../lib/dates.ts";
import { conflict } from "../lib/errors.ts";
import { newId } from "../lib/security.ts";

export interface NewStableEntry {
  fundId: string;
  entryDate: string;
  category: StableAccountCategory;
  /** Signed: money in is positive, money out negative. */
  amountCents: number;
  memo: string;
  offeringId?: string | null;
  horseEntryId?: string | null;
  distributionLineId?: string | null;
  callLineId?: string | null;
  payoutId?: string | null;
  memberCallId?: string | null;
  feeMonth?: string | null;
  reversesEntryId?: string | null;
  createdBy: string | null;
}

export async function postStableEntry(tx: Queryable, entry: NewStableEntry): Promise<string> {
  if (!Number.isSafeInteger(entry.amountCents) || entry.amountCents === 0) {
    throw new Error(`refusing to post a stable account entry of ${entry.amountCents} cents`);
  }
  const id = newId();
  await tx.query(
    `INSERT INTO stable_fund_entries
       (id, fund_id, entry_date, category, amount_cents, memo, offering_id, horse_entry_id, distribution_line_id,
        call_line_id, payout_id, member_call_id, fee_month, reverses_entry_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      id,
      entry.fundId,
      entry.entryDate,
      entry.category,
      entry.amountCents,
      entry.memo.slice(0, 400),
      entry.offeringId ?? null,
      entry.horseEntryId ?? null,
      entry.distributionLineId ?? null,
      entry.callLineId ?? null,
      entry.payoutId ?? null,
      entry.memberCallId ?? null,
      entry.feeMonth ?? null,
      entry.reversesEntryId ?? null,
      entry.createdBy,
    ],
  );
  return id;
}

export async function stableBalance(tx: Queryable, fundId: string): Promise<number> {
  const row = await one(tx, `SELECT COALESCE(SUM(amount_cents), 0) AS balance FROM stable_fund_entries WHERE fund_id = $1`, [
    fundId,
  ]);
  return Number(row?.balance ?? 0);
}

/** The day the stable's shares were issued, as YYYY-MM-DD on SodaPop's calendar. */
export function sharesIssuedOn(fund: Row): string {
  return calendarDate(fund.closed_at);
}

/**
 * The stable's running offering of shares, if the stable that manages this
 * horse has one, with the horse's name. Locks the offering's row, so money
 * moving on two horses of the same stable is posted one at a time.
 */
async function fundForHorse(tx: Queryable, offeringId: string): Promise<Row | null> {
  return one(
    tx,
    `SELECT f.*, h.name AS horse_name, s.owner_user_id
       FROM offerings o
       JOIN horses h ON h.id = o.horse_id
       JOIN stables s ON s.id = o.stable_id
       JOIN stable_funds f ON f.stable_id = o.stable_id AND f.status = 'active'
      WHERE o.id = $1
      FOR UPDATE OF f`,
    [offeringId],
  );
}

/**
 * A management fee was posted to a horse's account: the fee goes to the stable,
 * so it comes into the stable's account. A reversal on the horse reverses it
 * here too. Fees dated before the stable's shares were issued belonged to the
 * stable's principals and are left alone.
 */
export async function mirrorHorseFee(
  tx: Queryable,
  horseEntry: { id: string; offeringId: string; entryDate: string; amountCents: number; memo: string; reversesEntryId?: string | null; createdBy: string },
): Promise<void> {
  const fund = await fundForHorse(tx, horseEntry.offeringId);
  if (!fund) return;
  if (horseEntry.reversesEntryId) {
    const mirrored = await one(tx, `SELECT * FROM stable_fund_entries WHERE horse_entry_id = $1`, [horseEntry.reversesEntryId]);
    if (!mirrored) return;
    await postStableEntry(tx, {
      fundId: fund.id,
      entryDate: horseEntry.entryDate,
      category: "horse_fee",
      amountCents: -Number(mirrored.amount_cents),
      memo: `Reversal: ${mirrored.memo}`,
      offeringId: horseEntry.offeringId,
      horseEntryId: horseEntry.id,
      reversesEntryId: mirrored.id,
      createdBy: horseEntry.createdBy,
    });
    return;
  }
  if (horseEntry.entryDate < sharesIssuedOn(fund)) return;
  await postStableEntry(tx, {
    fundId: fund.id,
    entryDate: horseEntry.entryDate,
    category: "horse_fee",
    amountCents: -horseEntry.amountCents,
    memo: `Management fee from ${fund.horse_name}: ${horseEntry.memo}`,
    offeringId: horseEntry.offeringId,
    horseEntryId: horseEntry.id,
    createdBy: horseEntry.createdBy,
  });
}

/**
 * Lines of a horse's payout were marked paid. The stable's own line is paid into
 * its account, when the payout was declared after its shares were issued.
 */
export async function stablePayoutsReceived(
  tx: Queryable,
  offering: Row,
  distribution: Row,
  lines: { id: string; user_id: string; amount_cents: number | string }[],
  createdBy: string,
): Promise<void> {
  const stableLines = lines.filter((line) => line.user_id === offering.owner_user_id);
  if (stableLines.length === 0) return;
  const fund = await fundForHorse(tx, offering.id);
  if (!fund) return;
  const declaredOn = isoDateOf(distribution.declared_on);
  if (declaredOn < sharesIssuedOn(fund)) return;
  for (const line of stableLines) {
    await postStableEntry(tx, {
      fundId: fund.id,
      entryDate: declaredOn,
      category: "horse_payout",
      amountCents: Number(line.amount_cents),
      memo: `${fund.horse_name}: the stable's part of a payout (${distribution.memo})`,
      offeringId: offering.id,
      distributionLineId: line.id,
      createdBy,
    });
  }
}

/**
 * The stable is paying its own part of a horse's call. When the call was made
 * after its shares were issued, the money comes out of the stable's account,
 * which must hold enough.
 */
export async function stablePaysHorseCall(tx: Queryable, offering: Row, call: Row, line: Row, createdBy: string): Promise<void> {
  if (line.user_id !== offering.owner_user_id) return;
  const fund = await fundForHorse(tx, offering.id);
  if (!fund) return;
  const calledOn = isoDateOf(call.called_on);
  if (calledOn < sharesIssuedOn(fund)) return;
  const amount = Number(line.amount_cents);
  const balance = await stableBalance(tx, fund.id);
  if (balance < amount) {
    throw conflict(
      `The stable's account holds ${formatUsd(balance)}, less than its part of this call (${formatUsd(amount)}). Ask the stable's owners for money first.`,
    );
  }
  await postStableEntry(tx, {
    fundId: fund.id,
    entryDate: today(),
    category: "horse_call",
    amountCents: -amount,
    memo: `${fund.horse_name}: the stable's part of a call (${call.purpose})`,
    offeringId: offering.id,
    callLineId: line.id,
    createdBy,
  });
}

function isoDateOf(value: unknown): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}
