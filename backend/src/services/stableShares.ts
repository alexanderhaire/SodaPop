/**
 * Shares in a stable: the write side.
 *
 * A stable offers shares in itself, by invitation only. SodaPop reviews the
 * offering, invited members reserve and pay, and at closing the shares are
 * issued and the money members paid opens the stable's account. From then on
 * the stable runs that account: its monthly fee, its own costs, payouts to its
 * owners and calls for more money. Money between the stable and its horses is
 * posted by the hooks in stableAccount.ts.
 *
 * Every limit on a horse counts what a member owns through the stable: their
 * part of the stable times the stable's shares in the horse.
 */

import {
  allocateProRata,
  closeStableFund as closeStableFundTerms,
  feeEntryDate,
  feeMonthsSince,
  formatFeeMonth,
  formatShareCount,
  formatUsd,
  horseRoomUnderLimit,
  horseSharesThroughStable,
  issueMonthDays,
  priceStableFund,
  REVERSIBLE_STABLE_ACCOUNT_CATEGORIES,
  SECURITIES_PATHS,
  signedStableAmount,
  STABLE_SHARE_ACKNOWLEDGEMENT_KEYS,
  STABLE_SHARE_ACKNOWLEDGEMENT_VERSION,
  stableFeeForMonth,
  stableRoomUnderHorseLimit,
  stableUnitsWhileOpen,
  validateStableFundTerms,
  withinHorseLimit,
  type Breed,
  type CapitalCallInput,
  type PaymentReferenceInput,
  type StableAccountCategory,
  type StableAccountEntryInput,
  type StableFundClosing,
  type StableFundInput,
  type StableFundReviewInput,
  type StableFundStatus,
  type StableFundTerms,
  type StablePayoutInput,
  type StableShareReservationInput,
} from "@sodapop/shared";
import type { AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one, type Queryable, type Row } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { calendarDate, today } from "../lib/dates.ts";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.ts";
import { newId, newInviteCode } from "../lib/security.ts";
import { assertCentAShare, insertOwnerLines, withEngineErrors } from "./common.ts";
import { currentLicences, limitFor, memberLimits } from "./licences.ts";
import { postStableEntry, sharesIssuedOn, stableBalance } from "./stableAccount.ts";

const FUND_SELECT = `
  SELECT f.*, s.owner_user_id, s.name AS stable_name, s.slug AS stable_slug,
         s.verification_status AS stable_verification_status
    FROM stable_funds f
    JOIN stables s ON s.id = f.stable_id`;

export function canManageFund(fund: Row, user: AuthUser | null | undefined): boolean {
  return !!user && (user.role === "admin" || fund.owner_user_id === user.id);
}

export async function lockFund(tx: Queryable, fundId: string): Promise<Row> {
  const row = await one(tx, `${FUND_SELECT} WHERE f.id = $1 FOR UPDATE OF f`, [fundId]);
  if (!row) throw notFound("That offering of shares");
  return row;
}

/** Lock the offering and check the caller runs the stable. Hides it from everyone else. */
export async function lockManagedFund(tx: Queryable, user: AuthUser, fundId: string): Promise<Row> {
  const row = await lockFund(tx, fundId);
  if (!canManageFund(row, user)) throw notFound("That offering of shares");
  return row;
}

function requireFundStatus(fund: Row, allowed: readonly StableFundStatus[], message: string): void {
  if (!allowed.includes(fund.status)) throw conflict(message);
}

export function termsOf(fund: Row): StableFundTerms {
  return {
    unitsTotal: Number(fund.units_total),
    unitsRetained: Number(fund.units_retained),
    unitPriceCents: Number(fund.unit_price_cents),
    feeBps: Number(fund.fee_bps),
    minUnitsToClose: Number(fund.min_units_to_close),
    maxUnitsPerMember: fund.max_units_per_member === null ? null : Number(fund.max_units_per_member),
  };
}

export function closingOf(fund: Row): StableFundClosing | null {
  return (fund.closing_statement as StableFundClosing | null) ?? null;
}

// --- what a share in the stable is a share of --------------------------------------------

export interface StableHorsePart {
  offeringId: string;
  name: string;
  slug: string;
  offeringStatus: "live" | "active";
  horseStatus: string;
  breed: Breed;
  unitsTotal: number;
  /** Exact once the horse's offering has closed; until then the most the stable could end up with. */
  stableUnits: number;
  settled: boolean;
  row: Row;
}

/** The horses on SodaPop the stable keeps part of: open for reservations, or racing. */
export async function stableHorseParts(db: Queryable, stableId: string): Promise<StableHorsePart[]> {
  const rows = await db.query(
    `SELECT o.*, h.name AS horse_name, h.slug AS horse_slug, h.breed AS horse_breed, h.status AS horse_status,
            COALESCE((SELECT SUM(units) FROM holdings WHERE offering_id = o.id AND is_stable), 0) AS stable_units_held
       FROM offerings o
       JOIN horses h ON h.id = o.horse_id
      WHERE o.stable_id = $1 AND o.status IN ('live', 'active')
      ORDER BY o.status, h.name, o.id`,
    [stableId],
  );
  return rows.map((row) => ({
    offeringId: row.id,
    name: row.horse_name,
    slug: row.horse_slug,
    offeringStatus: row.status,
    horseStatus: row.horse_status,
    breed: row.horse_breed,
    unitsTotal: Number(row.units_total),
    // Shares already paid for do not lower the most the stable could end up with: until the listing closes, a
    // paid reservation can still be refunded.
    stableUnits:
      row.status === "active"
        ? Number(row.stable_units_held)
        : stableUnitsWhileOpen(Number(row.units_total), Number(row.min_units_to_close)),
    settled: row.status === "active",
    row,
  }));
}

/** Shares of the stable a member holds or has reserved: what counts against every limit. */
async function memberStableUnits(db: Queryable, fundId: string, userId: string): Promise<number> {
  const row = await one(
    db,
    `SELECT COALESCE(SUM(units), 0) AS units FROM stable_fund_reservations
      WHERE fund_id = $1 AND user_id = $2 AND status IN ('reserved', 'funded')`,
    [fundId, userId],
  );
  return Number(row?.units ?? 0);
}

