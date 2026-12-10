/**
 * Reservations: a member commits to shares, pays the stable's escrow or bank
 * account, and the manager confirms the money arrived. Shares belong to the
 * member from the moment the reservation is marked funded.
 */

import {
  RISK_ACKNOWLEDGEMENT_KEYS,
  RISK_ACKNOWLEDGEMENT_VERSION,
  type PaymentReferenceInput,
  type SubscriptionInput,
} from "@sodapop/shared";
import type { AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one, type Queryable, type Row } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { today } from "../lib/dates.ts";
import { conflict, forbidden, notFound } from "../lib/errors.ts";
import { newId } from "../lib/security.ts";
import { hasInvitation } from "../offerings/read.ts";
import { declareInsider } from "./board.ts";
import { isManager, lockOffering } from "./common.ts";
import { memberLimit } from "./licences.ts";
import { checkHorseLimitThroughStable } from "./stableShares.ts";

/** Who may buy is decided by how the offering is being made under securities law. */
export function assertEligible(offering: Row, member: { accreditationStatus: string }): void {
  if (offering.investor_eligibility !== "accredited_only") return;
  // Rule 506(c) needs verification, not just a tick-box.
  if (offering.securities_path === "reg_d_506c" && member.accreditationStatus !== "verified") {
    throw forbidden(
      "This offering is open to verified accredited investors only. Complete accreditation verification in your account first.",
    );
  }
  if (member.accreditationStatus === "not_provided") {
    throw forbidden(
      "This offering is open to accredited investors only. Confirm your accredited status in your account first.",
    );
  }
}

export async function reserveUnits(
  ctx: AppContext,
  user: AuthUser,
  offeringId: string,
  input: SubscriptionInput,
): Promise<{ id: string; totalCents: number }> {
  return ctx.db.tx(async (tx) => {
    const offering = await lockOffering(tx, offeringId);
    // A listing by invitation answers everyone else exactly as a horse that is not there.
    if (offering.audience === "invited" && !isManager(offering, user) && !(await hasInvitation(tx, offeringId, user.id))) {
      throw notFound("That offering");
    }
    if (offering.status !== "live") throw conflict("This horse is not open for reservations.");
    if (offering.closes_on && offering.closes_on < today()) {
      throw conflict("Reservations for this horse have closed.");
    }
    if (offering.owner_user_id === user.id) {
      throw conflict("You manage this listing. The stable's own shares are the ones it retains at closing.");
    }
    assertEligible(offering, user);

    const taken = await one(
      tx,
      `SELECT COALESCE(SUM(units), 0)                             AS units_taken,
              COALESCE(SUM(units) FILTER (WHERE user_id = $2), 0) AS units_mine
         FROM subscriptions
        WHERE offering_id = $1 AND status IN ('reserved', 'funded')`,
      [offeringId, user.id],
    );
    const available = offering.units_total - offering.units_retained - Number(taken?.units_taken ?? 0);
    if (available <= 0) throw conflict("Every share in this horse has been reserved.");
    if (input.units > available) {
      throw conflict(`Only ${available} ${available === 1 ? "share is" : "shares are"} still available.`);
    }
    const mine = Number(taken?.units_mine ?? 0);
    const { maxUnits: cap, hasLicences } = await memberLimit(tx, offering, offering.horse_breed, user.id);
    if (cap !== null && mine + input.units > cap) {
      const room = Math.max(cap - mine, 0);
      const raised: number | null = offering.licensed_max_units_per_member ?? null;
      const licensedNote =
        raised !== null && !hasLicences
          ? ` Owners whose licences for this horse SodaPop has checked can hold up to ${raised}.`
          : "";
      const limit = hasLicences && raised !== null ? `${cap} shares for a licensed owner` : `${cap} shares per member`;
      throw conflict(
        room === 0
          ? `This offering is limited to ${limit}, and you already have that many.${licensedNote}`
          : `This offering is limited to ${limit}. You can reserve up to ${room} more.${licensedNote}`,
      );
    }
    // What the member owns of this horse through shares in its stable counts toward the same limit.
    if (cap !== null) await checkHorseLimitThroughStable(tx, offering, user.id, mine, input.units, cap);

    const id = newId();
    const unitPriceCents = Number(offering.unit_price_cents);
    const totalCents = unitPriceCents * input.units;
    await tx.query(
      `INSERT INTO subscriptions (id, offering_id, user_id, units, unit_price_cents, total_cents, status, acknowledgements)
       VALUES ($1, $2, $3, $4, $5, $6, 'reserved', $7)`,
      [
        id,
        offeringId,
        user.id,
        input.units,
        unitPriceCents,
        totalCents,
        JSON.stringify({
          version: RISK_ACKNOWLEDGEMENT_VERSION,
          accepted: RISK_ACKNOWLEDGEMENT_KEYS,
          acceptedAt: new Date().toISOString(),
        }),
      ],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "reservation.create",
      entity: "subscription",
      entityId: id,
      detail: { offeringId, units: input.units, totalCents },
    });
    // Someone who works with the horse says so; their shares are then shown on its page as an insider's.
    if (input.insiderRole && (await declareInsider(tx, offeringId, user.id, input.insiderRole))) {
      await audit(tx, {
        actorUserId: user.id,
        action: "insider.declare",
        entity: "offering",
        entityId: offeringId,
        detail: { role: input.insiderRole },
      });
    }
    return { id, totalCents };
  });
}

