/**
 * Owner's licences: a member tracks their progress with an authority, enters
 * the number once they have it, and SodaPop staff check it. A checked licence
 * that has not expired can raise the member's limit on a horse.
 *
 * SodaPop never applies for a licence or issues one. Only the racing
 * commission (or HISA, for registration) can.
 */

import {
  LICENSING_GUIDES,
  isLicensingAuthority,
  licencesNeededFor,
  type Breed,
  type LicenceDecisionInput,
  type LicenceProgressInput,
  type LicenceReviewDto,
  type LicenceSubmissionInput,
  type LicensingAuthorityId,
  type OwnerLicenceDto,
} from "@sodapop/shared";
import type { AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one, type Queryable, type Row } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { iso, isoRequired, today } from "../lib/dates.ts";
import { badRequest, conflict, notFound } from "../lib/errors.ts";
import { newId } from "../lib/security.ts";

function isCurrent(row: Row, on: string): boolean {
  return row.status === "verified" && (row.expires_on === null || row.expires_on >= on);
}

function toLicenceDto(row: Row, on: string = today()): OwnerLicenceDto {
  return {
    authority: row.authority,
    status: row.status,
    stepsDone: Array.isArray(row.steps_done) ? row.steps_done : [],
    helpRequested: row.help_requested,
    licenceNumber: row.licence_number ?? null,
    expiresOn: row.expires_on ?? null,
    current: isCurrent(row, on),
    submittedAt: iso(row.submitted_at),
    reviewedAt: iso(row.reviewed_at),
    reviewNote: row.review_note ?? null,
    updatedAt: isoRequired(row.updated_at),
  };
}

export function authorityParam(value: string): LicensingAuthorityId {
  if (!isLicensingAuthority(value)) throw notFound("That licensing authority");
  return value;
}

export async function listMyLicences(ctx: AppContext, user: AuthUser): Promise<OwnerLicenceDto[]> {
  const rows = await ctx.db.query(`SELECT * FROM owner_licences WHERE user_id = $1 ORDER BY created_at, id`, [user.id]);
  return rows.map((row) => toLicenceDto(row));
}

async function lockLicence(tx: Queryable, userId: string, authority: LicensingAuthorityId): Promise<Row | null> {
  return one(tx, `SELECT * FROM owner_licences WHERE user_id = $1 AND authority = $2 FOR UPDATE`, [userId, authority]);
}

async function reread(tx: Queryable, id: string): Promise<OwnerLicenceDto> {
  const row = await one(tx, `SELECT * FROM owner_licences WHERE id = $1`, [id]);
  if (!row) throw new Error(`licence ${id} vanished inside its own transaction`);
  return toLicenceDto(row);
}

/** Tick steps off, or ask SodaPop for help. Starts tracking the authority if the member had not yet. */
export async function saveLicenceProgress(
  ctx: AppContext,
  user: AuthUser,
  authority: LicensingAuthorityId,
  input: LicenceProgressInput,
): Promise<OwnerLicenceDto> {
  const known = new Set(LICENSING_GUIDES[authority].steps.map((step) => step.key));
  const unknown = input.stepsDone.find((key) => !known.has(key));
  if (unknown !== undefined) throw badRequest(`"${unknown}" is not one of the steps for this licence.`);
  const stepsDone = [...new Set(input.stepsDone)];

  return ctx.db.tx(async (tx) => {
    const existing = await lockLicence(tx, user.id, authority);
    let id: string;
    if (existing) {
      id = existing.id;
      await tx.query(`UPDATE owner_licences SET steps_done = $2, help_requested = $3, updated_at = now() WHERE id = $1`, [
        id,
        JSON.stringify(stepsDone),
        input.helpRequested,
      ]);
    } else {
      id = newId();
      await tx.query(
        `INSERT INTO owner_licences (id, user_id, authority, steps_done, help_requested) VALUES ($1, $2, $3, $4, $5)`,
        [id, user.id, authority, JSON.stringify(stepsDone), input.helpRequested],
      );
    }
    if (input.helpRequested && !existing?.help_requested) {
      await audit(tx, { actorUserId: user.id, action: "licence.help", entity: "licence", entityId: id, detail: { authority } });
    }
    return reread(tx, id);
  });
}