/**
 * Shares of a horse a member has in their own name, as they count against its limit.
 *
 * While the horse's shares are on sale, that is what they have reserved or paid for. Once its offering has
 * closed, it is what they hold now, however they came by it, plus what their open orders to buy would add:
 * shares bought from another owner count, and shares sold no longer do. This is the count the market itself
 * uses when it checks an order to buy against the limit. Answers for each horse asked about, by its offering;
 * a horse the member has nothing in is left out.
 */
async function memberDirectUnits(
  db: Queryable,
  horses: readonly Pick<StableHorsePart, "offeringId" | "settled">[],
  userId: string,
): Promise<Map<string, number>> {
  if (horses.length === 0) return new Map();
  const closed = horses.filter((horse) => horse.settled).map((horse) => horse.offeringId);
  const onSale = horses.filter((horse) => !horse.settled).map((horse) => horse.offeringId);
  // One statement for all of the stable's horses, however many there are.
  const rows = await db.query(
    `SELECT offering_id, SUM(units) AS units
       FROM (SELECT offering_id, units FROM holdings
              WHERE offering_id = ANY($1::uuid[]) AND user_id = $3
             UNION ALL
             SELECT offering_id, units - units_filled FROM market_orders
              WHERE offering_id = ANY($1::uuid[]) AND user_id = $3 AND status = 'open' AND side = 'buy'
             UNION ALL
             SELECT offering_id, units FROM subscriptions
              WHERE offering_id = ANY($2::uuid[]) AND user_id = $3 AND status IN ('reserved', 'funded')) AS counted
      GROUP BY offering_id`,
    [closed, onSale, userId],
  );
  return new Map(rows.map((row) => [row.offering_id as string, Number(row.units)]));
}

/**
 * The stable's offering of shares that counts toward limits: open for
 * reservations, or closed and running. Checks made while reserving shares in
 * a horse lock it, so a reservation in the stable at the same moment waits
 * (locks go horse first, then stable, everywhere).
 */
async function countingFundOf(db: Queryable, stableId: string, lock = false): Promise<Row | null> {
  return one(
    db,
    `SELECT * FROM stable_funds WHERE stable_id = $1 AND status IN ('live', 'active')${lock ? " FOR UPDATE" : ""}`,
    [stableId],
  );
}

export interface StableRoom {
  units: number;
  reason: string;
}

/**
 * How many more shares of the stable this member may reserve, and what limits
 * it most: the shares left, the stable's limit per member, or a horse's limit
 * counted through the stable.
 */
export async function stableRoomFor(db: Queryable, fund: Row, userId: string): Promise<StableRoom | null> {
  const terms = termsOf(fund);
  const taken = await one(
    db,
    `SELECT COALESCE(SUM(units), 0) AS units FROM stable_fund_reservations WHERE fund_id = $1 AND status IN ('reserved', 'funded')`,
    [fund.id],
  );
  const mine = await memberStableUnits(db, fund.id, userId);
  let room: StableRoom = {
    units: Math.max(terms.unitsTotal - terms.unitsRetained - Number(taken?.units ?? 0), 0),
    reason: "the shares still available",
  };
  if (terms.maxUnitsPerMember !== null) {
    const left = Math.max(terms.maxUnitsPerMember - mine, 0);
    if (left < room.units) room = { units: left, reason: `the stable's limit of ${terms.maxUnitsPerMember} shares per member` };
  }
  // The member's licences and their own shares in every horse are each read once, not once a horse.
  const horses = await stableHorseParts(db, fund.stable_id);
  const [licences, direct] = await Promise.all([currentLicences(db, userId), memberDirectUnits(db, horses, userId)]);
  for (const horse of horses) {
    const { maxUnits: cap } = limitFor(horse.row, horse.breed, licences);
    if (cap === null) continue;
    const left = stableRoomUnderHorseLimit({
      directUnits: direct.get(horse.offeringId) ?? 0,
      memberStableUnits: mine,
      fundUnitsTotal: terms.unitsTotal,
      stableUnitsInHorse: horse.stableUnits,
      cap,
    });
    if (left < room.units) {
      room = { units: left, reason: `${horse.name}'s limit of ${cap} shares per member, counting what you would own through the stable` };
    }
  }
  return room;
}

/**
 * For a member reserving shares in a horse: what they own of it through its
 * stable, if the stable has sold or is selling shares in itself.
 */
export async function throughStableFor(db: Queryable, offering: Row, userId: string, lock = false) {
  const fund = await countingFundOf(db, offering.stable_id, lock);
  if (!fund) return null;
  const memberUnits = await memberStableUnits(db, fund.id, userId);
  if (memberUnits === 0) return null;
  const part = (await stableHorseParts(db, offering.stable_id)).find((horse) => horse.offeringId === offering.id);
  if (!part) return null;
  return { fundUnitsTotal: Number(fund.units_total), memberStableUnits: memberUnits, stableUnitsInHorse: part.stableUnits };
}

/**
 * The horse-limit check for a member reserving more shares of a horse in their
 * own name, counting what they already own of it through its stable.
 */
export async function checkHorseLimitThroughStable(
  db: Queryable,
  offering: Row,
  userId: string,
  directUnitsBefore: number,
  adding: number,
  cap: number,
): Promise<void> {
  const through = await throughStableFor(db, offering, userId, true);
  if (!through) return;
  if (withinHorseLimit({ ...through, directUnits: directUnitsBefore + adding, cap })) return;
  const owned = horseSharesThroughStable(through.memberStableUnits, through.fundUnitsTotal, through.stableUnitsInHorse);
  const room = horseRoomUnderLimit({ ...through, directUnits: directUnitsBefore, cap });
  throw conflict(
    `This horse is limited to ${cap} shares per member. Through your shares in ${offering.stable_name} you own the same as ` +
      `${formatShareCount(owned)} of its shares, ` +
      (room === 0 ? "so you cannot reserve any more in your own name." : `so you can reserve up to ${room} more in your own name.`),
  );
}

/**
 * Before a stable's new horse goes live: no owner of the stable may own more
 * of it through the stable than the horse's limit allows. Until shares in the
 * horse sell, the stable could end up with every share members need not buy
 * for the listing to close.
 */