/** Find the subscription, lock its offering, then lock and re-read the subscription itself. */
async function lockSubscription(tx: Queryable, subscriptionId: string): Promise<{ subscription: Row; offering: Row }> {
  const found = await one(tx, `SELECT offering_id FROM subscriptions WHERE id = $1`, [subscriptionId]);
  if (!found) throw notFound("That reservation");
  const offering = await lockOffering(tx, found.offering_id);
  const subscription = await one(tx, `SELECT * FROM subscriptions WHERE id = $1 FOR UPDATE`, [subscriptionId]);
  if (!subscription) throw notFound("That reservation");
  return { subscription, offering };
}

export async function cancelReservation(
  ctx: AppContext,
  user: AuthUser,
  subscriptionId: string,
  reason: string | null,
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const { subscription, offering } = await lockSubscription(tx, subscriptionId);
    const own = subscription.user_id === user.id;
    if (!own && !isManager(offering, user)) throw notFound("That reservation");
    if (subscription.status !== "reserved") {
      throw conflict(
        subscription.status === "funded"
          ? "This reservation has been paid for. Ask the stable for a refund instead."
          : "This reservation is no longer open.",
      );
    }
    await tx.query(
      `UPDATE subscriptions SET status = 'cancelled', cancelled_at = now(), cancelled_reason = $2 WHERE id = $1`,
      [subscriptionId, reason ?? (own ? "Cancelled by the member" : "Cancelled by the stable")],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "reservation.cancel",
      entity: "subscription",
      entityId: subscriptionId,
      detail: { offeringId: offering.id, units: subscription.units, by: own ? "member" : "manager" },
    });
  });
}

export async function markFunded(
  ctx: AppContext,
  user: AuthUser,
  subscriptionId: string,
  input: PaymentReferenceInput,
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const { subscription, offering } = await lockSubscription(tx, subscriptionId);
    if (!isManager(offering, user)) throw notFound("That reservation");
    if (offering.status !== "live") throw conflict("Payments can only be recorded while the offering is open.");
    if (subscription.status !== "reserved") throw conflict("This reservation is not awaiting payment.");

    const member = await one(tx, `SELECT kyc_status, accreditation_status FROM users WHERE id = $1`, [subscription.user_id]);
    if (!member) throw notFound("That member");
    if (ctx.config.requireKycToFund && member.kyc_status !== "verified") {
      throw conflict(
        "This member's identity has not been verified yet. SodaPop must verify them before their payment can be recorded.",
      );
    }
    assertEligible(offering, { accreditationStatus: member.accreditation_status });

    await tx.query(
      `UPDATE subscriptions
          SET status = 'funded', funded_at = now(), payment_method = $2, payment_reference = $3
        WHERE id = $1`,
      [subscriptionId, input.paymentMethod, input.paymentReference],
    );
    await tx.query(
      `INSERT INTO holdings (offering_id, user_id, units, is_stable)
       VALUES ($1, $2, $3, FALSE)
       ON CONFLICT (offering_id, user_id) DO UPDATE SET units = holdings.units + EXCLUDED.units`,
      [offering.id, subscription.user_id, subscription.units],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "reservation.fund",
      entity: "subscription",
      entityId: subscriptionId,
      detail: {
        offeringId: offering.id,
        units: subscription.units,
        totalCents: Number(subscription.total_cents),
        method: input.paymentMethod,
      },
    });
  });
}

export async function refundSubscription(
  ctx: AppContext,
  user: AuthUser,
  subscriptionId: string,
  reason: string | null,
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const { subscription, offering } = await lockSubscription(tx, subscriptionId);
    if (!isManager(offering, user)) throw notFound("That reservation");
    if (subscription.status !== "funded") throw conflict("Only a paid reservation can be refunded.");
    if (offering.status !== "live") {
      throw conflict("This offering has closed. Shares in a closed offering cannot be refunded here.");
    }
    await tx.query(
      `UPDATE subscriptions SET status = 'refunded', cancelled_at = now(), cancelled_reason = $2 WHERE id = $1`,
      [subscriptionId, reason ?? "Refunded by the stable"],
    );
    const updated = await tx.query(
      `UPDATE holdings SET units = units - $3 WHERE offering_id = $1 AND user_id = $2 AND units >= $3 RETURNING units`,
      [offering.id, subscription.user_id, subscription.units],
    );
    if (updated.length === 0) throw new Error(`holding for subscription ${subscriptionId} is smaller than the refund`);
    await audit(tx, {
      actorUserId: user.id,
      action: "reservation.refund",
      entity: "subscription",
      entityId: subscriptionId,
      detail: { offeringId: offering.id, units: subscription.units, totalCents: Number(subscription.total_cents), reason },
    });
  });
}
