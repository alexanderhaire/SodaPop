/**
 * SodaPop's review of a listing before it can take reservations. This is
 * where the legal route for the offering is recorded: nothing goes live with
 * the securities path undetermined or with an unverified stable.
 */

import { unitPrice, type ReviewDecisionInput } from "@sodapop/shared";
import type { AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { audit } from "../lib/audit.ts";
import { conflict } from "../lib/errors.ts";
import { toEngineTerms } from "../offerings/mappers.ts";
import { lockOffering, requireStatus, withEngineErrors } from "./common.ts";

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

    await tx.query(
      `UPDATE offerings
          SET status = 'live', securities_path = $2, investor_eligibility = $3, licensing_threshold_bps = $4,
              placement_fee_bps = $5, unit_price_cents = $6,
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
      ],
    );
    await audit(tx, {
      actorUserId: admin.id,
      action: "review.approve",
      entity: "offering",
      entityId: offeringId,
      detail: { securitiesPath, investorEligibility, placementFeeBps, unitPriceCents },
    });
  });
}
