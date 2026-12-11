/**
 * The MCP server for one member. It answers everything the public server
 * answers (mcp.ts), as that member sees it, plus the member's own shares and
 * orders, the market in each horse's shares, the value of a share over time
 * and, if the member allowed it, placing and cancelling practice orders.
 *
 * Transport: MCP Streamable HTTP in stateless mode, at POST /mcp/member. A
 * program signs in with a bearer token: a key the member made on their
 * account page, or an OAuth access token (oauth.ts). Without one the answer
 * is 401, with a WWW-Authenticate header that tells MCP clients such as
 * Claude where to send the member to approve them.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { type Request, type Response, type Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import {
  INSIDER_LABELS,
  INSIDER_ROLES,
  MAX_SHARE_PRICE_CENTS,
  OFFERING_STATUSES,
  ORDER_SOURCES,
  ORDER_STATUSES,
  orderInputSchema,
  PAUSE_KINDS,
  SUBSCRIPTION_STATUSES,
  type InsiderKind,
  type InsiderRole,
  type MarketDto,
  type MarketOrderDto,
  type MarketTradeDto,
  type OfferingDetailDto,
} from "@sodapop/shared";
import type { AppContext } from "./context.ts";
import { HttpError, parse } from "./lib/errors.ts";
import { siteOrigin } from "./lib/origin.ts";
import { isUuid } from "./lib/security.ts";
import { answer, dollars, READ_ONLY, refusal, registerHorseTools } from "./mcp.ts";
import { protectedResourceMetadataUrl } from "./oauth.ts";
import { buildOfferingDetail, buildPortfolio, resolveOffering, type OfferingAccess } from "./offerings/read.ts";
import {
  buildMarket,
  cancelOrder,
  currentPause,
  insiderKindOf,
  listMyOrders,
  placeOrder,
  practiceMarketOn,
  reopenDueMarkets,
} from "./services/market.ts";
import { demoMarketUnderWay, SAMPLE_TRADES_UNDER_WAY } from "./seed/demoMarket.ts";
import { programFromToken, type ProgramCaller } from "./services/programs.ts";
import { settleDueRaceVotes } from "./services/raceVotes.ts";

/** Placing an order changes something, but takes nothing away. */
const PLACES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
/** Cancelling takes an order out of the book. Cancelling it twice changes nothing more. */
const CANCELS = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NOT_VISIBLE =
  "There is no horse by that name that you can see on SodaPop. Use list_horses or my_shares to see horses and their slugs.";
const PRACTICE =
  "A practice market on a demonstration site: sample accounts and sample horses, no money and no real shares. A real market in shares would need a registered trading system.";

function instructions(caller: ProgramCaller): string {
  const trades = caller.scopes.includes("trade");
  return [
    "SodaPop lists shares in racehorses, sold by the stables that race them, with every purse and every bill on the record.",
    trades
      ? "These tools act for one SodaPop member: they read the member's shares and orders and the market in each horse's shares, and they place and cancel orders for the member."
      : "These tools act for one SodaPop member: they read the member's shares and orders and the market in each horse's shares. This connection cannot place or cancel orders; the member can allow that on their SodaPop account page.",
    "Trading here is a practice market. It runs only on a demonstration site that holds sample data, with sample accounts: no money moves and no real shares change hands.",
    trades
      ? "Place or cancel an order only when the member has asked for that order. Before placing one, say back to the member the horse, buy or sell, how many shares and the price limit."
      : null,
    "The tools do not give advice on whether to buy or sell. Owning part of a racehorse is speculative: most racehorses earn less than they cost to keep, shares are hard to sell, and an owner can lose everything put in.",
    "Money figures are US dollars. The value of a share is an estimate from the horse's books, not a price anyone has paid.",
  ]
    .filter(Boolean)
    .join(" ");
}

// --- wording ------------------------------------------------------------------------