/** The member has their licence: record the number for SodaPop to check. */
export async function submitLicence(
  ctx: AppContext,
  user: AuthUser,
  authority: LicensingAuthorityId,
  input: LicenceSubmissionInput,
): Promise<OwnerLicenceDto> {
  if (input.expiresOn !== null && input.expiresOn < today()) {
    throw badRequest("Please check the highlighted fields.", {
      expiresOn: "That date has passed. Enter the date your licence expires, or renew it first.",
    });
  }
  return ctx.db.tx(async (tx) => {
    const existing = await lockLicence(tx, user.id, authority);
    // Sending the same details again changes nothing, and keeps a check already made.
    if (
      existing &&
      (existing.status === "submitted" || existing.status === "verified") &&
      existing.licence_number === input.licenceNumber &&
      (existing.expires_on ?? null) === input.expiresOn
    ) {
      return toLicenceDto(existing);
    }
    let id: string;
    if (existing) {
      id = existing.id;
      await tx.query(
        `UPDATE owner_licences
            SET status = 'submitted', licence_number = $2, expires_on = $3, submitted_at = now(),
                reviewed_at = NULL, reviewed_by = NULL, review_note = NULL, updated_at = now()
          WHERE id = $1`,
        [id, input.licenceNumber, input.expiresOn],
      );
    } else {
      id = newId();
      await tx.query(
        `INSERT INTO owner_licences (id, user_id, authority, status, licence_number, expires_on, submitted_at)
         VALUES ($1, $2, $3, 'submitted', $4, $5, now())`,
        [id, user.id, authority, input.licenceNumber, input.expiresOn],
      );
    }
    await audit(tx, {
      actorUserId: user.id,
      action: "licence.submit",
      entity: "licence",
      entityId: id,
      detail: { authority, expiresOn: input.expiresOn },
    });
    return reread(tx, id);
  });
}

/** Stop tracking an authority. A checked licence removed here no longer raises any limit. */
export async function removeLicence(ctx: AppContext, user: AuthUser, authority: LicensingAuthorityId): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const existing = await lockLicence(tx, user.id, authority);
    if (!existing) throw notFound("That licence");
    await tx.query(`DELETE FROM owner_licences WHERE id = $1`, [existing.id]);
    await audit(tx, {
      actorUserId: user.id,
      action: "licence.remove",
      entity: "licence",
      entityId: existing.id,
      detail: { authority, status: existing.status },
    });
  });
}

// --- SodaPop staff ----------------------------------------------------------------

export async function listLicencesForReview(ctx: AppContext): Promise<LicenceReviewDto[]> {
  const rows = await ctx.db.query(
    `SELECT l.*, u.full_name, u.email
       FROM owner_licences l JOIN users u ON u.id = l.user_id
      ORDER BY CASE
                 WHEN l.status = 'submitted' THEN 0
                 WHEN l.help_requested AND l.status <> 'verified' THEN 1
                 WHEN l.status = 'rejected' THEN 2
                 WHEN l.status = 'in_progress' THEN 3
                 ELSE 4
               END,
               l.updated_at DESC, l.id
      LIMIT 500`,
  );
  const on = today();
  return rows.map((row) => ({
    ...toLicenceDto(row, on),
    id: row.id,
    member: { id: row.user_id, fullName: row.full_name, email: row.email },
  }));
}

/** How many licences are waiting for staff: numbers to check, and members who asked for help. */
export async function countLicencesToCheck(db: Queryable): Promise<number> {
  const row = await one(
    db,
    `SELECT COUNT(*) AS waiting FROM owner_licences
      WHERE status = 'submitted' OR (help_requested AND status <> 'verified')`,
  );
  return Number(row?.waiting ?? 0);
}

