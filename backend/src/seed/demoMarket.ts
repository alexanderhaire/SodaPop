/**
 * Sample trades in Soda Pop's shares, so the practice market and the chart on
 * his page have a history to show.
 *
 * It runs once, on a site showing sample data, including a site seeded before
 * the market existed: the sample stables and horses are loaded only into an
 * empty database, so this keeps its own mark in platform_state. Every trade
 * goes through the same order book the site uses, then is dated back to a time
 * in the past, so each one passed the same checks a member's order does.
 */

import { addCalendarDays, valueOn, type OrderInput } from "@sodapop/shared";
import { findUserById, type AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one } from "../db/index.ts";
import { calendarDate, today } from "../lib/dates.ts";
import { findOfferingRow } from "../offerings/read.ts";
import { getState, setState } from "../platform.ts";
import { currentPause, placeOrder, practiceMarketOn } from "../services/market.ts";
import { loadValueHistory } from "../services/value.ts";
import { DEMO_ACCOUNTS } from "./accounts.ts";

const MARK = "demo_market";

/** The same sequence every time, so every sample site has the same history. */
function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

/** Members name round prices: to the quarter dollar. */
const quarter = (cents: number) => Math.max(Math.round(cents / 25) * 25, 25);

export async function seedDemoMarket(ctx: AppContext): Promise<boolean> {
  const { db } = ctx;
  if (!(await practiceMarketOn(db, ctx.config))) return false;
  if ((await getState(db, MARK)) !== null) return false;

  const row = await findOfferingRow(db, { slug: "soda-pop" });
  if (!row || row.status !== "active" || !row.closed_at) {
    await setState(db, MARK, "no horse to trade");
    return false;
  }
  // A paused market would hold the orders instead of matching them. Try again at the next start.
  if (await currentPause(db, row.id)) return false;
  await setState(db, MARK, "started");

  const person = async (email: string): Promise<AuthUser | null> => {
    const found = await one(db, `SELECT id FROM users WHERE email = $1`, [email]);
    return found ? findUserById(db, found.id) : null;
  };
  const [sam, ana, marcus, priya, reed, dana] = await Promise.all(
    [DEMO_ACCOUNTS.member, "ana@sodapop.test", "marcus@sodapop.test", "priya@sodapop.test", "reed@sodapop.test", DEMO_ACCOUNTS.stable].map(person),
  );
  // Priya is not an accredited investor, and in their first year Soda Pop's shares resell only to those who are.
  const buyers = [sam, ana, marcus].filter((user): user is AuthUser => user != null);
  const members = [ana, marcus, priya, sam].filter((user): user is AuthUser => user != null);
  // The busy last few days are other members' trading: the account visitors sign in with keeps a short history.
  const busyBuyers = [ana, marcus].filter((user): user is AuthUser => user != null);
  const busySellers = [ana, marcus, priya].filter((user): user is AuthUser => user != null);
  if (buyers.length === 0 || members.length < 2) {
    await setState(db, MARK, "no sample members");
    return false;
  }

  const history = await loadValueHistory(db, row);
  if (!history) return false;
  const races = history.events.filter((event) => event.kind === "race");
  const random = sequence(20_261_210);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  // Reed trains the horse and Dana's stable manages it: their sales are marked as insiders'.

  /** A bid that found no seller leaves no trace: it was never a member's order. */
  const forget = async (orderId: string) => {
    await db.query(`DELETE FROM market_orders WHERE id = $1 AND units_filled = 0`, [orderId]);
    await db.query(`DELETE FROM audit_log WHERE action = 'market.order' AND detail->>'orderId' = $1`, [orderId]);
  };

  /**
   * One trade at `price`, dated `at`. One side's order waited in the book and the
   * other side's met it; which one arrived second took the trade.
   */
  const trade = async (buyer: AuthUser, seller: AuthUser, units: number, price: number, at: Date, buyerWaited: boolean): Promise<boolean> => {
    if (buyer.id === seller.id) return false;
    const bid: OrderInput = { side: "buy", units, limitPriceCents: price, insiderRole: null };
    const ask: OrderInput = { side: "sell", units, limitPriceCents: price };
    const [first, firstOrder, second, secondOrder] = buyerWaited ? [buyer, bid, seller, ask] : [seller, ask, buyer, bid];
    let waited;
    try {
      waited = await placeOrder(ctx, first, row.id, firstOrder, "web");
    } catch {
      return false;
    }
    try {
      await placeOrder(ctx, second, row.id, secondOrder, "web");
    } catch {
      await forget(waited.order.id);
      return false;
    }
    const made = await one(
      db,
      `SELECT id, buy_order_id, sell_order_id FROM market_trades WHERE ${buyerWaited ? "buy_order_id" : "sell_order_id"} = $1 ORDER BY seq DESC LIMIT 1`,
      [waited.order.id],
    );
    if (!made) {
      await forget(waited.order.id);
      return false;
    }
    const placedAt = new Date(at.getTime() - Math.round(2 + random() * 60) * 60_000);
    await db.query(`UPDATE market_trades SET traded_at = $2 WHERE id = $1`, [made.id, at]);
    await db.query(`UPDATE market_orders SET created_at = $2, closed_at = CASE WHEN status = 'open' THEN NULL ELSE $3::timestamptz END WHERE id = $1`, [
      waited.order.id,
      placedAt,
      at,
    ]);
    await db.query(`UPDATE market_orders SET created_at = $2, closed_at = CASE WHEN status = 'open' THEN NULL ELSE $2::timestamptz END WHERE id = $1`, [
      buyerWaited ? made.sell_order_id : made.buy_order_id,
      at,
    ]);
    return true;
  };

  // The premium over the book value follows his form: a win lifts it, a poor run lowers it.
  let premium = 0.03;
  let target = 0.03;
  let lastPrice = 0;
  const firstDay = addCalendarDays(calendarDate(row.closed_at), 9);
  const lastDay = today();
  // The last few days trade busily, through the day, so the hourly chart has a shape.
  const busyFrom = addCalendarDays(lastDay, -4);
  const now = Date.now();
  let trades = 0;
  for (let day = firstDay; day <= lastDay; day = addCalendarDays(day, 1)) {
    const ranThatDay = races.find((race) => race.date === day);
    if (ranThatDay) {
      const won = ranThatDay.text.startsWith("Won");
      const placedWell = /^(2nd|3rd)/.test(ranThatDay.text);
      target = won ? 0.14 : placedWell ? 0.07 : -0.03;
    }
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    const lately = day >= busyFrom;
    const busy = races.some((race) => race.date < day && race.date >= addCalendarDays(day, -3));
    if (!lately && (weekday === 0 || random() > (busy ? 0.85 : 0.42))) continue;

    premium += 0.18 * (target - premium) + (random() - 0.5) * 0.025;
    target += (0.02 - target) * 0.03;
    const book = valueOn(history.points, day)?.perShareCents ?? history.points[0]!.perShareCents;
    // Times through the working day in New York, in order: a few trades a day, or one every few minutes lately.
    const minutes: number[] = [];
    if (lately && busyBuyers.length > 0 && busySellers.length > 1) {
      for (let minute = 13 * 60 + Math.floor(random() * 20); minute < 23 * 60; minute += 6 + Math.floor(random() * 20)) minutes.push(minute);
    } else {
      const count = 1 + Math.floor(random() * (busy ? 4 : 2.6));
      for (let index = 0; index < count; index += 1) minutes.push(13 * 60 + Math.floor(random() * 10 * 60));
      minutes.sort((a, b) => a - b);
    }
    let drift = 0;
    for (const minute of minutes) {
      const at = new Date(`${day}T00:00:00Z`);
      at.setUTCMinutes(minute);
      if (at.getTime() > now - 5 * 60_000) break;
      drift += (random() - 0.5) * 0.014 - drift * 0.12;
      const price = quarter(book * (1 + premium + drift + (random() - 0.5) * 0.008));
      const buyer = pick(lately ? busyBuyers : buyers);
      // Mostly members selling to each other; now and then the stable or the trainer.
      const roll = random();
      const insider = roll < 0.08 ? dana : roll < 0.12 ? reed : null;
      const others = (lately ? busySellers : members).filter((user) => user.id !== buyer.id);
      const seller = insider && insider.id !== buyer.id ? insider : pick(others);
      const units = 1 + Math.floor(random() * (lately ? 4 : 6));
      if (await trade(buyer, seller, units, price, at, random() < 0.5)) {
        trades += 1;
        lastPrice = price;
      }
    }
  }

  // Orders waiting in the book today, on both sides of the last price.
  if (lastPrice > 0) {
    const waiting: [AuthUser | null | undefined, OrderInput][] = [
      [sam, { side: "buy", units: 2, limitPriceCents: quarter(lastPrice * 0.97), insiderRole: null }],
      [ana, { side: "buy", units: 3, limitPriceCents: quarter(lastPrice * 0.995), insiderRole: null }],
      [marcus, { side: "buy", units: 4, limitPriceCents: quarter(lastPrice * 0.99), insiderRole: null }],
      [ana, { side: "buy", units: 5, limitPriceCents: quarter(lastPrice * 0.98), insiderRole: null }],
      [marcus, { side: "buy", units: 6, limitPriceCents: quarter(lastPrice * 0.955), insiderRole: null }],
      [ana, { side: "buy", units: 8, limitPriceCents: quarter(lastPrice * 0.94), insiderRole: null }],
      [marcus, { side: "buy", units: 10, limitPriceCents: quarter(lastPrice * 0.92), insiderRole: null }],
      [marcus, { side: "sell", units: 2, limitPriceCents: quarter(lastPrice * 1.005) }],
      [ana, { side: "sell", units: 3, limitPriceCents: quarter(lastPrice * 1.01) }],
      [priya, { side: "sell", units: 4, limitPriceCents: quarter(lastPrice * 1.02) }],
      [marcus, { side: "sell", units: 5, limitPriceCents: quarter(lastPrice * 1.035) }],
      [ana, { side: "sell", units: 6, limitPriceCents: quarter(lastPrice * 1.06) }],
      [marcus, { side: "sell", units: 7, limitPriceCents: quarter(lastPrice * 1.08) }],
      [dana, { side: "sell", units: 10, limitPriceCents: quarter(lastPrice * 1.1) }],
    ];
    for (const [user, order] of waiting) {
      if (!user) continue;
      try {
        await placeOrder(ctx, user, row.id, order, "web");
      } catch {
        // Someone who may not take part now simply has no order waiting.
      }
    }
  }

  await setState(db, MARK, true);
  console.log(`[seed] ${trades} sample trades in Soda Pop's shares (practice market)`);
  return trades > 0;
}