function plural(count: number, word: string): string {
  return `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
}

function insiderName(kind: InsiderKind): string {
  if (kind === "stable") return "the managing stable";
  if (kind === "sodapop_staff") return "SodaPop staff";
  return INSIDER_LABELS[kind]
    .replace(/^Its /, "its ")
    .replace(/^The /, "the ")
    .replace(/^Others /, "others ");
}

function orderLine(order: MarketOrderDto): string {
  const limit =
    order.type === "market"
      ? `at the best prices on offer (no ${order.side === "buy" ? "more" : "less"} than ${dollars(order.limitPriceCents)})`
      : order.side === "buy"
        ? `at up to ${dollars(order.limitPriceCents)}`
        : `at ${dollars(order.limitPriceCents)} or more`;
  const average = order.averagePriceCents === null ? "" : ` at ${dollars(order.averagePriceCents)} on average`;
  const progress =
    order.status === "filled"
      ? `all traded${average}`
      : order.status === "cancelled"
        ? order.unitsFilled > 0
          ? `${order.unitsFilled} traded${average}, the rest cancelled`
          : (order.cancelReason ?? "cancelled").replace(/\.$/, "").replace(/^Cancelled/, "cancelled")
        : order.unitsFilled > 0
          ? `${order.unitsFilled} of ${order.units} traded${average}, the rest waiting`
          : "waiting for a match";
  return `${order.side === "buy" ? "Buy" : "Sell"} ${plural(order.units, "share")} in ${order.horseName} ${limit}: ${progress}. Order ${order.id}.`;
}

function orderView(order: MarketOrderDto) {
  return {
    id: order.id,
    horse: order.horseName,
    slug: order.horseSlug,
    side: order.side,
    type: order.type,
    shares: order.units,
    sharesTraded: order.unitsFilled,
    priceLimit: dollars(order.limitPriceCents),
    averagePrice: order.averagePriceCents === null ? null : dollars(order.averagePriceCents),
    status: ORDER_STATUSES[order.status],
    placedThrough: ORDER_SOURCES[order.source],
    placedAt: order.createdAt,
    closedAt: order.closedAt,
    note: order.cancelReason,
  };
}

function tradeView(trade: MarketTradeDto) {
  return {
    at: trade.tradedAt,
    price: dollars(trade.priceCents),
    shares: trade.units,
    // Members are never named; people who work with the horse are shown by group.
    boughtBy: trade.buyerInsider ? insiderName(trade.buyerInsider) : "a member",
    soldBy: trade.sellerInsider ? insiderName(trade.sellerInsider) : "a member",
    reopeningAuction: trade.auction,
  };
}

function marketView(origin: string, offering: { name: string; slug: string }, market: MarketDto) {
  const { viewer } = market;
  return {
    horse: offering.name,
    slug: offering.slug,
    page: `${origin}/horses/${offering.slug}`,
    practice: PRACTICE,
    state: market.state === "off" ? "not trading here" : market.state,
    whyNotTrading: market.offReason,
    pause: market.pause ? { kind: PAUSE_KINDS[market.pause.kind], since: market.pause.since, note: market.pause.note } : null,
    whoMayBuy: market.buyers === "accredited" ? "accredited investors only" : market.buyers === "anyone" ? "any verified member" : null,
    rule: market.rule,
    bookValuePerShare: market.bookValuePerShareCents === null ? null : dollars(market.bookValuePerShareCents),
    buyOrders: market.bids.slice(0, 5).map((level) => ({ price: dollars(level.priceCents), shares: level.units, orders: level.orders })),
    sellOrders: market.asks.slice(0, 5).map((level) => ({ price: dollars(level.priceCents), shares: level.units, orders: level.orders })),
    latestTrades: market.trades.slice(0, 10).map(tradeView),
    insidersCannotTrade: market.insiderWindowClosed
      ? `until the result of its race at ${market.insiderWindowClosed.track} on ${market.insiderWindowClosed.raceDate} is posted`
      : null,
    you: {
      sharesOwned: viewer.unitsOwned,
      sharesInYourSellOrders: viewer.unitsOffered,
      sharesInYourBuyOrders: viewer.unitsBid,
      mostMoreYouMayBuy: viewer.roomToBuy,
      cannotBuyBecause: viewer.buyBlocked,
      cannotSellBecause: viewer.sellBlocked,
      worksWithTheHorseAs: viewer.insider ? insiderName(viewer.insider) : null,
      waitingOrders: viewer.orders.filter((order) => order.status === "open").map(orderView),
    },
  };
}

function marketText(view: ReturnType<typeof marketView>, market: MarketDto): string {
  if (market.state === "off") return `${view.horse}'s shares do not trade here. ${view.whyNotTrading ?? ""}`.trim();
  const levels = (list: { price: string; shares: number }[]) =>
    list.length ? list.map((level) => `${level.price} for ${plural(level.shares, "share")}`).join("; ") : "none";
  const last = market.trades[0];
  const you = view.you;
  return [
    `${view.horse}'s shares (practice market): ${market.state === "paused" ? `paused. ${view.pause?.note ?? ""}` : "open."}`.trim(),
    view.bookValuePerShare ? `Book value of a share: ${view.bookValuePerShare} (an estimate).` : null,
    last ? `Last trade: ${plural(last.units, "share")} at ${dollars(last.priceCents)}, ${last.tradedAt}.` : "No trades yet.",
    `Buyers offer: ${levels(view.buyOrders)}.`,
    `Sellers ask: ${levels(view.sellOrders)}.`,
    `You own ${plural(you.sharesOwned, "share")}${you.sharesInYourSellOrders ? `, ${you.sharesInYourSellOrders} of them offered in sell orders` : ""}.` +
      (you.mostMoreYouMayBuy === null ? "" : ` You may buy up to ${plural(you.mostMoreYouMayBuy, "more share")}.`),
    you.cannotBuyBecause ? `You cannot buy now: ${you.cannotBuyBecause}` : null,
    you.cannotSellBecause && you.sharesOwned > 0 ? `You cannot sell now: ${you.cannotSellBecause}` : null,
    view.insidersCannotTrade ? `People who work with the horse cannot trade ${view.insidersCannotTrade}.` : null,
    ...market.viewer.orders.filter((order) => order.status === "open").map((order) => `Waiting: ${orderLine(order)}`),
    view.rule,
  ]
    .filter(Boolean)
    .join("\n");
}

