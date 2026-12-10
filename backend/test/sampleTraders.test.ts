/**
 * The sample market: three busy weeks of history, then sample members who keep
 * trading while someone watches. They act only when they should, only for
 * themselves, and within the practice market's rules.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { addCalendarDays, dateIn, DEFAULT_TIME_ZONE, MAX_OPEN_ORDERS_PER_HORSE, startOfDayIn, type MarketDto } from "@sodapop/shared";
import type { AppContext } from "../src/context.ts";
import type { Row } from "../src/db/index.ts";
import { findOfferingRow } from "../src/offerings/read.ts";
import { setState } from "../src/platform.ts";
import { DEMO_ACCOUNTS, DEMO_LOGINS } from "../src/seed/accounts.ts";
import { seedDemo } from "../src/seed/demo.ts";
import { seedDemoMarket } from "../src/seed/demoMarket.ts";
import {
  lastMarketView,
  newSampleTraderState,
  noteMarketView,
  sampleBand,
  sampleTradersTick,
  startSampleTraders,
  WATCH_MS,
  type SampleTraderState,
} from "../src/seed/sampleTraders.ts";
import { marketCandles } from "../src/services/market.ts";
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
async function turns(count: number, state: SampleTraderState, random: () => number, after?: () => Promise<boolean | void>) {
  const results = [];
  for (let index = 0; index < count; index += 1) {
    const now = Date.now();
    noteMarketView(now);
    results.push(await sampleTradersTick(test.ctx, state, { now, random }));
    if (after && (await after())) break;
  }
  return results;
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
    // Orders wait on both sides, the sample member's bid among them.
    const market: MarketDto = (await request(test.app).get("/api/offerings/soda-pop/market").expect(200)).body;
    expect(market.bids.length).toBeGreaterThanOrEqual(5);
    expect(market.asks.length).toBeGreaterThanOrEqual(5);
    const member = await signIn(test.app, DEMO_ACCOUNTS.member, DEMO_PASSWORD);
    const mine: MarketDto = (await member.get("/api/offerings/soda-pop/market").expect(200)).body;
    expect(mine.viewer.orders.filter((order) => order.status === "open").map((order) => order.side)).toEqual(["buy"]);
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

    // No member has more than 20 orders waiting, and the book keeps about 5 to 7 prices a side.
    const waiting = await db.query(`SELECT user_id, COUNT(*) AS n FROM market_orders WHERE status = 'open' GROUP BY user_id`);
    for (const member of waiting) expect(Number(member.n)).toBeLessThanOrEqual(MAX_OPEN_ORDERS_PER_HORSE);
    levels.sort((a, b) => a - b);
    expect(levels[Math.floor(levels.length / 2)]).toBeGreaterThanOrEqual(5);
    expect(levels[Math.floor(levels.length / 2)]).toBeLessThanOrEqual(7);
  });

  it("let a visitor's own waiting order trade when a sample member meets it", async () => {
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
});