export async function checkNewHorseAgainstStableOwners(db: Queryable, offering: Row): Promise<void> {
  const fund = await countingFundOf(db, offering.stable_id, true);
  if (!fund) return;
  const stableMostUnits = stableUnitsWhileOpen(Number(offering.units_total), Number(offering.min_units_to_close));
  const owners = await db.query(
    `SELECT user_id, SUM(units) AS units FROM stable_fund_reservations
      WHERE fund_id = $1 AND status IN ('reserved', 'funded')
      GROUP BY user_id`,
    [fund.id],
  );
  // Every owner's licences in one statement, and every owner's reservations in the horse in another.
  const ownerIds = owners.map((owner) => owner.user_id as string);
  const limits = await memberLimits(db, offering, offering.horse_breed, ownerIds);
  const reserved = await db.query(
    `SELECT user_id, SUM(units) AS units FROM subscriptions
      WHERE offering_id = $1 AND user_id = ANY($2::uuid[]) AND status IN ('reserved', 'funded')
      GROUP BY user_id`,
    [offering.id, ownerIds],
  );
  const direct = new Map(reserved.map((row) => [row.user_id as string, Number(row.units)]));
  let over = 0;
  for (const owner of owners) {
    const cap = limits.get(owner.user_id)?.maxUnits ?? null;
    if (cap === null) continue;
    const look = {
      directUnits: direct.get(owner.user_id) ?? 0,
      memberStableUnits: Number(owner.units),
      fundUnitsTotal: Number(fund.units_total),
      stableUnitsInHorse: stableMostUnits,
      cap,
    };
    if (!withinHorseLimit(look)) over += 1;
  }
  if (over > 0) {
    throw conflict(
      `${over === 1 ? "One owner" : `${over} owners`} of ${offering.stable_name} would own more of ${offering.horse_name} through the stable ` +
        `than its limit per member allows, if members bought only the shares the listing needs to close. ` +
        `Ask the stable to raise the number of shares that must sell before it can close, or to lower how many shares in the stable one member may hold.`,
    );
  }
}

// --- the offering -----------------------------------------------------------------------

function fundParams(input: StableFundInput): unknown[] {
  return [
    input.unitsTotal,
    input.unitsRetained,
    input.unitPriceCents,
    input.feeBps,
    input.priceBasis,
    input.useOfMoney,
    input.minUnitsToClose,
    input.maxUnitsPerMember,
    input.closesOn,
    input.riskNotes,
  ];
}

function checkTerms(input: StableFundInput): void {
  withEngineErrors(() =>
    validateStableFundTerms({
      unitsTotal: input.unitsTotal,
      unitsRetained: input.unitsRetained,
      unitPriceCents: input.unitPriceCents,
      feeBps: input.feeBps,
      minUnitsToClose: input.minUnitsToClose,
      maxUnitsPerMember: input.maxUnitsPerMember,
    }),
  );
  if (input.closesOn && input.closesOn < today()) throw badRequest("Pick a closing date that has not passed.");
}