// --- the tools -----------------------------------------------------------------------

/** Run a tool; turn SodaPop's refusals into answers the assistant can relay, and hide anything else. */
async function attempt(work: () => Promise<ReturnType<typeof answer> | ReturnType<typeof refusal>>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof HttpError && error.status < 500) {
      const fields = error.fields ? Object.values(error.fields) : [];
      return refusal(fields.length > 0 ? fields.join(". ") + "." : error.message);
    }
    console.error("[mcp/member] a tool failed", error);
    return refusal("Something went wrong on SodaPop's side. Please try again shortly.");
  }
}

export function buildMemberMcpServer(ctx: AppContext, origin: string, caller: ProgramCaller): McpServer {
  const { user } = caller;
  const server = new McpServer(
    { name: "sodapop-member", title: "SodaPop (your account)", version: "1.0.0" },
    { instructions: instructions(caller) },
  );

  /** A horse this member may know about: the public list, plus any they were invited to or manage. */
  const visible = async (slug: string): Promise<OfferingAccess | null> => {
    const wanted = slug.trim().toLowerCase();
    if (!SLUG.test(wanted)) return null;
    try {
      return await resolveOffering(ctx.db, { slug: wanted }, user, null);
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return null;
      throw error;
    }
  };
  const detailFor = async (access: OfferingAccess): Promise<OfferingDetailDto> =>
    buildOfferingDetail(ctx.db, access.row, user, { invited: access.invited, practiceMarket: await practiceMarketOn(ctx.db, ctx.config) });

  registerHorseTools(server, ctx, origin, {
    horse: async (slug) => {
      const access = await visible(slug);
      return access ? detailFor(access) : null;
    },
    notFound: NOT_VISIBLE,
  });

  server.registerTool(
    "my_shares",
    {
      title: "My shares",
      description:
        "The member's shares in each horse: how many, what they paid, payouts and calls for money, their part of the horse's account, the book value of a share and the last practice trade. Also their reservations still being paid for, their practice orders still waiting, and their shares in stables.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () =>
      attempt(async () => {
        const portfolio = await buildPortfolio(ctx.db, user);
        const holdings = portfolio.holdings.map((holding) => {
          const { offering } = holding;
          return {
            horse: offering.horse.name,
            slug: offering.horse.slug,
            stable: offering.stable.name,
            listing: OFFERING_STATUSES[offering.status],
            shares: holding.units,
            sharesInHorse: offering.unitsTotal,
            partOfTheHorse: `${holding.percent}%`,
            paidForShares: dollars(holding.paidInCents),
            paidInCallsForMoney: dollars(holding.contributedCents),
            payoutsReceived: dollars(holding.distributionsPaidCents),
            payoutsOnTheWay: dollars(holding.distributionsPendingCents),
            callsForMoneyDue: dollars(holding.callsDueCents),
            yourPartOfTheHorsesAccount: dollars(holding.shareOfBalanceCents),
            bookValuePerShare: holding.bookValuePerShareCents === null ? null : dollars(holding.bookValuePerShareCents),
            bookValueOfYourShares: holding.bookValuePerShareCents === null ? null : dollars(holding.bookValuePerShareCents * holding.units),
            lastPracticeTrade: holding.lastTradePriceCents === null ? null : dollars(holding.lastTradePriceCents),
            statement: `${origin}/portfolio/${offering.id}`,
          };
        });
        const reservations = portfolio.reservations
          .filter((reservation) => reservation.status === "reserved")
          .map((reservation) => ({
            horse: reservation.horseName,
            slug: reservation.horseSlug,
            shares: reservation.units,
            amount: dollars(reservation.totalCents),
            status: SUBSCRIPTION_STATUSES[reservation.status],
            reservedAt: reservation.createdAt,
          }));
        const stableShares = portfolio.stableShares.map((stake) => ({
          stable: stake.stable.name,
          sharesHeld: stake.unitsHeld,
          sharesInStable: stake.unitsTotal,
          pricePerShare: dollars(stake.unitPriceCents),
        }));
        const data = {
          holdings,
          reservations,
          waitingOrders: portfolio.orders.map(orderView),
          stableShares,
          totals: {
            paidForShares: dollars(portfolio.totals.paidInCents),
            paidInCallsForMoney: dollars(portfolio.totals.contributedCents),
            payoutsReceived: dollars(portfolio.totals.distributionsPaidCents),
            callsForMoneyDue: dollars(portfolio.totals.callsDueCents),
          },
        };
        const lines = [
          ...holdings.map(
            (holding) =>
              `${holding.horse} (${holding.slug}): ${plural(holding.shares, "share")} of ${holding.sharesInHorse}, ${holding.partOfTheHorse} of the horse. Paid ${holding.paidForShares}; payouts ${holding.payoutsReceived}; calls due ${holding.callsForMoneyDue}.` +
              (holding.bookValuePerShare ? ` Book value ${holding.bookValuePerShare} a share.` : "") +
              (holding.lastPracticeTrade ? ` Last practice trade ${holding.lastPracticeTrade}.` : ""),
          ),
          ...reservations.map(
            (reservation) =>
              `Reserved, awaiting payment: ${plural(reservation.shares, "share")} in ${reservation.horse}, ${reservation.amount}.`,
          ),
          ...portfolio.orders.map((order) => `Waiting: ${orderLine(order)}`),
          ...stableShares.map((stake) => `${stake.stable}: ${plural(stake.sharesHeld, "share")} of ${stake.sharesInStable} in the stable.`),
        ];
        return answer(data, lines.length ? lines.join("\n") : "You hold no shares and have no reservations or orders waiting.");
      }),
  );

  server.registerTool(
    "my_orders",
    {
      title: "My orders",
      description:
        "The member's practice orders, newest first: those still waiting, or with which set to all, finished ones as well. Each has an id for cancel_order.",
      inputSchema: {
        which: z.enum(["open", "all"]).optional().describe("open (the default): orders still waiting. all: finished ones too."),
        horse: z.string().min(1).max(120).optional().describe("Only this horse, by its slug."),
      },
      annotations: READ_ONLY,
    },
    async ({ which, horse }) =>
      attempt(async () => {
        let offeringId: string | undefined;
        if (horse) {
          const access = await visible(horse);
          if (!access) return refusal(NOT_VISIBLE);
          offeringId = access.row.id;
        }
        const orders = await listMyOrders(ctx.db, user.id, which ?? "open", offeringId);
        const text = orders.length
          ? orders.map(orderLine).join("\n")
          : which === "all"
            ? "You have placed no orders."
            : "You have no orders waiting.";
        return answer({ orders: orders.map(orderView) }, text);
      }),
  );

  server.registerTool(
    "get_market",
    {
      title: "Get a horse's market",
      description:
        "The practice market in one horse's shares: whether it is open or paused and why, the best prices buyers offer and sellers ask, the latest trades, the book value of a share, and what the member owns, may buy or sell, and has waiting.",
      inputSchema: { slug: z.string().min(1).max(120).describe("The horse's slug, as list_horses or my_shares gives it.") },
      annotations: READ_ONLY,
    },
    async ({ slug }) =>
      attempt(async () => {
        const access = await visible(slug);
        if (!access) return refusal(NOT_VISIBLE);
        // As the horse's page does: a vote that just closed, or a pause that just ended, counts first.
        await settleDueRaceVotes(ctx);
        await reopenDueMarkets(ctx);
        const market = await buildMarket(ctx, access.row, user);
        const view = marketView(origin, { name: access.row.horse.name, slug: access.row.horse.slug }, market);
        return answer(view, marketText(view, market));
      }),
  );

  server.registerTool(
    "value_history",
    {
      title: "Value of a share over time",
      description:
        "How the estimated value of one share in a horse has moved since its offering closed, worked out from its books: each change with its date, the events behind them (races, payouts, calls for money, a sale), and the practice market's prices day by day where it runs.",
      inputSchema: { slug: z.string().min(1).max(120).describe("The horse's slug, as list_horses or my_shares gives it.") },
      annotations: READ_ONLY,
    },
    async ({ slug }) =>
      attempt(async () => {
        const access = await visible(slug);
        if (!access) return refusal(NOT_VISIBLE);
        const detail = await detailFor(access);
        const value = detail.value;
        if (!value || value.points.length === 0) {
          return refusal(
            detail.status === "live"
              ? `${detail.horse.name}'s offering is still open. The value of a share is worked out from the day it closes.`
              : `SodaPop shows the value of a share in ${detail.horse.name} only to its owners while its shares do not trade here.`,
          );
        }
        const market = await buildMarket(ctx, access.row, user);
        const last = value.points.at(-1)!;
        const data = {
          horse: detail.horse.name,
          slug: detail.horse.slug,
          note: "An estimate from the books: the horse at its last price tag plus its account, divided by the shares. Each value holds from its date until the next. It is not a price anyone has paid.",
          aShareCost: dollars(value.offeringPriceCents),
          sharesInHorse: value.unitsTotal,
          through: value.through,
          estimateNow: dollars(last.perShareCents),
          values: value.points.map((point) => ({
            from: point.date,
            perShare: dollars(point.perShareCents),
            horseCountedAt: dollars(point.horseCents),
            horsesAccount: dollars(point.cashCents),
          })),
          events: value.events.map((event) => ({
            date: event.date,
            what: event.text,
            perShare: event.perShareCents === null ? null : dollars(event.perShareCents),
          })),
          practiceTradesByDay: market.days.slice(-120).map((day) => ({
            date: day.date,
            last: dollars(day.lastPriceCents),
            low: dollars(day.lowPriceCents),
            high: dollars(day.highPriceCents),
            shares: day.units,
          })),
        };
        const text = [
          `${data.horse}: a share cost ${data.aShareCost}; its estimated value on the books is ${data.estimateNow} as of ${data.through}.`,
          ...data.events.map((event) => `${event.date}: ${event.what}`),
          data.practiceTradesByDay.length
            ? `Practice trades on ${plural(data.practiceTradesByDay.length, "day")}; the last closed at ${data.practiceTradesByDay.at(-1)!.last}.`
            : null,
          data.note,
        ]
          .filter(Boolean)
          .join("\n");
        return answer(data, text);
      }),
  );

  if (!caller.scopes.includes("trade")) return server;

  const workRoles = Object.keys(INSIDER_ROLES) as [InsiderRole, ...InsiderRole[]];
  server.registerTool(
    "place_order",
    {
      title: "Place an order",
      description:
        "Place a practice order to buy or sell shares in a horse. A limit order (the default) names a price limit: it trades at once with any order it meets, at that order's price, and otherwise waits in the book until it trades or is cancelled. A market order takes the best prices on offer at once, going no more than 5% past the best one, and whatever it cannot trade is cancelled; it is refused when the best price is more than 20% from the last price, and a limit order is the way to trade there. Only place an order the member asked for, after saying its terms back to them.",
      inputSchema: {
        slug: z.string().min(1).max(120).describe("The horse's slug."),
        side: z.enum(["buy", "sell"]),
        shares: z.number().int().min(1).max(1_000_000).describe("How many shares."),
        order_type: z.enum(["limit", "market"]).optional().describe("limit (the default) or market."),
        limit_price: z
          .number()
          .positive()
          .max(MAX_SHARE_PRICE_CENTS / 100)
          .optional()
          .describe(
            "Limit orders: US dollars a share, such as 92.50. For a buy, the most to pay; for a sell, the least to accept. Leave out for a market order.",
          ),
        works_with_horse: z
          .enum(["no", ...workRoles])
          .optional()
          .describe(
            "Buy orders: whether the member works with this horse, which SodaPop asks every buyer. no, or trainer (trains it or works for its trainer), stable_staff, vet, rider (rides it or books its rides), other. Ask the member; never guess.",
          ),
      },
      annotations: PLACES,
    },
    async ({ slug, side, shares, order_type, limit_price, works_with_horse }) =>
      attempt(async () => {
        const access = await visible(slug);
        if (!access) return refusal(NOT_VISIBLE);
        const name: string = access.row.horse.name;
        const type = order_type ?? "limit";
        let cents: number | undefined;
        if (type === "limit") {
          if (limit_price === undefined)
            return refusal("A limit order needs limit_price: the most to pay a share for a buy, the least to accept for a sell.");
          // Whole cents exactly: a price of so many cents is the very number those cents make when divided by 100,
          // so nothing a hair off a cent, such as 999,999.999999999, is taken for the cent beside it.
          cents = Math.round(limit_price * 100);
          if (cents / 100 !== limit_price) return refusal("Prices are in whole cents, such as 92.50.");
        } else if (limit_price !== undefined) {
          return refusal("A market order takes the best prices on offer, so it has no limit_price. Leave it out, or place a limit order.");
        }

        let insiderRole: InsiderRole | null | undefined;
        if (side === "buy") {
          const known = await insiderKindOf(ctx.db, access.row, user.id);
          if (known === "stable" || known === "sodapop_staff") insiderRole = null;
          else if (works_with_horse) insiderRole = works_with_horse === "no" ? null : works_with_horse;
          else if (known) insiderRole = known;
          else {
            return refusal(
              `Before buying, ask the member whether they work with ${name}: training it or working for its trainer, working for the stable, as its vet, riding it or booking its rides, or some other way. Then place the order again with works_with_horse.`,
            );
          }
        }
        const input = parse(orderInputSchema, {
          side,
          type,
          units: shares,
          ...(cents === undefined ? {} : { limitPriceCents: cents }),
          ...(side === "buy" ? { insiderRole } : {}),
        });
        // Until the sample history is in, its trades would meet members' orders.
        if (await demoMarketUnderWay(ctx.db)) return refusal(SAMPLE_TRADES_UNDER_WAY);
        await settleDueRaceVotes(ctx);
        const { order, unitsTraded } = await placeOrder(ctx, user, access.row.id, input, "mcp");
        const paused = order.status === "open" ? await currentPause(ctx.db, access.row.id) : null;
        const verb = side === "buy" ? "Bought" : "Sold";
        const outcome =
          unitsTraded > 0
            ? `${verb} ${plural(unitsTraded, "share")} in ${name}${order.averagePriceCents === null ? "" : ` at ${dollars(order.averagePriceCents)} on average`}.` +
              (order.status === "open"
                ? ` The other ${order.units - order.unitsFilled} wait in the book.`
                : order.status === "cancelled" && order.cancelReason
                  ? ` ${order.cancelReason}`
                  : "")
            : order.status === "cancelled"
              ? (order.cancelReason ?? "Nothing traded, and the order was cancelled.")
              : paused
                ? `Trading in ${name} is paused (${paused.note}). The order waits for the auction that reopens it.`
                : `Nothing matched yet. The order waits in the book.`;
        return answer({ order: orderView(order), sharesTradedNow: unitsTraded, practice: PRACTICE }, `${outcome}\n${orderLine(order)}`);
      }),
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel an order",
      description:
        "Cancel one of the member's waiting practice orders, by its id from my_orders, get_market or my_shares. Shares already traded stay traded.",
      inputSchema: { order_id: z.string().min(1).max(60).describe("The order's id.") },
      annotations: CANCELS,
    },
    async ({ order_id }) =>
      attempt(async () => {
        if (!isUuid(order_id)) return refusal("That is not an order id. my_orders lists the member's orders with their ids.");
        const order = await cancelOrder(ctx, user, order_id);
        const limit = order.side === "buy" ? `at up to ${dollars(order.limitPriceCents)}` : `at ${dollars(order.limitPriceCents)} or more`;
        const average = order.averagePriceCents === null ? "" : ` at ${dollars(order.averagePriceCents)} on average`;
        const traded =
          order.unitsFilled > 0
            ? `${plural(order.unitsFilled, "share")} had already traded${average}; those trades stand.`
            : "None of it had traded.";
        return answer(
          { order: orderView(order) },
          `Cancelled the order to ${order.side} ${plural(order.units, "share")} in ${order.horseName} ${limit}. ${traded}`,
        );
      }),
  );

  return server;
}

