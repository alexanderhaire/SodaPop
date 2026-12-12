/**
 * The two ends of a co-ownership's life: closing the offering (shares issued,
 * operating account opened) and winding it up (horse sold, claimed or retired
 * and every cent paid out).
 */

import { closingStatement, formatUsd, type ClosingStatement, type WindUpInput } from "@sodapop/shared";
import type { AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { calendarDate, today } from "../lib/dates.ts";
import { badRequest, conflict } from "../lib/errors.ts";
import { toEngineTerms } from "../offerings/mappers.ts";
import { balanceOf, lockManagedOffering, postEntry, requireStatus, withEngineErrors } from "./common.ts";
import { cancelOpenOrders } from "./market.ts";

export interface CloseOptions {
  /**
   * Record the closing as having happened at this moment. Only the demo seed
   * uses it, to build a horse with some history; the API always closes "now".
   */
  asOf?: Date;
}

export async function closeOffering(
  ctx: AppContext,
  user: AuthUser,
  offeringId: string,
  options: CloseOptions = {},
): Promise<ClosingStatement> {
  const closedAt = options.asOf ?? new Date();
  return ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, offeringId);
    requireStatus(offering, ["live"], "Only an open offering can be closed.");

    const funded = await one(
      tx,
      `SELECT COALESCE(SUM(units), 0) AS units FROM subscriptions WHERE offering_id = $1 AND status = 'funded'`,
      [offeringId],
    );
    const unitsSold = Number(funded?.units ?? 0);
    if (unitsSold < 1) {
      throw conflict("No shares have been paid for yet. Record members' payments first, or withdraw the offering.");
    }
    if (unitsSold < offering.min_units_to_close) {
      throw conflict(
        `This offering needs at least ${offering.min_units_to_close} shares paid for before it can close; ${unitsSold} are paid so far.`,
      );
    }

    // Anything still unpaid lapses; the stable keeps those shares.
    await tx.query(
      `UPDATE subscriptions
          SET status = 'cancelled', cancelled_at = now(),
              cancelled_reason = 'The offering closed before payment was received'
        WHERE offering_id = $1 AND status = 'reserved'`,
      [offeringId],
    );

    const terms = toEngineTerms(offering);
    // Terms the engine cannot close on are answered in words, like every other refusal here.
    const statement = withEngineErrors(() => closingStatement(terms, unitsSold));

    if (statement.unitsHeldBySeller > 0) {
      await tx.query(
        // Held from the closing, which the sample data dates in the past, not from the moment it is recorded.
        `INSERT INTO holdings (offering_id, user_id, units, is_stable, acquired_at)
         VALUES ($1, $2, $3, TRUE, $4)
         ON CONFLICT (offering_id, user_id)
         DO UPDATE SET units = holdings.units + EXCLUDED.units, is_stable = TRUE,
                       acquired_at = CASE WHEN holdings.units = 0 THEN EXCLUDED.acquired_at
                                          ELSE LEAST(holdings.acquired_at, EXCLUDED.acquired_at) END`,
        [offeringId, offering.owner_user_id, statement.unitsHeldBySeller, closedAt],
      );
    }

    // Open the horse's operating account.
    const entryDate = calendarDate(closedAt);
    if (statement.reserveFundedCents > 0) {
      await postEntry(tx, {
        offeringId,
        entryDate,
        category: "reserve_funding",
        amountCents: statement.reserveFundedCents,
        memo: `Operating reserve funded at closing (${unitsSold} shares sold, ${statement.unitsHeldBySeller} kept by the stable)`,
        createdBy: user.id,
      });
    }
    if (terms.setupCostsCents > 0) {
      await postEntry(tx, {
        offeringId,
        entryDate,
        category: "reserve_funding",
        amountCents: terms.setupCostsCents,
        memo: "Setup costs funded at closing",
        createdBy: user.id,
      });
    }

    await tx.query(
      `UPDATE offerings SET status = 'active', closed_at = $3, closing_statement = $2, updated_at = now() WHERE id = $1`,
      [offeringId, JSON.stringify(statement), closedAt],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "offering.close",
      entity: "offering",
      entityId: offeringId,
      detail: { ...statement },
    });
    return statement;
  });
}

const HORSE_STATUS_AFTER: Record<WindUpInput["reason"], string | null> = {
  sold: "sold",
  claimed: "claimed",
  retired: "retired",
  deceased: "deceased",
  other: null,
};

export async function windUp(ctx: AppContext, user: AuthUser, offeringId: string, input: WindUpInput): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, offeringId);
    requireStatus(offering, ["active"], "Only an active co-ownership can be wound up.");
    // The date goes on the record owners keep and into the horse's value history, so it is held to the life of
    // the co-ownership here as well as on the page.
    if (input.effectiveOn > today()) {
      throw badRequest("The wind-up date cannot be in the future.", { effectiveOn: "Use today's date or earlier" });
    }
    if (input.effectiveOn < calendarDate(offering.closed_at)) {
      throw badRequest("The wind-up date is before the offering closed. A co-ownership cannot end before it began.", {
        effectiveOn: "Use the day the offering closed or later",
      });
    }
    // Owners voting on a race for a horse that is leaving would be told it will run.
    if (await one(tx, `SELECT 1 FROM race_votes WHERE offering_id = $1 AND status = 'open'`, [offeringId])) {
      throw conflict("Owners are voting on this horse's next race. Call off the vote, and say why, before winding up.");
    }

    const balance = await balanceOf(tx, offeringId);
    if (balance > 0) {
      throw conflict(
        `The operating account still holds ${formatUsd(balance)}. Record any final bills, then declare a final distribution.`,
      );
    }
    if (balance < 0) {
      throw conflict(
        `The operating account is overdrawn by ${formatUsd(-balance)}. Settle it with a capital call or a correcting entry first.`,
      );
    }
    const open = await one(
      tx,
      `SELECT
         (SELECT COUNT(*) FROM capital_calls WHERE offering_id = $1 AND status = 'open') AS open_calls,
         (SELECT COUNT(*) FROM distribution_lines l JOIN distributions d ON d.id = l.distribution_id
           WHERE d.offering_id = $1 AND l.status = 'pending')                           AS unpaid_lines`,
      [offeringId],
    );
    if (Number(open?.open_calls ?? 0) > 0) throw conflict("Settle or cancel the open capital call before winding up.");
    if (Number(open?.unpaid_lines ?? 0) > 0) {
      throw conflict("Some distribution payments are still marked unpaid. Pay owners before winding up.");
    }

    await cancelOpenOrders(tx, offeringId, "The partnership was wound up, so this horse's shares no longer trade.");
    await tx.query(`UPDATE offerings SET status = 'wound_up', wound_up_at = now(), wind_up = $2, updated_at = now() WHERE id = $1`, [
      offeringId,
      JSON.stringify(input),
    ]);
    const horseStatus = HORSE_STATUS_AFTER[input.reason];
    if (horseStatus) {
      await tx.query(`UPDATE horses SET status = $2, updated_at = now() WHERE id = $1`, [offering.horse_id, horseStatus]);
    }
    await audit(tx, {
      actorUserId: user.id,
      action: "offering.wind_up",
      entity: "offering",
      entityId: offeringId,
      detail: { reason: input.reason, effectiveOn: input.effectiveOn },
    });
  });
}
