/**
 * The practice market: members buy and sell shares in a racing horse with
 * each other, by limit order, matched by price and then by time.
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
 *     pending or the market is paused, and their trades are published by group,
 *     never by name.
 *
 * A trade moves shares between members in the cap table. No money moves.
 */

import {
  auctionPrice,
  MAX_OPEN_ORDERS_PER_HORSE,
  resaleRule,
  addCalendarDays,
  startOfDayIn,
  type InsiderKind,
  type MarketDto,
  type MarketDayDto,
  type MarketLevelDto,
  type MarketOrderDto,
  type MarketPauseDto,
  type MarketTradeDto,
  type OrderInput,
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
import { conflict, forbidden, notFound } from "../lib/errors.ts";
import { newId } from "../lib/security.ts";
import { getState } from "../platform.ts";
import { declareInsider } from "./board.ts";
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

/** Whether a horse's shares trade here at all, before any pause. */
export function marketAvailability(row: Row, practiceOn: boolean, todayIso: string): Availability {
  if (!practiceOn) {
    return {
      on: false,
      offReason: "Shares in a horse can only be traded on a registered trading system, and none is connected to SodaPop yet.",
      rule: null,
    };
  }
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

/**
 * The race the owners chose, until its result is posted: recorded in the books,
 * or posted as news on or after race day (a result, or word that the horse
 * did not run). A result is public at the track within minutes, so if the
 * stable has posted nothing by the end of the day after the race, the race no
 * longer holds trading up.
 */
async function pendingChosenRace(db: Queryable, offeringId: string): Promise<{ raceDate: string; track: string } | null> {
  const race = await one(
    db,
    `SELECT o.race_date, o.track
       FROM race_votes v
       JOIN race_vote_options o ON o.vote_id = v.id AND o.id = v.winner_option_id
      WHERE v.offering_id = $1 AND v.status = 'closed' AND v.stop_reason IS NULL
        AND NOT EXISTS (SELECT 1 FROM races r WHERE r.offering_id = v.offering_id AND r.race_date = o.race_date AND r.voided_at IS NULL)
      ORDER BY o.race_date DESC
      LIMIT 1`,
    [offeringId],
  );
  if (!race) return null;
  const raceDate = String(race.race_date);
  if (addCalendarDays(raceDate, RACE_PAUSE_DAYS) < today()) return null;
  const posted = await one(
    db,
    `SELECT 1 FROM updates
      WHERE offering_id = $1 AND visibility = 'public' AND kind IN ('race_result', 'race_entry') AND created_at >= $2
      LIMIT 1`,
    [offeringId, startOfDayIn(calendarTimeZone(), raceDate)],
  );
  return posted ? null : { raceDate, track: race.track };
}

export async function currentPause(db: Queryable, offeringId: string): Promise<MarketPauseDto | null> {
  const paused = await db.query(
    `SELECT * FROM market_pauses WHERE offering_id = $1 AND ended_at IS NULL ORDER BY CASE kind WHEN 'sodapop' THEN 0 ELSE 1 END, started_at`,
    [offeringId],
  );
  const first = paused[0];
  if (first) return { kind: first.kind as PauseKind, since: isoRequired(first.started_at), note: first.note, id: first.id };
  const race = await pendingChosenRace(db, offeringId);
  if (race && race.raceDate <= today()) {
    return {
      kind: "race_day",
      since: race.raceDate,
      note: `Race day at ${race.track}: trading reopens when the result is posted, or at the end of the next day at the latest.`,
      id: null,
    };
  }
  return null;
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

async function insiderBlock(db: Queryable, offeringId: string, pause: MarketPauseDto | null): Promise<string | null> {
  if (pause) {
    return "People who work with the horse cannot trade while trading is paused: news or a result is pending.";
  }
  const race = await pendingChosenRace(db, offeringId);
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

/**
 * Whether a resting order may still trade when it is matched. Orders are
 * checked when placed; this catches what changed since: an identity check
 * withdrawn, an insider's window closing, a call for money falling due.
 */
async function restingOrderProblem(db: Queryable, config: Config, row: Row, rule: ResaleRule, order: Row): Promise<string | null> {
  if (await insiderKindOf(db, row, order.user_id)) {
    const blocked = await insiderBlock(db, row.id, null);
    if (blocked) return blocked;
  }
  if (order.side === "buy") return buyerProblem(db, config, row, rule, order.user_id);
  const units = await unitsOf(db, row.id, order.user_id);
  if (units.callDue) return "Your share of an open call for money on this horse is due. Pay it before selling.";
  if (units.owned < order.units - order.units_filled) return "You no longer own the shares this order offered.";
  return null;
}

// --- placing and matching ---------------------------------------------------------------------

async function closeOrder(db: Queryable, orderId: string, reason: string): Promise<void> {
  await db.query(`UPDATE market_orders SET status = 'cancelled', closed_at = now(), cancel_reason = $2 WHERE id = $1 AND status = 'open'`, [
    orderId,
    reason,
  ]);
}

async function fillOrder(db: Queryable, orderId: string, units: number, at: Date): Promise<void> {
  await db.query(
    `UPDATE market_orders
        SET units_filled = units_filled + $2,
            status = CASE WHEN units_filled + $2 = units THEN 'filled' ELSE status END,
            closed_at = CASE WHEN units_filled + $2 = units THEN $3 ELSE closed_at END
      WHERE id = $1`,
    [orderId, units, at],
  );
}

async function executeTrade(
  db: Queryable,
  row: Row,
  buy: Row,
  sell: Row,
  units: number,
  priceCents: number,
  auction: boolean,
  at: Date,
): Promise<Row> {
  const [buyerInsider, sellerInsider] = await Promise.all([insiderKindOf(db, row, buy.user_id), insiderKindOf(db, row, sell.user_id)]);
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
  await fillOrder(db, buy.id, units, at);
  await fillOrder(db, sell.id, units, at);
  const id = newId();
  await db.query(
    `INSERT INTO market_trades
       (id, offering_id, buy_order_id, sell_order_id, buyer_user_id, seller_user_id, units, price_cents,
        buyer_insider, seller_insider, auction, traded_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [id, row.id, buy.id, sell.id, buy.user_id, sell.user_id, units, priceCents, buyerInsider, sellerInsider, auction, at],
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

async function openOrders(db: Queryable, offeringId: string, side: "buy" | "sell"): Promise<Row[]> {
  return db.query(
    `SELECT * FROM market_orders WHERE offering_id = $1 AND status = 'open' AND side = $2
      ORDER BY limit_price_cents ${side === "buy" ? "DESC" : "ASC"}, seq`,
    [offeringId, side],
  );
}

async function referencePrice(db: Queryable, row: Row): Promise<number | null> {
  const last = await one(db, `SELECT price_cents FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC, seq DESC LIMIT 1`, [
    row.id,
  ]);
  return last ? Number(last.price_cents) : bookValuePerShare(db, row);
}

/**
 * Reopen a market whose resting orders cross, as they can after a pause:
 * every share that can change hands does, at one price (shared/src/market.ts).
 */
async function runAuction(db: Queryable, config: Config, row: Row, rule: ResaleRule, at: Date): Promise<number> {
  let traded = 0;
  for (let round = 0; round < 25; round += 1) {
    const [bids, asks] = await Promise.all([openOrders(db, row.id, "buy"), openOrders(db, row.id, "sell")]);
    const bestBid = bids[0];
    const bestAsk = asks[0];
    if (!bestBid || !bestAsk || Number(bestBid.limit_price_cents) < Number(bestAsk.limit_price_cents)) return traded;

    // Orders whose owners can no longer trade leave the book before the price is set.
    const crossing = [
      ...bids.filter((bid) => Number(bid.limit_price_cents) >= Number(bestAsk.limit_price_cents)),
      ...asks.filter((ask) => Number(ask.limit_price_cents) <= Number(bestBid.limit_price_cents)),
    ];
    let dropped = false;
    for (const order of crossing) {
      const problem = await restingOrderProblem(db, config, row, rule, order);
      if (problem) {
        await closeOrder(db, order.id, problem);
        dropped = true;
      }
    }
    if (dropped) continue;

    const left = (order: Row) => Number(order.units) - Number(order.units_filled);
    const price = auctionPrice(
      bids.map((bid) => ({ limitPriceCents: Number(bid.limit_price_cents), units: left(bid) })),
      asks.map((ask) => ({ limitPriceCents: Number(ask.limit_price_cents), units: left(ask) })),
      await referencePrice(db, row),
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
        await closeOrder(db, Number(buy.seq) > Number(sell.seq) ? buy.id : sell.id, "Cancelled: it would have traded with your own order.");
        break;
      }
      const units = Math.min(toFill, left(buy), left(sell));
      await executeTrade(db, row, buy, sell, units, price.priceCents, true, at);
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
    const problem = await restingOrderProblem(db, config, row, rule, counter);
    if (problem) {
      await closeOrder(db, counter.id, problem);
      continue;
    }
    const units = Math.min(Number(order.units) - Number(order.units_filled), Number(counter.units) - Number(counter.units_filled));
    await executeTrade(db, row, buying ? order : counter, buying ? counter : order, units, Number(counter.limit_price_cents), false, at);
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

    const insider = await insiderKindOf(tx, row, user.id);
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

    const crossesOwn = await one(
      tx,
      input.side === "buy"
        ? `SELECT limit_price_cents FROM market_orders WHERE offering_id = $1 AND user_id = $2 AND status = 'open' AND side = 'sell' AND limit_price_cents <= $3 LIMIT 1`
        : `SELECT limit_price_cents FROM market_orders WHERE offering_id = $1 AND user_id = $2 AND status = 'open' AND side = 'buy' AND limit_price_cents >= $3 LIMIT 1`,
      [row.id, user.id, input.limitPriceCents],
    );
    if (crossesOwn) {
      throw conflict(`This order would trade with your own ${input.side === "buy" ? "sell" : "buy"} order. Cancel that one first.`);
    }
    const open = await one(tx, `SELECT COUNT(*) AS n FROM market_orders WHERE offering_id = $1 AND user_id = $2 AND status = 'open'`, [
      row.id,
      user.id,
    ]);
    if (Number(open?.n ?? 0) >= MAX_OPEN_ORDERS_PER_HORSE) {
      throw conflict(`You already have ${MAX_OPEN_ORDERS_PER_HORSE} orders waiting in this horse. Cancel one first.`);
    }

    // A buyer who works with the horse says so, as at a reservation, and is then counted as an insider.
    if (input.side === "buy" && input.insiderRole && (await declareInsider(tx, row.id, user.id, input.insiderRole))) {
      await audit(tx, { actorUserId: user.id, action: "insider.declare", entity: "offering", entityId: row.id, detail: { role: input.insiderRole } });
    }

    const id = newId();
    await tx.query(
      `INSERT INTO market_orders (id, offering_id, user_id, side, limit_price_cents, units, source, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, row.id, user.id, input.side, input.limitPriceCents, input.units, source, at],
    );
    await audit(tx, {
      actorUserId: user.id,
      action: "market.order",
      entity: "offering",
      entityId: row.id,
      detail: { orderId: id, side: input.side, units: input.units, limitPriceCents: input.limitPriceCents, source },
    });

    let unitsTraded = 0;
    if (!pause) {
      const order = await one(tx, `SELECT * FROM market_orders WHERE id = $1`, [id]);
      unitsTraded = await matchIncoming(tx, ctx.config, row, rule, order!, at);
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
    await audit(tx, { actorUserId: user.id, action: "market.cancel", entity: "offering", entityId: found.offering_id, detail: { orderId } });
    const saved = await one(tx, `${ORDER_SELECT} WHERE mo.id = $1`, [orderId]);
    return toOrderDto(saved!);
  });
}

/** Reopen one horse's market if a pause has ended and its orders cross. Returns the shares traded. */
export async function reopenMarket(ctx: AppContext, offeringId: string): Promise<number> {
  if (!(await practiceMarketOn(ctx.db, ctx.config))) return 0;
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

/** For the background loop: reopen every market whose orders cross and that is no longer paused. */
export async function reopenDueMarkets(ctx: AppContext): Promise<void> {
  if (!(await practiceMarketOn(ctx.db, ctx.config))) return;
  const crossed = await ctx.db.query(
    `SELECT b.offering_id
       FROM (SELECT offering_id, MAX(limit_price_cents) AS bid FROM market_orders WHERE status = 'open' AND side = 'buy' GROUP BY offering_id) b
       JOIN (SELECT offering_id, MIN(limit_price_cents) AS ask FROM market_orders WHERE status = 'open' AND side = 'sell' GROUP BY offering_id) a
         ON a.offering_id = b.offering_id
      WHERE b.bid >= a.ask`,
  );
  for (const { offering_id } of crossed) await reopenMarket(ctx, offering_id);
}

/** When a partnership ends, its waiting orders go with it. */
export async function cancelOpenOrders(db: Queryable, offeringId: string, reason: string): Promise<void> {
  await db.query(`UPDATE market_orders SET status = 'cancelled', closed_at = now(), cancel_reason = $2 WHERE offering_id = $1 AND status = 'open'`, [
    offeringId,
    reason,
  ]);
}

// --- pauses a person starts ----------------------------------------------------------------------

export async function pauseMarket(ctx: AppContext, user: AuthUser, offeringId: string, kind: "news" | "sodapop", note: string): Promise<MarketPauseDto> {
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
  await reopenMarket(ctx, found.offering_id);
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
  };
}

/** Each calendar day's trades in one line, for the chart. */
async function tradeDays(db: Queryable, offeringId: string): Promise<MarketDayDto[]> {
  const rows = await db.query(
    `SELECT to_char((traded_at AT TIME ZONE $2)::date, 'YYYY-MM-DD') AS day,
            (ARRAY_AGG(price_cents ORDER BY traded_at DESC, seq DESC))[1] AS last_cents,
            MIN(price_cents) AS low_cents, MAX(price_cents) AS high_cents, SUM(units) AS units, COUNT(*) AS trades
       FROM market_trades WHERE offering_id = $1
      GROUP BY 1 ORDER BY 1`,
    [offeringId, calendarTimeZone()],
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
      LIMIT 10`,
    [offeringId, side],
  );
  return rows.map((level) => ({ priceCents: Number(level.limit_price_cents), units: Number(level.units), orders: Number(level.orders) }));
}

export async function listMyOrders(db: Queryable, userId: string, which: "open" | "all" = "open", offeringId?: string): Promise<MarketOrderDto[]> {
  const rows = await db.query(
    `${ORDER_SELECT}
      WHERE mo.user_id = $1 ${which === "open" ? "AND mo.status = 'open'" : ""} ${offeringId ? "AND mo.offering_id = $2" : ""}
      ORDER BY mo.created_at DESC, mo.seq DESC
      LIMIT 100`,
    offeringId ? [userId, offeringId] : [userId],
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
      days: [],
      bookValuePerShareCents: null,
      insiderWindowClosed: null,
      viewer: { ...viewerBase, buyBlocked: availability.offReason, sellBlocked: availability.offReason },
    };
  }
  const rule = availability.rule;
  const [pause, chosenRace, bids, asks, trades, days, bookValue] = await Promise.all([
    currentPause(ctx.db, row.id),
    pendingChosenRace(ctx.db, row.id),
    levels(ctx.db, row.id, "buy"),
    levels(ctx.db, row.id, "sell"),
    ctx.db.query(`SELECT * FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC, seq DESC LIMIT 200`, [row.id]),
    tradeDays(ctx.db, row.id),
    bookValuePerShare(ctx.db, row),
  ]);

  let viewer: MarketDto["viewer"] = viewerBase;
  if (user) {
    const [units, insider, buyProblem, limit, orders] = await Promise.all([
      unitsOf(ctx.db, row.id, user.id),
      insiderKindOf(ctx.db, row, user.id),
      buyerProblem(ctx.db, ctx.config, row, rule, user.id),
      memberLimit(ctx.db, row, row.horse.breed, user.id),
      listMyOrders(ctx.db, user.id, "all", row.id),
    ]);
    const insiderBlocked = insider ? await insiderBlock(ctx.db, row.id, pause) : null;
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
        (roomToBuy === 0 ? `One member may hold up to ${limit.maxUnits} shares in this horse, and your shares and bids come to that.` : null),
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
      orders: orders.filter((order) => order.status === "open").concat(orders.filter((order) => order.status !== "open").slice(0, 10)),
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
    days,
    bookValuePerShareCents: bookValue,
    insiderWindowClosed: chosenRace,
    viewer,
  };
}