// --- signing in ----------------------------------------------------------------------

/** The key or token in a request's Authorization header, however "Bearer" and the spaces are written, or null. */
function bearerToken(req: Request): string | null {
  return /^Bearer\s+(\S+)\s*$/i.exec(req.get("authorization") ?? "")?.[1] ?? null;
}

/** Who a request that signed in acts for, kept on the response for the handlers after signing in. */
interface SignedIn {
  origin: string;
  caller: ProgramCaller;
}

function signedIn(res: Response): SignedIn {
  const found = res.locals.signedIn as SignedIn | undefined;
  if (!found) throw new Error("signedIn: the request has not signed in");
  return found;
}

/** The member a request acts for, or null after answering 401 with directions to sign in. */
async function signIn(ctx: AppContext, req: Request, res: Response, origin: string): Promise<ProgramCaller | null> {
  const metadata = `resource_metadata="${protectedResourceMetadataUrl(origin)}"`;
  const token = bearerToken(req);
  if (!token) {
    res
      .status(401)
      .set("WWW-Authenticate", `Bearer ${metadata}, scope="read trade"`)
      .json({ error: "unauthorized", error_description: "Sign in with a key from your SodaPop account page, or connect through OAuth." });
    return null;
  }
  const caller = await programFromToken(ctx.db, token);
  if (!caller) {
    res
      .status(401)
      .set(
        "WWW-Authenticate",
        `Bearer error="invalid_token", error_description="The key or token is not valid, has expired or was revoked.", ${metadata}`,
      )
      .json({ error: "invalid_token", error_description: "The key or token is not valid, has expired or was revoked." });
    return null;
  }
  return caller;
}

