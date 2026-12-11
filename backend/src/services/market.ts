/**
 * The practice market: members buy and sell shares in a racing horse with
 * each other, matched by price and then by time. A limit order waits in the
 * book for its price; a market order trades at once within a band of the
 * best price on offer, and what it cannot trade is cancelled. It is refused
 * when the best price is itself a long way from the last one.
 *
 * It runs only while the site holds sample data. Shares in a horse are
 * securities, and a real market in them belongs to a registered
 * broker-dealer's trading system (docs/company-plan.md, section 12). The rules
 * here are the ones that plan sets for that market, so they can be tried
 * first:
 *
 *   - a buyer passes the same checks as at a reservation (identity, accredited
 *     status where the offering or the resale rule needs it, the per-member
 *     limit and licences, shares owned through the stable), and a seller sells
 *     only shares they own and have not already offered;
 *   - trading pauses on the day of a race the owners chose until its result is
 *     posted, when the stable says news is coming until it posts the news, and
 *     when SodaPop pauses it; orders placed meanwhile wait, and the market
 *     reopens with an auction at one price;
 *   - people who work with the horse (the stable, its trainer's side, staff,
 *     vet, riders, SodaPop staff) cannot trade while a race the owners chose is
 *     pending or the market is paused, take no part in the auction that
 *     reopens it, and their trades are published by group, never by name;
 *   - a payout declared, or a call for more money sent out, cancels the
 *     waiting orders it leaves priced for the day before: the bids after a
 *     payout, the offers after a call (books.ts).
 *
 * A trade moves shares between members in the cap table. No money moves.
 */

import {
  auctionPrice,
  formatUsd,
  MARKET_ORDER_BAND_BPS,
  MARKET_ORDER_REFERENCE_BAND_BPS,
  marketOrderLimit,
  marketOrderTooFar,
  MAX_OPEN_ORDERS_PER_HORSE,
  resaleRule,
  addCalendarDays,
  startOfDayIn,
  type CandleInterval,
  type InsiderKind,
  type MarketCandleDto,
  type MarketDto,
  type MarketStatsDto,
  type MarketSummaryDto,
  type MarketDayDto,
  type MarketLevelDto,
  type MarketOrderDto,
  type MarketPauseDto,
  type MarketTradeDto,
  type OrderInput,
  type OrderSide,
  type OrderSource,
  type PauseKind,
  type ResaleRule,
} from "@sodapop/shared";
import type { AuthUser } from "../auth.ts";
import type { Config } from "../config.ts";
import type { AppContext } from "../context.ts";
import { one, type Queryable, type Row } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { calendarDate, calendarTimeZone, iso, isoRequired, today } from "../lib/dates.ts";
import { conflict, forbidden, HttpError, notFound } from "../lib/errors.ts";
import { newId } from "../lib/security.ts";
import { getState } from "../platform.ts";
import { declareInsider } from "./board.ts";
import { OFFERING_SELECT } from "../offerings/read.ts";
import { lockOffering } from "./common.ts";
import { memberLimit } from "./licences.ts";
import { checkHorseLimitThroughStable } from "./stableShares.ts";
import { assertEligible } from "./subscriptions.ts";
import { bookValuePerShare } from "./value.ts";

/** The practice market runs only on sample data, and can be turned off there too. */
export async function practiceMarketOn(db: Queryable, config: Pick<Config, "practiceMarket">): Promise<boolean> {
  if (!config.practiceMarket) return false;
  return (await getState<boolean>(db, "demo_data")) === true;
}

/** The managing stable's account, from either kind of offering row. */
const ownerOf = (row: Row): string | null => row.owner_user_id ?? row.stable?.owner_user_id ?? null;

interface Availability {
  on: boolean;
  offReason: string | null;
  rule: ResaleRule | null;
}

/** Why no horse's shares trade on a site without sample data. */
export const NO_TRADING_SYSTEM =
  "Shares in a horse can only be traded on a registered trading system, and none is connected to SodaPop yet.";

/** Whether a horse's shares trade here at all, before any pause. */
export function marketAvailability(row: Row, practiceOn: boolean, todayIso: string): Availability {
  if (!practiceOn) return { on: false, offReason: NO_TRADING_SYSTEM, rule: null };
  if (row.status === "live") return { on: false, offReason: "Shares can be bought and sold once the offering closes.", rule: null };
  if (row.status !== "active" || !row.closed_at) {
    return { on: false, offReason: "This horse's shares no longer trade: its owners have been paid out.", rule: null };
  }
  if (row.audience === "invited") {
    return {
      on: false,
      offReason: "Shares in a horse offered by invitation change hands only by a transfer the stable approves, not on a market.",
      rule: null,
    };
  }
  const rule = resaleRule(row.securities_path, calendarDate(row.closed_at), todayIso);
  return rule.tradable ? { on: true, offReason: null, rule } : { on: false, offReason: rule.explanation, rule };
}

// --- pauses and the insiders' window ---------------------------------------------------

/** Race day and the day after: the longest a race holds trading up when no result is posted. */
const RACE_PAUSE_DAYS = 1;

interface ChosenRace {
  raceDate: string;
  track: string;
}

/**
 * The races the owners chose whose results are still to come, earliest first.
 * Owners can choose the race after next before the next one is run, so there
 * can be more than one.
 *
 * A race stops counting when its result is recorded in the books, when the
 * stable posts a race result as news on or after race day (which is also how
 * it says the horse did not run), or when the stable keeps the horse out of
 * it before race day (the stop on its vote). No other news ends it: word that
 * another vote has opened is not a result. A result is public at the track
 * within minutes, so if nothing has been posted by the end of the day after
 * the race, the race no longer holds trading up.
 */
async function pendingChosenRaces(db: Queryable, offeringId: string): Promise<ChosenRace[]> {
  const [races, result] = await Promise.all([
    db.query(
      `SELECT o.race_date, o.track
         FROM race_votes v
         JOIN race_vote_options o ON o.vote_id = v.id AND o.id = v.winner_option_id
        WHERE v.offering_id = $1 AND v.status = 'closed' AND v.stop_reason IS NULL AND o.race_date >= $2
          AND NOT EXISTS (SELECT 1 FROM races r WHERE r.offering_id = v.offering_id AND r.race_date = o.race_date AND r.voided_at IS NULL)
        ORDER BY o.race_date, v.closed_at`,
      [offeringId, addCalendarDays(today(), -RACE_PAUSE_DAYS)],
    ),
    one(db, `SELECT MAX(created_at) AS posted_at FROM updates WHERE offering_id = $1 AND visibility = 'public' AND kind = 'race_result'`, [
      offeringId,
    ]),
  ]);
  const postedAt = result?.posted_at ? new Date(result.posted_at).getTime() : null;
  return races
    .map((race) => ({ raceDate: String(race.race_date), track: String(race.track) }))
    .filter((race) => postedAt === null || postedAt < startOfDayIn(calendarTimeZone(), race.raceDate).getTime());
}

/** The first of them: the race people who work with the horse are waiting on. */
async function pendingChosenRace(db: Queryable, offeringId: string): Promise<ChosenRace | null> {
  return (await pendingChosenRaces(db, offeringId))[0] ?? null;
}

