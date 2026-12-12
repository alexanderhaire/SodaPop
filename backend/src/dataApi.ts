/**
 * The public data API, for people who want to work with SodaPop's figures in
 * code: the horses on the public list, their terms and costs, their results,
 * what a race would pay, and the practice market in their shares. Read-only,
 * no sign-in, the same horses and rules as the public pages (see
 * publicData.ts). Money is in integer cents and percentages in basis points
 * (1% = 100).
 *
 *   GET /data/v1/horses?which=open|all
 *   GET /data/v1/horses/:slug
 *   GET /data/v1/horses/:slug/race-day-payout?purse=40000&finish=1&fieldSize=8
 *   GET /data/v1/news?kind=&horse=&since=&before=&limit=
 *   GET /data/v1/markets
 *   GET /data/v1/markets/:slug
 *   GET /data/v1/markets/:slug/candles?interval=15m|1h|4h|6h|1d|1w
 *
 * News comes newest first. To follow it, ask with `since` set to the newest
 * `postedAt` you have; to page back, pass the `next` value as `before`.
 *
 * The markets are the practice market's (services/market.ts): they run only
 * on a site that holds sample data, where no money moves and no real shares
 * change hands. Anywhere else the list is empty and each horse's market says
 * why its shares do not trade. A market shows what anyone sees on the horse's
 * page: the orders waiting at each price, the trades and the last 24 hours,
 * and nothing about any member. Placing orders is the trading API's job
 * (tradeApi.ts). Answers may be cached for 30 seconds, the news for 5 and the
 * markets for 2.
 */

