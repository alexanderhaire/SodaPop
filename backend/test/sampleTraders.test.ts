/**
 * The sample market: three busy weeks of history, then sample members who keep
 * trading while someone watches. They act only when they should, only for
 * themselves, and within the practice market's rules.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { addCalendarDays, dateIn, DEFAULT_TIME_ZONE, MAX_OPEN_ORDERS_PER_HORSE, startOfDayIn, type MarketDto } from "@sodapop/shared";
import { findUserById } from "../src/auth.ts";
import type { AppContext } from "../src/context.ts";
import type { Row } from "../src/db/index.ts";
import { findOfferingRow } from "../src/offerings/read.ts";
import { getState, setState } from "../src/platform.ts";
import { DEMO_ACCOUNTS, DEMO_LOGINS } from "../src/seed/accounts.ts";
import { seedDemo } from "../src/seed/demo.ts";
import { SAMPLE_TRADES_UNDER_WAY, seedDemoMarket } from "../src/seed/demoMarket.ts";
import {
  CLEARED_REASON,
  lastMarketView,
  newSampleTraderState,
  noteMarketView,
  pruneSampleOrders,
  sampleBand,
  sampleTradersTick,
  SPAN_KEY,
  spanLimits,
  startSampleTraders,
  TYPICAL_KEY,
  typicalBar,
  WATCH_MS,
  type SampleTraderState,
} from "../src/seed/sampleTraders.ts";
import { calendarTimeZone, isoRequired, today } from "../src/lib/dates.ts";
import { cancelOrder, marketCandles, placeOrder } from "../src/services/market.ts";
import { bookValuePerShare } from "../src/services/value.ts";
import { ADMIN, createTestApp, signIn, type TestApp } from "./helpers.ts";

const DEMO_PASSWORD = "sodapop-demo-2026";
const SAMPLE_TRADERS = ["ana@sodapop.test", "marcus@sodapop.test", "priya@sodapop.test", "reed@sodapop.test"];

let test: TestApp;
let offeringId: string;
const ids = new Map<string, string>();
let samples: Set<string>;
let visitors: Set<string>;

/** The same numbers every run. */
function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

const highestSeq = async (table: "market_orders" | "market_trades") =>
  Number((await test.ctx.db.query(`SELECT COALESCE(MAX(seq), 0) AS seq FROM ${table}`))[0]!.seq);

/** Sample members' turns while someone keeps the market open, each after a fresh look. */
async function turns(count: number, state: SampleTraderState, random: () => number, after?: () => Promise<boolean | void>, ctx = test.ctx) {
  const results = [];
  for (let index = 0; index < count; index += 1) {
    const now = Date.now();
    noteMarketView(now);
    results.push(await sampleTradersTick(ctx, state, { now, random }));
    if (after && (await after())) break;
  }
  return results;
}

/**
 * As when nobody has watched the six-hour span the chart's newest bar counts:
 * the sample members trade at the usual pace again, from where it stands. The
 * typical bar they keep is put aside with it, so it is measured from the bars
 * there are, whatever a test before kept in its place (roomInSpan).
 */
async function newSpan() {
  await test.ctx.db.query(`DELETE FROM platform_state WHERE key = ANY($1::text[])`, [[SPAN_KEY, TYPICAL_KEY]]);
}

/**
 * Room in that span for every trade a test makes, at any time of day. Just after a span starts, with nothing
 * traded in it yet, a first look lets only most of a typical bar trade at the usual pace, and a test is over
 * long before the slower pace after that would let more through. The span starts as SPAN_START counts. The typical
 * bar is kept as roomy, so a span that begins during the test is sized by it and has the room too.
 */
const ROOMY_SPAN = 100_000;
async function roomInSpan() {
  const [span] = await test.ctx.db.query(
    `SELECT (date_trunc('day', now() AT TIME ZONE $1::text)
       + make_interval(hours => (floor(extract(hour FROM now() AT TIME ZONE $1::text) / 6) * 6)::int)) AT TIME ZONE $1::text AS start`,
    [calendarTimeZone()],
  );
  await setState(test.ctx.db, SPAN_KEY, { start: isoRequired(span!.start), from: 0, typical: ROOMY_SPAN, size: ROOMY_SPAN });
  await setState(test.ctx.db, TYPICAL_KEY, ROOMY_SPAN);
}

beforeAll(async () => {
  test = await createTestApp({ sampleTraders: true });
  expect(await seedDemo(test.ctx)).toBe(true);
  expect(await seedDemoMarket(test.ctx)).toBe(true);
  offeringId = (await findOfferingRow(test.ctx.db, { slug: "soda-pop" }))!.id;
  for (const user of await test.ctx.db.query(`SELECT id, email FROM users`)) ids.set(user.email, user.id);
  samples = new Set(SAMPLE_TRADERS.map((email) => ids.get(email)!));
  visitors = new Set(
    [...Object.values(DEMO_ACCOUNTS), ...DEMO_LOGINS.map((login) => login.email)].flatMap((email) => ids.get(email) ?? []),
  );
  expect(visitors.has(ids.get(DEMO_ACCOUNTS.member)!)).toBe(true);
}, 240_000);
afterAll(async () => {
  await test.close();
});