/** `chosen` is the answer of pendingChosenRaces, for a caller that has it already. */
export async function currentPause(db: Queryable, offeringId: string, chosen?: readonly ChosenRace[]): Promise<MarketPauseDto | null> {
  const paused = await db.query(
    `SELECT * FROM market_pauses WHERE offering_id = $1 AND ended_at IS NULL ORDER BY CASE kind WHEN 'sodapop' THEN 0 ELSE 1 END, started_at`,
    [offeringId],
  );
  const first = paused[0];
  if (first) return { kind: first.kind as PauseKind, since: isoRequired(first.started_at), note: first.note, id: first.id };
  const day = today();
  const race = (chosen ?? (await pendingChosenRaces(db, offeringId))).find((due) => due.raceDate <= day);
  if (race) {
    return {
      kind: "race_day",
      since: race.raceDate,
      note: `Race day at ${race.track}: trading reopens when the result is posted, or at the end of the next day at the latest.`,
      id: null,
    };
  }
  return null;
}

/**
 * Insider groups already looked up, by member. One sweep of the book asks
 * about the same member at every fill, and nothing a fill does changes the
 * answer, so each sweep keeps its own for as long as it runs and no longer.
 */
type InsiderKinds = Map<string, InsiderKind | null>;

async function insiderKindKnown(db: Queryable, row: Row, userId: string, known: InsiderKinds): Promise<InsiderKind | null> {
  const found = known.get(userId);
  if (found !== undefined) return found;
  const kind = await insiderKindOf(db, row, userId);
  known.set(userId, kind);
  return kind;
}

/** Which insider group a member belongs to for this horse, if any. */
export async function insiderKindOf(db: Queryable, row: Row, userId: string): Promise<InsiderKind | null> {
  if (ownerOf(row) === userId) return "stable";
  const found = await one(
    db,
    `SELECT u.role,
            (SELECT h.is_stable FROM holdings h WHERE h.offering_id = $1 AND h.user_id = u.id) AS is_stable,
            (SELECT d.role FROM insider_declarations d WHERE d.offering_id = $1 AND d.user_id = u.id) AS declared
       FROM users u WHERE u.id = $2`,
    [row.id, userId],
  );
  if (!found) return null;
  if (found.is_stable) return "stable";
  if (found.role === "admin") return "sodapop_staff";
  return (found.declared as InsiderKind | null) ?? null;
}

async function insiderBlock(
  db: Queryable,
  offeringId: string,
  pause: MarketPauseDto | null,
  /** The answer of pendingChosenRaces, for a caller that has it already. */
  chosen?: readonly ChosenRace[],
): Promise<string | null> {
  if (pause) {
    return "People who work with the horse cannot trade while trading is paused: news or a result is pending.";
  }
  const race = chosen ? (chosen[0] ?? null) : await pendingChosenRace(db, offeringId);
  return race
    ? `People who work with the horse cannot trade from the moment the owners chose its next race until the result is posted (${race.track}, ${race.raceDate}).`
    : null;
}

// --- checks on buyers and sellers --------------------------------------------------------

async function loadMember(db: Queryable, userId: string): Promise<Row> {
  const member = await one(db, `SELECT id, role, kyc_status, accreditation_status FROM users WHERE id = $1`, [userId]);
  if (!member) throw notFound("That member");
  return member;
}

/** Whether a member may buy this horse's shares at all, as things stand. Null when they may. */
async function buyerProblem(db: Queryable, config: Config, row: Row, rule: ResaleRule, userId: string): Promise<string | null> {
  const member = await loadMember(db, userId);
  if (config.requireKycToFund && member.kyc_status !== "verified") {
    return "Verify your identity in your account before buying shares.";
  }
  const accreditation = member.accreditation_status as string;
  if (rule.buyers === "accredited") {
    const needsVerified = row.securities_path === "reg_d_506c";
    if (accreditation === "not_provided" || (needsVerified && accreditation !== "verified")) return rule.explanation;
  }
  try {
    assertEligible(row, { accreditationStatus: accreditation });
  } catch (error) {
    return (error as Error).message;
  }
  return null;
}

async function unitsOf(db: Queryable, offeringId: string, userId: string) {
  const found = await one(
    db,
    `SELECT COALESCE((SELECT units FROM holdings WHERE offering_id = $1 AND user_id = $2), 0) AS owned,
            COALESCE((SELECT SUM(units - units_filled) FROM market_orders
                       WHERE offering_id = $1 AND user_id = $2 AND status = 'open' AND side = 'sell'), 0) AS offered,
            COALESCE((SELECT SUM(units - units_filled) FROM market_orders
                       WHERE offering_id = $1 AND user_id = $2 AND status = 'open' AND side = 'buy'), 0) AS bid,
            EXISTS (SELECT 1 FROM capital_call_lines l JOIN capital_calls c ON c.id = l.capital_call_id
                     WHERE c.offering_id = $1 AND l.user_id = $2 AND l.status = 'due' AND c.status = 'open') AS call_due`,
    [offeringId, userId],
  );
  return {
    owned: Number(found?.owned ?? 0),
    offered: Number(found?.offered ?? 0),
    bid: Number(found?.bid ?? 0),
    callDue: Boolean(found?.call_due),
  };
}

interface RestingCheck {
  /**
   * The auction that ends a pause. People who work with the horse take no
   * part in it: the price there is set on news they had first, and a waiting
   * order they could cancel or leave as the news suited them.
   */
  reopening?: boolean;
  /**
   * Shares the member's bids ahead of this one are set to buy in the same
   * auction. There every order is checked before any trades, so the shares a
   * member holds do not yet show what the earlier bids will add.
   */
  alreadyBuying?: number;
  known?: InsiderKinds;
}

/**
 * Whether a resting order may still trade when it is matched. Orders are
 * checked when placed; this catches what changed since: an identity check
 * withdrawn, an insider's window closing, a limit falling as a licence runs
 * out, a call for money falling due.
 */
async function restingOrderProblem(
  db: Queryable,
  config: Config,
  row: Row,
  rule: ResaleRule,
  order: Row,
  { reopening = false, alreadyBuying = 0, known = new Map() }: RestingCheck = {},
): Promise<string | null> {
  if (await insiderKindKnown(db, row, order.user_id, known)) {
    if (reopening) {
      return "Cancelled when trading reopened: people who work with the horse take no part in the auction that reopens it. You can place the order again now.";
    }
    const blocked = await insiderBlock(db, row.id, null);
    if (blocked) return blocked;
  }
  if (order.side === "buy") {
    const problem = await buyerProblem(db, config, row, rule, order.user_id);
    if (problem) return problem;
    const { maxUnits: cap } = await memberLimit(db, row, row.horse_breed, order.user_id);
    if (cap === null) return null;
    const held = (await unitsOf(db, row.id, order.user_id)).owned + alreadyBuying;
    const left = Number(order.units) - Number(order.units_filled);
    if (held + left > cap) {
      return `One member may hold up to ${cap} shares in this horse, and with the shares you hold${
        alreadyBuying > 0 ? " and your orders ahead of it" : ""
      } this order would now pass that. Place a smaller one.`;
    }
    try {
      await checkHorseLimitThroughStable(db, row, order.user_id, held, left, cap);
    } catch (error) {
      if (error instanceof HttpError) return error.message;
      throw error;
    }
    return null;
  }
  const units = await unitsOf(db, row.id, order.user_id);
  if (units.callDue) return "Your share of an open call for money on this horse is due. Pay it before selling.";
  if (units.owned < order.units - order.units_filled) return "You no longer own the shares this order offered.";
  return null;
}

