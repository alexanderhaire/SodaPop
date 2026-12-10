import { Router } from "express";
import {
  callLineActionSchema,
  cancelReasonSchema,
  capitalCallInputSchema,
  distributionInputSchema,
  distributionPaymentSchema,
  documentInputSchema,
  horseCareInputSchema,
  INSIDER_LABELS,
  ledgerEntryInputSchema,
  listingInputSchema,
  paymentReferenceSchema,
  raceResultInputSchema,
  raceVoteInputSchema,
  raceVoteStopSchema,
  stableAccountEntryInputSchema,
  stableFeeInputSchema,
  stableFundInputSchema,
  stableInputSchema,
  stablePayoutInputSchema,
  updateInputSchema,
  windUpInputSchema,
} from "@sodapop/shared";
import { requireUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { parse } from "../lib/errors.ts";
import { buildManageOffering, listManagedOfferings } from "../offerings/read.ts";
import { buildManageStableShares } from "../offerings/stableShareRead.ts";
import {
  addLedgerEntry,
  cancelCapitalCall,
  cancelDistribution,
  createCapitalCall,
  declareDistribution,
  markDistributionPaid,
  recordRace,
  reverseLedgerEntry,
  settleCallLine,
  voidRace,
} from "../services/books.ts";
import { closeOffering, windUp } from "../services/closing.ts";
import { openRaceVote, settleDueRaceVotes, stopRaceVote } from "../services/raceVotes.ts";
import {
  addDocument,
  createListing,
  createStable,
  listMyStables,
  postUpdate,
  removeDocument,
  submitListing,
  updateHorseCare,
  resetInviteLink,
  updateListing,
  updateStable,
  withdrawListing,
} from "../services/listings.ts";
import {
  addStableEntry,
  cancelStableCall,
  cancelStablePayout,
  chargeStableFee,
  closeStableFund,
  createStableCall,
  createStableFund,
  declareStablePayout,
  markStablePayoutPaid,
  markStableReservationFunded,
  refundStableReservation,
  resetStableInvite,
  reverseStableEntry,
  settleStableCallLine,
  submitStableFund,
  updateStableFund,
  withdrawStableFund,
} from "../services/stableShares.ts";
import { markFunded, refundSubscription } from "../services/subscriptions.ts";
import { uuidParam } from "./params.ts";

/** A spreadsheet cell that cannot be read as a formula. */
function csvCell(value: string | number | boolean): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** What a stable does: list horses, take in owners, and run the books. */
export function manageRoutes(ctx: AppContext): Router {
  const router = Router();
  const ok = { ok: true };

  // --- stables ---------------------------------------------------------------

  router.get("/my/stables", async (req, res) => {
    res.json(await listMyStables(ctx, requireUser(req)));
  });

  router.post("/my/stables", async (req, res) => {
    const user = requireUser(req);
    res.status(201).json(await createStable(ctx, user, parse(stableInputSchema, req.body)));
  });

  router.put("/my/stables/:id", async (req, res) => {
    const user = requireUser(req);
    res.json(await updateStable(ctx, user, uuidParam(req, "id"), parse(stableInputSchema, req.body)));
  });

  // --- listings ---------------------------------------------------------------

  router.get("/manage/offerings", async (req, res) => {
    res.json(await listManagedOfferings(ctx.db, requireUser(req)));
  });

  router.post("/manage/listings", async (req, res) => {
    const user = requireUser(req);
    res.status(201).json(await createListing(ctx, user, parse(listingInputSchema, req.body)));
  });

  router.put("/manage/listings/:id", async (req, res) => {
    const user = requireUser(req);
    res.json(await updateListing(ctx, user, uuidParam(req, "id"), parse(listingInputSchema, req.body)));
  });

  router.post("/manage/listings/:id/submit", async (req, res) => {
    await submitListing(ctx, requireUser(req), uuidParam(req, "id"));
    res.json(ok);
  });

  // A new invitation link for a listing by invitation; the old one stops working.
  router.post("/manage/offerings/:id/invite-link", async (req, res) => {
    res.json(await resetInviteLink(ctx, requireUser(req), uuidParam(req, "id")));
  });

  router.post("/manage/listings/:id/withdraw", async (req, res) => {
    const user = requireUser(req);
    const { reason } = parse(cancelReasonSchema, req.body ?? {});
    await withdrawListing(ctx, user, uuidParam(req, "id"), reason);
    res.json(ok);
  });

  // --- one horse ----------------------------------------------------------------

  router.get("/manage/offerings/:id", async (req, res) => {
    const offeringId = uuidParam(req, "id");
    const user = requireUser(req);
    await settleDueRaceVotes(ctx);
    res.json(await buildManageOffering(ctx.db, offeringId, user));
  });

  router.get("/manage/offerings/:id/owners.csv", async (req, res) => {
    const view = await buildManageOffering(ctx.db, uuidParam(req, "id"), requireUser(req));
    const rows = [
      [
        "Owner",
        "Email",
        "Shares",
        "Percent of horse",
        "Listing stable",
        "At or above licensing threshold",
        "Licences checked by SodaPop",
        "Works with the horse",
      ],
      ...view.holders.map((holder) => [
        holder.fullName,
        holder.email,
        holder.units,
        holder.percent.toFixed(4),
        holder.isStable ? "yes" : "no",
        holder.needsRacingLicence ? "yes" : "no",
        holder.licensed ? "yes" : "no",
        holder.insiderRole ? INSIDER_LABELS[holder.insiderRole] : "",
      ]),
    ];
    res
      .type("text/csv")
      .attachment(`${view.offering.horse.slug}-owners.csv`)
      .send(rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n");
  });

  router.patch("/manage/offerings/:id/horse", async (req, res) => {
    const user = requireUser(req);
    await updateHorseCare(ctx, user, uuidParam(req, "id"), parse(horseCareInputSchema, req.body));
    res.json(ok);
  });

  router.post("/manage/offerings/:id/documents", async (req, res) => {
    const user = requireUser(req);
    res.status(201).json(await addDocument(ctx, user, uuidParam(req, "id"), parse(documentInputSchema, req.body)));
  });

  router.delete("/manage/documents/:id", async (req, res) => {
    await removeDocument(ctx, requireUser(req), uuidParam(req, "id"));
    res.json(ok);
  });

  router.post("/manage/offerings/:id/updates", async (req, res) => {
    const user = requireUser(req);
    res.status(201).json(await postUpdate(ctx, user, uuidParam(req, "id"), parse(updateInputSchema, req.body)));
  });

  // --- taking in owners -----------------------------------------------------------

  router.post("/manage/subscriptions/:id/fund", async (req, res) => {
    const user = requireUser(req);
    await markFunded(ctx, user, uuidParam(req, "id"), parse(paymentReferenceSchema, req.body));
    res.json(ok);
  });

  router.post("/manage/subscriptions/:id/refund", async (req, res) => {
    const user = requireUser(req);
    const { reason } = parse(cancelReasonSchema, req.body ?? {});
    await refundSubscription(ctx, user, uuidParam(req, "id"), reason);
    res.json(ok);
  });

  router.post("/manage/offerings/:id/close", async (req, res) => {
    res.json(await closeOffering(ctx, requireUser(req), uuidParam(req, "id")));
  });

  // --- the books ------------------------------------------------------------------

  router.post("/manage/offerings/:id/ledger", async (req, res) => {
    const user = requireUser(req);
    res.status(201).json(await addLedgerEntry(ctx, user, uuidParam(req, "id"), parse(ledgerEntryInputSchema, req.body)));
  });

  router.post("/manage/ledger/:id/reverse", async (req, res) => {
    res.status(201).json(await reverseLedgerEntry(ctx, requireUser(req), uuidParam(req, "id")));
  });

  router.post("/manage/offerings/:id/races", async (req, res) => {
    const user = requireUser(req);
    res.status(201).json(await recordRace(ctx, user, uuidParam(req, "id"), parse(raceResultInputSchema, req.body)));
  });

  router.post("/manage/races/:id/void", async (req, res) => {
    await voidRace(ctx, requireUser(req), uuidParam(req, "id"));
    res.json(ok);
  });

  // --- owners' race votes -----------------------------------------------------------

  router.post("/manage/offerings/:id/race-votes", async (req, res) => {
    const user = requireUser(req);
    res.status(201).json(await openRaceVote(ctx, user, uuidParam(req, "id"), parse(raceVoteInputSchema, req.body)));
  });

  router.post("/manage/race-votes/:id/stop", async (req, res) => {
    const user = requireUser(req);
    res.json(await stopRaceVote(ctx, user, uuidParam(req, "id"), parse(raceVoteStopSchema, req.body)));
  });

  router.post("/manage/offerings/:id/distributions", async (req, res) => {
    const user = requireUser(req);
    res
      .status(201)
      .json(await declareDistribution(ctx, user, uuidParam(req, "id"), parse(distributionInputSchema, req.body)));
  });

  router.post("/manage/distributions/:id/pay", async (req, res) => {
    const user = requireUser(req);
    const { lineId, ...payment } = parse(distributionPaymentSchema, req.body);
    await markDistributionPaid(ctx, user, uuidParam(req, "id"), lineId, payment);
    res.json(ok);
  });

  router.post("/manage/distributions/:id/cancel", async (req, res) => {
    await cancelDistribution(ctx, requireUser(req), uuidParam(req, "id"));
    res.json(ok);
  });

  router.post("/manage/offerings/:id/capital-calls", async (req, res) => {
    const user = requireUser(req);
    res.status(201).json(await createCapitalCall(ctx, user, uuidParam(req, "id"), parse(capitalCallInputSchema, req.body)));
  });

  router.post("/manage/capital-calls/:id/lines/:lineId", async (req, res) => {
    const user = requireUser(req);
    const input = parse(callLineActionSchema, req.body);
    await settleCallLine(
      ctx,
      user,
      uuidParam(req, "id"),
      uuidParam(req, "lineId"),
      input.action,
      input.action === "paid"
        ? { paymentMethod: input.paymentMethod, paymentReference: input.paymentReference }
        : null,
    );
    res.json(ok);
  });

  router.post("/manage/capital-calls/:id/cancel", async (req, res) => {
    await cancelCapitalCall(ctx, requireUser(req), uuidParam(req, "id"));
    res.json(ok);
  });

  router.post("/manage/offerings/:id/wind-up", async (req, res) => {
    const user = requireUser(req);
    await windUp(ctx, user, uuidParam(req, "id"), parse(windUpInputSchema, req.body));
    res.json(ok);
  });

  // --- shares in the stable itself --------------------------------------------------

  router.get("/manage/stables/:id/shares", async (req, res) => {
    res.json(await buildManageStableShares(ctx.db, uuidParam(req, "id"), requireUser(req)));
  });

  router.post("/manage/stables/:id/shares", async (req, res) => {
    const user = requireUser(req);
    res.status(201).json(await createStableFund(ctx, user, uuidParam(req, "id"), parse(stableFundInputSchema, req.body)));
  });

  router.put("/manage/stable-shares/:id", async (req, res) => {
    const user = requireUser(req);
    await updateStableFund(ctx, user, uuidParam(req, "id"), parse(stableFundInputSchema, req.body));
    res.json(ok);
  });

  router.post("/manage/stable-shares/:id/submit", async (req, res) => {
    await submitStableFund(ctx, requireUser(req), uuidParam(req, "id"));
    res.json(ok);
  });

  router.post("/manage/stable-shares/:id/withdraw", async (req, res) => {
    const user = requireUser(req);
    const { reason } = parse(cancelReasonSchema, req.body ?? {});
    await withdrawStableFund(ctx, user, uuidParam(req, "id"), reason);
    res.json(ok);
  });

  router.post("/manage/stable-shares/:id/invite-link", async (req, res) => {
    res.json(await resetStableInvite(ctx, requireUser(req), uuidParam(req, "id")));
  });

  router.post("/manage/stable-reservations/:id/fund", async (req, res) => {
    const user = requireUser(req);
    await markStableReservationFunded(ctx, user, uuidParam(req, "id"), parse(paymentReferenceSchema, req.body));
    res.json(ok);
  });

  router.post("/manage/stable-reservations/:id/refund", async (req, res) => {
    const user = requireUser(req);
    const { reason } = parse(cancelReasonSchema, req.body ?? {});
    await refundStableReservation(ctx, user, uuidParam(req, "id"), reason);
    res.json(ok);
  });

  router.post("/manage/stable-shares/:id/close", async (req, res) => {
    res.json(await closeStableFund(ctx, requireUser(req), uuidParam(req, "id")));
  });

  router.post("/manage/stable-shares/:id/entries", async (req, res) => {
    const user = requireUser(req);
    res.status(201).json(await addStableEntry(ctx, user, uuidParam(req, "id"), parse(stableAccountEntryInputSchema, req.body)));
  });

  router.post("/manage/stable-entries/:id/reverse", async (req, res) => {
    await reverseStableEntry(ctx, requireUser(req), uuidParam(req, "id"));
    res.json(ok);
  });

  router.post("/manage/stable-shares/:id/fees", async (req, res) => {
    const user = requireUser(req);
    const { month } = parse(stableFeeInputSchema, req.body);
    res.status(201).json(await chargeStableFee(ctx, user, uuidParam(req, "id"), month));
  });

  router.post("/manage/stable-shares/:id/payouts", async (req, res) => {
    const user = requireUser(req);
    res.status(201).json(await declareStablePayout(ctx, user, uuidParam(req, "id"), parse(stablePayoutInputSchema, req.body)));
  });

  router.post("/manage/stable-payouts/:id/pay", async (req, res) => {
    const user = requireUser(req);
    const { lineId, ...payment } = parse(distributionPaymentSchema, req.body);
    await markStablePayoutPaid(ctx, user, uuidParam(req, "id"), lineId, payment);
    res.json(ok);
  });

  router.post("/manage/stable-payouts/:id/cancel", async (req, res) => {
    await cancelStablePayout(ctx, requireUser(req), uuidParam(req, "id"));
    res.json(ok);
  });

  router.post("/manage/stable-shares/:id/calls", async (req, res) => {
    const user = requireUser(req);
    res.status(201).json(await createStableCall(ctx, user, uuidParam(req, "id"), parse(capitalCallInputSchema, req.body)));
  });

  router.post("/manage/stable-calls/:id/lines/:lineId", async (req, res) => {
    const user = requireUser(req);
    const input = parse(callLineActionSchema, req.body);
    await settleStableCallLine(
      ctx,
      user,
      uuidParam(req, "id"),
      uuidParam(req, "lineId"),
      input.action,
      input.action === "paid" ? { paymentMethod: input.paymentMethod, paymentReference: input.paymentReference } : null,
    );
    res.json(ok);
  });

  router.post("/manage/stable-calls/:id/cancel", async (req, res) => {
    await cancelStableCall(ctx, requireUser(req), uuidParam(req, "id"));
    res.json(ok);
  });

  return router;
}
