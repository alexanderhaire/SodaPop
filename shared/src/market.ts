/**
 * The practice market's rules that are plain arithmetic or plain law: who
 * may buy a horse's shares after its offering, and the one price at which a
 * paused market reopens.
 *
 * Shares in a horse are securities. A real market in them needs a registered
 * broker-dealer's trading system (docs/company-plan.md, section 12). Until one
 * is connected, SodaPop runs a practice market on sample data only, built to
 * the same rules, so the rules can be tried before real money depends on them.
 */

import type { SecuritiesPath } from "./domain.ts";

export const ORDER_SIDES = {
  buy: "Buy",
  sell: "Sell",
} as const;
export type OrderSide = keyof typeof ORDER_SIDES;

export const ORDER_STATUSES = {
  open: "Waiting",
  filled: "Done",
  cancelled: "Cancelled",
} as const;
export type OrderStatus = keyof typeof ORDER_STATUSES;

/**
 * Where an order came from: the website, the MCP server, or the trading API
 * for a member's own program (/trade/v1). An order placed through the trading
 * API is marked as a program's. Everything that comes through the MCP server
 * is marked as an assistant's: a program can connect to that server too, and
 * there it cannot be told apart from an assistant.
 */
export const ORDER_SOURCES = {
  web: "Website",
  mcp: "AI assistant",
  api: "Program",
} as const;
export type OrderSource = keyof typeof ORDER_SOURCES;

/**
 * A horse's market named like a trading pair: the horse's slug without its
 * hyphens, in capitals, cut to 14 characters, and priced in US dollars. Soda
 * Pop's is SODAPOP-USD. It is a name for people to read, and two horses with
 * long names could share one, so a program finds a market by the horse's slug.
 */
export function marketSymbol(slug: string): string {
  return `${slug.replace(/-/g, "").toUpperCase().slice(0, 14)}-USD`;
}

export const PAUSE_KINDS = {
  race_day: "Race day",
  news: "News coming",
  sodapop: "Paused by SodaPop",
} as const;
export type PauseKind = keyof typeof PAUSE_KINDS;

/**
 * A limit order names the worst price its member will take and waits in the
 * book for a match. A market order takes the best prices on offer at once,
 * never further than MARKET_ORDER_BAND_BPS from the best one, and whatever
 * does not trade at once is cancelled, never left waiting.
 */
export const ORDER_TYPES = {
  limit: "Limit",
  market: "Market",
} as const;
export type OrderType = keyof typeof ORDER_TYPES;

/** How far past the best price on offer a market order may go: 5%. */
export const MARKET_ORDER_BAND_BPS = 500;

/**
 * The worst price a market order may trade at, from the best price on the
 * other side when it arrives. Where the band falls between two cents it stops
 * at the one nearer the best price, so the order never goes further than the
 * band says.
 */
export function marketOrderLimit(side: OrderSide, bestCents: number): number {
  return side === "buy"
    ? Math.floor((bestCents * (10_000 + MARKET_ORDER_BAND_BPS)) / 10_000)
    : Math.max(Math.ceil((bestCents * (10_000 - MARKET_ORDER_BAND_BPS)) / 10_000), 1);
}

/** How far from the last price the best price on offer may be for a market order to take it: 20%. */
export const MARKET_ORDER_REFERENCE_BAND_BPS = 2_000;

/**
 * Whether the best price on offer is too far from the reference (the last
 * trade, or the value on the books when nothing has traded yet) for a market
 * order to take it: more than MARKET_ORDER_REFERENCE_BAND_BPS above it for a
 * buy, or below it for a sell. The band past the best price cannot protect an
 * order when the best price is itself a long way off, as the only order in a
 * thin book can be. Whole numbers only.
 */
export function marketOrderTooFar(side: OrderSide, bestCents: number, referenceCents: number): boolean {
  return side === "buy"
    ? bestCents * 10_000 > referenceCents * (10_000 + MARKET_ORDER_REFERENCE_BAND_BPS)
    : bestCents * 10_000 < referenceCents * (10_000 - MARKET_ORDER_REFERENCE_BAND_BPS);
}

export interface BookLevel {
  priceCents: number;
  units: number;
}

