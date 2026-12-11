/**
 * The horse's books: expenses and income, race settlements, distributions to
 * owners and capital calls. Everything here ends as rows in the append-only
 * ledger, so the balance owners see is always the sum of what was posted.
 */

import {
  allocateProRata,
  formatUsd,
  ledgerCategoryInfo,
  ordinal,
  perShare,
  settleRace,
  signedLedgerAmount,
  type CapitalCallInput,
  type DistributionInput,
  type LedgerEntryInput,
  type PaymentReferenceInput,
  type RaceResultInput,
  type RaceSettlement,
  type SettlementLine,
} from "@sodapop/shared";
import type { AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one, type Queryable, type Row } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { calendarDate, today } from "../lib/dates.ts";
import { badRequest, conflict, notFound } from "../lib/errors.ts";
import { newId } from "../lib/security.ts";
import {
  assertCentAShare,
  balanceOf,
  holdersOf,
  insertOwnerLines,
  isManager,
  lockManagedOffering,
  lockOffering,
  postEntry,
  requireStatus,
  withEngineErrors,
} from "./common.ts";
import { stablePayoutsReceived, stablePaysHorseCall } from "./stableAccount.ts";
import { cancelOpenOrders, reopenSoon } from "./market.ts";

const BOOKS_CLOSED = "The books open when the offering closes and shut when the co-ownership is wound up.";

/** The day the books opened, on SodaPop's calendar. */
function closedOn(offering: Row): string {
  return calendarDate(offering.closed_at);
}

function assertBookDate(offering: Row, date: string, what: string): void {
  if (date > today()) throw badRequest(`${what} cannot be in the future.`, { date: "Use today's date or earlier" });
  if (date < closedOn(offering)) {
    throw badRequest(`${what} is before the offering closed. Anything earlier belongs to the stable, not the co-ownership.`);
  }
}

function paymentNote(input: PaymentReferenceInput): string {
  return input.paymentReference ? `${input.paymentMethod}: ${input.paymentReference}` : input.paymentMethod;
}

// --- manual entries ------------------------------------------------------------------

export async function addLedgerEntry(
  ctx: AppContext,
  user: AuthUser,
  offeringId: string,
  input: LedgerEntryInput,
): Promise<{ id: string }> {
  return ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, offeringId);
    requireStatus(offering, ["active"], BOOKS_CLOSED);
    assertBookDate(offering, input.entryDate, "The entry date");
    const id = await postEntry(tx, {
      offeringId,
      entryDate: input.entryDate,
      category: input.category,
      amountCents: signedLedgerAmount(input.category, input.amountCents),
      memo: input.memo,
      payee: input.payee,
      documentUrl: input.documentUrl,
      createdBy: user.id,
    });
    await audit(tx, {
      actorUserId: user.id,
      action: "ledger.post",
      entity: "ledger_entry",
      entityId: id,
      detail: { offeringId, category: input.category, amountCents: input.amountCents },
    });
    return { id };
  });
}

export async function reverseLedgerEntry(ctx: AppContext, user: AuthUser, entryId: string): Promise<{ id: string }> {
  const found = await one(ctx.db, `SELECT offering_id FROM ledger_entries WHERE id = $1`, [entryId]);
  if (!found) throw notFound("That entry");
  return ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, found.offering_id);
    requireStatus(offering, ["active"], BOOKS_CLOSED);
    const entry = await one(tx, `SELECT * FROM ledger_entries WHERE id = $1`, [entryId]);
    if (!entry) throw notFound("That entry");
    if (entry.reverses_entry_id) throw conflict("A reversal cannot itself be reversed. Post a new entry instead.");
    if (entry.race_id) throw conflict("This entry belongs to a race result. Void the race result to reverse it.");
    if (entry.distribution_id) throw conflict("This entry belongs to a distribution. Cancel the distribution instead.");
    if (entry.capital_call_id || entry.category === "reserve_funding") {
      throw conflict("Owner contributions cannot be reversed from the ledger.");
    }
    const already = await one(tx, `SELECT 1 FROM ledger_entries WHERE reverses_entry_id = $1`, [entryId]);
    if (already) throw conflict("This entry has already been reversed.");

    const id = await postEntry(tx, {
      offeringId: offering.id,
      entryDate: today(),
      category: entry.category,
      amountCents: -Number(entry.amount_cents),
      memo: `Reversal: ${entry.memo}`,
      payee: entry.payee,
      reversesEntryId: entryId,
      createdBy: user.id,
    });
    await audit(tx, {
      actorUserId: user.id,
      action: "ledger.reverse",
      entity: "ledger_entry",
      entityId: entryId,
      detail: { offeringId: offering.id, reversalId: id },
    });
    return { id };
  });
}