export async function createStableFund(ctx: AppContext, user: AuthUser, stableId: string, input: StableFundInput): Promise<{ id: string }> {
  checkTerms(input);
  return ctx.db.tx(async (tx) => {
    const stable = await one(tx, `SELECT * FROM stables WHERE id = $1 FOR UPDATE`, [stableId]);
    if (!stable || (user.role !== "admin" && stable.owner_user_id !== user.id)) throw notFound("That stable");
    const existing = await one(tx, `SELECT id FROM stable_funds WHERE stable_id = $1 AND status <> 'withdrawn'`, [stableId]);
    if (existing) throw conflict("This stable already has an offering of its own shares.");
    const id = newId();
    await tx.query(
      `INSERT INTO stable_funds
         (id, stable_id, units_total, units_retained, unit_price_cents, fee_bps, price_basis, use_of_money,
          min_units_to_close, max_units_per_member, closes_on, risk_notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [id, stableId, ...fundParams(input), user.id],
    );
    await audit(tx, { actorUserId: user.id, action: "stable_fund.create", entity: "stable_fund", entityId: id });
    return { id };
  });
}

export async function updateStableFund(ctx: AppContext, user: AuthUser, fundId: string, input: StableFundInput): Promise<void> {
  checkTerms(input);
  await ctx.db.tx(async (tx) => {
    const fund = await lockManagedFund(tx, user, fundId);
    requireFundStatus(fund, ["draft", "changes_requested"], "The terms can only be changed before the offering goes to review.");
    await tx.query(
      `UPDATE stable_funds
          SET units_total = $2, units_retained = $3, unit_price_cents = $4, fee_bps = $5, price_basis = $6,
              use_of_money = $7, min_units_to_close = $8, max_units_per_member = $9, closes_on = $10, risk_notes = $11,
              updated_at = now()
        WHERE id = $1`,
      [fundId, ...fundParams(input)],
    );
    await audit(tx, { actorUserId: user.id, action: "stable_fund.update", entity: "stable_fund", entityId: fundId });
  });
}

export async function submitStableFund(ctx: AppContext, user: AuthUser, fundId: string): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const fund = await lockManagedFund(tx, user, fundId);
    requireFundStatus(fund, ["draft", "changes_requested"], "This offering is not a draft.");
    if (fund.closes_on && isoDate(fund.closes_on) < today()) throw conflict("The closing date has passed. Pick a new one first.");
    await tx.query(`UPDATE stable_funds SET status = 'in_review', submitted_at = now(), updated_at = now() WHERE id = $1`, [fundId]);
    await audit(tx, { actorUserId: user.id, action: "stable_fund.submit", entity: "stable_fund", entityId: fundId });
  });
}

export async function withdrawStableFund(ctx: AppContext, user: AuthUser, fundId: string, reason: string | null): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const fund = await lockManagedFund(tx, user, fundId);
    requireFundStatus(fund, ["draft", "in_review", "changes_requested", "live"], "Shares already issued cannot be withdrawn.");
    if (fund.status === "live") {
      const funded = await one(tx, `SELECT COUNT(*) AS n FROM stable_fund_reservations WHERE fund_id = $1 AND status = 'funded'`, [
        fundId,
      ]);
      if (Number(funded?.n ?? 0) > 0) {
        throw conflict("Some members have already paid. Return their money and mark those reservations refunded before withdrawing.");
      }
      await tx.query(
        `UPDATE stable_fund_reservations
            SET status = 'cancelled', cancelled_at = now(), cancelled_reason = 'The offering was withdrawn'
          WHERE fund_id = $1 AND status = 'reserved'`,
        [fundId],
      );
    }
    await tx.query(
      `UPDATE stable_funds SET status = 'withdrawn', withdrawn_at = now(), withdrawn_reason = $2, updated_at = now() WHERE id = $1`,
      [fundId, reason],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "stable_fund.withdraw",
      entity: "stable_fund",
      entityId: fundId,
      detail: { from: fund.status, reason },
    });
  });
}

export async function reviewStableFund(ctx: AppContext, admin: AuthUser, fundId: string, input: StableFundReviewInput): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const fund = await lockFund(tx, fundId);
    requireFundStatus(fund, ["in_review"], "This offering is not waiting for review.");
    if (input.decision === "request_changes") {
      await tx.query(
        `UPDATE stable_funds
            SET status = 'changes_requested', reviewed_at = now(), reviewed_by = $2, review_notes = $3, updated_at = now()
          WHERE id = $1`,
        [fundId, admin.id, input.notes],
      );
      await audit(tx, { actorUserId: admin.id, action: "stable_fund.request_changes", entity: "stable_fund", entityId: fundId });
      return;
    }
    if (fund.stable_verification_status !== "verified") throw conflict("Verify the stable before approving its shares.");
    const securitiesPath = input.securitiesPath!;
    const investorEligibility =
      securitiesPath === "reg_d_506c" || securitiesPath === "reg_d_506b" ? "accredited_only" : (input.investorEligibility ?? "all");
    const maxUnitsPerMember = input.maxUnitsPerMember === undefined ? fund.max_units_per_member : input.maxUnitsPerMember;
    const offered = Number(fund.units_total) - Number(fund.units_retained);
    if (maxUnitsPerMember !== null && maxUnitsPerMember > offered) {
      throw badRequest(`The limit per member cannot be more than the ${offered} shares offered.`);
    }
    await tx.query(
      `UPDATE stable_funds
          SET status = 'live', securities_path = $2, investor_eligibility = $3, max_units_per_member = $4,
              invite_code = COALESCE(invite_code, $5), reviewed_at = now(), reviewed_by = $6, review_notes = $7,
              went_live_at = now(), updated_at = now()
        WHERE id = $1`,
      [fundId, securitiesPath, investorEligibility, maxUnitsPerMember, newInviteCode(), admin.id, input.notes],
    );
    await audit(tx, {
      actorUserId: admin.id,
      action: "stable_fund.approve",
      entity: "stable_fund",
      entityId: fundId,
      detail: { securitiesPath, investorEligibility, maxUnitsPerMember, route: SECURITIES_PATHS[securitiesPath] },
    });
  });
}

export async function resetStableInvite(ctx: AppContext, user: AuthUser, fundId: string): Promise<{ inviteCode: string }> {
  return ctx.db.tx(async (tx) => {
    const fund = await lockManagedFund(tx, user, fundId);
    requireFundStatus(fund, ["live"], "The invitation link works while the offering is open.");
    const inviteCode = newInviteCode();
    await tx.query(`UPDATE stable_funds SET invite_code = $2, updated_at = now() WHERE id = $1`, [fundId, inviteCode]);
    await audit(tx, { actorUserId: user.id, action: "stable_fund.reset_invite", entity: "stable_fund", entityId: fundId });
    return { inviteCode };
  });
}

// --- reservations -----------------------------------------------------------------------

export async function hasFundInvitation(db: Queryable, fundId: string, userId: string): Promise<boolean> {
  return !!(await one(db, `SELECT 1 FROM stable_fund_invites WHERE fund_id = $1 AND user_id = $2`, [fundId, userId]));
}

function assertEligible(fund: Row, member: { accreditationStatus: string }): void {
  if (fund.investor_eligibility !== "accredited_only") return;
  if (fund.securities_path === "reg_d_506c" && member.accreditationStatus !== "verified") {
    throw forbidden("These shares are open to verified accredited investors only. Complete accreditation verification in your account first.");
  }
  if (member.accreditationStatus === "not_provided") {
    throw forbidden("These shares are open to accredited investors only. Confirm your accredited status in your account first.");
  }
}

export async function reserveStableShares(
  ctx: AppContext,
  user: AuthUser,
  fundId: string,
  input: StableShareReservationInput,
): Promise<{ id: string; totalCents: number }> {
  return ctx.db.tx(async (tx) => {
    const fund = await lockFund(tx, fundId);
    const manages = canManageFund(fund, user);
    if (!manages && !(await hasFundInvitation(tx, fundId, user.id))) throw notFound("That offering of shares");
    if (fund.owner_user_id === user.id) throw conflict("You run this stable. Its principals' shares are the ones it keeps.");
    if (fund.status !== "live") throw conflict("These shares are not open for reservations.");
    if (fund.closes_on && isoDate(fund.closes_on) < today()) throw conflict("Reservations for these shares have closed.");
    assertEligible(fund, user);

    const room = await stableRoomFor(tx, fund, user.id);
    if (room && input.units > room.units) {
      throw conflict(
        room.units === 0
          ? `You cannot reserve more shares in this stable: that would go past ${room.reason}.`
          : `You can reserve up to ${room.units} more ${room.units === 1 ? "share" : "shares"}, because of ${room.reason}.`,
      );
    }

    const id = newId();
    const unitPriceCents = Number(fund.unit_price_cents);
    const totalCents = unitPriceCents * input.units;
    await tx.query(
      `INSERT INTO stable_fund_reservations (id, fund_id, user_id, units, unit_price_cents, total_cents, status, acknowledgements)
       VALUES ($1, $2, $3, $4, $5, $6, 'reserved', $7)`,
      [
        id,
        fundId,
        user.id,
        input.units,
        unitPriceCents,
        totalCents,
        JSON.stringify({
          version: STABLE_SHARE_ACKNOWLEDGEMENT_VERSION,
          accepted: STABLE_SHARE_ACKNOWLEDGEMENT_KEYS,
          acceptedAt: new Date().toISOString(),
        }),
      ],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "stable_reservation.create",
      entity: "stable_fund_reservation",
      entityId: id,
      detail: { fundId, units: input.units, totalCents },
    });
    return { id, totalCents };
  });
}

async function lockReservation(tx: Queryable, reservationId: string): Promise<{ reservation: Row; fund: Row }> {
  const found = await one(tx, `SELECT fund_id FROM stable_fund_reservations WHERE id = $1`, [reservationId]);
  if (!found) throw notFound("That reservation");
  const fund = await lockFund(tx, found.fund_id);
  const reservation = await one(tx, `SELECT * FROM stable_fund_reservations WHERE id = $1 FOR UPDATE`, [reservationId]);
  if (!reservation) throw notFound("That reservation");
  return { reservation, fund };
}

export async function cancelStableReservation(
  ctx: AppContext,
  user: AuthUser,
  reservationId: string,
  reason: string | null,
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const { reservation, fund } = await lockReservation(tx, reservationId);
    const manages = canManageFund(fund, user);
    if (!manages && reservation.user_id !== user.id) throw notFound("That reservation");
    if (reservation.status !== "reserved") {
      throw conflict(
        reservation.status === "funded"
          ? "This reservation has been paid for. Ask the stable to return the money."
          : "This reservation has already been cancelled.",
      );
    }
    if (fund.status !== "live") throw conflict("This offering is no longer open.");
    await tx.query(
      `UPDATE stable_fund_reservations SET status = 'cancelled', cancelled_at = now(), cancelled_reason = $2 WHERE id = $1`,
      [reservationId, reason ?? (manages && reservation.user_id !== user.id ? "Cancelled by the stable" : "Cancelled by the member")],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "stable_reservation.cancel",
      entity: "stable_fund_reservation",
      entityId: reservationId,
      detail: { fundId: fund.id, reason },
    });
  });
}

export async function markStableReservationFunded(
  ctx: AppContext,
  user: AuthUser,
  reservationId: string,
  input: PaymentReferenceInput,
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const { reservation, fund } = await lockReservation(tx, reservationId);
    if (!canManageFund(fund, user)) throw notFound("That reservation");
    if (fund.status !== "live") throw conflict("This offering is no longer open.");
    if (reservation.status !== "reserved") throw conflict("Only a reservation waiting for payment can be marked as paid.");
    const member = await one(tx, `SELECT kyc_status, accreditation_status FROM users WHERE id = $1`, [reservation.user_id]);
    if (!member) throw notFound("That member");
    if (ctx.config.requireKycToFund && member.kyc_status !== "verified") {
      throw conflict("This member's identity has not been verified yet. SodaPop must verify them before their payment can be recorded.");
    }
    assertEligible(fund, { accreditationStatus: member.accreditation_status });
    await tx.query(
      `UPDATE stable_fund_reservations SET status = 'funded', funded_at = now(), payment_reference = $2 WHERE id = $1`,
      [reservationId, paymentNote(input)],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "stable_reservation.fund",
      entity: "stable_fund_reservation",
      entityId: reservationId,
      detail: { fundId: fund.id, units: reservation.units },
    });
  });
}

/** A member paid but the offering will not go ahead for them: the stable returns the money. */
export async function refundStableReservation(
  ctx: AppContext,
  user: AuthUser,
  reservationId: string,
  reason: string | null,
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const { reservation, fund } = await lockReservation(tx, reservationId);
    if (!canManageFund(fund, user)) throw notFound("That reservation");
    if (reservation.status !== "funded") throw conflict("Only a paid reservation can be refunded.");
    if (fund.status !== "live") throw conflict("These shares have been issued. Shares already issued cannot be refunded here.");
    await tx.query(
      `UPDATE stable_fund_reservations SET status = 'refunded', cancelled_at = now(), cancelled_reason = $2 WHERE id = $1`,
      [reservationId, reason ?? "Refunded by the stable"],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "stable_reservation.refund",
      entity: "stable_fund_reservation",
      entityId: reservationId,
      detail: { fundId: fund.id, units: reservation.units, totalCents: Number(reservation.total_cents), reason },
    });
  });
}

// --- closing ------------------------------------------------------------------------------

export async function closeStableFund(
  ctx: AppContext,
  user: AuthUser,
  fundId: string,
  options: { asOf?: Date } = {},
): Promise<StableFundClosing> {
  return ctx.db.tx(async (tx) => {
    const fund = await lockManagedFund(tx, user, fundId);
    requireFundStatus(fund, ["live"], "Only an open offering can be closed.");
    // The moment the shares are issued. Whether a horse's payout or call goes through the stable's account is
    // decided by comparing this with when that record was made, which the database stamps: so this is read from
    // the database's clock too, and the two can never disagree by the difference between two machines' clocks.
    const closedAt = options.asOf ?? new Date((await one(tx, `SELECT now() AS now`))!.now);
    const funded = await tx.query(
      `SELECT user_id, SUM(units) AS units, MIN(funded_at) AS since
         FROM stable_fund_reservations WHERE fund_id = $1 AND status = 'funded'
        GROUP BY user_id ORDER BY user_id`,
      [fundId],
    );
    const unitsSold = funded.reduce((sum, row) => sum + Number(row.units), 0);
    if (unitsSold < 1) throw conflict("No shares have been paid for yet. Record members' payments first, or withdraw the offering.");
    const terms = termsOf(fund);
    if (unitsSold < terms.minUnitsToClose) {
      throw conflict(`At least ${terms.minUnitsToClose} shares must be paid for before this offering can close; ${unitsSold} are paid so far.`);
    }
    const closing = withEngineErrors(() => closeStableFundTerms(terms, unitsSold));

    await tx.query(
      `UPDATE stable_fund_reservations
          SET status = 'cancelled', cancelled_at = now(), cancelled_reason = 'The offering closed before payment was received'
        WHERE fund_id = $1 AND status = 'reserved'`,
      [fundId],
    );
    await tx.query(
      `INSERT INTO stable_fund_holdings (fund_id, user_id, units, is_principal, acquired_at) VALUES ($1, $2, $3, TRUE, $4)`,
      [fundId, fund.owner_user_id, closing.unitsKeptByPrincipals, closedAt],
    );
    for (const row of funded) {
      await tx.query(`INSERT INTO stable_fund_holdings (fund_id, user_id, units, is_principal, acquired_at) VALUES ($1, $2, $3, FALSE, $4)`, [
        fundId,
        row.user_id,
        Number(row.units),
        closedAt,
      ]);
    }
    await tx.query(
      `UPDATE stable_funds SET status = 'active', closed_at = $2, closing_statement = $3, updated_at = now() WHERE id = $1`,
      [fundId, closedAt, JSON.stringify(closing)],
    );
    await postStableEntry(tx, {
      fundId,
      entryDate: calendarDate(closedAt),
      category: "paid_in",
      amountCents: closing.paidInCents,
      memo: `Paid in for ${closing.unitsSold} shares at ${formatUsd(closing.unitPriceCents)}; the stable's principals keep ${closing.unitsKeptByPrincipals}`,
      createdBy: user.id,
    });
    await audit(tx, {
      actorUserId: user.id,
      action: "stable_fund.close",
      entity: "stable_fund",
      entityId: fundId,
      detail: { ...closing, members: funded.length },
    });
    return closing;
  });
}

