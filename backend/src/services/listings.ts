/**
 * Stables and their listings: everything up to the point a listing goes to
 * SodaPop for review, plus the day-to-day content a stable keeps current
 * afterwards (documents, updates, the horse's status).
 */

import {
  runningCostBasis,
  unitPrice,
  validateCostProfile,
  validateOfferingTerms,
  validatePurseSchedule,
  validateRaceTerms,
  validateRacingAssumptions,
  type Audience,
  type CostProfile,
  type DocumentInput,
  type HorseCareInput,
  type ListingInput,
  type OfferingTerms,
  type StableDto,
  type StableInput,
  type UpdateInput,
} from "@sodapop/shared";
import type { AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one, type Queryable, type Row } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { conflict, forbidden, notFound } from "../lib/errors.ts";
import { newId, newInviteCode } from "../lib/security.ts";
import { isSlug, uniqueSlug } from "../lib/slug.ts";
import { toStableDto } from "../offerings/mappers.ts";
import { insertNews } from "./board.ts";
import { lockManagedOffering, requireStatus, withEngineErrors } from "./common.ts";
import { endNewsPause, reopenSoon } from "./market.ts";

const MAX_STABLES_PER_USER = 5;

// --- stables ------------------------------------------------------------------

export async function listMyStables(ctx: AppContext, user: AuthUser): Promise<StableDto[]> {
  const rows = await ctx.db.query(`SELECT * FROM stables WHERE owner_user_id = $1 ORDER BY created_at, id`, [user.id]);
  return rows.map(toStableDto);
}