// --- races ---------------------------------------------------------------------------

/**
 * Work out what a result is worth. The offering's agreed terms give the
 * default; when the manager supplies the lines from the horsemen's bookkeeper
 * statement, those figures win.
 */
function settleResult(offering: Row, input: RaceResultInput): RaceSettlement & { source: "terms" | "statement" } {
  const computed = withEngineErrors(() =>
    settleRace({
      purseCents: input.purseCents,
      schedule: offering.purse_schedule,
      finishPosition: input.finishPosition,
      fieldSize: input.fieldSize,
      deadHeatCount: input.deadHeatCount,
      terms: offering.race_terms,
      grossPurseOverrideCents: input.grossPurseCents ?? null,
    }),
  );
  if (!input.deductions) return { ...computed, source: "terms" };

  const deductions: SettlementLine[] = [];
  input.deductions.forEach((line, index) => {
    // An expense: money paid out to owners is a payout, with its own record and lines, never a deduction.
    const info = ledgerCategoryInfo(line.category);
    if (info.direction !== "out" || info.group === "capital") {
      throw badRequest("Deductions must use an expense category.", {
        [`deductions.${index}.category`]: "Choose an expense category",
      });
    }
    if (line.amountCents <= 0) return;
    deductions.push({
      key: line.key,
      category: line.category,
      label: line.label,
      detail: "From the bookkeeper statement",
      amountCents: -line.amountCents,
    });
  });
  const totalDeductionsCents = deductions.reduce((sum, line) => sum - line.amountCents, 0);
  return {
    grossPurseCents: computed.grossPurseCents,
    deductions,
    totalDeductionsCents,
    netToOperatingCents: computed.grossPurseCents - totalDeductionsCents,
    takeRateBps:
      computed.grossPurseCents > 0 ? Math.round((totalDeductionsCents * 10_000) / computed.grossPurseCents) : null,
    source: "statement",
  };
}

