import { Router } from "express";
import {
  cancelReasonSchema,
  licenceProgressSchema,
  licenceSubmissionSchema,
  raceBallotInputSchema,
  stableShareReservationSchema,
  subscriptionInputSchema,
} from "@sodapop/shared";
import { requireUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { parse } from "../lib/errors.ts";
import { buildPortfolio, buildStatement } from "../offerings/read.ts";
import { buildStableShareStatement } from "../offerings/stableShareRead.ts";
import {
  authorityParam,
  listMyLicences,
  removeLicence,
  saveLicenceProgress,
  submitLicence,
} from "../services/licences.ts";
import { castRaceBallot } from "../services/raceVotes.ts";
import { cancelStableReservation, reserveStableShares } from "../services/stableShares.ts";
import { cancelReservation, reserveUnits } from "../services/subscriptions.ts";
import { uuidParam } from "./params.ts";

/** What a signed-in member does with their own money and shares. */
export function memberRoutes(ctx: AppContext): Router {
  const router = Router();

  router.post("/offerings/:id/reservations", async (req, res) => {
    const user = requireUser(req);
    const input = parse(subscriptionInputSchema, req.body);
    res.status(201).json(await reserveUnits(ctx, user, uuidParam(req, "id"), input));
  });

  // Members cancel their own unpaid reservations; a stable can cancel any on its listings.
  router.post("/reservations/:id/cancel", async (req, res) => {
    const user = requireUser(req);
    const { reason } = parse(cancelReasonSchema, req.body ?? {});
    await cancelReservation(ctx, user, uuidParam(req, "id"), reason);
    res.json({ ok: true });
  });

  // Owners on a vote's roll choose the horse's next race; they can change their vote until it closes.
  router.post("/race-votes/:id/ballot", async (req, res) => {
    const user = requireUser(req);
    await castRaceBallot(ctx, user, uuidParam(req, "id"), parse(raceBallotInputSchema, req.body));
    res.json({ ok: true });
  });

  // Shares in a stable, for invited members.
  router.post("/stable-shares/:id/reservations", async (req, res) => {
    const user = requireUser(req);
    const input = parse(stableShareReservationSchema, req.body);
    res.status(201).json(await reserveStableShares(ctx, user, uuidParam(req, "id"), input));
  });

  // Members cancel their own unpaid reservations; the stable can cancel any on its offering.
  router.post("/stable-reservations/:id/cancel", async (req, res) => {
    const user = requireUser(req);
    const { reason } = parse(cancelReasonSchema, req.body ?? {});
    await cancelStableReservation(ctx, user, uuidParam(req, "id"), reason);
    res.json({ ok: true });
  });

  router.get("/portfolio/stables/:fundId/statement", async (req, res) => {
    res.json(await buildStableShareStatement(ctx.db, uuidParam(req, "fundId"), requireUser(req)));
  });

  router.get("/portfolio", async (req, res) => {
    res.json(await buildPortfolio(ctx.db, requireUser(req)));
  });

  router.get("/portfolio/:offeringId/statement", async (req, res) => {
    res.json(await buildStatement(ctx.db, uuidParam(req, "offeringId"), requireUser(req)));
  });

  // Owner's licences: progress with each authority, and the number once the member has it.
  router.get("/licences", async (req, res) => {
    res.json({ licences: await listMyLicences(ctx, requireUser(req)) });
  });

  router.put("/licences/:authority", async (req, res) => {
    const user = requireUser(req);
    const authority = authorityParam(String(req.params.authority));
    res.json(await saveLicenceProgress(ctx, user, authority, parse(licenceProgressSchema, req.body)));
  });

  router.post("/licences/:authority/submit", async (req, res) => {
    const user = requireUser(req);
    const authority = authorityParam(String(req.params.authority));
    res.json(await submitLicence(ctx, user, authority, parse(licenceSubmissionSchema, req.body)));
  });

  router.delete("/licences/:authority", async (req, res) => {
    const user = requireUser(req);
    await removeLicence(ctx, user, authorityParam(String(req.params.authority)));
    res.json({ ok: true });
  });

  return router;
}