// --- placing and matching ---------------------------------------------------------------------

/** Cancel a waiting order. `at` is the moment of the trade or order that caused it; the database's clock when left out. */
async function closeOrder(db: Queryable, orderId: string, reason: string, at: Date | null = null): Promise<void> {
  await db.query(
    `UPDATE market_orders SET status = 'cancelled', closed_at = COALESCE($3::timestamptz, now()), cancel_reason = $2
      WHERE id = $1 AND status = 'open'`,
    [orderId, reason, at],
  );
}

/** Mark both orders of a trade with the shares it moved. */
async function fillOrders(db: Queryable, buyOrderId: string, sellOrderId: string, units: number, at: Date): Promise<void> {
  await db.query(
    `UPDATE market_orders
        SET units_filled = units_filled + $3,
            status = CASE WHEN units_filled + $3 = units THEN 'filled' ELSE status END,
            closed_at = CASE WHEN units_filled + $3 = units THEN $4 ELSE closed_at END
      WHERE id IN ($1, $2)`,
    [buyOrderId, sellOrderId, units, at],
  );
}

async function executeTrade(
  db: Queryable,
  row: Row,
  buy: Row,
  sell: Row,
  units: number,
  priceCents: number,
  /** The side whose arriving order took a waiting one; null in an auction. */
  taker: OrderSide | null,
  at: Date,
  known: InsiderKinds,
): Promise<Row> {
  const auction = taker === null;
  const [buyerInsider, sellerInsider] = await Promise.all([
    insiderKindKnown(db, row, buy.user_id, known),
    insiderKindKnown(db, row, sell.user_id, known),
  ]);
  const moved = await db.query(
    `UPDATE holdings SET units = units - $3 WHERE offering_id = $1 AND user_id = $2 AND units >= $3 RETURNING units`,
    [row.id, sell.user_id, units],
  );
  if (moved.length !== 1) throw conflict("The seller no longer holds those shares.");
  await db.query(
    `INSERT INTO holdings (offering_id, user_id, units, is_stable, acquired_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (offering_id, user_id) DO UPDATE
        SET units = holdings.units + EXCLUDED.units,
            acquired_at = CASE WHEN holdings.units = 0 THEN EXCLUDED.acquired_at ELSE holdings.acquired_at END`,
    [row.id, buy.user_id, units, ownerOf(row) === buy.user_id, at],
  );
  await fillOrders(db, buy.id, sell.id, units, at);
  const id = newId();
  await db.query(
    `INSERT INTO market_trades
       (id, offering_id, buy_order_id, sell_order_id, buyer_user_id, seller_user_id, units, price_cents,
        buyer_insider, seller_insider, auction, taker_side, traded_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [id, row.id, buy.id, sell.id, buy.user_id, sell.user_id, units, priceCents, buyerInsider, sellerInsider, auction, taker, at],
  );
  await audit(db, {
    actorUserId: null,
    action: "market.trade",
    entity: "offering",
    entityId: row.id,
    detail: { tradeId: id, units, priceCents, auction, buyOrderId: buy.id, sellOrderId: sell.id },
  });
  buy.units_filled = Number(buy.units_filled) + units;
  sell.units_filled = Number(sell.units_filled) + units;
  return { id, units, price_cents: priceCents };
}

/** The best price on each side of the book, read off the book's index: two rows, however deep the book is. */
async function bestPrices(db: Queryable, offeringId: string): Promise<{ bidCents: number | null; askCents: number | null }> {
  const best = await one(
    db,
    `SELECT (SELECT limit_price_cents FROM market_orders WHERE offering_id = $1 AND status = 'open' AND side = 'buy'
              ORDER BY limit_price_cents DESC LIMIT 1) AS bid_cents,
            (SELECT limit_price_cents FROM market_orders WHERE offering_id = $1 AND status = 'open' AND side = 'sell'
              ORDER BY limit_price_cents LIMIT 1) AS ask_cents`,
    [offeringId],
  );
  const cents = (value: unknown) => (value === null || value === undefined ? null : Number(value));
  return { bidCents: cents(best?.bid_cents), askCents: cents(best?.ask_cents) };
}

/**
 * The waiting orders that could trade with the other side as it stands: bids
 * at or above the lowest ask, or asks at or below the highest bid, best
 * first. No other order can trade at any price, so an auction reads these
 * and leaves the rest of the book where it is.
 */
async function crossingOrders(db: Queryable, offeringId: string, side: "buy" | "sell", otherSideBestCents: number): Promise<Row[]> {
  return db.query(
    side === "buy"
      ? `SELECT * FROM market_orders WHERE offering_id = $1 AND status = 'open' AND side = 'buy' AND limit_price_cents >= $2
          ORDER BY limit_price_cents DESC, seq`
      : `SELECT * FROM market_orders WHERE offering_id = $1 AND status = 'open' AND side = 'sell' AND limit_price_cents <= $2
          ORDER BY limit_price_cents, seq`,
    [offeringId, otherSideBestCents],
  );
}

/** The price a horse's market measures from: its last trade, or the value on the books while nothing has traded. */
async function referencePrice(db: Queryable, row: Row): Promise<{ cents: number; from: "last_trade" | "books" } | null> {
  const last = await one(db, `SELECT price_cents FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC, seq DESC LIMIT 1`, [
    row.id,
  ]);
  if (last) return { cents: Number(last.price_cents), from: "last_trade" };
  const books = await bookValuePerShare(db, row);
  return books === null ? null : { cents: books, from: "books" };
}

/**
 * Reopen a market whose resting orders cross, as they can after a pause:
 * every share that can change hands does, at one price (shared/src/market.ts).
 */
async function runAuction(db: Queryable, config: Config, row: Row, rule: ResaleRule, at: Date): Promise<number> {
  let traded = 0;
  const known: InsiderKinds = new Map();
  for (let round = 0; round < 25; round += 1) {
    // Nearly every call finds a book that does not cross (every order placed starts here), so look before reading it.
    const best = await bestPrices(db, row.id);
    if (best.bidCents === null || best.askCents === null || best.bidCents < best.askCents) return traded;
    const [bids, asks] = await Promise.all([
      crossingOrders(db, row.id, "buy", best.askCents),
      crossingOrders(db, row.id, "sell", best.bidCents),
    ]);

    // Orders whose owners can no longer trade leave the book before the price is set. Bids are taken best first, the
    // order they fill in, and each member's are counted together: two that fit one by one may not fit side by side.
    const left = (order: Row) => Number(order.units) - Number(order.units_filled);
    const buying = new Map<string, number>();
    let dropped = false;
    for (const order of [...bids, ...asks]) {
      const alreadyBuying = order.side === "buy" ? (buying.get(order.user_id) ?? 0) : 0;
      const problem = await restingOrderProblem(db, config, row, rule, order, { reopening: true, alreadyBuying, known });
      if (problem) {
        await closeOrder(db, order.id, problem, at);
        dropped = true;
      } else if (order.side === "buy") {
        buying.set(order.user_id, alreadyBuying + left(order));
      }
    }
    if (dropped) continue;

    const price = auctionPrice(
      bids.map((bid) => ({ limitPriceCents: Number(bid.limit_price_cents), units: left(bid) })),
      asks.map((ask) => ({ limitPriceCents: Number(ask.limit_price_cents), units: left(ask) })),
      (await referencePrice(db, row))?.cents ?? null,
    );
    if (!price) return traded;
    const buyers = bids.filter((bid) => Number(bid.limit_price_cents) >= price.priceCents);
    const sellers = asks.filter((ask) => Number(ask.limit_price_cents) <= price.priceCents);
    let toFill = price.units;
    let b = 0;
    let s = 0;
    while (toFill > 0 && b < buyers.length && s < sellers.length) {
      const buy = buyers[b]!;
      const sell = sellers[s]!;
      if (buy.user_id === sell.user_id) {
        // Never trade a member with themselves: the later order gives way.
        await closeOrder(db, Number(buy.seq) > Number(sell.seq) ? buy.id : sell.id, "Cancelled: it would have traded with your own order.", at);
        break;
      }
      const units = Math.min(toFill, left(buy), left(sell));
      await executeTrade(db, row, buy, sell, units, price.priceCents, null, at, known);
      traded += units;
      toFill -= units;
      if (left(buy) === 0) b += 1;
      if (left(sell) === 0) s += 1;
    }
  }
  return traded;
}

/** Match an incoming order against the book, at the resting orders' prices. */
async function matchIncoming(db: Queryable, config: Config, row: Row, rule: ResaleRule, order: Row, at: Date): Promise<number> {
  let traded = 0;
  const known: InsiderKinds = new Map();
  const buying = order.side === "buy";
  while (Number(order.units) - Number(order.units_filled) > 0) {
    const counter = await one(
      db,
      buying
        ? `SELECT * FROM market_orders WHERE offering_id = $1 AND status = 'open' AND side = 'sell' AND limit_price_cents <= $2
            ORDER BY limit_price_cents, seq LIMIT 1`
        : `SELECT * FROM market_orders WHERE offering_id = $1 AND status = 'open' AND side = 'buy' AND limit_price_cents >= $2
            ORDER BY limit_price_cents DESC, seq LIMIT 1`,
      [row.id, order.limit_price_cents],
    );
    if (!counter) break;
    if (counter.user_id === order.user_id) {
      // placeOrder refuses an order that would reach the member's own; should one get here, it gives way.
      await closeOrder(db, order.id, "Cancelled: it would have traded with your own order.", at);
      break;
    }
    const problem = await restingOrderProblem(db, config, row, rule, counter, { known });
    if (problem) {
      await closeOrder(db, counter.id, problem, at);
      continue;
    }
    const units = Math.min(Number(order.units) - Number(order.units_filled), Number(counter.units) - Number(counter.units_filled));
    await executeTrade(
      db,
      row,
      buying ? order : counter,
      buying ? counter : order,
      units,
      Number(counter.limit_price_cents),
      order.side,
      at,
      known,
    );
    traded += units;
  }
  return traded;
}

export interface PlacedOrder {
  order: MarketOrderDto;
  /** Shares that changed hands at once. */
  unitsTraded: number;
}

export async function placeOrder(
  ctx: AppContext,
  user: AuthUser,
  offeringId: string,
  input: OrderInput,
  source: OrderSource,
): Promise<PlacedOrder> {
  return ctx.db.tx(async (tx) => {
    const row = await lockOffering(tx, offeringId);
    const practiceOn = await practiceMarketOn(tx, ctx.config);
    // A horse not on the public list answers as one that is not there.
    if (row.audience === "invited" || !["live", "active", "wound_up"].includes(row.status)) {
      if (ownerOf(row) !== user.id && user.role !== "admin") throw notFound("That horse");
    }
    const availability = marketAvailability(row, practiceOn, today());
    if (!availability.on || !availability.rule) throw conflict(availability.offReason ?? "This horse's shares do not trade here.");
    const rule = availability.rule;
    const pause = await currentPause(tx, row.id);
    const at = new Date();
    // Orders a pause left crossed trade first, at one price, before this order meets the book.
    if (!pause) await runAuction(tx, ctx.config, row, rule, at);
    const type = input.type ?? "limit";
    if (type === "market" && pause) {
      throw conflict(
        "Trading in this horse is paused, so a market order cannot trade now. A limit order waits, and trades when trading reopens.",
      );
    }

    // A buyer who says in this very order that they work with the horse counts as one for it.
    const insider = (await insiderKindOf(tx, row, user.id)) ?? (input.side === "buy" ? (input.insiderRole ?? null) : null);
    if (insider) {
      const blocked = await insiderBlock(tx, row.id, pause);
      if (blocked) throw conflict(blocked);
    }

    const units = await unitsOf(tx, row.id, user.id);
    if (input.side === "buy") {
      const problem = await buyerProblem(tx, ctx.config, row, rule, user.id);
      if (problem) throw forbidden(problem);
      const { maxUnits: cap } = await memberLimit(tx, row, row.horse_breed, user.id);
      const committed = units.owned + units.bid;
      if (cap !== null && committed + input.units > cap) {
        const room = Math.max(cap - committed, 0);
        throw conflict(
          room === 0
            ? `One member may hold up to ${cap} shares in this horse, and your shares and open buy orders already come to that.`
            : `One member may hold up to ${cap} shares in this horse. With your shares and open buy orders, you can bid for up to ${room} more.`,
        );
      }
      if (cap !== null) await checkHorseLimitThroughStable(tx, row, user.id, committed, input.units, cap);
    } else {
      if (units.callDue) throw conflict("Your share of an open call for money on this horse is due. Pay it before selling.");
      const free = units.owned - units.offered;
      if (input.units > free) {
        throw conflict(
          units.owned === 0
            ? "You have no shares in this horse to sell."
            : free <= 0
              ? "All your shares in this horse are already offered in sell orders."
              : `You own ${units.owned} shares in this horse and ${units.offered} are already offered, so you can offer up to ${free}.`,
        );
      }
    }

    // A market order takes the best prices on offer, going no further than its band past the best one.
    let limitPriceCents: number;
    if (type === "market") {
      // The band starts from the best order that can still trade: one whose owner no longer can leaves the book first,
      // as it would when matched.
      let best: Row | null = null;
      for (;;) {
        best = await one(
          tx,
          input.side === "buy"
            ? `SELECT * FROM market_orders WHERE offering_id = $1 AND status = 'open' AND side = 'sell' ORDER BY limit_price_cents, seq LIMIT 1`
            : `SELECT * FROM market_orders WHERE offering_id = $1 AND status = 'open' AND side = 'buy' ORDER BY limit_price_cents DESC, seq LIMIT 1`,
          [row.id],
        );
        if (!best || best.user_id === user.id) break;
        const problem = await restingOrderProblem(tx, ctx.config, row, rule, best);
        if (!problem) break;
        await closeOrder(tx, best.id, problem, at);
      }
      if (!best) {
        throw conflict(
          input.side === "buy"
            ? "Nobody is selling right now, so a market order has nothing to buy. A limit order waits in the book for a seller."
            : "Nobody is bidding right now, so a market order has nobody to sell to. A limit order waits in the book for a buyer.",
        );
      }
      // One far-off order alone in a thin book is still the best price: the last price is the second measure.
      const bestCents = Number(best.limit_price_cents);
      const reference = await referencePrice(tx, row);
      if (reference && marketOrderTooFar(input.side, bestCents, reference.cents)) {
        const far = `more than ${MARKET_ORDER_REFERENCE_BAND_BPS / 100}% ${input.side === "buy" ? "above" : "below"} ${
          reference.from === "last_trade" ? "the last price" : "the value on the books"
        } (${formatUsd(reference.cents, { cents: "always" })})`;
        throw conflict(
          input.side === "buy"
            ? `The lowest price on offer is ${formatUsd(bestCents, { cents: "always" })}, ${far}. A market order does not buy that far from it. To buy at that price, place a limit order.`
            : `The highest bid is ${formatUsd(bestCents, { cents: "always" })}, ${far}. A market order does not sell that far from it. To sell at that price, place a limit order.`,
        );
      }
      limitPriceCents = marketOrderLimit(input.side, bestCents);
    } else {
      if (input.limitPriceCents === undefined)
        throw new HttpError(400, "bad_request", "Enter a price.", { limitPriceCents: "Enter a price" });
      limitPriceCents = input.limitPriceCents;
    }

    // A member never trades with themselves. Walk the other side in the order matching takes it, as far as this
    // order reaches, and refuse the order only if it would come to one of the member's own before it is filled.
    // A limit order that is not filled waits at its price, so it must not reach one of theirs at all.
    const reachable = await tx.query(
      input.side === "buy"
        ? `SELECT user_id, limit_price_cents, units - units_filled AS units_left FROM market_orders
            WHERE offering_id = $1 AND status = 'open' AND side = 'sell' AND limit_price_cents <= $2 ORDER BY limit_price_cents, seq`
        : `SELECT user_id, limit_price_cents, units - units_filled AS units_left FROM market_orders
            WHERE offering_id = $1 AND status = 'open' AND side = 'buy' AND limit_price_cents >= $2 ORDER BY limit_price_cents DESC, seq`,
      [row.id, limitPriceCents],
    );
    // While trading is paused nothing trades, so the whole order would wait.
    let needed = input.units;
    for (const resting of reachable) {
      if (needed <= 0) break;
      if (resting.user_id === user.id) {
        const before = input.units - needed;
        throw conflict(
          `This order would trade with your own ${input.side === "buy" ? "sell" : "buy"} order at ${formatUsd(Number(resting.limit_price_cents), { cents: "always" })}. ` +
            `Cancel that one first${before > 0 ? `, or trade ${before} ${before === 1 ? "share" : "shares"} or fewer` : ""}.`,
        );
      }
      if (!pause) needed -= Number(resting.units_left);
    }
    // A market order never waits, and neither does a limit order the book fills at once. Only shares that would
    // wait count towards the most orders a member may have waiting.
    let noRoomToWait = false;
    if (type === "limit") {
      const open = await one(tx, `SELECT COUNT(*) AS n FROM market_orders WHERE offering_id = $1 AND user_id = $2 AND status = 'open'`, [
        row.id,
        user.id,
      ]);
      noRoomToWait = Number(open?.n ?? 0) >= MAX_OPEN_ORDERS_PER_HORSE;
      if (noRoomToWait && needed > 0) {
        const atOnce = input.units - needed;
        throw conflict(
          `You already have ${MAX_OPEN_ORDERS_PER_HORSE} orders waiting in this horse. Cancel one first` +
            (atOnce > 0 ? `, or trade ${atOnce} ${atOnce === 1 ? "share" : "shares"} or fewer, which would trade at once.` : "."),
        );
      }
    }

    // A buyer who works with the horse says so, as at a reservation, and is then counted as an insider.
    if (input.side === "buy" && input.insiderRole && (await declareInsider(tx, row.id, user.id, input.insiderRole))) {
      await audit(tx, {
        actorUserId: user.id,
        action: "insider.declare",
        entity: "offering",
        entityId: row.id,
        detail: { role: input.insiderRole },
      });
    }

    const id = newId();
    const [order] = await tx.query(
      `INSERT INTO market_orders (id, offering_id, user_id, side, type, limit_price_cents, units, source, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [id, row.id, user.id, input.side, type, limitPriceCents, input.units, source, at],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "market.order",
      entity: "offering",
      entityId: row.id,
      detail: { orderId: id, side: input.side, type, units: input.units, limitPriceCents, source },
    });

    const unitsTraded = pause ? 0 : await matchIncoming(tx, ctx.config, row, rule, order!, at);
    // What a market order could not trade at once is cancelled, never left waiting.
    if (type === "market" && unitsTraded < input.units) {
      const band = `within ${MARKET_ORDER_BAND_BPS / 100}% of the best price`;
      const rest = input.units - unitsTraded;
      await closeOrder(
        tx,
        id,
        input.side === "buy"
          ? unitsTraded > 0
            ? `No seller offered the other ${rest} ${band}, so they were not bought.`
            : `No seller was left offering shares ${band}, so nothing was bought.`
          : unitsTraded > 0
            ? `No buyer bid for the other ${rest} ${band}, so they were not sold.`
            : `No buyer was left bidding ${band}, so nothing was sold.`,
        at,
      );
    }
    // A limit order let in because the book could fill it at once, when an order it was to meet could no longer
    // trade: what is left cannot wait either.
    if (type === "limit" && noRoomToWait && unitsTraded < input.units) {
      const rest = input.units - unitsTraded;
      await closeOrder(
        tx,
        id,
        `You already have ${MAX_OPEN_ORDERS_PER_HORSE} orders waiting in this horse, so the ${rest === 1 ? "share" : `${rest} shares`} that did not trade at once ${rest === 1 ? "was" : "were"} not left waiting.`,
        at,
      );
    }
    const saved = await one(tx, `${ORDER_SELECT} WHERE mo.id = $1`, [id]);
    return { order: toOrderDto(saved!), unitsTraded };
  });
}