export async function recordRace(
  ctx: AppContext,
  user: AuthUser,
  offeringId: string,
  input: RaceResultInput,
): Promise<{ id: string; settlement: RaceSettlement }> {
  const recorded = await ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, offeringId);
    requireStatus(offering, ["active"], "Race results are recorded once the offering has closed.");
    assertBookDate(offering, input.raceDate, "The race date");
    // What is wrong with the request itself comes first, then what clashes with the books.
    const settlement = settleResult(offering, input);
    const duplicate = await one(
      tx,
      `SELECT 1 FROM races WHERE offering_id = $1 AND race_date = $2 AND voided_at IS NULL`,
      [offeringId, input.raceDate],
    );
    if (duplicate) {
      throw conflict("A result is already recorded for that date. Void it first if it needs correcting.");
    }
    const raceId = newId();
    await tx.query(
      `INSERT INTO races
         (id, offering_id, race_date, track, race_name, race_class, surface, distance, purse_cents, field_size,
          finish_position, dead_heat_count, jockey_name, gross_purse_cents, deductions_cents, settlement, notes, created_by,
          claiming_price_cents)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
      [
        raceId,
        offeringId,
        input.raceDate,
        input.track,
        input.raceName,
        input.raceClass,
        input.surface,
        input.distance,
        input.purseCents,
        input.fieldSize,
        input.finishPosition,
        input.deadHeatCount,
        input.jockeyName,
        settlement.grossPurseCents,
        settlement.totalDeductionsCents,
        JSON.stringify(settlement),
        input.notes,
        user.id,
        input.claimingPriceCents,
      ],
    );

    const where = `${input.track}, ${input.raceDate}`;
    const finish =
      input.finishPosition === null ? "did not finish" : `${ordinal(input.finishPosition)} of ${input.fieldSize}`;
    if (settlement.grossPurseCents > 0) {
      await postEntry(tx, {
        offeringId,
        entryDate: input.raceDate,
        category: "purse",
        amountCents: settlement.grossPurseCents,
        memo: `Purse, ${finish} at ${where}`,
        raceId,
        createdBy: user.id,
      });
    }
    for (const line of settlement.deductions) {
      await postEntry(tx, {
        offeringId,
        entryDate: input.raceDate,
        category: line.category,
        amountCents: line.amountCents,
        memo: `${line.label} (${line.detail}) – ${where}`,
        payee: line.key === "jockey" ? input.jockeyName : line.key === "trainer" ? offering.trainer_name : null,
        raceId,
        createdBy: user.id,
      });
    }

    if (offering.horse_status === "unraced" || offering.horse_status === "in_training") {
      await tx.query(`UPDATE horses SET status = 'racing', updated_at = now() WHERE id = $1`, [offering.horse_id]);
    }
    await audit(tx, {
      actorUserId: user.id,
      action: "race.record",
      entity: "race",
      entityId: raceId,
      detail: {
        offeringId,
        raceDate: input.raceDate,
        finishPosition: input.finishPosition,
        grossPurseCents: settlement.grossPurseCents,
        netCents: settlement.netToOperatingCents,
        source: settlement.source,
      },
    });
    return { id: raceId, settlement };
  });
  // The result is posted: a market paused for the race can reopen.
  await reopenSoon(ctx, offeringId);
  return recorded;
}

export async function voidRace(ctx: AppContext, user: AuthUser, raceId: string): Promise<void> {
  const found = await one(ctx.db, `SELECT offering_id FROM races WHERE id = $1`, [raceId]);
  if (!found) throw notFound("That race result");
  await ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, found.offering_id);
    requireStatus(offering, ["active"], BOOKS_CLOSED);
    const race = await one(tx, `SELECT * FROM races WHERE id = $1 FOR UPDATE`, [raceId]);
    if (!race) throw notFound("That race result");
    if (race.voided_at) throw conflict("This race result has already been voided.");

    const entries = await tx.query(
      `SELECT e.* FROM ledger_entries e
        WHERE e.race_id = $1 AND e.reverses_entry_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses_entry_id = e.id)
        ORDER BY e.seq`,
      [raceId],
    );
    for (const entry of entries) {
      await postEntry(tx, {
        offeringId: offering.id,
        entryDate: today(),
        category: entry.category,
        amountCents: -Number(entry.amount_cents),
        memo: `Reversal (race result voided): ${entry.memo}`,
        payee: entry.payee,
        raceId,
        reversesEntryId: entry.id,
        createdBy: user.id,
      });
    }
    await tx.query(`UPDATE races SET voided_at = now() WHERE id = $1`, [raceId]);
    await audit(tx, {
      actorUserId: user.id,
      action: "race.void",
      entity: "race",
      entityId: raceId,
      detail: { offeringId: offering.id, entriesReversed: entries.length },
    });
  });
}

// --- distributions -------------------------------------------------------------------

/**
 * A payout and a call for more money are both fixed on the owners of the day:
 * the payout is theirs whoever buys their shares afterwards, and so is the
 * call. So each changes at a stroke what a share bought now is worth, by the
 * amount a share, and leaves one side of the market's waiting orders priced
 * for yesterday: bids after a payout, offers after a call. Whoever saw it
 * first could trade against the bids, and the stable sees it first; the
 * offers could not trade, because an owner who owes a call cannot sell, yet
 * they stayed in the book. Those orders are cancelled with the reason, in the
 * same step that fixes the owners. Cancelling the payout or the call does
 * the same to the other side.
 */
const eachShare = (totalCents: number, offering: Row) =>
  `${formatUsd(perShare(totalCents, Number(offering.units_total)), { cents: "always" })} a share`;

export async function declareDistribution(
  ctx: AppContext,
  user: AuthUser,
  offeringId: string,
  input: DistributionInput,
): Promise<{ id: string }> {
  return ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, offeringId);
    requireStatus(offering, ["active"], BOOKS_CLOSED);
    assertBookDate(offering, input.declaredOn, "The distribution date");
    // A final payout is whatever is left, however little: it must equal the whole balance, so it cannot be split up.
    if (input.kind !== "final") assertCentAShare(Number(offering.units_total), input.totalCents, "payout", "this horse's");
    // One payout waiting at a time, like calls for money: a request sent twice
    // (a double click, a retry) cannot pay owners twice.
    const waiting = await one(tx, `SELECT 1 FROM distributions WHERE offering_id = $1 AND status = 'declared' LIMIT 1`, [offeringId]);
    if (waiting) {
      throw conflict("A payout to owners is still waiting to be paid. Mark it paid, or cancel it, before declaring another.");
    }

    const balance = await balanceOf(tx, offeringId);
    if (input.totalCents > balance) {
      throw conflict(
        balance > 0
          ? `The operating account holds ${formatUsd(balance)}. A distribution cannot be larger than that.`
          : "There is nothing in the operating account to distribute.",
      );
    }
    if (input.kind === "final" && input.totalCents !== balance) {
      throw conflict(`A final distribution pays out the whole balance, which is ${formatUsd(balance)}.`);
    }

    const holders = await holdersOf(tx, offeringId);
    if (holders.length === 0) throw conflict("This horse has no owners on record.");
    const amounts = allocateProRata(
      input.totalCents,
      holders.map((holder) => holder.units),
    );

    const id = newId();
    await tx.query(
      `INSERT INTO distributions (id, offering_id, declared_on, kind, total_cents, memo, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'declared', $7)`,
      [id, offeringId, input.declaredOn, input.kind, input.totalCents, input.memo, user.id],
    );
    await insertOwnerLines(tx, "distribution_lines", id, holders, amounts);
    await postEntry(tx, {
      offeringId,
      entryDate: input.declaredOn,
      category: "distribution",
      amountCents: -input.totalCents,
      memo: `${input.kind === "final" ? "Final distribution" : "Distribution"} to owners: ${input.memo}`,
      distributionId: id,
      createdBy: user.id,
    });
    const bidsCancelled = await cancelOpenOrders(
      tx,
      offeringId,
      `Cancelled: a payout of ${eachShare(input.totalCents, offering)} was declared, and a share bought now comes without it. Bid again at a price that allows for that.`,
      "buy",
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "distribution.declare",
      entity: "distribution",
      entityId: id,
      detail: { offeringId, totalCents: input.totalCents, kind: input.kind, owners: holders.length, bidsCancelled },
    });
    return { id };
  });
}

async function lockDistribution(tx: Queryable, user: AuthUser, distributionId: string) {
  const found = await one(tx, `SELECT offering_id FROM distributions WHERE id = $1`, [distributionId]);
  if (!found) throw notFound("That distribution");
  const offering = await lockOffering(tx, found.offering_id);
  if (!isManager(offering, user)) throw notFound("That distribution");
  const distribution = await one(tx, `SELECT * FROM distributions WHERE id = $1 FOR UPDATE`, [distributionId]);
  if (!distribution) throw notFound("That distribution");
  return { offering, distribution };
}

async function finishDistributionIfPaid(tx: Queryable, distributionId: string): Promise<void> {
  await tx.query(
    `UPDATE distributions SET status = 'paid'
      WHERE id = $1 AND status = 'declared'
        AND NOT EXISTS (SELECT 1 FROM distribution_lines WHERE distribution_id = $1 AND status = 'pending')`,
    [distributionId],
  );
}

/** Mark one owner's payment (or, with `lineId` null, every outstanding payment) as sent. */
export async function markDistributionPaid(
  ctx: AppContext,
  user: AuthUser,
  distributionId: string,
  lineId: string | null,
  input: PaymentReferenceInput,
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const { offering, distribution } = await lockDistribution(tx, user, distributionId);
    if (distribution.status !== "declared") throw conflict("This distribution is not awaiting payment.");
    const updated = await tx.query(
      `UPDATE distribution_lines
          SET status = 'paid', paid_at = now(), payment_reference = $3
        WHERE distribution_id = $1 AND status = 'pending' AND ($2::uuid IS NULL OR id = $2::uuid)
        RETURNING id, user_id, amount_cents`,
      [distributionId, lineId, paymentNote(input)],
    );
    if (updated.length === 0) throw conflict("That payment has already been recorded.");
    // The stable's own part goes into its account when it has owners of its own.
    await stablePayoutsReceived(tx, offering, distribution, updated as { id: string; user_id: string; amount_cents: number }[], user.id);
    await finishDistributionIfPaid(tx, distributionId);
    await audit(tx, {
      actorUserId: user.id,
      action: "distribution.pay",
      entity: "distribution",
      entityId: distributionId,
      detail: { offeringId: offering.id, lines: updated.length },
    });
  });
}

export async function cancelDistribution(ctx: AppContext, user: AuthUser, distributionId: string): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const { offering, distribution } = await lockDistribution(tx, user, distributionId);
    if (distribution.status !== "declared") throw conflict("Only a distribution that has not been paid can be cancelled.");
    const paid = await one(
      tx,
      `SELECT COUNT(*) AS n FROM distribution_lines WHERE distribution_id = $1 AND status = 'paid'`,
      [distributionId],
    );
    if (Number(paid?.n ?? 0) > 0) {
      throw conflict("Some owners have already been paid, so this distribution can no longer be cancelled.");
    }
    await tx.query(`UPDATE distributions SET status = 'cancelled' WHERE id = $1`, [distributionId]);
    await tx.query(`UPDATE distribution_lines SET status = 'cancelled' WHERE distribution_id = $1`, [distributionId]);
    const entry = await one(
      tx,
      `SELECT * FROM ledger_entries WHERE distribution_id = $1 AND reverses_entry_id IS NULL`,
      [distributionId],
    );
    if (entry) {
      await postEntry(tx, {
        offeringId: offering.id,
        entryDate: today(),
        category: "distribution",
        amountCents: -Number(entry.amount_cents),
        memo: `Reversal (distribution cancelled): ${entry.memo}`,
        distributionId,
        reversesEntryId: entry.id,
        createdBy: user.id,
      });
    }
    const offersCancelled = await cancelOpenOrders(
      tx,
      offering.id,
      `Cancelled: the payout of ${eachShare(Number(distribution.total_cents), offering)} was cancelled, so a share carries that money again. Offer again at a price that allows for that.`,
      "sell",
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "distribution.cancel",
      entity: "distribution",
      entityId: distributionId,
      detail: { offeringId: offering.id, totalCents: Number(distribution.total_cents), offersCancelled },
    });
  });
}

// --- capital calls -------------------------------------------------------------------

export async function createCapitalCall(
  ctx: AppContext,
  user: AuthUser,
  offeringId: string,
  input: CapitalCallInput,
): Promise<{ id: string }> {
  return ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, offeringId);
    requireStatus(offering, ["active"], BOOKS_CLOSED);
    assertBookDate(offering, input.calledOn, "The call date");
    assertCentAShare(Number(offering.units_total), input.totalCents, "call for money", "this horse's");
    const open = await one(tx, `SELECT COUNT(*) AS n FROM capital_calls WHERE offering_id = $1 AND status = 'open'`, [
      offeringId,
    ]);
    if (Number(open?.n ?? 0) > 0) {
      throw conflict("There is already an open capital call for this horse. Settle or cancel it first.");
    }

    const holders = await holdersOf(tx, offeringId);
    if (holders.length === 0) throw conflict("This horse has no owners on record.");
    const amounts = allocateProRata(
      input.totalCents,
      holders.map((holder) => holder.units),
    );
    const id = newId();
    await tx.query(
      `INSERT INTO capital_calls (id, offering_id, called_on, due_on, total_cents, purpose, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'open', $7)`,
      [id, offeringId, input.calledOn, input.dueOn, input.totalCents, input.purpose, user.id],
    );
    await insertOwnerLines(tx, "capital_call_lines", id, holders, amounts);
    const offersCancelled = await cancelOpenOrders(
      tx,
      offeringId,
      `Cancelled: a call for ${eachShare(input.totalCents, offering)} went out to today's owners. Pay your part, then offer again at a price that allows for it.`,
      "sell",
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "capital_call.create",
      entity: "capital_call",
      entityId: id,
      detail: { offeringId, totalCents: input.totalCents, owners: holders.length, offersCancelled },
    });
    return { id };
  });
}

