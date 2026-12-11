/**
 * The stable's own account, once it has sold shares in itself.
 *
 * From the moment those shares are issued, money between the stable and its
 * horses goes through this account: its part of each horse's payouts comes
 * in, its part of each horse's calls goes out, and the management fees it
 * takes from its horses come in, so the stable's owners are not charged twice
 * for the same work. The horse books call the hooks below as money moves.
 *
 * What goes through the account is decided by when a record was made, never
 * by the date typed on it. A payout a horse declares, a call it makes or a fee
 * it pays after the stable's shares were issued is the stable's owners' to
 * receive or to pay, whatever date it carries; the same things recorded before
 * that moment stay with the stable's principals, even when they are settled
 * later. An entry here takes the date typed on the horse's books, or the day
 * the shares were issued when that is later, so nothing in the account is
 * dated before it opened.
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
 * Whether a record on a horse's books (a payout, a call) was made at or after the moment the stable's shares
 * were issued. Both times are the database's own, so a date typed on the record plays no part.
 */
function madeSinceIssue(fund: Row, record: Row): boolean {
  const made = new Date(record.created_at).getTime();
  const issued = new Date(fund.closed_at).getTime();
  if (Number.isNaN(made) || Number.isNaN(issued)) throw new Error("cannot tell whether this record was made before the stable's shares were issued");
  return made >= issued;
}

/** The date an entry takes in the stable's account: the date typed on the horse's books, or the issue day when that is later. */
function accountDate(fund: Row, typed: string): string {
  const issuedOn = sharesIssuedOn(fund);
  return typed < issuedOn ? issuedOn : typed;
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
 * here too. A fee posted while the stable has owners of its own is theirs
 * whatever date was typed on it; one posted before its shares were issued was
 * never mirrored here, so reversing it changes nothing here either.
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
      entryDate: accountDate(fund, horseEntry.entryDate),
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
  await postStableEntry(tx, {
    fundId: fund.id,
    entryDate: accountDate(fund, horseEntry.entryDate),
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
 * its account when the payout was declared, on SodaPop, at or after the moment
 * its shares were issued. The date typed on the payout does not decide it: a
 * payout declared today with last month's date is still paid to the stable
 * today, and the stable's owners share it.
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
  if (!madeSinceIssue(fund, distribution)) return;
  const entryDate = accountDate(fund, isoDateOf(distribution.declared_on));
  for (const line of stableLines) {
    await postStableEntry(tx, {
      fundId: fund.id,
      entryDate,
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
 * The stable is paying its own part of a horse's call. When the call was made,
 * on SodaPop, at or after the moment its shares were issued, the money comes
 * out of the stable's account, which must hold enough. The date typed on the
 * call does not decide it.
 */
export async function stablePaysHorseCall(tx: Queryable, offering: Row, call: Row, line: Row, createdBy: string): Promise<void> {
  if (line.user_id !== offering.owner_user_id) return;
  const fund = await fundForHorse(tx, offering.id);
  if (!fund) return;
  if (!madeSinceIssue(fund, call)) return;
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