export async function cancelOrder(ctx: AppContext, user: AuthUser, orderId: string): Promise<MarketOrderDto> {
  const found = await one(ctx.db, `SELECT offering_id, user_id FROM market_orders WHERE id = $1`, [orderId]);
  if (!found || found.user_id !== user.id) throw notFound("That order");
  return ctx.db.tx(async (tx) => {
    await lockOffering(tx, found.offering_id);
    const order = await one(tx, `SELECT status FROM market_orders WHERE id = $1`, [orderId]);
    if (order?.status !== "open") throw conflict("This order is no longer waiting: it has traded or was cancelled.");
    await closeOrder(tx, orderId, "Cancelled by you.");
    await audit(tx, {
      actorUserId: user.id,
      action: "market.cancel",
      entity: "offering",
      entityId: found.offering_id,
      detail: { orderId },
    });
    const saved = await one(tx, `${ORDER_SELECT} WHERE mo.id = $1`, [orderId]);
    return toOrderDto(saved!);
  });
}

/**
 * Clear a waiting order out of the book on the market's own account, as the practice market's sample trading does
 * with an order left far from the prices a horse trades at. It takes the horse's lock as cancelOrder does, cancels
 * the order only if it is still waiting, and keeps `reason` on it for its owner to read. The result says whether it
 * cancelled the order.
 */