export async function decideLicence(
  ctx: AppContext,
  admin: AuthUser,
  licenceId: string,
  input: LicenceDecisionInput,
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const licence = await one(tx, `SELECT * FROM owner_licences WHERE id = $1 FOR UPDATE`, [licenceId]);
    if (!licence) throw notFound("That licence");
    if (licence.status !== "submitted") throw conflict("This licence is not waiting for a check.");
    if ((licence.licence_number ?? null) !== input.licenceNumber || (licence.expires_on ?? null) !== input.expiresOn) {
      throw conflict("The member has changed this licence since you opened it. Reload the list and check it again.");
    }
    const verified = input.decision === "verify";
    await tx.query(
      `UPDATE owner_licences
          SET status = $2, reviewed_at = now(), reviewed_by = $3, review_note = $4,
              help_requested = CASE WHEN $2 = 'verified' THEN FALSE ELSE help_requested END,
              updated_at = now()
        WHERE id = $1`,
      [licenceId, verified ? "verified" : "rejected", admin.id, input.note],
    );
    await audit(tx, {
      actorUserId: admin.id,
      action: verified ? "licence.verify" : "licence.reject",
      entity: "licence",
      entityId: licenceId,
      detail: { authority: licence.authority, memberId: licence.user_id, note: input.note },
    });
  });
}

// --- limits -------------------------------------------------------------------------

/** The authorities whose licence this member holds, checked and unexpired. */
export async function currentLicences(db: Queryable, userId: string): Promise<Set<LicensingAuthorityId>> {
  const rows = await db.query(
    `SELECT authority FROM owner_licences
      WHERE user_id = $1 AND status = 'verified' AND (expires_on IS NULL OR expires_on >= $2)`,
    [userId, today()],
  );
  return new Set(rows.map((row) => row.authority).filter(isLicensingAuthority));
}

export interface MemberLimit {
  /** The most shares the member may hold. Null: no limit per member. */
  maxUnits: number | null;
  /** The member holds every licence the horse needs. */
  hasLicences: boolean;
}

/**
 * The most shares one member may hold in an offering. Everyone gets the
 * listing's per-member limit; a member whose licences for where the horse
 * races are checked and current gets the stable's higher limit for licensed
 * owners, if it set one.
 */
export function limitFor(offering: Row, breed: Breed, held: ReadonlySet<LicensingAuthorityId>): MemberLimit {
  const needed = licencesNeededFor(offering.jurisdiction, breed);
  return limitGiven(offering, needed !== null && needed.every((authority) => held.has(authority)));
}

function limitGiven(offering: Row, hasLicences: boolean): MemberLimit {
  const base: number | null = offering.max_units_per_member ?? null;
  const raised: number | null = offering.licensed_max_units_per_member ?? null;
  return { maxUnits: base !== null && raised !== null && hasLicences ? raised : base, hasLicences };
}

/** memberLimit for several members of one offering, with one statement for all their licences. */
export async function memberLimits(db: Queryable, offering: Row, breed: Breed, userIds: readonly string[]): Promise<Map<string, MemberLimit>> {
  const licensed = await licensedOwners(db, offering, breed, userIds);
  return new Map(userIds.map((userId) => [userId, limitGiven(offering, licensed.has(userId))]));
}

export async function memberLimit(db: Queryable, offering: Row, breed: Breed, userId: string | null): Promise<MemberLimit> {
  const held = userId ? await currentLicences(db, userId) : new Set<LicensingAuthorityId>();
  return limitFor(offering, breed, held);
}

/** For a cap table: which of these owners hold every licence the horse needs. */
export async function licensedOwners(
  db: Queryable,
  offering: Row,
  breed: Breed,
  userIds: readonly string[],
): Promise<Set<string>> {
  const needed = licencesNeededFor(offering.jurisdiction, breed);
  if (!needed || userIds.length === 0) return new Set();
  const rows = await db.query(
    `SELECT user_id, COUNT(DISTINCT authority) AS held
       FROM owner_licences
      WHERE user_id = ANY($1::uuid[]) AND authority = ANY($2::text[])
        AND status = 'verified' AND (expires_on IS NULL OR expires_on >= $3)
      GROUP BY user_id`,
    [userIds, needed, today()],
  );
  return new Set(rows.filter((row) => Number(row.held) === needed.length).map((row) => row.user_id));
}