// --- the stable's account -------------------------------------------------------------------

function requireRunning(fund: Row): void {
  requireFundStatus(fund, ["active"], "The stable's account opens when its shares are issued.");
}

function assertAccountDate(fund: Row, date: string, what: string): void {
  if (date < sharesIssuedOn(fund)) throw badRequest(`${what} cannot be before the stable's shares were issued.`);
  if (date > today()) throw badRequest(`${what} cannot be in the future.`);
}

export async function addStableEntry(ctx: AppContext, user: AuthUser, fundId: string, input: StableAccountEntryInput): Promise<{ id: string }> {
  return ctx.db.tx(async (tx) => {
    const fund = await lockManagedFund(tx, user, fundId);
    requireRunning(fund);
    assertAccountDate(fund, input.entryDate, "The date");
    const id = await postStableEntry(tx, {
      fundId,
      entryDate: input.entryDate,
      category: input.category,
      amountCents: signedStableAmount(input.category, input.amountCents),
      memo: input.memo,
      createdBy: user.id,
    });
    await audit(tx, {
      actorUserId: user.id,
      action: "stable_account.entry",
      entity: "stable_fund",
      entityId: fundId,
      detail: { category: input.category, amountCents: input.amountCents },
    });
    return { id };
  });
}

/** Months whose fee is on the books and not reversed, with what each was charged. */
async function chargedFeeMonths(db: Queryable, fundId: string): Promise<Map<string, number>> {
  const rows = await db.query(
    `SELECT e.fee_month, e.amount_cents FROM stable_fund_entries e
      WHERE e.fund_id = $1 AND e.category = 'stable_fee' AND e.fee_month IS NOT NULL AND e.reverses_entry_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM stable_fund_entries r WHERE r.reverses_entry_id = e.id)`,
    [fundId],
  );
  return new Map(rows.map((row) => [row.fee_month as string, -Number(row.amount_cents)]));
}