export async function createStable(ctx: AppContext, user: AuthUser, input: StableInput): Promise<StableDto> {
  return ctx.db.tx(async (tx) => {
    const existing = await one(tx, `SELECT COUNT(*) AS n FROM stables WHERE owner_user_id = $1`, [user.id]);
    if (Number(existing?.n ?? 0) >= MAX_STABLES_PER_USER) {
      throw conflict(`An account can run up to ${MAX_STABLES_PER_USER} stables. Contact SodaPop if you need more.`);
    }
    const row = await one(
      tx,
      `INSERT INTO stables (id, owner_user_id, slug, name, location, about, license_info, silks)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        newId(),
        user.id,
        await uniqueSlug(tx, "stables", input.name),
        input.name,
        input.location,
        input.about,
        input.licenseInfo,
        JSON.stringify(input.silks),
      ],
    );
    await audit(tx, { actorUserId: user.id, action: "stable.create", entity: "stable", entityId: row!.id });
    return toStableDto(row!);
  });
}

export async function updateStable(
  ctx: AppContext,
  user: AuthUser,
  stableId: string,
  input: StableInput,
): Promise<StableDto> {
  return ctx.db.tx(async (tx) => {
    const stable = await one(tx, `SELECT * FROM stables WHERE id = $1 FOR UPDATE`, [stableId]);
    if (!stable || (stable.owner_user_id !== user.id && user.role !== "admin")) throw notFound("That stable");
    // A verified stable that changes who it says it is goes back to SodaPop for another look.
    const identityChanged = stable.name !== input.name || (stable.license_info ?? null) !== input.licenseInfo;
    const verification =
      stable.verification_status === "verified" && identityChanged && user.role !== "admin"
        ? "pending"
        : stable.verification_status;
    const row = await one(
      tx,
      `UPDATE stables
          SET name = $2, location = $3, about = $4, license_info = $5, silks = $6,
              verification_status = $7, updated_at = now()
        WHERE id = $1
        RETURNING *`,
      [stableId, input.name, input.location, input.about, input.licenseInfo, JSON.stringify(input.silks), verification],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "stable.update",
      entity: "stable",
      entityId: stableId,
      detail: { verification },
    });
    return toStableDto(row!);
  });
}

// --- listings -----------------------------------------------------------------

interface ComputedListing {
  costProfile: CostProfile;
  terms: OfferingTerms;
  unitPriceCents: number;
}

/**
 * The share price is never taken from the client. It is derived here from the
 * valuation, the cost budget and SodaPop's fees, with the same engine the
 * listing form uses to preview it.
 */
function computeListing(input: ListingInput, placementFeeBps: number, servicingFeeMonthlyCents: number): ComputedListing {
  return withEngineErrors(() => {
    const costProfile: CostProfile = { ...input.costProfile, platformMonthlyCents: servicingFeeMonthlyCents };
    validateCostProfile(costProfile);
    validateRaceTerms(input.raceTerms);
    validatePurseSchedule(input.purseSchedule);
    validateRacingAssumptions(input.racingAssumptions);
    const basis = runningCostBasis({
      costProfile,
      terms: input.raceTerms,
      startsPerYear: input.racingAssumptions.startsPerYear,
    });
    const terms: OfferingTerms = {
      structure: input.terms.structure,
      valuationCents: input.terms.valuationCents,
      unitsTotal: input.terms.unitsTotal,
      unitsRetained: input.terms.unitsRetained,
      reserveMonths: input.terms.reserveMonths,
      monthlyCostCents: basis.totalMonthlyCents,
      setupCostsCents: input.terms.setupCostsCents,
      placementFeeBps,
    };
    validateOfferingTerms(terms);
    return { costProfile, terms, unitPriceCents: unitPrice(terms) };
  });
}

function horseParams(input: ListingInput["horse"]): unknown[] {
  return [
    input.name,
    input.breed,
    input.sex,
    input.color,
    input.foaledYear,
    input.sire,
    input.dam,
    input.damSire,
    input.registrationNumber,
    input.trainerName,
    input.trainerBase,
    input.status,
    input.story,
    input.photoUrl,
    input.priorStarts,
    input.priorWins,
    input.priorSeconds,
    input.priorThirds,
    input.priorEarningsCents,
  ];
}

function offeringParams(input: ListingInput, computed: ComputedListing): unknown[] {
  const { terms } = input;
  return [
    terms.structure,
    terms.valuationCents,
    terms.valuationBasis,
    terms.acquisitionCostCents,
    terms.acquisitionNote,
    terms.unitsTotal,
    terms.unitsRetained,
    computed.unitPriceCents,
    terms.reserveMonths,
    computed.terms.monthlyCostCents,
    terms.setupCostsCents,
    computed.terms.placementFeeBps,
    terms.minUnitsToClose,
    terms.maxUnitsPerMember,
    terms.closesOn,
    terms.saleCarryBps,
    terms.perks,
    terms.riskNotes,
    terms.jurisdiction,
    JSON.stringify(computed.costProfile),
    JSON.stringify(input.raceTerms),
    JSON.stringify(input.purseSchedule),
    JSON.stringify(input.racingAssumptions),
    terms.licensedMaxUnitsPerMember,
  ];
}

export async function createListing(
  ctx: AppContext,
  user: AuthUser,
  input: ListingInput,
): Promise<{ id: string; slug: string }> {
  const computed = computeListing(input, ctx.config.placementFeeBps, ctx.config.servicingFeeMonthlyCents);
  const audience: Audience = input.audience ?? "public";
  return ctx.db.tx(async (tx) => {
    const stable = await one(tx, `SELECT * FROM stables WHERE id = $1`, [input.stableId]);
    if (!stable || (stable.owner_user_id !== user.id && user.role !== "admin")) throw notFound("That stable");

    const horseId = newId();
    const offeringId = newId();
    const slug = await uniqueSlug(tx, "horses", input.horse.name);
    await tx.query(
      `INSERT INTO horses
         (id, stable_id, slug, name, breed, sex, color, foaled_year, sire, dam, dam_sire, registration_number,
          trainer_name, trainer_base, status, story, photo_url,
          prior_starts, prior_wins, prior_seconds, prior_thirds, prior_earnings_cents)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)`,
      [horseId, stable.id, slug, ...horseParams(input.horse)],
    );
    await tx.query(
      `INSERT INTO offerings
         (id, horse_id, stable_id, status,
          structure, valuation_cents, valuation_basis, acquisition_cost_cents, acquisition_note,
          units_total, units_retained, unit_price_cents, reserve_months, monthly_cost_cents, setup_costs_cents,
          placement_fee_bps, min_units_to_close, max_units_per_member, closes_on, sale_carry_bps,
          perks, risk_notes, jurisdiction, cost_profile, race_terms, purse_schedule, racing_assumptions,
          licensed_max_units_per_member, audience, invite_code)
       VALUES ($1, $2, $3, 'draft',
               $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26,
               $27, $28, $29)`,
      [offeringId, horseId, stable.id, ...offeringParams(input, computed), audience, audience === "invited" ? newInviteCode() : null],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "listing.create",
      entity: "offering",
      entityId: offeringId,
      detail: { horse: input.horse.name, unitPriceCents: computed.unitPriceCents, audience },
    });
    return { id: offeringId, slug };
  });
}

export async function updateListing(
  ctx: AppContext,
  user: AuthUser,
  offeringId: string,
  input: ListingInput,
): Promise<{ id: string; slug: string }> {
  return ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, offeringId);
    requireStatus(
      offering,
      ["draft", "changes_requested"],
      "This listing can no longer be edited. Withdraw it and start again if the terms need to change.",
    );
    if (input.stableId !== offering.stable_id) throw forbidden("A listing cannot be moved to another stable.");
    // Keep the fee the listing was created (or reviewed) with; the servicing fee follows the current schedule.
    const computed = computeListing(input, offering.placement_fee_bps, ctx.config.servicingFeeMonthlyCents);
    // A link, once made, is kept, so that switching back and forth does not strand people who have it.
    const audience: Audience = input.audience ?? offering.audience;
    const inviteCode: string | null = audience === "invited" ? (offering.invite_code ?? newInviteCode()) : (offering.invite_code ?? null);

    const slug =
      input.horse.name === offering.horse_name ? offering.horse_slug : await uniqueSlug(tx, "horses", input.horse.name);
    await tx.query(
      `UPDATE horses
          SET slug = $2, name = $3, breed = $4, sex = $5, color = $6, foaled_year = $7, sire = $8, dam = $9,
              dam_sire = $10, registration_number = $11, trainer_name = $12, trainer_base = $13, status = $14,
              story = $15, photo_url = $16, prior_starts = $17, prior_wins = $18, prior_seconds = $19,
              prior_thirds = $20, prior_earnings_cents = $21, updated_at = now()
        WHERE id = $1`,
      [offering.horse_id, slug, ...horseParams(input.horse)],
    );
    await tx.query(
      `UPDATE offerings
          SET structure = $2, valuation_cents = $3, valuation_basis = $4, acquisition_cost_cents = $5,
              acquisition_note = $6, units_total = $7, units_retained = $8, unit_price_cents = $9,
              reserve_months = $10, monthly_cost_cents = $11, setup_costs_cents = $12, placement_fee_bps = $13,
              min_units_to_close = $14, max_units_per_member = $15, closes_on = $16, sale_carry_bps = $17,
              perks = $18, risk_notes = $19, jurisdiction = $20, cost_profile = $21, race_terms = $22,
              purse_schedule = $23, racing_assumptions = $24, licensed_max_units_per_member = $25,
              audience = $26, invite_code = $27, updated_at = now()
        WHERE id = $1`,
      [offeringId, ...offeringParams(input, computed), audience, inviteCode],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "listing.update",
      entity: "offering",
      entityId: offeringId,
      detail: { unitPriceCents: computed.unitPriceCents, audience },
    });
    return { id: offeringId, slug };
  });
}

/**
 * Replace the invitation link of a listing by invitation. The old link stops
 * working for anyone new; members who already came through it stay let in.
 */
export async function resetInviteLink(ctx: AppContext, user: AuthUser, offeringId: string): Promise<{ inviteCode: string }> {
  return ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, offeringId);
    if (offering.audience !== "invited") {
      throw conflict("This listing is on the public list, so it has no invitation link.");
    }
    const inviteCode = newInviteCode();
    await tx.query(`UPDATE offerings SET invite_code = $2, updated_at = now() WHERE id = $1`, [offeringId, inviteCode]);
    await audit(tx, {
      actorUserId: user.id,
      action: "listing.invite_link_reset",
      entity: "offering",
      entityId: offeringId,
    });
    return { inviteCode };
  });
}

export async function submitListing(ctx: AppContext, user: AuthUser, offeringId: string): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, offeringId);
    requireStatus(offering, ["draft", "changes_requested"], "This listing has already been submitted.");
    await tx.query(`UPDATE offerings SET status = 'in_review', submitted_at = now(), updated_at = now() WHERE id = $1`, [
      offeringId,
    ]);
    await tx.query(
      `UPDATE stables SET verification_status = 'pending', updated_at = now()
        WHERE id = $1 AND verification_status = 'unverified'`,
      [offering.stable_id],
    );
    await audit(tx, { actorUserId: user.id, action: "listing.submit", entity: "offering", entityId: offeringId });
  });
}

export async function withdrawListing(
  ctx: AppContext,
  user: AuthUser,
  offeringId: string,
  reason: string | null,
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, offeringId);
    requireStatus(
      offering,
      ["draft", "in_review", "changes_requested", "live"],
      "This offering has already closed and cannot be withdrawn.",
    );
    if (offering.status === "live") {
      const funded = await one(
        tx,
        `SELECT COUNT(*) AS n FROM subscriptions WHERE offering_id = $1 AND status = 'funded'`,
        [offeringId],
      );
      if (Number(funded?.n ?? 0) > 0) {
        throw conflict("Some members have already paid. Refund those reservations before withdrawing the offering.");
      }
      await tx.query(
        `UPDATE subscriptions
            SET status = 'cancelled', cancelled_at = now(), cancelled_reason = 'The offering was withdrawn'
          WHERE offering_id = $1 AND status = 'reserved'`,
        [offeringId],
      );
    }
    await tx.query(`UPDATE offerings SET status = 'withdrawn', updated_at = now() WHERE id = $1`, [offeringId]);
    await audit(tx, {
      actorUserId: user.id,
      action: "listing.withdraw",
      entity: "offering",
      entityId: offeringId,
      detail: { from: offering.status, reason },
    });
  });
}

// --- content a stable keeps current -------------------------------------------------

export async function updateHorseCare(
  ctx: AppContext,
  user: AuthUser,
  offeringId: string,
  input: HorseCareInput,
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, offeringId);
    requireStatus(offering, ["live", "active"], "The horse's details can be updated while its offering is open or active.");
    await tx.query(
      `UPDATE horses SET status = $2, trainer_name = $3, trainer_base = $4, photo_url = $5, updated_at = now() WHERE id = $1`,
      [offering.horse_id, input.status, input.trainerName, input.trainerBase, input.photoUrl],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "horse.update",
      entity: "offering",
      entityId: offeringId,
      detail: { status: input.status, trainer: input.trainerName },
    });
  });
}

export async function addDocument(
  ctx: AppContext,
  user: AuthUser,
  offeringId: string,
  input: DocumentInput,
): Promise<{ id: string }> {
  return ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, offeringId);
    requireStatus(
      offering,
      ["draft", "changes_requested", "in_review", "live", "active"],
      "Documents cannot be added to a listing that has ended.",
    );
    const count = await one(tx, `SELECT COUNT(*) AS n FROM offering_documents WHERE offering_id = $1`, [offeringId]);
    if (Number(count?.n ?? 0) >= 40) throw conflict("This listing already has the maximum number of documents.");
    const id = newId();
    await tx.query(
      `INSERT INTO offering_documents (id, offering_id, kind, title, url, visibility) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, offeringId, input.kind, input.title, input.url, input.visibility],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "document.add",
      entity: "offering",
      entityId: offeringId,
      detail: { kind: input.kind, title: input.title },
    });
    return { id };
  });
}

