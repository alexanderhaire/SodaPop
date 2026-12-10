/**
 * Sample trades in Soda Pop's shares, so the practice market and the chart on
 * his page have a history to show.
 *
 * It runs once, on a site showing sample data, including a site seeded before
 * the market existed: the sample stables and horses are loaded only into an
 * empty database, so this keeps its own mark in platform_state. Every trade
 * goes through the same order book the site uses, then is dated back to a time
 * in the past, so each one passed the same checks a member's order does.
 *
 * Months of quiet trading, a few trades on some days, lead up to three busy
 * weeks: from about 7 in the morning to 11 at night in New York, orders that
 * mostly take two prices at once, around a price that wanders the way a
 * market's does. The market is quiet most of the time and busy now and then,
 * with more orders, larger ones and a price that moves further. So the chart
 * has candles with bodies and wicks at every span, and bars of shares traded
 * that are mostly low with a few tall ones. From then on, sample members keep
 * trading while someone watches (sampleTraders.ts).
 */

import { addCalendarDays, startOfDayIn, valueOn, type OrderInput, type OrderSide } from "@sodapop/shared";
import { findUserById, type AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one } from "../db/index.ts";
import { calendarDate, calendarTimeZone, today } from "../lib/dates.ts";
import { findOfferingRow } from "../offerings/read.ts";
import { getState, setState } from "../platform.ts";
import { cancelOrder, currentPause, placeOrder, practiceMarketOn } from "../services/market.ts";
import { loadValueHistory } from "../services/value.ts";
import { DEMO_ACCOUNTS } from "./accounts.ts";

const MARK = "demo_market";