async function lockCapitalCall(tx: Queryable, user: AuthUser, callId: string) {
  const found = await one(tx, `SELECT offering_id FROM capital_calls WHERE id = $1`, [callId]);
  if (!found) throw notFound("That capital call");
  const offering = await lockOffering(tx, found.offering_id);
  if (!isManager(offering, user)) throw notFound("That capital call");
  const call = await one(tx, `SELECT * FROM capital_calls WHERE id = $1 FOR UPDATE`, [callId]);
  if (!call) throw notFound("That capital call");
  return { offering, call };
}

/** Record that an owner paid their part of a call, or that the manager has waived it. */
export async function settleCallLine(
  ctx: AppContext,
  user: AuthUser,
  callId: string,
  lineId: string,
  action: "paid" | "waived",
  input: PaymentReferenceInput | null,
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const { offering, call } = await lockCapitalCall(tx, user, callId);
    if (call.status !== "open") throw conflict("This capital call is no longer open.");
    const line = await one(tx, `SELECT * FROM capital_call_lines WHERE id = $1 AND capital_call_id = $2 FOR UPDATE`, [
      lineId,
      callId,
    ]);
    if (!line) throw notFound("That owner's part of the call");
    if (line.status !== "due") throw conflict("This amount has already been settled.");

    if (action === "paid") {
      if (!input) throw badRequest("Say how the payment was received.");
      // The stable's own part comes out of its account when it has owners of its own.
      await stablePaysHorseCall(tx, offering, call, line, user.id);
      await tx.query(
        `UPDATE capital_call_lines SET status = 'paid', paid_at = now(), payment_reference = $2 WHERE id = $1`,
        [lineId, paymentNote(input)],
      );
      await postEntry(tx, {
        offeringId: offering.id,
        entryDate: today(),
        category: "capital_call",
        amountCents: Number(line.amount_cents),
        memo: `Capital call payment received: ${call.purpose}`,
        capitalCallId: callId,
        createdBy: user.id,
      });
    } else {
      // The stable runs the horse's books: letting itself off would leave the other owners to carry its part.
      if (line.user_id === offering.owner_user_id) throw conflict("The stable's principals cannot waive their own part of a call.");
      await tx.query(`UPDATE capital_call_lines SET status = 'waived' WHERE id = $1`, [lineId]);
    }
    await tx.query(
      `UPDATE capital_calls SET status = 'settled'
        WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM capital_call_lines WHERE capital_call_id = $1 AND status = 'due')`,
      [callId],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: `capital_call.${action}`,
      entity: "capital_call",
      entityId: callId,
      detail: { offeringId: offering.id, lineId, amountCents: Number(line.amount_cents) },
    });
  });
}

export async function cancelCapitalCall(ctx: AppContext, user: AuthUser, callId: string): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const { offering, call } = await lockCapitalCall(tx, user, callId);
    if (call.status !== "open") throw conflict("This capital call is no longer open.");
    const paid = await one(
      tx,
      `SELECT COUNT(*) AS n FROM capital_call_lines WHERE capital_call_id = $1 AND status = 'paid'`,
      [callId],
    );
    if (Number(paid?.n ?? 0) > 0) {
      throw conflict("Some owners have already paid. Waive the remaining amounts instead of cancelling the call.");
    }
    await tx.query(`UPDATE capital_calls SET status = 'cancelled' WHERE id = $1`, [callId]);
    await tx.query(`UPDATE capital_call_lines SET status = 'cancelled' WHERE capital_call_id = $1`, [callId]);
    const bidsCancelled = await cancelOpenOrders(
      tx,
      offering.id,
      `Cancelled: the call for ${eachShare(Number(call.total_cents), offering)} was cancelled, so that money will not come in. Bid again at a price that allows for that.`,
      "buy",
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "capital_call.cancel",
      entity: "capital_call",
      entityId: callId,
      detail: { offeringId: offering.id, bidsCancelled },
    });
  });
}
