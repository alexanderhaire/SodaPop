/**
 * What SodaPop staff do: verify people and stables, review listings and read
 * the audit trail.
 */

import type { AdminOverviewDto, AuditEntryDto, StableVerificationInput } from "@sodapop/shared";
import { toAuthUser, toUserDto, type AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { isoRequired } from "../lib/dates.ts";
import { conflict, notFound } from "../lib/errors.ts";
import { toStableDto } from "../offerings/mappers.ts";
import { listReviewQueue } from "../offerings/read.ts";
import { listStableFundsForReview } from "../offerings/stableShareRead.ts";
import { countLicencesToCheck } from "./licences.ts";

export async function adminOverview(ctx: AppContext): Promise<AdminOverviewDto> {
  const [reviewQueue, stableFundsToReview, stables, users, counts, licencesToCheck] = await Promise.all([
    listReviewQueue(ctx.db),
    listStableFundsForReview(ctx.db),
    ctx.db.query(
      `SELECT s.*, u.full_name AS owner_name, u.email AS owner_email,
              (SELECT COUNT(*) FROM offerings o WHERE o.stable_id = s.id) AS listings
         FROM stables s JOIN users u ON u.id = s.owner_user_id
        ORDER BY CASE s.verification_status WHEN 'pending' THEN 0 WHEN 'unverified' THEN 1 ELSE 2 END,
                 s.created_at DESC, s.id
        LIMIT 500`,
    ),
    ctx.db.query(
      `SELECT id, email, full_name, role, country, region, phone, kyc_status, accreditation_status, created_at
         FROM users
        ORDER BY CASE kyc_status WHEN 'pending' THEN 0 WHEN 'not_started' THEN 1 WHEN 'rejected' THEN 2 ELSE 3 END,
                 created_at DESC, id
        LIMIT 500`,
    ),
    one(
      ctx.db,
      `SELECT (SELECT COUNT(*) FROM users)                                 AS users,
              (SELECT COUNT(*) FROM stables)                               AS stables,
              (SELECT COUNT(*) FROM offerings WHERE status = 'live')       AS live_offerings,
              (SELECT COUNT(*) FROM offerings WHERE status = 'active')     AS active_offerings`,
    ),
    countLicencesToCheck(ctx.db),
  ]);
  return {
    reviewQueue,
    stableFundsToReview,
    stables: stables.map((row) => ({
      ...toStableDto(row),
      ownerName: row.owner_name,
      ownerEmail: row.owner_email,
      listings: Number(row.listings),
    })),
    users: users.map((row) => toUserDto(toAuthUser(row))),
    counts: {
      users: Number(counts?.users ?? 0),
      stables: Number(counts?.stables ?? 0),
      liveOfferings: Number(counts?.live_offerings ?? 0),
      activeOfferings: Number(counts?.active_offerings ?? 0),
      licencesToCheck,
    },
  };
}

export async function updateUserCompliance(
  ctx: AppContext,
  admin: AuthUser,
  userId: string,
  input: { kycStatus?: string | undefined; accreditationStatus?: string | undefined },
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const user = await one(tx, `SELECT id, kyc_status, accreditation_status FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    if (!user) throw notFound("That member");
    const kyc = input.kycStatus ?? user.kyc_status;
    const accreditation = input.accreditationStatus ?? user.accreditation_status;
    await tx.query(`UPDATE users SET kyc_status = $2, accreditation_status = $3, updated_at = now() WHERE id = $1`, [
      userId,
      kyc,
      accreditation,
    ]);
    await audit(tx, {
      actorUserId: admin.id,
      action: "user.compliance",
      entity: "user",
      entityId: userId,
      detail: {
        kyc: { from: user.kyc_status, to: kyc },
        accreditation: { from: user.accreditation_status, to: accreditation },
      },
    });
  });
}

export async function setStableVerification(
  ctx: AppContext,
  admin: AuthUser,
  stableId: string,
  input: StableVerificationInput,
): Promise<void> {
  const { verificationStatus } = input;
  await ctx.db.tx(async (tx) => {
    const stable = await one(tx, `SELECT id, name, license_info, verification_status FROM stables WHERE id = $1 FOR UPDATE`, [
      stableId,
    ]);
    if (!stable) throw notFound("That stable");
    if (verificationStatus === "verified" && (stable.name !== input.name || (stable.license_info ?? null) !== input.licenseInfo)) {
      throw conflict("The stable has changed its name or licence details since you opened it. Reload and check them again.");
    }
    await tx.query(`UPDATE stables SET verification_status = $2, updated_at = now() WHERE id = $1`, [
      stableId,
      verificationStatus,
    ]);
    await audit(tx, {
      actorUserId: admin.id,
      action: "stable.verify",
      entity: "stable",
      entityId: stableId,
      detail: { from: stable.verification_status, to: verificationStatus },
    });
  });
}

export async function listAudit(ctx: AppContext, limit = 200): Promise<AuditEntryDto[]> {
  const rows = await ctx.db.query(
    `SELECT a.*, u.full_name AS actor_name
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
      ORDER BY a.seq DESC
      LIMIT $1`,
    [Math.min(Math.max(limit, 1), 1_000)],
  );
  return rows.map((row) => ({
    id: row.id,
    actorName: row.actor_name ?? null,
    action: row.action,
    entity: row.entity,
    entityId: row.entity_id ?? null,
    detail: row.detail ?? null,
    createdAt: isoRequired(row.created_at),
  }));
}