export async function clearOrder(ctx: AppContext, orderId: string, reason: string): Promise<boolean> {
  const found = await one(ctx.db, `SELECT offering_id FROM market_orders WHERE id = $1`, [orderId]);
  if (!found) return false;
  return ctx.db.tx(async (tx) => {
    await lockOffering(tx, found.offering_id);
    const order = await one(tx, `SELECT status FROM market_orders WHERE id = $1`, [orderId]);
    if (order?.status !== "open") return false;
    await closeOrder(tx, orderId, reason);
    await audit(tx, {
      actorUserId: null,
      action: "market.clear",
      entity: "offering",
      entityId: found.offering_id,
      detail: { orderId, reason },
    });
    return true;
  });
}

/** Reopen one horse's market if a pause has ended and its orders cross. Returns the shares traded. */
export async function reopenMarket(ctx: AppContext, offeringId: string): Promise<number> {
  if (!(await practiceMarketOn(ctx.db, ctx.config))) return 0;
  // A paused market's orders stay crossed for as long as the pause lasts, and every look at the market comes
  // through here: see that it is still paused without taking the horse's lock. The answer is checked again under it.
  if (await currentPause(ctx.db, offeringId)) return 0;
  return ctx.db.tx(async (tx) => {
    const row = await lockOffering(tx, offeringId);
    const availability = marketAvailability(row, true, today());
    if (!availability.on || !availability.rule) return 0;
    if (await currentPause(tx, row.id)) return 0;
    return runAuction(tx, ctx.config, row, availability.rule, new Date());
  });
}