export interface FeeMonth {
  month: string;
  charged: boolean;
  /** What the month's fee comes to, or what was charged once it is on the books. */
  amountCents: number;
  /** For the month the shares were issued in, when that was not its first day: the days the fee is charged for. */
  days: { charged: number; inMonth: number } | null;
}

/**
 * The months whose fee the stable can charge, oldest first: each month that has ended since its shares were
 * issued. The month still running is not among them, and neither is a month whose fee comes to less than a cent.
 */
export async function feeMonthsFor(db: Queryable, fund: Row): Promise<FeeMonth[]> {
  const closing = closingOf(fund);
  if (fund.status !== "active" || !closing || closing.feeYearlyCents <= 0) return [];
  const issuedOn = sharesIssuedOn(fund);
  const issueDays = issueMonthDays(issuedOn);
  const charged = await chargedFeeMonths(db, fund.id);
  return feeMonthsSince(issuedOn, today())
    .map((month): FeeMonth => ({
      month,
      charged: charged.has(month),
      amountCents: charged.get(month) ?? stableFeeForMonth(closing.feeYearlyCents, issuedOn, month),
      days: month === issuedOn.slice(0, 7) && issueDays.charged < issueDays.inMonth ? issueDays : null,
    }))
    .filter((month) => month.charged || month.amountCents > 0);
}

export async function chargeStableFee(ctx: AppContext, user: AuthUser, fundId: string, month: string): Promise<{ id: string }> {
  return ctx.db.tx(async (tx) => {
    const fund = await lockManagedFund(tx, user, fundId);
    requireRunning(fund);
    const closing = closingOf(fund)!;
    if (closing.feeYearlyCents <= 0) throw conflict("This stable charges no fee.");
    // What is wrong with the request itself comes first, then what clashes with the books.
    const issuedOn = sharesIssuedOn(fund);
    const thisMonth = today().slice(0, 7);
    if (month < issuedOn.slice(0, 7) || month > thisMonth) {
      throw badRequest("Pick a month that has ended, starting with the month the shares were issued in.");
    }
    if (month === thisMonth) {
      throw badRequest(`${formatFeeMonth(month)} is not over yet. A month's fee can be charged once the month has ended.`);
    }
    if ((await chargedFeeMonths(tx, fundId)).has(month)) throw conflict(`The fee for ${formatFeeMonth(month)} is already on the books.`);
    // A twelfth of the yearly fee for a whole month, and the month the shares were issued in by the day, so that
    // no twelve months ever come to more than the yearly fee.
    const amountCents = stableFeeForMonth(closing.feeYearlyCents, issuedOn, month);
    if (amountCents <= 0) throw conflict(`The fee for ${formatFeeMonth(month)} comes to less than a cent, so there is nothing to charge.`);
    const days = issueMonthDays(issuedOn);
    const partMonth = month === issuedOn.slice(0, 7) && days.charged < days.inMonth;
    const id = await postStableEntry(tx, {
      fundId,
      entryDate: feeEntryDate(month, today()),
      category: "stable_fee",
      amountCents: -amountCents,
      memo:
        `The stable's fee for ${formatFeeMonth(month)}` +
        (partMonth ? `, for ${days.charged} of its ${days.inMonth} days from the day the shares were issued` : "") +
        `: ${closing.feeBps / 100}% a year of ${formatUsd(closing.paidInCents)} paid in`,
      feeMonth: month,
      createdBy: user.id,
    });
    await audit(tx, {
      actorUserId: user.id,
      action: "stable_account.fee",
      entity: "stable_fund",
      entityId: fundId,
      detail: { month, amountCents },
    });
    return { id };
  });
}

