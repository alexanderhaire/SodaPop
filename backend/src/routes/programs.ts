import { Router } from "express";
import { apiKeyInputSchema, oauthApprovalSchema } from "@sodapop/shared";
import { requireUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { parse } from "../lib/errors.ts";
import { siteOrigin } from "../lib/origin.ts";
import { answerOAuthRequest, loadOAuthRequest } from "../oauth.ts";
import { createApiKey, disconnectApp, listProgramAccess, revokeApiKey } from "../services/programs.ts";
import { uuidParam } from "./params.ts";

/** A member's keys and connected apps, and the page where a member approves a program. */
export function programRoutes(ctx: AppContext): Router {
  const router = Router();

  router.get("/account/programs", async (req, res) => {
    const user = requireUser(req);
    res.json(await listProgramAccess(ctx.db, user, siteOrigin(ctx, req)));
  });

  router.post("/account/api-keys", async (req, res) => {
    const user = requireUser(req);
    res.status(201).json(await createApiKey(ctx, user, parse(apiKeyInputSchema, req.body)));
  });

  router.post("/account/api-keys/:id/revoke", async (req, res) => {
    const user = requireUser(req);
    await revokeApiKey(ctx, user, uuidParam(req, "id"));
    res.json({ ok: true });
  });

  router.post("/account/apps/:id/disconnect", async (req, res) => {
    const user = requireUser(req);
    await disconnectApp(ctx, user, uuidParam(req, "id"));
    res.json({ ok: true });
  });

  router.get("/oauth/requests/:id", async (req, res) => {
    requireUser(req);
    res.json(await loadOAuthRequest(ctx.db, req, uuidParam(req, "id")));
  });

  router.post("/oauth/requests/:id/approve", async (req, res) => {
    const user = requireUser(req);
    const approval = parse(oauthApprovalSchema, req.body);
    res.json(await answerOAuthRequest(ctx, req, res, user, uuidParam(req, "id"), approval));
  });

  router.post("/oauth/requests/:id/deny", async (req, res) => {
    const user = requireUser(req);
    res.json(await answerOAuthRequest(ctx, req, res, user, uuidParam(req, "id"), null));
  });

  return router;
}