/** After a result, news or a lifted pause: reopen the market now if it can. A failure here never undoes what caused it. */
export async function reopenSoon(ctx: AppContext, offeringId: string): Promise<void> {
  try {
    await reopenMarket(ctx, offeringId);
  } catch (error) {
    console.error("[market] reopening failed", error);
  }
}

/**
 * Reopen every market whose orders cross and that is no longer paused: for
 * the background loop, and before a page or an assistant reads a market. One
 * market that cannot reopen is logged and left; it never stops the others or
 * the read that came through here.
 */
export async function reopenDueMarkets(ctx: AppContext): Promise<void> {
  if (!(await practiceMarketOn(ctx.db, ctx.config))) return;
  // The best bid and the lowest ask of each racing horse, read off the book's index: two rows a horse, not its book.
  const crossed = await ctx.db.query(
    `SELECT o.id AS offering_id
       FROM offerings o
      WHERE o.status = 'active' AND o.closed_at IS NOT NULL
        AND (SELECT limit_price_cents FROM market_orders WHERE offering_id = o.id AND status = 'open' AND side = 'buy'
              ORDER BY limit_price_cents DESC LIMIT 1)
         >= (SELECT limit_price_cents FROM market_orders WHERE offering_id = o.id AND status = 'open' AND side = 'sell'
              ORDER BY limit_price_cents LIMIT 1)`,
  );
  for (const { offering_id } of crossed) await reopenSoon(ctx, offering_id);
}

/**
 * Cancel a horse's waiting orders, each with the reason its member is shown:
 * all of them when a partnership ends, or one side when a payout or a call
 * for more money has just changed what a share bought now is worth (books.ts).
 * Returns how many were cancelled.
 */
export async function cancelOpenOrders(db: Queryable, offeringId: string, reason: string, side: OrderSide | null = null): Promise<number> {
  const cancelled = await db.query(
    `UPDATE market_orders SET status = 'cancelled', closed_at = now(), cancel_reason = $2
      WHERE offering_id = $1 AND status = 'open' AND ($3::text IS NULL OR side = $3::text)
      RETURNING id`,
    [offeringId, reason, side],
  );
  return cancelled.length;
}

// --- pauses a person starts ----------------------------------------------------------------------