export async function reverseStableEntry(ctx: AppContext, user: AuthUser, entryId: string): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const found = await one(tx, `SELECT fund_id FROM stable_fund_entries WHERE id = $1`, [entryId]);
    if (!found) throw notFound("That entry");
    const fund = await lockManagedFund(tx, user, found.fund_id);
    requireRunning(fund);
    const entry = await one(tx, `SELECT * FROM stable_fund_entries WHERE id = $1`, [entryId]);
    if (!entry) throw notFound("That entry");
    if (!REVERSIBLE_STABLE_ACCOUNT_CATEGORIES.includes(entry.category as StableAccountCategory) || entry.reverses_entry_id) {
      throw conflict("SodaPop posted this entry as money moved. It is corrected where it came from, not here.");
    }
    if (await one(tx, `SELECT 1 FROM stable_fund_entries WHERE reverses_entry_id = $1`, [entryId])) {
      throw conflict("This entry has already been reversed.");
    }
    await postStableEntry(tx, {
      fundId: fund.id,
      entryDate: today(),
      category: entry.category,
      amountCents: -Number(entry.amount_cents),
      memo: `Reversal: ${entry.memo}`,
      reversesEntryId: entry.id,
      createdBy: user.id,
    });
    await audit(tx, { actorUserId: user.id, action: "stable_account.reverse", entity: "stable_fund", entityId: fund.id, detail: { entryId } });
  });
}

/** Everyone who owns the stable, principals included, in a stable order so rounding always lands the same way. */
async function stableHolders(tx: Queryable, fundId: string): Promise<{ userId: string; units: number }[]> {
  const rows = await tx.query(
    `SELECT user_id, units FROM stable_fund_holdings WHERE fund_id = $1 ORDER BY units DESC, acquired_at, user_id`,
    [fundId],
  );
  return rows.map((row) => ({ userId: row.user_id, units: Number(row.units) }));
}

export async function declareStablePayout(ctx: AppContext, user: AuthUser, fundId: string, input: StablePayoutInput): Promise<{ id: string }> {
  return ctx.db.tx(async (tx) => {
    const fund = await lockManagedFund(tx, user, fundId);
    requireRunning(fund);
    assertAccountDate(fund, input.declaredOn, "The payout date");
    assertCentAShare(Number(fund.units_total), input.totalCents, "payout", "the stable's");
    if (await one(tx, `SELECT 1 FROM stable_fund_payouts WHERE fund_id = $1 AND status = 'declared' LIMIT 1`, [fundId])) {
      throw conflict("A payout to owners is still waiting to be paid. Mark it paid, or cancel it, before declaring another.");
    }
    const balance = await stableBalance(tx, fundId);
    if (input.totalCents > balance) {
      throw conflict(
        balance > 0 ? `The stable's account holds ${formatUsd(balance)}. A payout cannot be larger than that.` : "There is nothing in the stable's account to pay out.",
      );
    }
    const holders = await stableHolders(tx, fundId);
    const amounts = allocateProRata(input.totalCents, holders.map((holder) => holder.units));
    const id = newId();
    await tx.query(
      `INSERT INTO stable_fund_payouts (id, fund_id, declared_on, total_cents, memo, status, created_by)
       VALUES ($1, $2, $3, $4, $5, 'declared', $6)`,
      [id, fundId, input.declaredOn, input.totalCents, input.memo, user.id],
    );
    await insertOwnerLines(tx, "stable_fund_payout_lines", id, holders, amounts);
    await postStableEntry(tx, {
      fundId,
      entryDate: input.declaredOn,
      category: "payout",
      amountCents: -input.totalCents,
      memo: `Payout to the stable's owners: ${input.memo}`,
      payoutId: id,
      createdBy: user.id,
    });
    await audit(tx, {
      actorUserId: user.id,
      action: "stable_payout.declare",
      entity: "stable_fund_payout",
      entityId: id,
      detail: { fundId, totalCents: input.totalCents, owners: holders.length },
    });
    return { id };
  });
}

async function lockPayout(tx: Queryable, user: AuthUser, payoutId: string) {
  const found = await one(tx, `SELECT fund_id FROM stable_fund_payouts WHERE id = $1`, [payoutId]);
  if (!found) throw notFound("That payout");
  const fund = await lockFund(tx, found.fund_id);
  if (!canManageFund(fund, user)) throw notFound("That payout");
  const payout = await one(tx, `SELECT * FROM stable_fund_payouts WHERE id = $1 FOR UPDATE`, [payoutId]);
  if (!payout) throw notFound("That payout");
  return { fund, payout };
}

export async function markStablePayoutPaid(
  ctx: AppContext,
  user: AuthUser,
  payoutId: string,
  lineId: string | null,
  input: PaymentReferenceInput,
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const { fund, payout } = await lockPayout(tx, user, payoutId);
    if (payout.status !== "declared") throw conflict("This payout is not waiting to be paid.");
    const updated = await tx.query(
      `UPDATE stable_fund_payout_lines
          SET status = 'paid', paid_at = now(), payment_reference = $3
        WHERE payout_id = $1 AND status = 'pending' AND ($2::uuid IS NULL OR id = $2::uuid)
        RETURNING id`,
      [payoutId, lineId, paymentNote(input)],
    );
    if (updated.length === 0) throw conflict("That payment has already been recorded.");
    await tx.query(
      `UPDATE stable_fund_payouts SET status = 'paid'
        WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM stable_fund_payout_lines WHERE payout_id = $1 AND status = 'pending')`,
      [payoutId],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "stable_payout.pay",
      entity: "stable_fund_payout",
      entityId: payoutId,
      detail: { fundId: fund.id, lines: updated.length },
    });
  });
}