import express, { type RequestHandler, type Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { CANDLE_INTERVALS, marketSymbol, type CandleInterval, type OfferingDetailDto } from "@sodapop/shared";
import type { AppContext } from "./context.ts";
import { today } from "./lib/dates.ts";
import { HttpError, parseQuery } from "./lib/errors.ts";
import { publicHorse, publicHorseRow, publicHorses, racePayout, yearOfRacing } from "./publicData.ts";
import { noteMarketView } from "./seed/sampleTraders.ts";
import { listBoard } from "./services/board.ts";
import { boardQueryFrom } from "./services/boardQuery.ts";
import { buildMarket, listMarkets, marketAvailability, marketCandles, practiceMarketOn, reopenDueMarkets } from "./services/market.ts";
import { settleDueRaceVotes } from "./services/raceVotes.ts";

export const DATA_API_VERSION = "v1";

const listQuery = z.object({ which: z.enum(["open", "all"]).default("open") });
const payoutQuery = z.object({
  purse: z.coerce.number().positive().max(50_000_000),
  finish: z.coerce.number().int().min(1).max(30),
  fieldSize: z.coerce.number().int().min(2).max(30).optional(),
});
const INTERVALS = Object.keys(CANDLE_INTERVALS) as [CandleInterval, ...CandleInterval[]];
const candleQuery = z.object({
  interval: z.enum(INTERVALS, { error: `Use one of ${INTERVALS.slice(0, -1).join(", ")} or ${INTERVALS.at(-1)}.` }).default("1d"),
});

/** A market's prices move every few seconds, so its answers are kept for no longer than that. */
const MARKET_CACHE = "public, max-age=2";

/** The horse as the public sees it, without the parts that only make sense on a signed-in page. */
function publicView(offering: OfferingDetailDto) {
  const { viewer: _viewer, books: _books, review: _review, ...rest } = offering;
  return rest;
}

const notFound = () => new HttpError(404, "not_found", "There is no horse with that slug on SodaPop's public list.");

const TOO_MANY = { error: { code: "rate_limited", message: "Too many requests. Please slow down and try again shortly." } };

const publicData: RequestHandler = (_req, res, next) => {
  // Public figures that anyone may read, from any site; no cookies are read or set here.
  res.set("Access-Control-Allow-Origin", "*");
  // What a page on another site may read besides the body: how much of its allowance is left, and how long to wait.
  res.set("Access-Control-Expose-Headers", "RateLimit, RateLimit-Policy, Retry-After, X-SodaPop-Data-Version");
  // An answer may be kept this long. A refusal is never kept: the error handler and the allowance below see to that.
  res.set("Cache-Control", "public, max-age=30");
  res.set("X-SodaPop-Data-Version", DATA_API_VERSION);
  next();
};

export function dataApiRoutes(ctx: AppContext): Router {
  const router = express.Router();
  // Before the allowance, so that a page on another site can read the answer that says it has asked too often.
  router.use(publicData);
  router.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 900,
      // Draft 7's headers name no partition key. Shared caches may keep these answers (they are public), and
      // draft 8's key is a short hash of the visitor's address, which could be worked back to the address.
      standardHeaders: "draft-7",
      legacyHeaders: false,
      skip: () => ctx.config.env === "test",
      // The refusal is one visitor's: a cache that kept it would hand it to everyone behind that cache.
      handler: (_req, res, _next, options) => {
        res.set("Cache-Control", "no-store").status(options.statusCode).json(TOO_MANY);
      },
    }),
  );

  router.get("/horses", async (req, res) => {
    const { which } = parseQuery(listQuery, req.query);
    res.json({ horses: await publicHorses(ctx, which) });
  });

  // News from every horse on the public list, as the board on the site shows it.
  router.get("/news", async (req, res) => {
    res.set("Cache-Control", "public, max-age=5");
    res.json(await listBoard(ctx.db, boardQueryFrom(req.query)));
  });

  router.get("/horses/:slug", async (req, res) => {
    const offering = await publicHorse(ctx, req.params.slug);
    if (!offering) throw notFound();
    res.json({ horse: publicView(offering), yearOfRacing: yearOfRacing(offering) });
  });

  router.get("/horses/:slug/race-day-payout", async (req, res) => {
    const query = parseQuery(payoutQuery, req.query);
    const offering = await publicHorse(ctx, req.params.slug);
    if (!offering) throw notFound();
    const result = racePayout(offering, { purseCents: Math.round(query.purse * 100), finishPosition: query.finish, fieldSize: query.fieldSize });
    if ("problem" in result) throw new HttpError(400, "bad_query", result.problem, { finish: result.problem });
    res.json(result);
  });

  // Every horse on the public list whose shares trade now, busiest first. As on the site, a vote or a pause that
  // has just ended counts first, and a look at a market that is on keeps its sample members trading
  // (seed/sampleTraders.ts), so a program that watches sees the prices move.
  router.get("/markets", async (_req, res) => {
    await settleDueRaceVotes(ctx);
    await reopenDueMarkets(ctx);
    const markets = await listMarkets(ctx);
    if (markets.length > 0) noteMarketView();
    res.set("Cache-Control", MARKET_CACHE);
    // The site's own id for the offering stays out: programs know a horse by its slug.
    res.json({
      markets: markets.map(({ offeringId: _offeringId, slug, ...market }) => ({ slug, symbol: marketSymbol(slug), ...market })),
    });
  });

  // One horse's market as its page shows it to a visitor who has not signed in. A horse on the public list whose
  // shares do not trade answers with state "off" and the reason.
  router.get("/markets/:slug", async (req, res) => {
    const row = await publicHorseRow(ctx, req.params.slug);
    if (!row) throw notFound();
    await settleDueRaceVotes(ctx);
    await reopenDueMarkets(ctx);
    const { viewer: _viewer, ...market } = await buildMarket(ctx, row, null);
    if (market.state !== "off") noteMarketView();
    res.set("Cache-Control", MARKET_CACHE);
    res.json({ market });
  });

  // The price chart's candles, oldest first: the latest 300 spans with a trade. A horse with no market has none.
  router.get("/markets/:slug/candles", async (req, res) => {
    const { interval } = parseQuery(candleQuery, req.query);
    const row = await publicHorseRow(ctx, req.params.slug);
    if (!row) throw notFound();
    const on = marketAvailability(row, await practiceMarketOn(ctx.db, ctx.config), today()).on;
    if (on) noteMarketView();
    res.set("Cache-Control", MARKET_CACHE);
    res.json({ interval, candles: on ? await marketCandles(ctx.db, row.id, interval) : [] });
  });

  router.use((req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD") return next(new HttpError(404, "not_found", "There is nothing at this address."));
    res.set("Allow", "GET, HEAD");
    next(new HttpError(405, "read_only", "The data API is read-only. Use GET."));
  });

  return router;
}