export async function removeDocument(ctx: AppContext, user: AuthUser, documentId: string): Promise<void> {
  const document = await one(ctx.db, `SELECT offering_id FROM offering_documents WHERE id = $1`, [documentId]);
  if (!document) throw notFound("That document");
  await ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, document.offering_id);
    // Once members can rely on a document it stays on the record; SodaPop can still take one down.
    if (user.role !== "admin") {
      requireStatus(
        offering,
        ["draft", "changes_requested"],
        "Documents on a submitted listing can only be removed by SodaPop. Add a corrected version instead.",
      );
    }
    await tx.query(`DELETE FROM offering_documents WHERE id = $1`, [documentId]);
    await audit(tx, { actorUserId: user.id, action: "document.remove", entity: "offering", entityId: offering.id });
  });
}

export async function postUpdate(
  ctx: AppContext,
  user: AuthUser,
  offeringId: string,
  input: UpdateInput,
): Promise<{ id: string }> {
  const posted = await ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, offeringId);
    requireStatus(offering, ["live", "active", "wound_up"], "Updates can be posted once the listing is live.");
    const id = newId();
    await insertNews(tx, {
      id,
      offeringId,
      authorUserId: user.id,
      kind: input.kind,
      title: input.title,
      body: input.body,
      visibility: input.visibility,
    });
    await audit(tx, {
      actorUserId: user.id,
      action: "update.post",
      entity: "offering",
      entityId: offeringId,
      detail: { kind: input.kind, visibility: input.visibility },
    });
    // The stable paused trading because news was coming: the news is out, so trading can resume.
    if (input.visibility === "public") await endNewsPause(tx, offeringId);
    return { id };
  });
  // News can also be the word on race day that ends a race-day pause.
  if (input.visibility === "public") await reopenSoon(ctx, offeringId);
  return posted;
}

/** Rows for a stable's public page. */
export async function findStableBySlug(db: Queryable, slug: string): Promise<Row | null> {
  if (!isSlug(slug)) return null;
  return one(db, `SELECT * FROM stables WHERE slug = $1`, [slug]);
}