export interface Sweep {
  /** Shares that would trade. */
  units: number;
  /** What they would come to. */
  valueCents: number;
  /** Their average price a share; null when none would trade. */
  averagePriceCents: number | null;
  /** The last price reached; null when none would trade. */
  worstPriceCents: number | null;
}

/**
 * What an order for `units` would trade at once against the other side of the
 * book (best price first), going no further than `limitCents`. An estimate for
 * the order form: the book can change before the order arrives.
 */
export function sweepBook(side: OrderSide, levels: readonly BookLevel[], units: number, limitCents: number): Sweep {
  let left = Math.max(Math.floor(units), 0);
  let traded = 0;
  let valueCents = 0;
  let worstPriceCents: number | null = null;
  for (const level of levels) {
    if (left === 0) break;
    if (side === "buy" ? level.priceCents > limitCents : level.priceCents < limitCents) break;
    const take = Math.min(left, level.units);
    if (take <= 0) continue;
    traded += take;
    valueCents += take * level.priceCents;
    worstPriceCents = level.priceCents;
    left -= take;
  }
  return { units: traded, valueCents, averagePriceCents: traded > 0 ? Math.round(valueCents / traded) : null, worstPriceCents };
}

/** The spans a candle on the price chart can cover. */
export const CANDLE_INTERVALS = {
  "15m": "15 minutes",
  "1h": "1 hour",
  "4h": "4 hours",
  "6h": "6 hours",
  "1d": "1 day",
  "1w": "1 week",
} as const;
export type CandleInterval = keyof typeof CANDLE_INTERVALS;

/** Open orders one member may have in one horse at a time. */
export const MAX_OPEN_ORDERS_PER_HORSE = 20;

export type MarketBuyers = "anyone" | "accredited";

export interface ResaleRule {
  /** False while the shares cannot change hands at all. */
  tradable: boolean;
  /** Who may buy while they can. */
  buyers: MarketBuyers;
  /** The day the rule changes, when a lock runs out. */
  changesOn: string | null;
  /** The rule in plain words, for the page. */
  explanation: string;
}

/** The same calendar date a year on (29 February becomes 1 March). */
export function aYearAfter(date: string): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year + 1, month - 1, day)).toISOString().slice(0, 10);
}

const longDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/**
 * Who may buy shares from another member, by the route the offering took.
 *
 *   Regulation A, registered   anyone, at once
 *   Regulation Crowdfunding     in the first year only accredited investors
 *                               (Rule 501 of Regulation Crowdfunding), then anyone
 *   Regulation D                nobody in the first year (restricted shares),
 *                               then accredited investors
 *   anything else               nobody until counsel says how
 */
export function resaleRule(path: SecuritiesPath, closedOn: string, today: string): ResaleRule {
  const yearOn = aYearAfter(closedOn);
  const inFirstYear = today < yearOn;
  switch (path) {
    case "reg_a":
    case "registered":
      return {
        tradable: true,
        buyers: "anyone",
        changesOn: null,
        explanation:
          path === "reg_a"
            ? "Shares sold under Regulation A can be resold at once, to anyone who passes the same checks as a buyer in the offering."
            : "Shares from a registered offering can be resold at once, to anyone who passes the same checks as a buyer in the offering.",
      };
    case "reg_cf":
      return inFirstYear
        ? {
            tradable: true,
            buyers: "accredited",
            changesOn: yearOn,
            explanation: `Shares sold under Regulation Crowdfunding can be resold in their first year only to accredited investors. From ${longDate(yearOn)} anyone who passes the usual checks can buy.`,
          }
        : {
            tradable: true,
            buyers: "anyone",
            changesOn: null,
            explanation:
              "These shares were sold under Regulation Crowdfunding more than a year ago, so anyone who passes the same checks as a buyer in the offering can buy them.",
          };
    case "reg_d_506b":
    case "reg_d_506c":
      return inFirstYear
        ? {
            tradable: false,
            buyers: "accredited",
            changesOn: yearOn,
            explanation: `Shares sold under Regulation D cannot be resold in their first year. From ${longDate(yearOn)} they can be sold to accredited investors.`,
          }
        : {
            tradable: true,
            buyers: "accredited",
            changesOn: null,
            explanation: "Shares sold under Regulation D can be resold after their first year, to accredited investors only.",
          };
    default:
      return {
        tradable: false,
        buyers: "accredited",
        changesOn: null,
        explanation: "Counsel has not yet set out how these shares may be resold, so they do not trade here.",
      };
  }
}

