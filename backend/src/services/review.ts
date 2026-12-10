/**
 * SodaPop's review of a listing before it can take reservations. This is
 * where the legal route for the offering is recorded: nothing goes live with
 * the securities path undetermined or with an unverified stable.
 */

import { PATHS_WITHOUT_ADVERTISING, SECURITIES_PATHS, unitPrice, type Audience, type ReviewDecisionInput } from "@sodapop/shared";
import type { AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { audit } from "../lib/audit.ts";
import { conflict } from "../lib/errors.ts";
import { newInviteCode } from "../lib/security.ts";
import { toEngineTerms } from "../offerings/mappers.ts";
import { lockOffering, requireStatus, withEngineErrors } from "./common.ts";
import { checkNewHorseAgainstStableOwners } from "./stableShares.ts";

export async function reviewOffering(
  ctx: AppContext,
  admin: AuthUser,
  offeringId: string,
  input: ReviewDecisionInput,
): Promise<void> {
  await ctx.db.tx(async (tx) => {
    const offering = await lockOffering(tx, offeringId);
    requireStatus(offering, ["in_review"], "This listing is not waiting for review.");

    if (input.decision === "request_changes") {
      await tx.query(
        `UPDATE offerings
            SET status = 'changes_requested', reviewed_at = now(), reviewed_by = $2, review_notes = $3, updated_at = now()
          WHERE id = $1`,
        [offeringId, admin.id, input.notes],
      );
      await audit(tx, {
        actorUserId: admin.id,
        action: "review.request_changes",
        entity: "offering",
        entityId: offeringId,
      });
      return;
    }

    if (offering.stable_verification_status !== "verified") {
      throw conflict("Verify the stable before approving its listing.");
    }
    const securitiesPath = input.securitiesPath!;
    // Regulation D offerings are for accredited investors, whatever the form says.
    const investorEligibility =
      securitiesPath === "reg_d_506c" || securitiesPath === "reg_d_506b"
        ? "accredited_only"
        : (input.investorEligibility ?? "all");
    const placementFeeBps = input.placementFeeBps ?? offering.placement_fee_bps;
    const unitPriceCents = withEngineErrors(() => unitPrice({ ...toEngineTerms(offering), placementFeeBps }));
    // Some routes forbid advertising. A page anyone can open is advertising.
    const audience: Audience = input.audience ?? offering.audience;
    if (PATHS_WITHOUT_ADVERTISING.includes(securitiesPath) && audience !== "invited") {
      throw conflict(
        `An offering under ${SECURITIES_PATHS[securitiesPath]} may not be advertised. Make the listing by invitation to approve it on that route.`,
      );
    }
    const inviteCode: string | null = audience === "invited" ? (offering.invite_code ?? newInviteCode()) : (offering.invite_code ?? null);
    // Owners of the stable own part of the horse through it; that must fit the horse's limit too.
    await checkNewHorseAgainstStableOwners(tx, offering);

    await tx.query(
      `UPDATE offerings
          SET status = 'live', securities_path = $2, investor_eligibility = $3, licensing_threshold_bps = $4,
              placement_fee_bps = $5, unit_price_cents = $6, audience = $9, invite_code = $10,
              reviewed_at = now(), reviewed_by = $7, review_notes = $8, went_live_at = now(), updated_at = now()
        WHERE id = $1`,
      [
        offeringId,
        securitiesPath,
        investorEligibility,
        input.licensingThresholdBps ?? null,
        placementFeeBps,
        unitPriceCents,
        admin.id,
        input.notes,
        audience,
        inviteCode,
      ],
    );
    await audit(tx, {
      actorUserId: admin.id,
      action: "review.approve",
      entity: "offering",
      entityId: offeringId,
      detail: { securitiesPath, investorEligibility, placementFeeBps, unitPriceCents, audience },
    });
  });
}
