import { Router } from "express";
import {
  adminUserUpdateSchema,
  licenceDecisionSchema,
  reviewDecisionSchema,
  stableFundReviewSchema,
  stableVerificationSchema,
} from "@sodapop/shared";
import { requireAdmin } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { parse } from "../lib/errors.ts";
import { adminOverview, listAudit, setStableVerification, updateUserCompliance } from "../services/admin.ts";
import { decideLicence, listLicencesForReview } from "../services/licences.ts";
import { reviewOffering } from "../services/review.ts";
import { reviewStableFund } from "../services/stableShares.ts";
import { uuidParam } from "./params.ts";

/** SodaPop staff only. */
export function adminRoutes(ctx: AppContext): Router {
  const router = Router();
  const ok = { ok: true };

  router.get("/admin/overview", async (req, res) => {
    requireAdmin(req);
    res.json(await adminOverview(ctx));
  });

  router.get("/admin/audit", async (req, res) => {
    requireAdmin(req);
    res.json(await listAudit(ctx));
  });

  router.patch("/admin/users/:id", async (req, res) => {
    const admin = requireAdmin(req);
    await updateUserCompliance(ctx, admin, uuidParam(req, "id"), parse(adminUserUpdateSchema, req.body));
    res.json(ok);
  });

  router.patch("/admin/stables/:id", async (req, res) => {
    const admin = requireAdmin(req);
    await setStableVerification(ctx, admin, uuidParam(req, "id"), parse(stableVerificationSchema, req.body));
    res.json(ok);
  });

  router.post("/admin/offerings/:id/review", async (req, res) => {
    const admin = requireAdmin(req);
    await reviewOffering(ctx, admin, uuidParam(req, "id"), parse(reviewDecisionSchema, req.body));
    res.json(ok);
  });

  // Shares in a stable: approved only with a route under securities law, and offered only by invitation.
  router.post("/admin/stable-shares/:id/review", async (req, res) => {
    const admin = requireAdmin(req);
    await reviewStableFund(ctx, admin, uuidParam(req, "id"), parse(stableFundReviewSchema, req.body));
    res.json(ok);
  });

  router.get("/admin/licences", async (req, res) => {
    requireAdmin(req);
    res.json({ licences: await listLicencesForReview(ctx) });
  });

  router.post("/admin/licences/:id/decision", async (req, res) => {
    const admin = requireAdmin(req);
    await decideLicence(ctx, admin, uuidParam(req, "id"), parse(licenceDecisionSchema, req.body));
    res.json(ok);
  });

  return router;
}