export interface AuctionOrder {
  limitPriceCents: number;
  units: number;
}

export interface AuctionPrice {
  priceCents: number;
  /** Shares that change hands at that price. */
  units: number;
}

/**
 * The one price at which a paused market reopens. Every whole cent is a
 * possible price, and the rule picks among them in this order:
 *
 *   1. the price at which the most shares change hands;
 *   2. of those, the one that leaves the fewest shares unmatched;
 *   3. of those, when buyers are the ones left over, the highest, and when
 *      sellers are, the lowest: the side still waiting pulls the price
 *      its way, as it would in open trading;
 *   4. where nothing is left over on either side, or buyers are left at one
 *      cent and sellers at the next, the price nearest the reference (the
 *      last trade, or the value on the books), and the lower one without a
 *      reference.
 *
 * Step 3 is what keeps the result fair to those who miss out: nobody who bid
 * more than the price is left without shares, and nobody who asked less is
 * left holding them. It also leaves the reference little to decide, so one
 * small trade before a pause cannot choose where the market reopens.
 *
 * Null when no buyer will pay what any seller asks. Orders for no shares are
 * ignored. The work is one pass over the orders once sorted, whatever the
 * span of prices.
 */
export function auctionPrice(
  bids: readonly AuctionOrder[],
  asks: readonly AuctionOrder[],
  referenceCents: number | null,
): AuctionPrice | null {
  const byPrice = (a: AuctionOrder, b: AuctionOrder) => a.limitPriceCents - b.limitPriceCents;
  const buying = bids.filter((bid) => bid.units > 0).sort(byPrice);
  const selling = asks.filter((ask) => ask.units > 0).sort(byPrice);
  // Shares wanted fall as the price rises and shares offered rise, and neither changes except at an ask's price
  // (more offered) or a cent above a bid's (fewer wanted). Each such price starts a stretch over which both hold.
  const starts = [...new Set([...selling.map((ask) => ask.limitPriceCents), ...buying.map((bid) => bid.limitPriceCents + 1)])].sort(
    (a, b) => a - b,
  );
  let demand = buying.reduce((sum, bid) => sum + bid.units, 0);
  let supply = 0;
  let nextBid = 0;
  let nextAsk = 0;
  // The prices that pass steps 1 and 2 lie side by side: buyers are left over at the lower ones (if at any) and
  // sellers at the higher ones. `from` and `to` are the ends of the run.
  let best: {
    volume: number;
    imbalance: number;
    from: number;
    to: number;
    lastWithBuyersLeft: number | null;
    firstWithSellersLeft: number | null;
  } | null = null;
  for (const [index, from] of starts.entries()) {
    while (nextBid < buying.length && buying[nextBid]!.limitPriceCents < from) demand -= buying[nextBid++]!.units;
    while (nextAsk < selling.length && selling[nextAsk]!.limitPriceCents <= from) supply += selling[nextAsk++]!.units;
    const volume = Math.min(demand, supply);
    if (volume === 0) continue;
    // Nobody bids as high as the last stretch, so a stretch that trades always has one after it.
    const to = starts[index + 1]! - 1;
    const imbalance = Math.abs(demand - supply);
    if (!best || volume > best.volume || (volume === best.volume && imbalance < best.imbalance)) {
      best = { volume, imbalance, from, to, lastWithBuyersLeft: null, firstWithSellersLeft: null };
    } else if (volume !== best.volume || imbalance !== best.imbalance) {
      continue;
    }
    best.to = to;
    if (demand > supply) best.lastWithBuyersLeft = to;
    if (demand < supply) best.firstWithSellersLeft ??= from;
  }
  if (!best) return null;
  const lowest = best.lastWithBuyersLeft ?? best.from;
  const highest = best.firstWithSellersLeft ?? best.to;
  const priceCents = referenceCents === null ? lowest : Math.min(Math.max(referenceCents, lowest), highest);
  return { priceCents, units: best.volume };
}