export async function cancelStablePayout(ctx: AppContext, user: AuthUser, payoutId: string): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const { fund, payout } = await lockPayout(tx, user, payoutId);
    if (payout.status !== "declared") throw conflict("Only a payout that has not been paid can be cancelled.");
    const paid = await one(tx, `SELECT COUNT(*) AS n FROM stable_fund_payout_lines WHERE payout_id = $1 AND status = 'paid'`, [payoutId]);
    if (Number(paid?.n ?? 0) > 0) throw conflict("Some owners have already been paid, so this payout can no longer be cancelled.");
    await tx.query(`UPDATE stable_fund_payouts SET status = 'cancelled' WHERE id = $1`, [payoutId]);
    await tx.query(`UPDATE stable_fund_payout_lines SET status = 'cancelled' WHERE payout_id = $1`, [payoutId]);
    const entry = await one(tx, `SELECT * FROM stable_fund_entries WHERE payout_id = $1 AND reverses_entry_id IS NULL`, [payoutId]);
    if (entry) {
      await postStableEntry(tx, {
        fundId: fund.id,
        entryDate: today(),
        category: "payout",
        amountCents: -Number(entry.amount_cents),
        memo: `Reversal (payout cancelled): ${entry.memo}`,
        payoutId,
        reversesEntryId: entry.id,
        createdBy: user.id,
      });
    }
    await audit(tx, { actorUserId: user.id, action: "stable_payout.cancel", entity: "stable_fund_payout", entityId: payoutId });
  });
}

export async function createStableCall(ctx: AppContext, user: AuthUser, fundId: string, input: CapitalCallInput): Promise<{ id: string }> {
  return ctx.db.tx(async (tx) => {
    const fund = await lockManagedFund(tx, user, fundId);
    requireRunning(fund);
    assertAccountDate(fund, input.calledOn, "The call date");
    assertCentAShare(Number(fund.units_total), input.totalCents, "call for money", "the stable's");
    if (await one(tx, `SELECT 1 FROM stable_fund_calls WHERE fund_id = $1 AND status = 'open'`, [fundId])) {
      throw conflict("There is already an open call for this stable. Settle or cancel it first.");
    }
    const holders = await stableHolders(tx, fundId);
    const amounts = allocateProRata(input.totalCents, holders.map((holder) => holder.units));
    const id = newId();
    await tx.query(
      `INSERT INTO stable_fund_calls (id, fund_id, called_on, due_on, total_cents, purpose, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, 'open', $7)`,
      [id, fundId, input.calledOn, input.dueOn, input.totalCents, input.purpose, user.id],
    );
    await insertOwnerLines(tx, "stable_fund_call_lines", id, holders, amounts);
    await audit(tx, {
      actorUserId: user.id,
      action: "stable_call.create",
      entity: "stable_fund_call",
      entityId: id,
      detail: { fundId, totalCents: input.totalCents, owners: holders.length },
    });
    return { id };
  });
}

async function lockCall(tx: Queryable, user: AuthUser, callId: string) {
  const found = await one(tx, `SELECT fund_id FROM stable_fund_calls WHERE id = $1`, [callId]);
  if (!found) throw notFound("That call");
  const fund = await lockFund(tx, found.fund_id);
  if (!canManageFund(fund, user)) throw notFound("That call");
  const call = await one(tx, `SELECT * FROM stable_fund_calls WHERE id = $1 FOR UPDATE`, [callId]);
  if (!call) throw notFound("That call");
  return { fund, call };
}

export async function settleStableCallLine(
  ctx: AppContext,
  user: AuthUser,
  callId: string,
  lineId: string,
  action: "paid" | "waived",
  input: PaymentReferenceInput | null,
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const { fund, call } = await lockCall(tx, user, callId);
    if (call.status !== "open") throw conflict("This call is no longer open.");
    const line = await one(tx, `SELECT * FROM stable_fund_call_lines WHERE id = $1 AND call_id = $2 FOR UPDATE`, [lineId, callId]);
    if (!line) throw notFound("That owner's part of the call");
    if (line.status !== "due") throw conflict("This amount has already been settled.");
    if (action === "paid") {
      if (!input) throw badRequest("Say how the payment was received.");
      await tx.query(`UPDATE stable_fund_call_lines SET status = 'paid', paid_at = now(), payment_reference = $2 WHERE id = $1`, [
        lineId,
        paymentNote(input),
      ]);
      await postStableEntry(tx, {
        fundId: fund.id,
        entryDate: today(),
        category: "member_call",
        amountCents: Number(line.amount_cents),
        memo: `Owner's part of a call received: ${call.purpose}`,
        memberCallId: callId,
        createdBy: user.id,
      });
    } else {
      // The principals run the stable: letting themselves off would shift their part onto the other owners.
      if (line.user_id === fund.owner_user_id) throw conflict("The stable's principals cannot waive their own part of a call.");
      await tx.query(`UPDATE stable_fund_call_lines SET status = 'waived' WHERE id = $1`, [lineId]);
    }
    await tx.query(
      `UPDATE stable_fund_calls SET status = 'settled'
        WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM stable_fund_call_lines WHERE call_id = $1 AND status = 'due')`,
      [callId],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: `stable_call.${action}`,
      entity: "stable_fund_call",
      entityId: callId,
      detail: { fundId: fund.id, lineId, amountCents: Number(line.amount_cents) },
    });
  });
}

export async function cancelStableCall(ctx: AppContext, user: AuthUser, callId: string): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const { fund, call } = await lockCall(tx, user, callId);
    if (call.status !== "open") throw conflict("This call is no longer open.");
    const paid = await one(tx, `SELECT COUNT(*) AS n FROM stable_fund_call_lines WHERE call_id = $1 AND status = 'paid'`, [callId]);
    if (Number(paid?.n ?? 0) > 0) throw conflict("Some owners have already paid. Waive the remaining amounts instead of cancelling the call.");
    await tx.query(`UPDATE stable_fund_calls SET status = 'cancelled' WHERE id = $1`, [callId]);
    await tx.query(`UPDATE stable_fund_call_lines SET status = 'cancelled' WHERE call_id = $1`, [callId]);
    await audit(tx, { actorUserId: user.id, action: "stable_call.cancel", entity: "stable_fund_call", entityId: callId, detail: { fundId: fund.id } });
  });
}

// --- helpers ------------------------------------------------------------------------------

function paymentNote(input: PaymentReferenceInput): string {
  return input.paymentReference ? `${input.paymentMethod}: ${input.paymentReference}` : input.paymentMethod;
}

export function isoDate(value: unknown): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

export { priceStableFund };
