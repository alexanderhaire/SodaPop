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

/** Where an order came from: the website, an AI assistant through the MCP server, or a program. */
export const ORDER_SOURCES = {
  web: "Website",
  mcp: "AI assistant",
  api: "Program",
} as const;
export type OrderSource = keyof typeof ORDER_SOURCES;

export const PAUSE_KINDS = {
  race_day: "Race day",
  news: "News coming",
  sodapop: "Paused by SodaPop",
} as const;
export type PauseKind = keyof typeof PAUSE_KINDS;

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
 * The one price at which a paused market reopens: the price at which the most
 * shares change hands; on a tie, the one that leaves the fewest unmatched; then
 * the one nearest the reference (the last trade, or the value on the books);
 * then the lower. Null when no buyer will pay what any seller asks.
 */
export function auctionPrice(
  bids: readonly AuctionOrder[],
  asks: readonly AuctionOrder[],
  referenceCents: number | null,
): AuctionPrice | null {
  const candidates = new Set([...bids, ...asks].map((order) => order.limitPriceCents));
  if (referenceCents !== null && referenceCents > 0) candidates.add(referenceCents);
  let best: { price: number; volume: number; imbalance: number; distance: number } | null = null;
  for (const price of [...candidates].sort((a, b) => a - b)) {
    const demand = bids.reduce((sum, bid) => (bid.limitPriceCents >= price ? sum + bid.units : sum), 0);
    const supply = asks.reduce((sum, ask) => (ask.limitPriceCents <= price ? sum + ask.units : sum), 0);
    const volume = Math.min(demand, supply);
    if (volume === 0) continue;
    const imbalance = Math.abs(demand - supply);
    const distance = referenceCents === null ? 0 : Math.abs(price - referenceCents);
    if (
      !best ||
      volume > best.volume ||
      (volume === best.volume && imbalance < best.imbalance) ||
      (volume === best.volume && imbalance === best.imbalance && distance < best.distance)
    ) {
      best = { price, volume, imbalance, distance };
    }
  }
  return best ? { priceCents: best.price, units: best.volume } : null;
}