export async function pauseMarket(
  ctx: AppContext,
  user: AuthUser,
  offeringId: string,
  kind: "news" | "sodapop",
  note: string,
): Promise<MarketPauseDto> {
  return ctx.db.tx(async (tx) => {
    const row = await lockOffering(tx, offeringId);
    if (kind === "news" ? ownerOf(row) !== user.id && user.role !== "admin" : user.role !== "admin") throw notFound("That horse");
    const availability = marketAvailability(row, await practiceMarketOn(tx, ctx.config), today());
    if (!availability.on) throw conflict(availability.offReason ?? "This horse's shares do not trade here.");
    const open = await one(tx, `SELECT 1 FROM market_pauses WHERE offering_id = $1 AND kind = $2 AND ended_at IS NULL`, [row.id, kind]);
    if (open) throw conflict("Trading in this horse is already paused for that reason.");
    const id = newId();
    const at = new Date();
    await tx.query(
      `INSERT INTO market_pauses (id, offering_id, kind, note, started_at, started_by_user_id) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, row.id, kind, note, at, user.id],
    );
    await audit(tx, { actorUserId: user.id, action: "market.pause", entity: "offering", entityId: row.id, detail: { pauseId: id, kind } });
    return { kind, since: at.toISOString(), note, id };
  });
}

export async function liftPause(ctx: AppContext, user: AuthUser, pauseId: string): Promise<void> {
  const found = await one(ctx.db, `SELECT offering_id, kind FROM market_pauses WHERE id = $1 AND ended_at IS NULL`, [pauseId]);
  if (!found) throw notFound("That pause");
  await ctx.db.tx(async (tx) => {
    const row = await lockOffering(tx, found.offering_id);
    const allowed = user.role === "admin" || (found.kind === "news" && ownerOf(row) === user.id);
    if (!allowed) throw notFound("That pause");
    await tx.query(
      `UPDATE market_pauses SET ended_at = now(), ended_by_user_id = $2, ended_reason = 'lifted' WHERE id = $1 AND ended_at IS NULL`,
      [pauseId, user.id],
    );
    await audit(tx, { actorUserId: user.id, action: "market.resume", entity: "offering", entityId: row.id, detail: { pauseId } });
  });
  // The pause is lifted whatever happens next: a reopening that fails is tried again by the next look at the market.
  await reopenSoon(ctx, found.offering_id);
}

/** The stable posted its news: a "news coming" pause ends with it. Called inside the posting's transaction. */
export async function endNewsPause(db: Queryable, offeringId: string): Promise<boolean> {
  const ended = await db.query(
    `UPDATE market_pauses SET ended_at = now(), ended_reason = 'news_posted'
      WHERE offering_id = $1 AND kind = 'news' AND ended_at IS NULL RETURNING id`,
    [offeringId],
  );
  return ended.length > 0;
}

// --- reading -----------------------------------------------------------------------------------

const ORDER_SELECT = /* sql */ `
  SELECT mo.*, h.name AS horse_name, h.slug AS horse_slug, fills.value_cents AS filled_value_cents
    FROM market_orders mo
    JOIN offerings o ON o.id = mo.offering_id
    JOIN horses h ON h.id = o.horse_id
    LEFT JOIN LATERAL (
      SELECT SUM(t.units * t.price_cents) AS value_cents
        FROM market_trades t
       WHERE t.buy_order_id = mo.id OR t.sell_order_id = mo.id
    ) fills ON true
`;

function toOrderDto(row: Row): MarketOrderDto {
  return {
    id: row.id,
    offeringId: row.offering_id,
    horseName: row.horse_name,
    horseSlug: row.horse_slug,
    side: row.side,
    type: row.type ?? "limit",
    limitPriceCents: Number(row.limit_price_cents),
    units: Number(row.units),
    unitsFilled: Number(row.units_filled),
    averagePriceCents:
      Number(row.units_filled) > 0 && row.filled_value_cents !== null && row.filled_value_cents !== undefined
        ? Math.round(Number(row.filled_value_cents) / Number(row.units_filled))
        : null,
    status: row.status,
    source: row.source,
    createdAt: isoRequired(row.created_at),
    closedAt: iso(row.closed_at),
    cancelReason: row.cancel_reason ?? null,
  };
}

function toTradeDto(row: Row): MarketTradeDto {
  return {
    id: row.id,
    tradedAt: isoRequired(row.traded_at),
    priceCents: Number(row.price_cents),
    units: Number(row.units),
    buyerInsider: row.buyer_insider ?? null,
    sellerInsider: row.seller_insider ?? null,
    auction: Boolean(row.auction),
    takerSide: row.taker_side ?? null,
  };
}

/** Each calendar day's trades in one line, for the chart: the latest MAX_CANDLES days with trades. */
async function tradeDays(db: Queryable, offeringId: string): Promise<MarketDayDto[]> {
  const rows = await db.query(
    `${latestSpans(CANDLE_BUCKETS["1d"])}
     SELECT to_char((traded_at AT TIME ZONE $2)::date, 'YYYY-MM-DD') AS day,
            (ARRAY_AGG(price_cents ORDER BY traded_at DESC, seq DESC))[1] AS last_cents,
            MIN(price_cents) AS low_cents, MAX(price_cents) AS high_cents, SUM(units) AS units, COUNT(*) AS trades
       FROM market_trades WHERE offering_id = $1 AND traded_at >= (SELECT start FROM since)
      GROUP BY 1 ORDER BY 1`,
    [offeringId, calendarTimeZone(), MAX_CANDLES],
  );
  return rows.map((day) => ({
    date: day.day,
    lastPriceCents: Number(day.last_cents),
    lowPriceCents: Number(day.low_cents),
    highPriceCents: Number(day.high_cents),
    units: Number(day.units),
    trades: Number(day.trades),
  }));
}

async function levels(db: Queryable, offeringId: string, side: "buy" | "sell"): Promise<MarketLevelDto[]> {
  const rows = await db.query(
    `SELECT limit_price_cents, SUM(units - units_filled) AS units, COUNT(*) AS orders
       FROM market_orders WHERE offering_id = $1 AND status = 'open' AND side = $2
      GROUP BY limit_price_cents
      ORDER BY limit_price_cents ${side === "buy" ? "DESC" : "ASC"}
      LIMIT 25`,
    [offeringId, side],
  );
  return rows.map((level) => ({ priceCents: Number(level.limit_price_cents), units: Number(level.units), orders: Number(level.orders) }));
}

const NO_STATS: MarketStatsDto = {
  lastPriceCents: null,
  lastTradedAt: null,
  priceDayAgoCents: null,
  high24hCents: null,
  low24hCents: null,
  volume24hUnits: 0,
  volume24hCents: 0,
  trades24h: 0,
};

/** The last price, the price 24 hours ago, and the last 24 hours' range and volume. */
export async function marketStats(db: Queryable, offeringId: string, now: Date = new Date()): Promise<MarketStatsDto> {
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const found = await one(
    db,
    `SELECT (SELECT price_cents FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC, seq DESC LIMIT 1) AS last_cents,
            (SELECT traded_at FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC, seq DESC LIMIT 1) AS last_at,
            (SELECT price_cents FROM market_trades WHERE offering_id = $1 AND traded_at <= $2 ORDER BY traded_at DESC, seq DESC LIMIT 1) AS day_ago_cents,
            MAX(price_cents) AS high_cents, MIN(price_cents) AS low_cents,
            COALESCE(SUM(units), 0) AS units, COALESCE(SUM(units * price_cents), 0) AS value_cents, COUNT(*) AS trades
       FROM market_trades WHERE offering_id = $1 AND traded_at > $2`,
    [offeringId, dayAgo],
  );
  if (!found) return NO_STATS;
  const cents = (value: unknown) => (value === null || value === undefined ? null : Number(value));
  return {
    lastPriceCents: cents(found.last_cents),
    lastTradedAt: iso(found.last_at),
    priceDayAgoCents: cents(found.day_ago_cents),
    high24hCents: cents(found.high_cents),
    low24hCents: cents(found.low_cents),
    volume24hUnits: Number(found.units),
    volume24hCents: Number(found.value_cents),
    trades24h: Number(found.trades),
  };
}

/** Where each interval's spans start, on SodaPop's calendar. Fixed text: never from the request. */
/** Spans of several hours start at midnight on SodaPop's calendar, then every few hours of its clock. */
const hoursFromMidnight = (hours: number) =>
  `(date_trunc('day', traded_at AT TIME ZONE $2) + make_interval(hours => (floor(extract(hour FROM traded_at AT TIME ZONE $2) / ${hours}) * ${hours})::int)) AT TIME ZONE $2`;

const CANDLE_BUCKETS: Record<CandleInterval, string> = {
  "15m": `date_trunc('hour', traded_at, $2) + make_interval(mins => (floor(extract(minute FROM traded_at AT TIME ZONE $2) / 15) * 15)::int)`,
  "1h": `date_trunc('hour', traded_at, $2)`,
  "4h": hoursFromMidnight(4),
  "6h": hoursFromMidnight(6),
  "1d": `date_trunc('day', traded_at, $2)`,
  "1w": `date_trunc('week', traded_at, $2)`,
};

/** The most candles one answer holds: the latest ones. */
export const MAX_CANDLES = 300;

/**
 * Where the latest $3 spans with trades begin, as a CTE named since (null
 * with no trades), for spans given as SQL over traded_at (CANDLE_BUCKETS).
 * It steps back from the latest trade one span at a time along the trades'
 * index, so the trades before them are never read: the chart shows no more.
 */
const latestSpans = (bucket: string) => /* sql */ `
  WITH RECURSIVE back (start, n) AS (
      (SELECT ${bucket}, 1 FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC LIMIT 1)
    UNION ALL
      SELECT (SELECT ${bucket} FROM market_trades WHERE offering_id = $1 AND traded_at < back.start ORDER BY traded_at DESC LIMIT 1), back.n + 1
        FROM back WHERE back.start IS NOT NULL AND back.n < $3::int),
  since AS (SELECT MIN(start) AS start FROM back)`;

/** The trades in each span of time, oldest first, for the price chart. A span with no trade has no candle. */
export async function marketCandles(db: Queryable, offeringId: string, interval: CandleInterval): Promise<MarketCandleDto[]> {
  const rows = await db.query(
    `${latestSpans(CANDLE_BUCKETS[interval])}
     SELECT span_start AS start,
            (ARRAY_AGG(price_cents ORDER BY traded_at, seq))[1] AS open_cents,
            MAX(price_cents) AS high_cents,
            MIN(price_cents) AS low_cents,
            (ARRAY_AGG(price_cents ORDER BY traded_at DESC, seq DESC))[1] AS close_cents,
            SUM(units) AS units, SUM(units * price_cents) AS value_cents, COUNT(*) AS trades
       FROM (SELECT ${CANDLE_BUCKETS[interval]} AS span_start, price_cents, units, traded_at, seq
               FROM market_trades WHERE offering_id = $1 AND traded_at >= (SELECT start FROM since)) spans
      GROUP BY span_start
      ORDER BY span_start DESC
      LIMIT $3::int`,
    [offeringId, calendarTimeZone(), MAX_CANDLES],
  );
  return rows.reverse().map((candle) => ({
    start: isoRequired(candle.start),
    openCents: Number(candle.open_cents),
    highCents: Number(candle.high_cents),
    lowCents: Number(candle.low_cents),
    closeCents: Number(candle.close_cents),
    units: Number(candle.units),
    valueCents: Number(candle.value_cents),
    trades: Number(candle.trades),
  }));
}

/** Every horse on the public list whose shares trade here now, open or paused, busiest first. */
export async function listMarkets(ctx: AppContext): Promise<MarketSummaryDto[]> {
  if (!(await practiceMarketOn(ctx.db, ctx.config))) return [];
  const rows = await ctx.db.query(
    `${OFFERING_SELECT} WHERE o.audience = 'public' AND o.status = 'active' AND o.closed_at IS NOT NULL ORDER BY o.closed_at, o.id`,
  );
  const summaries = await Promise.all(
    rows.map(async (row): Promise<MarketSummaryDto | null> => {
      if (!marketAvailability(row, true, today()).on) return null;
      const [pause, best, bookValue, stats] = await Promise.all([
        currentPause(ctx.db, row.id),
        bestPrices(ctx.db, row.id),
        bookValuePerShare(ctx.db, row),
        marketStats(ctx.db, row.id),
      ]);
      return {
        offeringId: row.id,
        slug: row.horse.slug,
        horseName: row.horse.name,
        stableName: row.stable.name,
        state: pause ? "paused" : "open",
        bestBidCents: best.bidCents,
        bestAskCents: best.askCents,
        bookValuePerShareCents: bookValue,
        stats,
      };
    }),
  );
  // Busiest first; horses that traded the same amount keep the order they were read in.
  return summaries.filter((market) => market !== null).sort((a, b) => b.stats.volume24hCents - a.stats.volume24hCents);
}

export async function listMyOrders(
  db: Queryable,
  userId: string,
  which: "open" | "all" | "finished" = "open",
  offeringId?: string,
  limit = 100,
): Promise<MarketOrderDto[]> {
  const status = which === "open" ? "AND mo.status = 'open'" : which === "finished" ? "AND mo.status <> 'open'" : "";
  const rows = await db.query(
    `${ORDER_SELECT}
      WHERE mo.user_id = $1 ${status} ${offeringId ? "AND mo.offering_id = $3" : ""}
      ORDER BY mo.created_at DESC, mo.seq DESC
      LIMIT $2`,
    offeringId ? [userId, limit, offeringId] : [userId, limit],
  );
  return rows.map(toOrderDto);
}

/** Everything the horse's page and assistants show about its market, for one viewer. */
export async function buildMarket(ctx: AppContext, row: Row, user: AuthUser | null | undefined): Promise<MarketDto> {
  const practiceOn = await practiceMarketOn(ctx.db, ctx.config);
  const availability = marketAvailability(row, practiceOn, today());
  const viewerBase = {
    signedIn: Boolean(user),
    unitsOwned: 0,
    unitsOffered: 0,
    unitsBid: 0,
    roomToBuy: null,
    buyBlocked: user ? null : "Sign in to buy shares.",
    sellBlocked: user ? null : "Sign in to sell shares.",
    insider: null,
    orders: [],
  };
  if (!availability.on || !availability.rule) {
    return {
      practice: true,
      state: "off",
      offReason: availability.offReason,
      pause: null,
      buyers: null,
      rule: availability.rule?.explanation ?? null,
      bids: [],
      asks: [],
      trades: [],
      stats: NO_STATS,
      days: [],
      bookValuePerShareCents: null,
      insiderWindowClosed: null,
      viewer: { ...viewerBase, buyBlocked: availability.offReason, sellBlocked: availability.offReason },
    };
  }
  const rule = availability.rule;
  // The races owners chose decide both the pause and the insiders' window, so they are read once for the two.
  const chosen = await pendingChosenRaces(ctx.db, row.id);
  const chosenRace = chosen[0] ?? null;
  const [pause, bids, asks, trades, stats, days, bookValue] = await Promise.all([
    currentPause(ctx.db, row.id, chosen),
    levels(ctx.db, row.id, "buy"),
    levels(ctx.db, row.id, "sell"),
    ctx.db.query(`SELECT * FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC, seq DESC LIMIT 200`, [row.id]),
    marketStats(ctx.db, row.id),
    tradeDays(ctx.db, row.id),
    bookValuePerShare(ctx.db, row),
  ]);

  let viewer: MarketDto["viewer"] = viewerBase;
  if (user) {
    // Every waiting order (a member has at most MAX_OPEN_ORDERS_PER_HORSE), and the latest finished ones.
    const [units, insider, buyProblem, limit, open, finished] = await Promise.all([
      unitsOf(ctx.db, row.id, user.id),
      insiderKindOf(ctx.db, row, user.id),
      buyerProblem(ctx.db, ctx.config, row, rule, user.id),
      memberLimit(ctx.db, row, row.horse.breed, user.id),
      listMyOrders(ctx.db, user.id, "open", row.id),
      listMyOrders(ctx.db, user.id, "finished", row.id, 10),
    ]);
    const insiderBlocked = insider ? await insiderBlock(ctx.db, row.id, pause, chosen) : null;
    const roomToBuy = limit.maxUnits === null ? null : Math.max(limit.maxUnits - units.owned - units.bid, 0);
    const free = units.owned - units.offered;
    viewer = {
      signedIn: true,
      unitsOwned: units.owned,
      unitsOffered: units.offered,
      unitsBid: units.bid,
      roomToBuy,
      buyBlocked:
        insiderBlocked ??
        buyProblem ??
        (roomToBuy === 0
          ? `One member may hold up to ${limit.maxUnits} shares in this horse, and your shares and bids come to that.`
          : null),
      sellBlocked:
        insiderBlocked ??
        (units.owned === 0
          ? "You have no shares in this horse to sell."
          : units.callDue
            ? "Your share of an open call for money on this horse is due. Pay it before selling."
            : free <= 0
              ? "All your shares in this horse are already offered in sell orders."
              : null),
      insider,
      orders: open.concat(finished),
    };
  }

  return {
    practice: true,
    state: pause ? "paused" : "open",
    offReason: null,
    pause,
    buyers: rule.buyers,
    rule: rule.explanation,
    bids,
    asks,
    trades: trades.map(toTradeDto),
    stats,
    days,
    bookValuePerShareCents: bookValue,
    insiderWindowClosed: chosenRace,
    viewer,
  };
}
