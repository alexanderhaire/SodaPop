/**
 * The trading API, for a member's own program: it reads the member's account
 * and the practice market as that member sees it, and places and cancels
 * practice orders for them. Money is in integer cents.
 *
 *   GET    /trade/v1/account                                  who the key acts for, and what it may do
 *   GET    /trade/v1/portfolio                                the member's shares, reservations and waiting orders
 *   GET    /trade/v1/markets/:slug                            one horse's market, with the member's part in it
 *   GET    /trade/v1/orders?which=open|all&horse=<slug>       the member's orders, newest first
 *   POST   /trade/v1/markets/:slug/orders                     place an order
 *   DELETE /trade/v1/orders/:id                               cancel a waiting order
 *
 * Each of these answers only to a key the member made on their account page
 * (Account, API and assistants), sent as "Authorization: Bearer
 * sp_key_...". Every key reads; placing and cancelling need a key the member
 * allowed to trade. An app the member approved through OAuth is for the MCP
 * server (memberMcp.ts) and is turned away here. No cookie is read, no header
 * lets another site's page call it from a browser, and no answer may be kept
 * by a cache. Refusals have the same shape as the rest of the server's
 * (app.ts). Any other address under /trade/v1 answers 404 in that shape, and
 * any other method 405, with a key or without.
 *
 * Orders go to the practice market (services/market.ts) under the same checks
 * as an order placed on the site, and are marked as a program's. It runs only
 * on a site that holds sample data: no money moves and no real shares change
 * hands, and anywhere else every order is refused. The market data anyone may
 * read, with no key, is the data API's (dataApi.ts).
 */

import express, { type Request, type RequestHandler, type Response, type Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { orderInputSchema, type OrderInput } from "@sodapop/shared";
import type { AppContext } from "./context.ts";
import { badRequest, conflict, HttpError, notFound, parse, parseQuery } from "./lib/errors.ts";
import { isUuid } from "./lib/security.ts";
import { buildPortfolio, findVisibleOffering } from "./offerings/read.ts";
import { demoMarketUnderWay, SAMPLE_TRADES_UNDER_WAY } from "./seed/demoMarket.ts";
import { noteMarketView } from "./seed/sampleTraders.ts";
import { buildMarket, cancelOrder, listMyOrders, placeOrder, practiceMarketOn, reopenDueMarkets } from "./services/market.ts";
import { bearerTokenIn, programFromToken, type ProgramCaller } from "./services/programs.ts";
import { settleDueRaceVotes } from "./services/raceVotes.ts";

const WHERE_KEYS_ARE_MADE = "A member makes keys on SodaPop under Account, API and assistants.";

const ordersQuery = z.object({
  which: z.enum(["open", "all"], { error: "Use open or all." }).default("open"),
  horse: z.string({ error: "Give one horse's slug." }).optional(),
});

/** Turn a request away with 401 and the header that says how to sign in. */
function turnAway(res: Response, challenge: string, message: string): never {
  res.set("WWW-Authenticate", challenge);
  throw new HttpError(401, "unauthorized", message);
}

/** The member a request's key acts for. Anything else is answered 401, with where keys are made. */
async function signIn(ctx: AppContext, authorization: string | undefined, res: Response): Promise<ProgramCaller> {
  const token = bearerTokenIn(authorization);
  if (!token) {
    return turnAway(res, "Bearer", `Send a key with every request, in the header "Authorization: Bearer sp_key_...". ${WHERE_KEYS_ARE_MADE}`);
  }
  const caller = await programFromToken(ctx.db, token);
  if (!caller) {
    return turnAway(
      res,
      'Bearer error="invalid_token", error_description="The key is not valid or was revoked."',
      `That key is not valid, or it was revoked. ${WHERE_KEYS_ARE_MADE}`,
    );
  }
  if (caller.via.kind !== "key") {
    return turnAway(
      res,
      'Bearer error="invalid_token", error_description="This address takes a key from the account page, not an OAuth token."',
      `This address takes a key from the account page. An approval a member gave an app through OAuth is for SodaPop's MCP server, not for this address. ${WHERE_KEYS_ARE_MADE}`,
    );
  }
  // Every key reads. The check is here so that a key which could not would be told so.
  if (!caller.scopes.includes("read")) {
    throw new HttpError(403, "forbidden", `This key cannot read the member's account. ${WHERE_KEYS_ARE_MADE}`);
  }
  return caller;
}

/** Who a request that signed in acts for, kept on the response for the handlers after signing in. */
function callerOf(res: Response): ProgramCaller {
  const caller = res.locals.tradeCaller as ProgramCaller | undefined;
  if (!caller) throw new Error("tradeApi: the request has not signed in");
  return caller;
}

/** Placing and cancelling are for keys the member allowed to trade. */
function mustTrade(caller: ProgramCaller): void {
  if (caller.scopes.includes("trade")) return;
  throw new HttpError(
    403,
    "key_cannot_trade",
    "This key cannot place or cancel orders. The member can make one that can on their SodaPop account page, under Account, API and assistants.",
  );
}

/** The order in a request's body: the fields the site's own order form sends, checked the same way. */
function orderIn(body: unknown): OrderInput {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw badRequest("Send the order as a JSON object, with the header Content-Type: application/json.");
  }
  return parse(orderInputSchema, body, "Some of the order's fields need attention.");
}