/** The busy weeks: this many days before today, and today. */
const BUSY_DAYS = 21;
/** The busy hours, in minutes after midnight in New York: about 7 in the morning to 11 at night. */
const BUSY_OPENS = 7 * 60;
const BUSY_CLOSES = 23 * 60;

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
  const startedAt = Date.now();

  const person = async (email: string): Promise<AuthUser | null> => {
    const found = await one(db, `SELECT id FROM users WHERE email = $1`, [email]);
    return found ? findUserById(db, found.id) : null;
  };
  const [sam, ana, marcus, priya, reed, dana] = await Promise.all(
    [DEMO_ACCOUNTS.member, "ana@sodapop.test", "marcus@sodapop.test", "priya@sodapop.test", "reed@sodapop.test", DEMO_ACCOUNTS.stable].map(
      person,
    ),
  );
  // Priya is not an accredited investor, and in their first year Soda Pop's shares resell only to those who are.
  const buyers = [sam, ana, marcus].filter((user): user is AuthUser => user != null);
  const members = [ana, marcus, priya, sam].filter((user): user is AuthUser => user != null);
  // The busy weeks are other members' trading: the account visitors sign in with keeps a short history.
  const busyBuyers = [ana, marcus].filter((user): user is AuthUser => user != null);
  if (buyers.length === 0 || members.length < 2) {
    await setState(db, MARK, "no sample members");
    return false;
  }

  const history = await loadValueHistory(db, row);
  if (!history) return false;
  const races = history.events.filter((event) => event.kind === "race");
  const random = sequence(20_261_210);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  /** Close to a bell curve, from the same sequence: mean 0, spread 1. */
  const gauss = () => (random() + random() + random() + random() - 2) * Math.sqrt(3);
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
  const trade = async (
    buyer: AuthUser,
    seller: AuthUser,
    units: number,
    price: number,
    at: Date,
    buyerWaited: boolean,
  ): Promise<boolean> => {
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
    await db.query(
      `UPDATE market_orders SET created_at = $2, closed_at = CASE WHEN status = 'open' THEN NULL ELSE $3::timestamptz END WHERE id = $1`,
      [waited.order.id, placedAt, at],
    );
    await db.query(
      `UPDATE market_orders SET created_at = $2, closed_at = CASE WHEN status = 'open' THEN NULL ELSE $2::timestamptz END WHERE id = $1`,
      [buyerWaited ? made.sell_order_id : made.buy_order_id, at],
    );
    return true;
  };

  /**
   * In the busy weeks: orders that other members had waiting a quarter dollar
   * apart, and one member's order that takes them all at `at`, so a trade at
   * each price. A member who may not take part now is left out, and nothing is
   * left waiting afterwards. Returns the trades made, in the order they were.
   */
  const sweep = async (
    taker: AuthUser,
    side: OrderSide,
    makers: { user: AuthUser; units: number; priceCents: number }[],
    at: Date,
  ): Promise<{ buyerId: string; sellerId: string; units: number; priceCents: number }[]> => {
    const waiting: { id: string; user: AuthUser }[] = [];
    let units = 0;
    let reach = 0;
    for (const maker of makers) {
      const order: OrderInput =
        side === "buy"
          ? { side: "sell", units: maker.units, limitPriceCents: maker.priceCents }
          : { side: "buy", units: maker.units, limitPriceCents: maker.priceCents, insiderRole: null };
      try {
        const placed = await placeOrder(ctx, maker.user, row.id, order, "web");
        waiting.push({ id: placed.order.id, user: maker.user });
        units += maker.units;
        reach = maker.priceCents;
      } catch {
        // This member may not trade now.
      }
    }
    if (waiting.length === 0) return [];
    let takerOrderId: string | null = null;
    try {
      const order: OrderInput =
        side === "buy" ? { side, units, limitPriceCents: reach, insiderRole: null } : { side, units, limitPriceCents: reach };
      takerOrderId = (await placeOrder(ctx, taker, row.id, order, "web")).order.id;
    } catch {
      // Nobody took the waiting orders: they are cleared away below.
    }
    const made = takerOrderId
      ? await db.query(
          `UPDATE market_trades SET traded_at = $2 WHERE ${side === "buy" ? "buy_order_id" : "sell_order_id"} = $1
           RETURNING buyer_user_id, seller_user_id, units, price_cents, seq`,
          [takerOrderId, at],
        )
      : [];
    // The waiting orders went in a few minutes before they traded, after the trade before them.
    for (const order of waiting) {
      const placedAt = new Date(at.getTime() - (1 + Math.floor(random() * 6)) * 60_000);
      await db.query(
        `UPDATE market_orders SET created_at = $2, closed_at = CASE WHEN status = 'open' THEN NULL ELSE $3::timestamptz END WHERE id = $1`,
        [order.id, placedAt, at],
      );
    }
    if (takerOrderId) {
      waiting.push({ id: takerOrderId, user: taker });
      await db.query(
        `UPDATE market_orders SET created_at = $2, closed_at = CASE WHEN status = 'open' THEN NULL ELSE $2::timestamptz END WHERE id = $1`,
        [takerOrderId, at],
      );
    }
    // Whatever did not trade: an order with nothing filled was never placed; one partly filled was cancelled then.
    const left = await db.query(`SELECT id, user_id, units_filled FROM market_orders WHERE id = ANY($1::uuid[]) AND status = 'open'`, [
      waiting.map((order) => order.id),
    ]);
    for (const order of left) {
      if (Number(order.units_filled) === 0) {
        await forget(order.id);
        continue;
      }
      const owner = waiting.find((candidate) => candidate.id === order.id)!.user;
      await cancelOrder(ctx, owner, order.id);
      await db.query(`UPDATE market_orders SET closed_at = $2 WHERE id = $1`, [order.id, at]);
    }
    return made
      .sort((a, b) => Number(a.seq) - Number(b.seq))
      .map((trade) => ({
        buyerId: trade.buyer_user_id,
        sellerId: trade.seller_user_id,
        units: Number(trade.units),
        priceCents: Number(trade.price_cents),
      }));
  };

  // The premium over the book value follows his form: a win lifts it, a poor run lowers it.
  let premium = 0.03;
  let target = 0.03;
  let lastPrice = 0;
  const firstDay = addCalendarDays(calendarDate(row.closed_at), 9);
  const lastDay = today();
  const busyFrom = addCalendarDays(lastDay, -BUSY_DAYS);
  const now = Date.now();
  let trades = 0;

  // The busy weeks' price wanders around the book value plus the premium; each member's shares are kept count of,
  // so nobody offers shares they have already sold.
  let fair = 0;
  const owned = new Map<string, number>();
  const shares = (user: AuthUser) => owned.get(user.id) ?? 0;
  const startingShares = new Map<string, number>();
  /** Of Ana and Marcus, the one who has sold more of what they held when the busy weeks began, most of the time. */
  const lighter = (list: readonly AuthUser[]) => {
    const [first, second] = list;
    if (!first || !second) return first;
    const share = (user: AuthUser) => shares(user) / Math.max(startingShares.get(user.id) ?? 1, 1);
    const [less, more] = share(first) <= share(second) ? [first, second] : [second, first];
    return random() < 0.65 ? less : more;
  };
  const heavier = (list: readonly AuthUser[]) => {
    const choice = lighter(list);
    return list.length === 2 ? list.find((user) => user !== choice)! : choice;
  };
  /**
   * Now and then a seller is Priya, or someone who works with the horse, while they keep a few shares; mostly it is
   * Ana or Marcus.
   */
  const seller = (notThis: AuthUser | null, units: number): AuthUser | undefined => {
    const roll = random();
    const occasional = roll < 0.012 ? dana : roll < 0.03 ? reed : roll < 0.09 ? priya : null;
    if (occasional && occasional.id !== notThis?.id && shares(occasional) >= units + 8) return occasional;
    const regulars = busyBuyers.filter((user) => user.id !== notThis?.id && shares(user) >= units);
    return regulars.length > 1 ? heavier(regulars) : regulars[0];
  };

  /**
   * How busy the market is: set afresh for each six hours, as the chart's
   * six-hour candles count them from midnight in New York, and leaning on the
   * six hours before, so quiet stretches and busy ones each last a while. Most
   * spans are quiet, with an order every half hour or so for a share or two
   * at each price. A busy span brings orders more often, larger ones, and a
   * price that moves further, so the bars of shares traded under the chart
   * are mostly low, with a few tall ones where the price moved hard.
   */
  let mood = 0;
  let heat = 1;
  let heatSpan = "";

  const busyDay = async (day: string, book: number) => {
    if (busyBuyers.length < 2) return;
    if (owned.size === 0) {
      const held = await db.query(`SELECT user_id, units FROM holdings WHERE offering_id = $1`, [row.id]);
      for (const holding of held) owned.set(holding.user_id, Number(holding.units));
      for (const user of busyBuyers) startingShares.set(user.id, shares(user));
    }
    const anchor = book * (1 + premium);
    if (fair === 0) fair = lastPrice > 0 ? lastPrice : anchor;
    const midnight = startOfDayIn(calendarTimeZone(), day).getTime();
    // On a day the clocks change, the hours after 2 in the morning are an hour nearer or further from midnight.
    const shift = startOfDayIn(calendarTimeZone(), addCalendarDays(day, 1)).getTime() - midnight - 86_400_000;
    for (
      let minute = BUSY_OPENS + Math.floor(random() * 12);
      minute < BUSY_CLOSES;
      minute += Math.max(4, Math.round((10 + random() * 44) / heat ** 0.4))
    ) {
      const at = new Date(midnight + shift + minute * 60_000);
      if (at.getTime() > now - 5 * 60_000) break;
      const span = `${day} ${Math.floor(minute / 360)}`;
      if (span !== heatSpan) {
        heatSpan = span;
        mood = 0.6 * mood + 0.8 * gauss();
        heat = Math.exp(0.7 * mood);
      }
      fair += 0.02 * (anchor - fair) + fair * 0.0011 * Math.sqrt(heat) * gauss();
      const buying = random() < 0.5;
      const roll = random();
      const prices = roll < 0.1 ? 1 : roll < 0.9 ? 2 : 3;
      /** The shares at one price: one to three in a quiet span, more in a busy one. */
      const size = () => Math.max(1, Math.round(heat ** 0.9 * (1 + random() * 1.6)));
      // Buyers take the asks just above the price, sellers the bids just below it.
      const first = buying ? Math.ceil((fair + random() * 12) / 25) * 25 : Math.floor((fair - random() * 12) / 25) * 25;
      const makers: { user: AuthUser; units: number; priceCents: number }[] = [];
      let taker: AuthUser | undefined;
      if (buying) {
        taker = lighter(busyBuyers)!;
        const offered = new Map<string, number>();
        for (let step = 0; step < prices; step += 1) {
          const units = size();
          const from = seller(taker, units);
          if (!from || shares(from) - (offered.get(from.id) ?? 0) < units) continue;
          offered.set(from.id, (offered.get(from.id) ?? 0) + units);
          makers.push({ user: from, units, priceCents: first + 25 * step });
        }
      } else {
        const sizes = Array.from({ length: prices }, size);
        const units = sizes.reduce((sum, value) => sum + value, 0);
        taker = seller(null, units + prices);
        if (!taker) continue;
        const bidders = busyBuyers.filter((user) => user.id !== taker!.id);
        let left = Math.min(units, shares(taker));
        for (let step = 0; step < prices && left > 0; step += 1) {
          const units = step === prices - 1 ? left : Math.min(left, sizes[step]!);
          const from = bidders.length > 1 ? lighter(bidders)! : bidders[0];
          if (!from) break;
          makers.push({ user: from, units, priceCents: first - 25 * step });
          left -= units;
        }
      }
      if (makers.length === 0 || !taker || first <= 25 * prices) continue;
      const made = await sweep(taker, buying ? "buy" : "sell", makers, at);
      for (const done of made) {
        owned.set(done.buyerId, (owned.get(done.buyerId) ?? 0) + done.units);
        owned.set(done.sellerId, (owned.get(done.sellerId) ?? 0) - done.units);
        trades += 1;
        lastPrice = done.priceCents;
      }
    }
  };

  for (let day = firstDay; day <= lastDay; day = addCalendarDays(day, 1)) {
    // The server answers requests between days: on the embedded database, whose every step finishes without waiting,
    // a first run would otherwise hold them all for the half minute it takes.
    await new Promise((resolve) => setImmediate(resolve));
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
    if (lately) {
      await busyDay(day, book);
      continue;
    }
    // Before the busy weeks, a few trades a day, at times through the working day in New York.
    const minutes: number[] = [];
    const count = 1 + Math.floor(random() * (busy ? 4 : 2.6));
    for (let index = 0; index < count; index += 1) minutes.push(13 * 60 + Math.floor(random() * 10 * 60));
    minutes.sort((a, b) => a - b);
    let drift = 0;
    for (const minute of minutes) {
      const at = new Date(`${day}T00:00:00Z`);
      at.setUTCMinutes(minute);
      if (at.getTime() > now - 5 * 60_000) break;
      drift += (random() - 0.5) * 0.014 - drift * 0.12;
      const price = quarter(book * (1 + premium + drift + (random() - 0.5) * 0.008));
      const buyer = pick(buyers);
      // Mostly members selling to each other; now and then the stable or the trainer.
      const roll = random();
      const insider = roll < 0.08 ? dana : roll < 0.12 ? reed : null;
      const others = members.filter((user) => user.id !== buyer.id);
      const seller = insider && insider.id !== buyer.id ? insider : pick(others);
      const units = 1 + Math.floor(random() * 6);
      if (await trade(buyer, seller, units, price, at, random() < 0.5)) {
        trades += 1;
        lastPrice = price;
      }
    }
  }

  // Orders waiting in the book today, on both sides of the last price: the other members' a quarter dollar apart, more
  // shares at each price further out, as many prices a side as they keep while they trade (sampleTraders.ts). The
  // member visitors sign in as bids, and the stable offers a few, further off, where the trading does not reach.
  if (lastPrice > 0) {
    const top = quarter(lastPrice);
    const steps = [1, 2, 3, 4, 5, 6];
    const size = (step: number) => 2 + Math.round(step * 0.7);
    // Ana and Marcus take turns, as they do most of the busy weeks' trading.
    const bidders = [ana, marcus];
    const askers = [marcus, ana];
    const waiting: [AuthUser | null | undefined, OrderInput][] = [
      [sam, { side: "buy", units: 2, limitPriceCents: quarter(lastPrice * 0.97), insiderRole: null }],
      ...steps.map((step): [AuthUser | null | undefined, OrderInput] => [
        bidders[(step - 1) % 2],
        { side: "buy", units: size(step), limitPriceCents: top - 25 * step, insiderRole: null },
      ]),
      ...steps.map((step): [AuthUser | null | undefined, OrderInput] => [
        askers[(step - 1) % 2],
        { side: "sell", units: size(step), limitPriceCents: top + 25 * step },
      ]),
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
  console.log(
    `[seed] ${trades} sample trades in Soda Pop's shares (practice market), in ${Math.round((Date.now() - startedAt) / 1000)} seconds`,
  );
  return trades > 0;
}
