/**
 * Shared plumbing for the write side.
 *
 * Every change to an offering happens inside a transaction that first takes a
 * row lock on the offering. That serialises concurrent reservations, closings
 * and postings for one horse, which is what makes "never sell more shares than
 * exist" and "never pay out more than the account holds" hold under load.
 */

import type { LedgerCategory, OfferingStatus } from "@sodapop/shared";
import type { AuthUser } from "../auth.ts";
import { one, type Queryable, type Row } from "../db/index.ts";
import { badRequest, conflict, notFound } from "../lib/errors.ts";
import { newId } from "../lib/security.ts";
import { mirrorHorseFee } from "./stableAccount.ts";

export async function lockOffering(tx: Queryable, offeringId: string): Promise<Row> {
  const row = await one(
    tx,
    `SELECT o.*, s.owner_user_id, s.name AS stable_name, s.verification_status AS stable_verification_status,
            h.name AS horse_name, h.slug AS horse_slug, h.breed AS horse_breed, h.trainer_name, h.status AS horse_status
       FROM offerings o
       JOIN stables s ON s.id = o.stable_id
       JOIN horses h ON h.id = o.horse_id
      WHERE o.id = $1
        FOR UPDATE OF o`,
    [offeringId],
  );
  if (!row) throw notFound("That offering");
  return row;
}

export function isManager(offering: Row, user: AuthUser): boolean {
  return user.role === "admin" || offering.owner_user_id === user.id;
}

/** Lock the offering and check the caller runs it. Hides its existence from everyone else. */
export async function lockManagedOffering(tx: Queryable, user: AuthUser, offeringId: string): Promise<Row> {
  const row = await lockOffering(tx, offeringId);
  if (!isManager(row, user)) throw notFound("That offering");
  return row;
}

export function requireStatus(offering: Row, allowed: readonly OfferingStatus[], message: string): void {
  if (!allowed.includes(offering.status)) throw conflict(message);
}

export interface NewLedgerEntry {
  offeringId: string;
  entryDate: string;
  category: LedgerCategory;
  /** Signed: money in is positive, money out negative. */
  amountCents: number;
  memo: string;
  payee?: string | null;
  raceId?: string | null;
  distributionId?: string | null;
  capitalCallId?: string | null;
  reversesEntryId?: string | null;
  documentUrl?: string | null;
  createdBy: string;
}

export async function postEntry(tx: Queryable, entry: NewLedgerEntry): Promise<string> {
  if (!Number.isSafeInteger(entry.amountCents) || entry.amountCents === 0) {
    throw new Error(`refusing to post a ledger entry of ${entry.amountCents} cents`);
  }
  const id = newId();
  await tx.query(
    `INSERT INTO ledger_entries
       (id, offering_id, entry_date, category, amount_cents, memo, payee,
        race_id, distribution_id, capital_call_id, reverses_entry_id, document_url, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      id,
      entry.offeringId,
      entry.entryDate,
      entry.category,
      entry.amountCents,
      entry.memo.slice(0, 400),
      entry.payee ?? null,
      entry.raceId ?? null,
      entry.distributionId ?? null,
      entry.capitalCallId ?? null,
      entry.reversesEntryId ?? null,
      entry.documentUrl ?? null,
      entry.createdBy,
    ],
  );
  // The stable's management fee goes to the stable; if it has owners of its own, into its account.
  if (entry.category === "management_fee") {
    await mirrorHorseFee(tx, {
      id,
      offeringId: entry.offeringId,
      entryDate: entry.entryDate,
      amountCents: entry.amountCents,
      memo: entry.memo,
      reversesEntryId: entry.reversesEntryId ?? null,
      createdBy: entry.createdBy,
    });
  }
  return id;
}

export async function balanceOf(tx: Queryable, offeringId: string): Promise<number> {
  const row = await one(tx, `SELECT COALESCE(SUM(amount_cents), 0) AS balance FROM ledger_entries WHERE offering_id = $1`, [
    offeringId,
  ]);
  return Number(row?.balance ?? 0);
}

/** Owners in a stable order, so pro-rata rounding always lands the same way. */
export async function holdersOf(tx: Queryable, offeringId: string): Promise<{ userId: string; units: number }[]> {
  const rows = await tx.query(
    `SELECT user_id, units FROM holdings
      WHERE offering_id = $1 AND units > 0
      ORDER BY units DESC, acquired_at, user_id`,
    [offeringId],
  );
  return rows.map((row) => ({ userId: row.user_id, units: row.units }));
}

/** Run engine code, turning its range errors into a 400 the form can show. */
export function withEngineErrors<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof RangeError) throw badRequest(capitalise(error.message));
    throw error;
  }
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1) + (text.endsWith(".") ? "" : ".");
}