export function memberMcpRoutes(ctx: AppContext): Router {
  const router = express.Router();
  // Each key and each connected app has an allowance of its own, however a request writes the key and
  // wherever it comes from, since assistants reach SodaPop from shared addresses. Signing in comes first, so a
  // request that does not sign in is turned away with directions to sign in and never counted: nobody else's
  // requests can keep an assistant from being told to sign in again, and a key or token that no longer works
  // takes nothing from the one that replaced it. In return every request with a key or token costs a lookup,
  // and one that signs in a note of its use at most once a minute, even when it is over its allowance.
  const allowance = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 600,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => ctx.config.env === "test",
    keyGenerator: (_req, res) => {
      const { via } = signedIn(res).caller;
      return `${via.kind}:${via.id}`;
    },
    message: { jsonrpc: "2.0", error: { code: -32000, message: "Too many requests. Please slow down and try again shortly." }, id: null },
  });

  router.post(
    "/",
    async (req, res, next) => {
      try {
        const origin = siteOrigin(ctx, req);
        const caller = await signIn(ctx, req, res, origin);
        if (!caller) return;
        const found: SignedIn = { origin, caller };
        res.locals.signedIn = found;
        next();
      } catch (error) {
        next(error);
      }
    },
    allowance,
    express.json({ limit: "64kb" }),
    async (req, res, next) => {
      try {
        const { origin, caller } = signedIn(res);
        res.set("Cache-Control", "no-store");
        const server = buildMemberMcpServer(ctx, origin, caller);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        res.on("close", () => {
          void transport.close();
          void server.close();
        });
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
      } catch (error) {
        next(error);
      }
    },
  );

  // Stateless: there is no stream to open and no session to end.
  router.all("/", (_req, res) => {
    res
      .status(405)
      .set("Allow", "POST")
      .json({ jsonrpc: "2.0", error: { code: -32000, message: "Use POST." }, id: null });
  });

  return router;
}
