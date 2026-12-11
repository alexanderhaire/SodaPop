import { Router } from "express";
import { CANDLE_INTERVALS, marketPauseInputSchema, orderInputSchema, type CandleInterval } from "@sodapop/shared";
import { requireAdmin, requireUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { conflict, notFound, parse } from "../lib/errors.ts";
import { INVITE_CODE_PATTERN } from "../lib/security.ts";
import { resolveOffering } from "../offerings/read.ts";
import {
  buildMarket,
  cancelOrder,
  listMarkets,
  listMyOrders,
  liftPause,
  marketAvailability,
  marketCandles,
  pauseMarket,
  placeOrder,
  practiceMarketOn,
  reopenDueMarkets,
} from "../services/market.ts";
import { today } from "../lib/dates.ts";
import { demoMarketUnderWay, SAMPLE_TRADES_UNDER_WAY } from "../seed/demoMarket.ts";
import { noteMarketView } from "../seed/sampleTraders.ts";
import { settleDueRaceVotes } from "../services/raceVotes.ts";
import { uuidParam } from "./params.ts";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The practice market: what anyone can see of it, members' orders, and pauses. */
export function marketRoutes(ctx: AppContext): Router {
  const router = Router();

  // Every horse whose shares trade here now, with its last price and the last 24 hours.
  // The trading screen asks for these every few seconds. Each look at a market that is on is noted, in memory only:
  // sample members trade while someone is watching (seed/sampleTraders.ts).
  router.get("/markets", async (_req, res) => {
    await settleDueRaceVotes(ctx);
    await reopenDueMarkets(ctx);
    const markets = await listMarkets(ctx);
    if (markets.length > 0) noteMarketView();
    res.json(markets);
  });

  // A horse's market, as its page shows it: the book, the trades, and what the viewer can do.
  router.get("/offerings/:slug/market", async (req, res) => {
    const slug = String(req.params.slug);
    if (!SLUG.test(slug)) throw notFound("That horse");
    const invite = typeof req.query.invite === "string" && INVITE_CODE_PATTERN.test(req.query.invite) ? req.query.invite : null;
    const access = await resolveOffering(ctx.db, { slug }, req.user, invite);
    // A vote that just closed decides whether insiders may trade.
    await settleDueRaceVotes(ctx);
    await reopenDueMarkets(ctx);
    const market = await buildMarket(ctx, access.row, req.user);
    if (market.state !== "off") noteMarketView();
    res.json(market);
  });

  // The price chart: the trades in each quarter hour, hour, four or six hours, day or week. Unknown intervals get days.
  router.get("/offerings/:slug/market/candles", async (req, res) => {
    const slug = String(req.params.slug);
    if (!SLUG.test(slug)) throw notFound("That horse");
    const invite = typeof req.query.invite === "string" && INVITE_CODE_PATTERN.test(req.query.invite) ? req.query.invite : null;
    const access = await resolveOffering(ctx.db, { slug }, req.user, invite);
    const asked = String(req.query.interval ?? "1d");
    const interval: CandleInterval = Object.hasOwn(CANDLE_INTERVALS, asked) ? (asked as CandleInterval) : "1d";
    const on = marketAvailability(access.row, await practiceMarketOn(ctx.db, ctx.config), today()).on;
    if (on) noteMarketView();
    res.json({ interval, candles: on ? await marketCandles(ctx.db, access.row.id, interval) : [] });
  });

  router.post("/offerings/:id/orders", async (req, res) => {
    const user = requireUser(req);
    const input = parse(orderInputSchema, req.body);
    const offeringId = uuidParam(req, "id");
    // Until this horse's sample history is in, its trades would meet members' orders. The other horses trade meanwhile.
    if (await demoMarketUnderWay(ctx.db, offeringId)) throw conflict(SAMPLE_TRADES_UNDER_WAY);
    await settleDueRaceVotes(ctx);
    res.status(201).json(await placeOrder(ctx, user, offeringId, input, "web"));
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