const noHorse = () => new HttpError(404, "not_found", "There is no horse with that slug that this member can see on SodaPop.");

/** What an address answers to any method but its own. */
function only(method: "GET" | "POST" | "DELETE"): RequestHandler {
  return (_req, res, next) => {
    res.set("Allow", method);
    next(new HttpError(405, "method_not_allowed", `Use ${method} at this address.`));
  };
}

/** What an address answers once the request's key has signed in. */
type Answer = (req: Request, res: Response, caller: ProgramCaller) => Promise<void>;

export function tradeApiRoutes(ctx: AppContext): Router {
  const router = express.Router();

  // Every answer depends on whose key asked, the refusals included: nothing here may be kept by a cache.
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  // Each key has an allowance of its own, wherever its requests come from, as on the member's MCP server
  // (memberMcp.ts): a request that does not sign in is turned away before this and never counted, so a key that
  // no longer works takes nothing from the one that replaced it.
  const allowance = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 1_200,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => ctx.config.env === "test",
    keyGenerator: (_req, res) => `key:${callerOf(res).via.id}`,
    message: { error: { code: "rate_limited", message: "Too many requests. Please slow down and try again shortly." } },
  });
  const body = express.json({ limit: "64kb" });

  /**
   * What every address below does before it answers: sign the key in, count the request against that key, and
   * only then read a body. The answer is given the member the key acts for, so none can be written without one.
   */
  const forKey = (answer: Answer): RequestHandler[] => [
    async (req, res, next) => {
      res.locals.tradeCaller = await signIn(ctx, req.get("authorization"), res);
      next();
    },
    allowance,
    body,
    async (req, res) => answer(req, res, callerOf(res)),
  ];

  router
    .route("/account")
    .get(
      forKey(async (_req, res, { user, scopes }) => {
        res.json({
          member: { name: user.fullName },
          scopes,
          canTrade: scopes.includes("trade"),
          practiceMarket: await practiceMarketOn(ctx.db, ctx.config),
        });
      }),
    )
    .all(only("GET"));

  // The same answer as the site's own page of the member's shares.
  router
    .route("/portfolio")
    .get(
      forKey(async (_req, res, { user }) => {
        res.json(await buildPortfolio(ctx.db, user));
      }),
    )
    .all(only("GET"));

  // A horse's market as its page shows it to this member: the book, the trades, what they own and may buy or
  // sell, and their orders. As on the site, a vote or a pause that has just ended counts first, and a look at a
  // market that is on keeps its sample members trading (seed/sampleTraders.ts).
  router
    .route("/markets/:slug")
    .get(
      forKey(async (req, res, { user }) => {
        const access = await findVisibleOffering(ctx.db, String(req.params.slug), user);
        if (!access) throw noHorse();
        await settleDueRaceVotes(ctx);
        await reopenDueMarkets(ctx);
        const market = await buildMarket(ctx, access.row, user);
        if (market.state !== "off") noteMarketView();
        res.json({ market });
      }),
    )
    .all(only("GET"));

  router
    .route("/markets/:slug/orders")
    .post(
      forKey(async (req, res, caller) => {
        mustTrade(caller);
        const input = orderIn(req.body);
        const access = await findVisibleOffering(ctx.db, String(req.params.slug), caller.user);
        if (!access) throw noHorse();
        // Until this horse's sample history is in, its trades would meet members' orders. The other horses trade meanwhile.
        if (await demoMarketUnderWay(ctx.db, access.row.id)) throw conflict(SAMPLE_TRADES_UNDER_WAY);
        await settleDueRaceVotes(ctx);
        res.status(201).json(await placeOrder(ctx, caller.user, access.row.id, input, "api"));
      }),
    )
    .all(only("POST"));

  // The member's latest 100 orders, however they were placed: those still waiting, or all of them.
  router
    .route("/orders")
    .get(
      forKey(async (req, res, { user }) => {
        const { which, horse } = parseQuery(ordersQuery, req.query);
        let offeringId: string | undefined;
        if (horse !== undefined) {
          const access = await findVisibleOffering(ctx.db, horse, user);
          if (!access) throw noHorse();
          offeringId = access.row.id;
        }
        res.json({ orders: await listMyOrders(ctx.db, user.id, which, offeringId) });
      }),
    )
    .all(only("GET"));

  // Shares already traded stay traded. An id that is no order of this member's is simply not found.
  router
    .route("/orders/:id")
    .delete(
      forKey(async (req, res, caller) => {
        mustTrade(caller);
        const id = String(req.params.id);
        if (!isUuid(id)) throw notFound("That order");
        res.json({ order: await cancelOrder(ctx, caller.user, id) });
      }),
    )
    .all(only("DELETE"));

  // Anything else is not an address here, with a key or without: said in JSON, before the web app's page can be.
  router.use((_req, _res, next) => next(new HttpError(404, "not_found", "There is nothing at this address.")));

  return router;
}
