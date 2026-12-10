import { Router } from "express";
import { marketPauseInputSchema, orderInputSchema } from "@sodapop/shared";
import { requireAdmin, requireUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { notFound, parse } from "../lib/errors.ts";
import { INVITE_CODE_PATTERN } from "../lib/security.ts";
import { resolveOffering } from "../offerings/read.ts";
import { buildMarket, cancelOrder, listMyOrders, liftPause, pauseMarket, placeOrder, reopenDueMarkets } from "../services/market.ts";
import { settleDueRaceVotes } from "../services/raceVotes.ts";
import { uuidParam } from "./params.ts";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The practice market: what anyone can see of it, members' orders, and pauses. */
export function marketRoutes(ctx: AppContext): Router {
  const router = Router();

  // A horse's market, as its page shows it: the book, the trades, and what the viewer can do.
  router.get("/offerings/:slug/market", async (req, res) => {
    const slug = String(req.params.slug);
    if (!SLUG.test(slug)) throw notFound("That horse");
    const invite = typeof req.query.invite === "string" && INVITE_CODE_PATTERN.test(req.query.invite) ? req.query.invite : null;
    const access = await resolveOffering(ctx.db, { slug }, req.user, invite);
    // A vote that just closed decides whether insiders may trade.
    await settleDueRaceVotes(ctx);
    await reopenDueMarkets(ctx);
    res.json(await buildMarket(ctx, access.row, req.user));
  });

  router.post("/offerings/:id/orders", async (req, res) => {
    const user = requireUser(req);
    const input = parse(orderInputSchema, req.body);
    await settleDueRaceVotes(ctx);
    res.status(201).json(await placeOrder(ctx, user, uuidParam(req, "id"), input, "web"));
  });

  router.get("/orders", async (req, res) => {
    const user = requireUser(req);
    res.json(await listMyOrders(ctx.db, user.id, req.query.which === "all" ? "all" : "open"));
  });

  router.post("/orders/:id/cancel", async (req, res) => {
    const user = requireUser(req);
    res.json(await cancelOrder(ctx, user, uuidParam(req, "id")));
  });

  // The stable pauses trading in its horse because news is coming. Posting the news ends the pause.
  router.post("/manage/offerings/:id/market/pause", async (req, res) => {
    const user = requireUser(req);
    const { note } = parse(marketPauseInputSchema, req.body);
    res.status(201).json(await pauseMarket(ctx, user, uuidParam(req, "id"), "news", note));
  });

  // SodaPop can pause any horse's market, and lift any pause.
  router.post("/admin/offerings/:id/market/pause", async (req, res) => {
    const admin = requireAdmin(req);
    const { note } = parse(marketPauseInputSchema, req.body);
    res.status(201).json(await pauseMarket(ctx, admin, uuidParam(req, "id"), "sodapop", note));
  });

  router.post("/market/pauses/:id/lift", async (req, res) => {
    const user = requireUser(req);
    await liftPause(ctx, user, uuidParam(req, "id"));
    res.json({ ok: true });
  });

  return router;
}