describe("the sample market's history", () => {
  it("is busy for three weeks, from about 7 in the morning to 11 at night, with candles that move", async () => {
    const zone = DEFAULT_TIME_ZONE;
    const busyFrom = startOfDayIn(zone, addCalendarDays(dateIn(zone), -21));
    const trades = await test.ctx.db.query(`SELECT traded_at, price_cents FROM market_trades WHERE offering_id = $1 AND traded_at >= $2`, [
      offeringId,
      busyFrom,
    ]);
    // About 50 orders a day meet the book, some taking two or three prices.
    expect(trades.length).toBeGreaterThan(1_000);
    const hours = trades.map((trade) => {
      const local = new Date(new Date(trade.traded_at).toLocaleString("en-US", { timeZone: zone }));
      return local.getHours() + local.getMinutes() / 60;
    });
    expect(Math.min(...hours)).toBeGreaterThanOrEqual(7);
    expect(Math.max(...hours)).toBeLessThan(23);

    const since = Date.now() - 21 * 86_400_000;
    const sixHours = (await marketCandles(test.ctx.db, offeringId, "6h")).filter((candle) => Date.parse(candle.start) >= since);
    expect(sixHours.length).toBeGreaterThanOrEqual(60);
    expect(sixHours.length).toBeLessThanOrEqual(90);
    const ranges = sixHours.map((candle) => (candle.highCents - candle.lowCents) / candle.lowCents).sort((a, b) => a - b);
    const median = ranges[Math.floor(ranges.length / 2)]!;
    expect(median).toBeGreaterThanOrEqual(0.005);
    expect(median).toBeLessThanOrEqual(0.025);
    // Hourly and quarter-hour candles mostly have a range too.
    for (const interval of ["1h", "15m"] as const) {
      const candles = await marketCandles(test.ctx.db, offeringId, interval);
      const moving = candles.filter((candle) => candle.highCents > candle.lowCents).length;
      expect(moving / candles.length).toBeGreaterThan(interval === "1h" ? 0.9 : 0.45);
    }
  });

  it("keeps the seed's rules: no first-year resale to Priya, insiders' sales marked, a short history for visitors, orders waiting", async () => {
    const db = test.ctx.db;
    const bought = await db.query(`SELECT COUNT(*) AS n FROM market_trades WHERE buyer_user_id = $1`, [ids.get("priya@sodapop.test")]);
    expect(Number(bought[0]!.n)).toBe(0);
    const insiders = await db.query(`SELECT seller_user_id, seller_insider FROM market_trades WHERE seller_insider IS NOT NULL`);
    expect(insiders.length).toBeGreaterThan(0);
    for (const trade of insiders) expect([ids.get("reed@sodapop.test"), ids.get(DEMO_ACCOUNTS.stable)]).toContain(trade.seller_user_id);
    // The member visitors sign in as took no part in the busy weeks, and has a short list of orders.
    const busyFrom = startOfDayIn(DEFAULT_TIME_ZONE, addCalendarDays(dateIn(DEFAULT_TIME_ZONE), -21));
    const samTrades = await db.query(
      `SELECT COUNT(*) AS n FROM market_trades WHERE traded_at >= $1 AND (buyer_user_id = $2 OR seller_user_id = $2)`,
      [busyFrom, ids.get(DEMO_ACCOUNTS.member)],
    );
    expect(Number(samTrades[0]!.n)).toBe(0);
    const samOrders = await db.query(`SELECT COUNT(*) AS n FROM market_orders WHERE user_id = $1`, [ids.get(DEMO_ACCOUNTS.member)]);
    expect(Number(samOrders[0]!.n)).toBeLessThan(80);
    // Orders wait on both sides, a full book of prices a quarter dollar apart, the sample member's bid among them.
    const market: MarketDto = (await request(test.app).get("/api/offerings/soda-pop/market").expect(200)).body;
    expect(market.bids.length).toBeGreaterThanOrEqual(12);
    expect(market.asks.length).toBeGreaterThanOrEqual(12);
    const member = await signIn(test.app, DEMO_ACCOUNTS.member, DEMO_PASSWORD);
    const mine: MarketDto = (await member.get("/api/offerings/soda-pop/market").expect(200)).body;
    expect(mine.viewer.orders.filter((order) => order.status === "open").map((order) => order.side)).toEqual(["buy"]);
  });

  it("gives the sample members nobody signs in as a password nobody knows", async () => {
    for (const email of SAMPLE_TRADERS) {
      const refused = await request(test.app).post("/api/auth/login").send({ email, password: DEMO_PASSWORD }).expect(401);
      expect(refused.body.error.message).toBe("That email and password do not match.");
    }
    await signIn(test.app, DEMO_ACCOUNTS.member, DEMO_PASSWORD);
    await signIn(test.app, DEMO_ACCOUNTS.stable, DEMO_PASSWORD);
  });
});

describe("sample members trading while someone watches", () => {
  it("do nothing while nobody watches, when switched off, without the practice market, before the history or while paused", async () => {
    const before = [await highestSeq("market_orders"), await highestSeq("market_trades")];
    const state = newSampleTraderState();
    const random = sequence(1);
    expect(await sampleTradersTick(test.ctx, state, { now: Date.now() + WATCH_MS + 60_000, random })).toEqual({
      acted: false,
      reason: "nobody watching",
    });

    // The routes the trading screen polls note a look, and nothing more.
    for (const path of ["/api/markets", "/api/offerings/soda-pop/market", "/api/offerings/soda-pop/market/candles?interval=6h"]) {
      const asked = Date.now();
      await request(test.app).get(path).expect(200);
      expect(lastMarketView()).toBeGreaterThanOrEqual(asked);
    }
    // A look at a horse there is no such market for is not one: no horse by that name, or one whose market is off.
    const offerings = await test.ctx.db.query(`SELECT slug FROM horses ORDER BY slug`);
    let notTrading: string | undefined;
    for (const { slug } of offerings) {
      const market = await request(test.app).get(`/api/offerings/${slug}/market`);
      if (market.status === 200 && market.body.state === "off") notTrading = slug;
    }
    expect(notTrading).toBeDefined();
    const seen = lastMarketView();
    await new Promise((resolve) => setTimeout(resolve, 5));
    for (const path of [`/api/offerings/${notTrading}/market`, `/api/offerings/${notTrading}/market/candles?interval=6h`]) {
      await request(test.app).get(path).expect(200);
    }
    for (const path of ["/api/offerings/no-such-horse/market", "/api/offerings/no-such-horse/market/candles?interval=6h"]) {
      await request(test.app).get(path).expect(404);
    }
    expect(lastMarketView()).toBe(seen);
    const looked = Date.now();
    const off: AppContext = { ...test.ctx, config: { ...test.ctx.config, sampleTraders: false } };
    expect(await sampleTradersTick(off, state, { random })).toEqual({ acted: false, reason: "switched off" });
    const noMarket: AppContext = { ...test.ctx, config: { ...test.ctx.config, practiceMarket: false } };
    expect(await sampleTradersTick(noMarket, state, { random })).toEqual({ acted: false, reason: "no practice market" });
    // Two minutes after the last look, they stop.
    expect(await sampleTradersTick(test.ctx, state, { now: looked + WATCH_MS + 5_000, random })).toEqual({
      acted: false,
      reason: "nobody watching",
    });

    await setState(test.ctx.db, "demo_market", "started");
    expect(await sampleTradersTick(test.ctx, state, { random })).toEqual({ acted: false, reason: "no sample history" });
    await setState(test.ctx.db, "demo_market", true);

    const admin = await signIn(test.app, ADMIN.email, ADMIN.password);
    const pause = await admin
      .post(`/api/admin/offerings/${offeringId}/market/pause`)
      .send({ note: "Checking the books before trading goes on." })
      .expect(201);
    expect(await sampleTradersTick(test.ctx, state, { random })).toEqual({ acted: false, reason: "paused" });
    await admin.post(`/api/market/pauses/${pause.body.id}/lift`).send({}).expect(200);

    expect([await highestSeq("market_orders"), await highestSeq("market_trades")]).toEqual(before);
  });

  it("trade only among themselves, inside the band, and never for an account visitors sign in with", async () => {
    const db = test.ctx.db;
    const [ordersBefore, tradesBefore] = [await highestSeq("market_orders"), await highestSeq("market_trades")];
    const visitorOrdersBefore = new Map(
      (await db.query(`SELECT id, status FROM market_orders WHERE user_id = ANY($1::uuid[])`, [[...visitors]])).map((order) => [
        order.id,
        order.status,
      ]),
    );
    const auditSince = (await db.query(`SELECT now() AS at`))[0]!.at;
    const row = (await findOfferingRow(db, { slug: "soda-pop" }))!;
    const band = sampleBand((await bookValuePerShare(db, row))!);

    const state = newSampleTraderState();
    await roomInSpan();
    const levels: number[] = [];
    const results = await turns(150, state, sequence(20_261_210), async () => {
      const sides = await db.query(
        `SELECT side, COUNT(DISTINCT limit_price_cents) AS n FROM market_orders WHERE offering_id = $1 AND status = 'open' GROUP BY side`,
        [offeringId],
      );
      for (const side of sides) levels.push(Number(side.n));
    });
    const acted = results.filter((result) => result.acted);
    expect(acted.length).toBeGreaterThan(100);
    expect(results.some((result) => result.acted && result.action === "trade")).toBe(true);
    expect(results.some((result) => result.acted && (result.action === "move" || result.action === "quote"))).toBe(true);

    // Every new order is a sample member's, at a price in the band.
    const orders = await db.query(`SELECT * FROM market_orders WHERE seq > $1`, [ordersBefore]);
    expect(orders.length).toBeGreaterThan(50);
    for (const order of orders) {
      expect(samples.has(order.user_id)).toBe(true);
      expect(Number(order.limit_price_cents)).toBeGreaterThanOrEqual(band.lowCents);
      expect(Number(order.limit_price_cents)).toBeLessThanOrEqual(band.highCents);
    }
    // Every trade was taken by a sample member, from another sample member or from an order a visitor had waiting.
    const trades = await db.query(`SELECT * FROM market_trades WHERE seq > $1`, [tradesBefore]);
    expect(trades.length).toBeGreaterThan(40);
    for (const trade of trades) {
      const [taker, maker, makerOrder] =
        trade.taker_side === "buy"
          ? [trade.buyer_user_id, trade.seller_user_id, trade.sell_order_id]
          : [trade.seller_user_id, trade.buyer_user_id, trade.buy_order_id];
      expect(samples.has(taker)).toBe(true);
      if (!samples.has(maker)) expect(visitorOrdersBefore.has(makerOrder)).toBe(true);
      expect(Number(trade.price_cents)).toBeGreaterThanOrEqual(band.lowCents);
      expect(Number(trade.price_cents)).toBeLessThanOrEqual(band.highCents);
    }
    // Nothing was placed or cancelled for a visitor: their orders only ever trade.
    const visitorOrdersAfter = await db.query(`SELECT id, status FROM market_orders WHERE user_id = ANY($1::uuid[])`, [[...visitors]]);
    expect(visitorOrdersAfter.length).toBe(visitorOrdersBefore.size);
    for (const order of visitorOrdersAfter) expect([visitorOrdersBefore.get(order.id), "filled"]).toContain(order.status);
    const actors = await db.query(
      `SELECT action, actor_user_id, COUNT(*) AS n FROM audit_log WHERE created_at >= $1 AND action IN ('market.order', 'market.cancel')
        GROUP BY 1, 2`,
      [auditSince],
    );
    expect(actors.map((actor) => actor.action)).toContain("market.cancel");
    for (const actor of actors) expect(samples.has(actor.actor_user_id)).toBe(true);

    // No member has more than 20 orders waiting, and the book keeps about 12 to 15 prices a side.
    const waiting = await db.query(`SELECT user_id, COUNT(*) AS n FROM market_orders WHERE status = 'open' GROUP BY user_id`);
    for (const member of waiting) expect(Number(member.n)).toBeLessThanOrEqual(MAX_OPEN_ORDERS_PER_HORSE);
    levels.sort((a, b) => a - b);
    expect(levels[Math.floor(levels.length / 2)]).toBeGreaterThanOrEqual(12);
    expect(levels[Math.floor(levels.length / 2)]).toBeLessThanOrEqual(15);
    // They had the room made above: in the span it was made for, or in one that began during the test, which is
    // sized by the typical bar kept with it. Without it, the count of trades above would turn on the time of day.
    expect(state.span?.typical).toBe(ROOMY_SPAN);
  });

  it("let a visitor's own waiting order trade when a sample member meets it", async () => {
    await newSpan();
    const member = await signIn(test.app, DEMO_ACCOUNTS.member, DEMO_PASSWORD);
    // The member bids a quarter dollar above the best bid, where there is room, so theirs is the first order sellers meet.
    const state = newSampleTraderState();
    const random = sequence(7);
    let market: MarketDto = (await member.get("/api/offerings/soda-pop/market").expect(200)).body;
    for (let index = 0; index < 60 && market.asks[0]!.priceCents - market.bids[0]!.priceCents < 50; index += 1) {
      await turns(1, state, random);
      market = (await member.get("/api/offerings/soda-pop/market").expect(200)).body;
    }
    const price = market.bids[0]!.priceCents + 25;
    expect(price).toBeLessThan(market.asks[0]!.priceCents);
    const placed = await member
      .post(`/api/offerings/${offeringId}/orders`)
      .send({ side: "buy", units: 1, limitPriceCents: price, insiderRole: null })
      .expect(201);
    const orderId: string = placed.body.order.id;
    const filled = async () =>
      (await test.ctx.db.query(`SELECT status FROM market_orders WHERE id = $1`, [orderId]))[0]!.status === "filled";
    await turns(300, state, random, filled);
    expect(await filled()).toBe(true);

    const [trade] = await test.ctx.db.query(`SELECT * FROM market_trades WHERE buy_order_id = $1`, [orderId]);
    expect(trade!.taker_side).toBe("sell");
    expect(samples.has(trade!.seller_user_id)).toBe(true);
    // The member sees it among their orders, which is where the trading screen's notice comes from.
    const after: MarketDto = (await member.get("/api/offerings/soda-pop/market").expect(200)).body;
    expect(after.viewer.orders.find((order) => order.id === orderId)).toMatchObject({ status: "filled", unitsFilled: 1 });
  });

  it("start no more trades in a day than the limit", async () => {
    const db = test.ctx.db;
    const takenToday = async () => {
      const day = dateIn(DEFAULT_TIME_ZONE);
      const rows: Row[] = await db.query(
        `SELECT COUNT(*) AS n FROM market_trades
          WHERE offering_id = $1 AND traded_at >= $2 AND traded_at < $3 AND NOT auction
            AND CASE taker_side WHEN 'buy' THEN buyer_user_id ELSE seller_user_id END = ANY($4::uuid[])`,
        [offeringId, startOfDayIn(DEFAULT_TIME_ZONE, day), startOfDayIn(DEFAULT_TIME_ZONE, addCalendarDays(day, 1)), [...samples]],
      );
      return Number(rows[0]!.n);
    };
    await newSpan();
    const start = await takenToday();
    const state = newSampleTraderState();
    const random = sequence(99);
    noteMarketView(Date.now());
    expect(await sampleTradersTick(test.ctx, state, { random, dailyCap: start })).toEqual({ acted: false, reason: "enough for today" });

    for (let index = 0; index < 80; index += 1) {
      noteMarketView(Date.now());
      await sampleTradersTick(test.ctx, state, { random, dailyCap: start + 2 });
    }
    expect(await takenToday()).toBe(start + 2);
  });

  it("go on from where the six-hour span stood when they first traded in it, after a restart", async () => {
    await newSpan();
    // Time stands still here: once the shares at the usual pace are traded, the slower pace allows one more trade.
    const now = Date.now();
    const random = sequence(5);
    const tradesIn = async (state: SampleTraderState, most: number, quietTurns: number) => {
      let made = 0;
      let quiet = 0;
      for (let index = 0; index < most && quiet < quietTurns; index += 1) {
        noteMarketView(now);
        const result = await sampleTradersTick(test.ctx, state, { now, random });
        if (result.acted && result.action === "trade") {
          made += 1;
          quiet = 0;
        } else quiet += 1;
      }
      return made;
    };
    const first = newSampleTraderState();
    expect(await tradesIn(first, 1_000, 60)).toBeGreaterThan(0);
    expect(await getState(test.ctx.db, SPAN_KEY)).toEqual(first.span);
    // The bar grew at the usual pace as far as the first look allows: 60 shares more when it was first seen part way
    // through, else most of a typical bar.
    const traded = await test.ctx.db.query(
      `SELECT COALESCE(SUM(units), 0) AS n FROM market_trades WHERE offering_id = $1 AND traded_at >= $2`,
      [offeringId, first.span!.start],
    );
    expect(Number(traded[0]!.n)).toBeGreaterThanOrEqual(spanLimits(first.span!).slow);

    // A server that restarts starts with a fresh state, in the same span: it carries on from the same first look
    // instead of trading as many shares again.
    const second = newSampleTraderState();
    expect(await tradesIn(second, 100, 100)).toBeLessThanOrEqual(1);
    expect(second.span).toEqual(first.span);
  });

  it("run on a timer that never holds the process open, and stop", () => {
    vi.useFakeTimers();
    try {
      const traders = startSampleTraders(test.ctx);
      expect(vi.getTimerCount()).toBe(1);
      traders.stop();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("measure the newest bar against a typical one, and let a span first seen part way through trade on", () => {
    expect(typicalBar([])).toBe(90);
    expect(typicalBar([10, 20, 30, 40, 1_000])).toBe(40);
    expect(spanLimits({ from: 0, size: 50 })).toEqual({ slow: 30, full: 50 });
    expect(spanLimits({ from: 40, size: 50 })).toEqual({ slow: 100, full: 130 });
    expect(spanLimits({ from: 40, size: 500 })).toEqual({ slow: 300, full: 500 });
  });

  it("clear away their own orders cancelled without trading, once a few days old, and nobody else's", async () => {
    const db = test.ctx.db;
    // An order of the member visitors sign in as, cancelled without trading.
    const member = await signIn(test.app, DEMO_ACCOUNTS.member, DEMO_PASSWORD);
    const book: MarketDto = (await member.get("/api/offerings/soda-pop/market").expect(200)).body;
    const placed = await member
      .post(`/api/offerings/${offeringId}/orders`)
      .send({ side: "buy", units: 1, limitPriceCents: book.bids.at(-1)!.priceCents - 25, insiderRole: null })
      .expect(201);
    const visitors: string = placed.body.order.id;
    await member.post(`/api/orders/${visitors}/cancel`).send({}).expect(200);
    // The sample members' orders they cancelled in the turns above: most never traded, some traded part of their shares.
    const theirs = (filled: string) =>
      db.query(
        `SELECT id FROM market_orders WHERE user_id = ANY($1::uuid[]) AND status = 'cancelled' AND ${filled} AND closed_at > now() - interval '1 day'
          ORDER BY seq LIMIT 6`,
        [[...samples]],
      );
    const [young, ...old] = (await theirs("units_filled = 0")).map((order) => order.id as string);
    expect(old).toHaveLength(5);
    const partly = (await theirs("units_filled > 0")).map((order) => order.id as string).slice(0, 1);
    // Four days pass for all but one.
    const aged = [...old, visitors, ...partly];
    await db.query(
      `UPDATE market_orders SET created_at = created_at - interval '4 days', closed_at = closed_at - interval '4 days' WHERE id = ANY($1::uuid[])`,
      [aged],
    );
    await db.query(`UPDATE audit_log SET created_at = created_at - interval '4 days' WHERE detail->>'orderId' = ANY($1::text[])`, [aged]);
    const lines = async (orders: string[]) =>
      Number(
        (
          await db.query(
            `SELECT COUNT(*) AS n FROM audit_log WHERE action IN ('market.order', 'market.cancel') AND detail->>'orderId' = ANY($1::text[])`,
            [orders],
          )
        )[0]!.n,
      );
    expect(await lines(old)).toBe(10);
    const kept = [young!, visitors, ...partly];
    const keptLines = await lines(kept);
    const trades = await highestSeq("market_trades");

    const noMarket: AppContext = { ...test.ctx, config: { ...test.ctx.config, practiceMarket: false } };
    expect(await pruneSampleOrders(noMarket)).toBe(0);
    expect(await pruneSampleOrders(test.ctx)).toBeGreaterThanOrEqual(5);
    const left = await db.query(`SELECT id FROM market_orders WHERE id = ANY($1::uuid[])`, [[...old, ...kept]]);
    expect(left.map((order) => order.id).sort()).toEqual([...kept].sort());
    expect(await lines(old)).toBe(0);
    expect(await lines(kept)).toBe(keptLines);
    expect(await highestSeq("market_trades")).toBe(trades);
    expect(await pruneSampleOrders(test.ctx)).toBe(0);
  });
});

describe("sample members after the price moves a long way", () => {
  // A race win or a payout moves the band the sample members trade in (after the win, the stable's offer stands below
  // the new price, in the way of new bids, until it is taken); a large sale at a low price takes every bid and leaves
  // what is left of it waiting below the band, where nothing of a visitor's is taken: it is cleared away once it has
  // stood five minutes. After each, they trade on, inside the band, with a full book again.
  // Each starts in a six-hour span nobody has watched yet, so the newest bar does not hold them back.
  let stable: Awaited<ReturnType<typeof signIn>>;
  const state = newSampleTraderState();
  const random = sequence(777);
  const bookValue = async () => (await bookValuePerShare(test.ctx.db, (await findOfferingRow(test.ctx.db, { slug: "soda-pop" }))!))!;

  async function tradeOn() {
    await newSpan();
    state.span = null;
    state.nextTradeAt = 0;
    const results = await turns(300, state, random);
    const band = sampleBand(await bookValue());
    const inBand = (price: number) => price >= band.lowCents && price <= band.highCents;
    expect(results.filter((result) => result.acted && result.action === "trade" && inBand(result.priceCents)).length).toBeGreaterThan(0);
    const levels = await test.ctx.db.query(
      `SELECT side, COUNT(DISTINCT limit_price_cents) AS n FROM market_orders
        WHERE offering_id = $1 AND status = 'open' AND limit_price_cents BETWEEN $2 AND $3 GROUP BY side ORDER BY side`,
      [offeringId, band.lowCents, band.highCents],
    );
    expect(levels.map((side) => [side.side, Number(side.n) >= 12])).toEqual([
      ["buy", true],
      ["sell", true],
    ]);
  }

  beforeAll(async () => {
    stable = await signIn(test.app, DEMO_ACCOUNTS.stable, DEMO_PASSWORD);
    await newSpan();
    await turns(100, state, random);
  }, 60_000);

  it("trade on after a race win", async () => {
    const before = await bookValue();
    await stable
      .post(`/api/manage/offerings/${offeringId}/races`)
      .send({
        raceDate: today(),
        track: "Turfway Park",
        raceName: null,
        raceClass: "allowance",
        surface: "dirt",
        distance: "6 furlongs",
        purseCents: 4_000_000,
        fieldSize: 9,
        finishPosition: 1,
        deadHeatCount: 1,
        jockeyName: null,
        claimingPriceCents: null,
        notes: null,
      })
      .expect(201);
    expect(await bookValue()).toBeGreaterThan(before + 1_000);
    await tradeOn();
  }, 120_000);

  it("trade on after a payout", async () => {
    const before = await bookValue();
    await stable
      .post(`/api/manage/offerings/${offeringId}/distributions`)
      .send({ declaredOn: today(), totalCents: 1_500_000, memo: "Payout from the last win", kind: "earnings" })
      .expect(201);
    expect(await bookValue()).toBeLessThan(before - 1_000);
    await tradeOn();
  }, 120_000);

  it("trade on after the stable sells 150 shares down to $80", async () => {
    // $80 is below the band: the sale takes every bid, and nothing of what is left of it is taken there.
    expect(8_000).toBeLessThan(sampleBand(await bookValue()).lowCents);
    const sold = await stable
      .post(`/api/offerings/${offeringId}/orders`)
      .send({ side: "sell", units: 150, limitPriceCents: 8_000 })
      .expect(201);
    expect(sold.body.unitsTraded).toBeGreaterThan(0);
    const left = async () =>
      (await test.ctx.db.query(`SELECT status, cancel_reason, units_filled FROM market_orders WHERE id = $1`, [sold.body.order.id]))[0]!;
    const results = await turns(40, state, random);
    expect(results.some((result) => result.acted && result.action === "trade")).toBe(false);
    expect(await left()).toEqual({ status: "open", cancel_reason: null, units_filled: sold.body.unitsTraded });
    // Once it has stood five minutes it is cleared away, with the reason its owner reads, and the book forms again.
    await test.ctx.db.query(`UPDATE market_orders SET created_at = created_at - interval '5 minutes' WHERE id = $1`, [sold.body.order.id]);
    await tradeOn();
    expect(await left()).toEqual({ status: "cancelled", cancel_reason: CLEARED_REASON, units_filled: sold.body.unitsTraded });
  }, 120_000);

  it("leave a visitor's order far outside the band untaken, and trade on once it is gone", async () => {
    const { db } = test.ctx;
    const band = sampleBand(await bookValue());
    const before = await highestSeq("market_trades");
    /** Take away every order waiting on one side, so a visitor's order there has nothing to meet. */
    const clear = async (side: "buy" | "sell") => {
      const waiting = await db.query(`SELECT id, user_id FROM market_orders WHERE offering_id = $1 AND status = 'open' AND side = $2`, [
        offeringId,
        side,
      ]);
      for (const order of waiting) await cancelOrder(test.ctx, (await findUserById(db, order.user_id))!, order.id);
    };
    /** The visitor's order waits through the sample members' turns, untouched, and is then taken away. */
    const waitsUntaken = async (orderId: string) => {
      await newSpan();
      state.span = null;
      state.nextTradeAt = 0;
      const results = await turns(40, state, random);
      expect(results.some((result) => result.acted && result.action === "trade")).toBe(false);
      const order = (await db.query(`SELECT user_id, status, units_filled FROM market_orders WHERE id = $1`, [orderId]))[0]!;
      expect(order).toMatchObject({ status: "open", units_filled: 0 });
      await cancelOrder(test.ctx, (await findUserById(db, order.user_id))!, orderId);
    };

    // The stable offers shares at $1 with nothing bid.
    await clear("buy");
    const offer = await stable
      .post(`/api/offerings/${offeringId}/orders`)
      .send({ side: "sell", units: 10, limitPriceCents: 100 })
      .expect(201);
    expect(offer.body.unitsTraded).toBe(0);
    expect(100).toBeLessThan(band.lowCents);
    await waitsUntaken(offer.body.order.id);

    // The member visitors sign in as bids $500 with nothing offered.
    await clear("sell");
    const member = await signIn(test.app, DEMO_ACCOUNTS.member, DEMO_PASSWORD);
    const bid = await member
      .post(`/api/offerings/${offeringId}/orders`)
      .send({ side: "buy", units: 2, limitPriceCents: 50_000, insiderRole: null })
      .expect(201);
    expect(bid.body.unitsTraded).toBe(0);
    expect(50_000).toBeGreaterThan(band.highCents);
    await waitsUntaken(bid.body.order.id);

    const outside = await db.query(
      `SELECT COUNT(*) AS n FROM market_trades WHERE offering_id = $1 AND seq > $2 AND (price_cents < $3 OR price_cents > $4)`,
      [offeringId, before, band.lowCents, band.highCents],
    );
    expect(Number(outside[0]!.n)).toBe(0);
    await tradeOn();
  }, 120_000);
});

describe("a first run of the sample history that stops part way", () => {
  it("is carried on by a later start, one at a time: the history up to today, orders waiting, the sample members trading", async () => {
    const other = await createTestApp({ sampleTraders: true });
    try {
      const db = other.ctx.db;
      expect(await seedDemo(other.ctx)).toBe(true);
      const sodaPop = (await findOfferingRow(db, { slug: "soda-pop" }))!.id;
      const count = async (sql: string) => Number((await db.query(sql, [sodaPop]))[0]!.n);
      const tradesMade = () => count(`SELECT COUNT(*) AS n FROM market_trades WHERE offering_id = $1`);
      const ordersWaiting = () => count(`SELECT COUNT(*) AS n FROM market_orders WHERE offering_id = $1 AND status = 'open'`);
      const lastTrade = async () =>
        (
          await db.query(
            `SELECT seq, traded_at, price_cents FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC, seq DESC LIMIT 1`,
            [sodaPop],
          )
        )[0]!;
      const userId = async (email: string) => (await db.query(`SELECT id FROM users WHERE email = $1`, [email]))[0]!.id as string;
      const [sam, dana] = [await userId(DEMO_ACCOUNTS.member), await userId(DEMO_ACCOUNTS.stable)];
      const samBids = () =>
        db.query(`SELECT id FROM market_orders WHERE offering_id = $1 AND user_id = $2 AND status = 'open' AND side = 'buy'`, [
          sodaPop,
          sam,
        ]);
      // Several servers can share a database server, but only one at a time can have the embedded database open.
      const shared = db.kind !== "pglite";

      // The first run fails part way, as when the database connection drops: here after `after` steps.
      const failing = (after: number): AppContext => {
        let steps = 0;
        return {
          ...other.ctx,
          db: {
            ...db,
            tx: (work) => {
              steps += 1;
              if (steps > after) throw new Error("The connection dropped.");
              return db.tx(work);
            },
          },
        };
      };
      await expect(seedDemoMarket(failing(300))).rejects.toThrow("The connection dropped.");
      const made = await tradesMade();
      expect(made).toBeGreaterThan(100);
      expect(await ordersWaiting()).toBe(0);
      expect(await getState(db, "demo_market")).toMatchObject({ run: expect.any(String) });
      noteMarketView(Date.now());
      expect(await sampleTradersTick(other.ctx, newSampleTraderState(), { random: sequence(3) })).toEqual({
        acted: false,
        reason: "no sample history",
      });

      // Until the history is in, members' orders are refused, on the web and through programs: its trades would meet them.
      const member = await signIn(other.app, DEMO_ACCOUNTS.member, DEMO_PASSWORD);
      const refused = await member
        .post(`/api/offerings/${sodaPop}/orders`)
        .send({ side: "sell", units: 1, limitPriceCents: 9_500 })
        .expect(409);
      expect(refused.body.error.message).toBe(SAMPLE_TRADES_UNDER_WAY);
      const key: string = (await member.post("/api/account/api-keys").send({ name: "Practice", trade: true }).expect(201)).body.secret;
      const program = await request(other.app)
        .post("/mcp/member")
        .set("Accept", "application/json, text/event-stream")
        .set("Authorization", `Bearer ${key}`)
        .send({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "place_order", arguments: { slug: "soda-pop", side: "sell", shares: 1, limit_price: 95 } },
        })
        .expect(200);
      expect(program.body.result).toMatchObject({ isError: true, content: [{ type: "text", text: SAMPLE_TRADES_UNDER_WAY }] });

      // The server tries again (server.ts), and takes its own run over at once, on either database: it knows the run
      // stopped. Here that fails part way too.
      const firstStopped = await lastTrade();
      await expect(seedDemoMarket(failing(150))).rejects.toThrow("The connection dropped.");
      const more = await tradesMade();
      expect(more).toBeGreaterThan(made + 50);
      const carried = await db.query(`SELECT traded_at FROM market_trades WHERE offering_id = $1 AND seq > $2`, [
        sodaPop,
        firstStopped.seq,
      ]);
      expect(carried).toHaveLength(more - made);
      for (const trade of carried) expect(Date.parse(trade.traded_at)).toBeGreaterThan(Date.parse(firstStopped.traded_at));

      // A run another server began, as one restarted part way leaves: on a database server another start leaves it alone
      // while it may still be going on, and takes it over once nothing has been heard from it for minutes. On the
      // embedded database it is taken over at once.
      await db.query(`UPDATE platform_state SET value = jsonb_set(value, '{run}', to_jsonb('another server'::text)) WHERE key = $1`, [
        "demo_market",
      ]);
      if (shared) {
        expect(await seedDemoMarket(other.ctx)).toBe(false);
        expect(await tradesMade()).toBe(more);
        await db.query(
          `UPDATE platform_state SET value = jsonb_set(value, '{beatAt}', to_jsonb(now() - interval '5 minutes')) WHERE key = $1`,
          ["demo_market"],
        );
      }
      // Two starts at once: one of them carries the history on from just after its last trade, up to a few minutes ago.
      const stopped = await lastTrade();
      expect((await Promise.all([seedDemoMarket(other.ctx), seedDemoMarket(other.ctx)])).sort()).toEqual([false, true]);
      expect(await getState(db, "demo_market")).toBe(true);
      const all = await tradesMade();
      expect(all).toBeGreaterThan(made + 500);
      const added = await db.query(`SELECT traded_at FROM market_trades WHERE offering_id = $1 AND seq > $2`, [sodaPop, stopped.seq]);
      expect(added).toHaveLength(all - more);
      for (const trade of added) expect(Date.parse(trade.traded_at)).toBeGreaterThan(Date.parse(stopped.traded_at));
      expect(Date.now() - Date.parse((await lastTrade()).traded_at)).toBeLessThan(86_400_000);
      const since = Date.now() - 21 * 86_400_000;
      expect((await marketCandles(db, sodaPop, "6h")).filter((candle) => Date.parse(candle.start) >= since).length).toBeGreaterThanOrEqual(
        60,
      );
      const market: MarketDto = (await request(other.app).get("/api/offerings/soda-pop/market").expect(200)).body;
      expect(market.bids.length).toBeGreaterThanOrEqual(12);
      expect(market.asks.length).toBeGreaterThanOrEqual(12);
      expect(await samBids()).toHaveLength(1);
      expect(await seedDemoMarket(other.ctx)).toBe(false);

      // Earlier code marked a run "started", with no time: on a database server it is left alone while the market has
      // been busy lately, and carried on once it has been quiet for a few minutes; on the embedded database at once.
      // This one stopped with the other members' orders gone and a member's bid waiting where the run's lowest offer
      // goes: that offer, which would meet the bid, is left out, and the bid waits on.
      await setState(db, "demo_market", "started");
      const others = await db.query(
        `SELECT id, user_id FROM market_orders WHERE offering_id = $1 AND status = 'open' AND NOT (user_id = ANY($2::uuid[]))`,
        [sodaPop, [sam, dana]],
      );
      for (const order of others) await cancelOrder(other.ctx, (await findUserById(db, order.user_id))!, order.id);
      const lowestOffer = Math.max(Math.round(Number((await lastTrade()).price_cents) / 25) * 25, 25) + 25;
      const waiting = await placeOrder(
        other.ctx,
        (await findUserById(db, sam))!,
        sodaPop,
        { side: "buy", units: 1, limitPriceCents: lowestOffer, insiderRole: null },
        "web",
      );
      expect(waiting.unitsTraded).toBe(0);
      if (shared) {
        expect(await seedDemoMarket(other.ctx)).toBe(false);
        await db.query(`UPDATE audit_log SET created_at = created_at - interval '5 minutes' WHERE entity_id = $1`, [sodaPop]);
      }
      expect(await seedDemoMarket(other.ctx)).toBe(true);
      expect(await getState(db, "demo_market")).toBe(true);
      expect(await tradesMade()).toBeGreaterThanOrEqual(all);
      const bid = await db.query(`SELECT status, units_filled FROM market_orders WHERE id = $1`, [waiting.order.id]);
      expect(bid[0]).toMatchObject({ status: "open", units_filled: 0 });
      const book = await db.query(
        `SELECT side, COUNT(DISTINCT limit_price_cents) AS n, MIN(limit_price_cents) AS low FROM market_orders
          WHERE offering_id = $1 AND status = 'open' GROUP BY side ORDER BY side`,
        [sodaPop],
      );
      expect(Number(book[0]!.n)).toBeGreaterThanOrEqual(12);
      expect(Number(book[1]!.n)).toBeGreaterThanOrEqual(12);
      expect(Number(book[1]!.low)).toBeGreaterThan(lowestOffer);
      expect(await samBids()).toHaveLength(2);

      // And the sample members trade.
      const results = await turns(40, newSampleTraderState(), sequence(11), undefined, other.ctx);
      expect(results.some((result) => result.acted && result.action === "trade")).toBe(true);
    } finally {
      await other.close();
    }
  }, 240_000);
});
