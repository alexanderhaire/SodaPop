/**
 * The sample members' rules that take minutes, hours or days to show: what a
 * visitor's order can take from them, the far-off orders cleared out of their
 * way, and the pace of a six-hour span.
 *
 * Time is simulated here. Only Date is faked, and the embedded database's own
 * clock follows it, so these tests always run on the embedded database. The
 * sample history is made once, at half past ten on a Friday morning in New
 * York; each test then starts from its own copy of that database at noon, as
 * a six-hour span begins.
 */

import { PGlite, type Transaction } from "@electric-sql/pglite";
import type { Express } from "express";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.ts";
import { ensureAdmin } from "../src/auth.ts";
import { loadConfig, type Config } from "../src/config.ts";
import type { AppContext } from "../src/context.ts";
import type { Db, Queryable, Row } from "../src/db/index.ts";
import { migrate } from "../src/db/migrate.ts";
import { today } from "../src/lib/dates.ts";
import { findOfferingRow } from "../src/offerings/read.ts";
import { getState } from "../src/platform.ts";
import { DEMO_ACCOUNTS, DEV_DEMO_PASSWORD } from "../src/seed/accounts.ts";
import { seedDemo } from "../src/seed/demo.ts";
import { seedDemoMarket } from "../src/seed/demoMarket.ts";
import {
  LEVELS,
  newSampleTraderState,
  noteMarketView,
  PREMIUM,
  sampleBand,
  sampleTradersTick,
  spanLimits,
  TURN_MS,
  typicalBar,
  type SampleTraderState,
  type TickResult,
} from "../src/seed/sampleTraders.ts";
import {
  CLEAR_AFTER_MS,
  CLEARED_REASON,
  FLOOR_SHARES,
  FORGET_MS,
  MEMBERS_FRESH_MS,
  SPAN_BARGAIN_SHARES,
  TYPICAL_KEY,
  USUAL_PREMIUM,
} from "../src/seed/sampleTraders.ts";
import { marketCandles } from "../src/services/market.ts";
import { bookValuePerShare } from "../src/services/value.ts";
import { ADMIN, signIn, type Agent } from "./helpers.ts";

/** Half past ten on a Friday morning in New York: the sample history is made then. */
const SEEDED_AT = Date.parse("2026-12-11T15:30:00Z");
/** Noon that day, when a six-hour span starts. */
const NOON = Date.parse("2026-12-11T17:00:00Z");
const MINUTE = 60_000;
const SPAN_MS = 6 * 60 * MINUTE;
const DAY_MS = 24 * 60 * MINUTE;

// --- a database that can be copied ------------------------------------------------------------------

// As src/db/pglite.ts reads them: BIGINT and NUMERIC as numbers, DATE as text.
const parsers = {
  20: (value: string) => Number(value),
  1700: (value: string) => Number(value),
  1082: (value: string) => value,
};

function over(client: PGlite | Transaction): Queryable {
  return {
    async query<T extends Row = Row>(sql: string, params: readonly unknown[] = []) {
      return (await client.query<T>(sql, params as unknown[], { parsers })).rows;
    },
    async exec(sql: string) {
      await client.exec(sql);
    },
  };
}

/** The application's database interface over an embedded database this file holds, so it can be copied. */
function dbOver(client: PGlite): Db {
  return {
    kind: "pglite",
    ...over(client),
    async tx(fn) {
      return client.transaction((transaction) => fn(over(transaction))) as Promise<Awaited<ReturnType<typeof fn>>>;
    },
    async close() {
      await client.close();
    },
  };
}

const config: Config = {
  ...loadConfig({
    NODE_ENV: "test",
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    UPLOAD_DIR: `/tmp/sodapop-test-uploads-${process.pid}-rules`,
  }),
  sampleTraders: true,
};

/** The database with the sample history in it, as made at SEEDED_AT. */
let seeded: Blob;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(SEEDED_AT);
  const client = new PGlite();
  await client.waitReady;
  const db = dbOver(client);
  await migrate(db);
  const ctx: AppContext = { db, config };
  createApp(ctx);
  await ensureAdmin(ctx);
  expect(await seedDemo(ctx)).toBe(true);
  expect(await seedDemoMarket(ctx)).toBe(true);
  seeded = await client.dumpDataDir("none");
  await db.close();
}, 240_000);
afterAll(() => {
  vi.useRealTimers();
});

// --- one test's market ------------------------------------------------------------------------------

interface Scene {
  ctx: AppContext;
  app: Express;
  offeringId: string;
  /** The simulated time, in milliseconds since 1970. */
  at: number;
  state: SampleTraderState;
  /** The sample members' luck, and the time between their turns: the same numbers every run. */
  random: () => number;
  pacing: () => number;
  id: Record<"ana" | "marcus" | "priya" | "reed" | "sam" | "dana", string>;
  samples: Set<string>;
  close(): Promise<void>;
}

let s: Scene;
let opened: Scene[] = [];
afterEach(async () => {
  for (const scene of opened) await scene.close();
  opened = [];
});

/** The same numbers every run. */
function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

/** A copy of the seeded database at noon, with nothing done in it yet. */
async function open(seed: number): Promise<Scene> {
  vi.setSystemTime(NOON);
  const client = new PGlite({ loadDataDir: seeded });
  await client.waitReady;
  const db = dbOver(client);
  const ctx: AppContext = { db, config };
  const app = createApp(ctx);
  const offeringId: string = (await findOfferingRow(db, { slug: "soda-pop" }))!.id;
  const users = new Map((await db.query(`SELECT id, email FROM users`)).map((user) => [user.email as string, user.id as string]));
  const id = {
    ana: users.get("ana@sodapop.test")!,
    marcus: users.get("marcus@sodapop.test")!,
    priya: users.get("priya@sodapop.test")!,
    reed: users.get("reed@sodapop.test")!,
    sam: users.get(DEMO_ACCOUNTS.member)!,
    dana: users.get(DEMO_ACCOUNTS.stable)!,
  };
  s = {
    ctx,
    app,
    offeringId,
    at: NOON,
    state: newSampleTraderState(),
    random: sequence(seed),
    pacing: sequence(seed + 1_000),
    id,
    samples: new Set([id.ana, id.marcus, id.priya, id.reed]),
    close: () => db.close(),
  };
  opened.push(s);
  return s;
}

/** Time passes with no turn: nobody is watching, and a turn then does nothing. */
function pass(ms: number): void {
  s.at += ms;
  vi.setSystemTime(s.at);
}

/** One turn of the sample members with someone watching: 6 to 20 seconds after the one before, as the timer's are, or after `gapMs`. */
async function turn(gapMs?: number): Promise<TickResult> {
  pass(gapMs ?? TURN_MS.least + Math.floor(s.pacing() * (TURN_MS.most - TURN_MS.least)));
  noteMarketView(s.at);
  return sampleTradersTick(s.ctx, s.state, { now: s.at, random: s.random });
}

/** Turns for so long, or until `enough` says so after one of them. */
async function turnsFor(ms: number, enough?: (result: TickResult) => Promise<boolean> | boolean): Promise<TickResult[]> {
  const until = s.at + ms;
  const results: TickResult[] = [];
  while (s.at + TURN_MS.most <= until) {
    const result = await turn();
    results.push(result);
    if (enough && (await enough(result))) break;
  }
  return results;
}

const member = () => signIn(s.app, DEMO_ACCOUNTS.member, DEV_DEMO_PASSWORD);
const stable = () => signIn(s.app, DEMO_ACCOUNTS.stable, DEV_DEMO_PASSWORD);

/** A visitor's limit order, placed as the trading screen places it. */
async function order(agent: Agent, side: "buy" | "sell", units: number, limitPriceCents: number) {
  const body = side === "buy" ? { side, units, limitPriceCents, insiderRole: null } : { side, units, limitPriceCents };
  const placed = await agent.post(`/api/offerings/${s.offeringId}/orders`).send(body).expect(201);
  return placed.body as { order: { id: string; status: string }; unitsTraded: number };
}

interface Trade {
  seq: number;
  priceCents: number;
  units: number;
  buyer: string;
  seller: string;
  /** Whose order started it, and whose was waiting. */
  taker: string;
  maker: string;
  takerSide: "buy" | "sell";
  at: number;
}

const lastTrade = async () => Number((await s.ctx.db.query(`SELECT COALESCE(MAX(seq), 0) AS seq FROM market_trades`))[0]!.seq);

async function tradesAfter(seq: number): Promise<Trade[]> {
  const rows = await s.ctx.db.query(
    `SELECT seq, price_cents, units, buyer_user_id, seller_user_id, taker_side, traded_at FROM market_trades
      WHERE offering_id = $1 AND seq > $2 ORDER BY seq`,
    [s.offeringId, seq],
  );
  return rows.map((row) => {
    const buying = row.taker_side === "buy";
    return {
      seq: Number(row.seq),
      priceCents: Number(row.price_cents),
      units: Number(row.units),
      buyer: row.buyer_user_id,
      seller: row.seller_user_id,
      taker: buying ? row.buyer_user_id : row.seller_user_id,
      maker: buying ? row.seller_user_id : row.buyer_user_id,
      takerSide: row.taker_side,
      at: new Date(row.traded_at).getTime(),
    };
  });
}

/** The trades a sample member's order started. */
const theirs = (trades: Trade[]) => trades.filter((trade) => s.samples.has(trade.taker));

async function holdings(): Promise<Map<string, number>> {
  const rows = await s.ctx.db.query(`SELECT user_id, units FROM holdings WHERE offering_id = $1`, [s.offeringId]);
  return new Map(rows.map((row) => [row.user_id as string, Number(row.units)]));
}

/** The prices on a side where a sample member's own order waits: in all, or inside a band. */
async function ownPrices(side: "buy" | "sell", band = { lowCents: 0, highCents: 2_000_000_000 }): Promise<number> {
  const [row] = await s.ctx.db.query(
    `SELECT COUNT(DISTINCT limit_price_cents) AS n FROM market_orders
      WHERE offering_id = $1 AND status = 'open' AND side = $2 AND user_id = ANY($3::uuid[]) AND limit_price_cents BETWEEN $4 AND $5`,
    [s.offeringId, side, [...s.samples], band.lowCents, band.highCents],
  );
  return Number(row!.n);
}

/** The best price waiting on a side, anyone's. */
async function best(side: "buy" | "sell"): Promise<number> {
  const [row] = await s.ctx.db.query(
    `SELECT ${side === "buy" ? "MAX" : "MIN"}(limit_price_cents) AS price FROM market_orders
      WHERE offering_id = $1 AND status = 'open' AND side = $2`,
    [s.offeringId, side],
  );
  return Number(row!.price);
}

const bookValue = async () => (await bookValuePerShare(s.ctx.db, (await findOfferingRow(s.ctx.db, { slug: "soda-pop" }))!))!;

const orderNow = async (id: string) =>
  (await s.ctx.db.query(`SELECT status, cancel_reason, units, units_filled, closed_at FROM market_orders WHERE id = $1`, [id]))[0]!;

/** After a far-off order is cleared, both sides trade again: a sample member's order buys, and one sells, inside the band. */
async function bothSidesTrade(within: number): Promise<{ boughtAfter: number | null; soldAfter: number | null }> {
  const from = await lastTrade();
  const start = s.at;
  const band = sampleBand(await bookValue());
  let boughtAfter: number | null = null;
  let soldAfter: number | null = null;
  await turnsFor(within, (result) => {
    if (result.acted && result.action === "trade") {
      expect(result.priceCents).toBeGreaterThanOrEqual(band.lowCents);
      expect(result.priceCents).toBeLessThanOrEqual(band.highCents);
      if (result.side === "buy") boughtAfter ??= s.at - start;
      else soldAfter ??= s.at - start;
    }
    return boughtAfter !== null && soldAfter !== null;
  });
  const trades = await tradesAfter(from);
  expect(trades.length).toBe(theirs(trades).length);
  return { boughtAfter, soldAfter };
}

/** A race as the stable records it; each test adds how it went. */
const RACE = {
  track: "Turfway Park",
  raceName: null,
  surface: "dirt",
  distance: "6 furlongs",
  fieldSize: 9,
  deadHeatCount: 1,
  jockeyName: null,
  notes: null,
};

// --- what a visitor's order can take ----------------------------------------------------------------

describe("a visitor's large bid above the fair price, inside the band", () => {
  it("is sold into only as far as each span allows, and never below a sample member's floor", async () => {
    await open(21);
    const sam = await member();
    await turn();
    const band = sampleBand(await bookValue());
    // A bid for 5,000 shares at the top of the band: inside it, and above any fair price. It takes every offer
    // waiting in the book at once, as any order may, and the rest of it waits there, the best bid. No offer of the
    // sample members' can go above it inside the band, so from here on the only trades are their sales into it.
    const price = band.highCents;
    expect(price).toBeGreaterThan(s.state.fairCents!);
    const bid = await order(sam, "buy", 5_000, price);
    expect(bid.order.status).toBe("open");
    expect(await ownPrices("sell")).toBe(0);
    const held = await holdings();
    const atOrAbove = [...s.samples].filter((id) => held.get(id)! >= FLOOR_SHARES);
    const under = [...s.samples].filter((id) => held.get(id)! < FLOOR_SHARES);
    expect(atOrAbove.length).toBeGreaterThan(0);
    expect(under.some((id) => held.get(id)! > 0)).toBe(true);

    // Span after span with the bid standing, until nobody has a share left above their floor.
    const now = new Map(held);
    const gains: number[] = [];
    let from = await lastTrade();
    for (let index = 0; index < 8 && atOrAbove.some((id) => now.get(id)! > FLOOR_SHARES); index += 1) {
      const start = NOON + index * SPAN_MS;
      if (index === 0) {
        // In the first, the turns come as the timer's do for a quarter of an hour, and then the server restarts:
        // the span's allowance is counted from its trades, so it does not start again.
        await turnsFor(15 * MINUTE);
        s.state = newSampleTraderState();
      }
      // Four minutes apart from then on: the slower pace of a span lets a trade through no more often than every two.
      while (s.at + 4 * MINUTE < start + SPAN_MS) await turn(4 * MINUTE);
      const span = s.state.span!;
      expect(span.start).toBe(new Date(start).toISOString());
      const trades = await tradesAfter(from);
      from = await lastTrade();
      const sold = trades.filter((trade) => trade.maker === s.id.sam);
      expect(sold).toEqual(trades);
      const gained = sold.reduce((sum, trade) => sum + trade.units, 0);
      gains.push(gained);
      // No more than the span allows: its allowance in lots, or its own count of small trades where that is more.
      expect(gained).toBeLessThanOrEqual(Math.max(SPAN_BARGAIN_SHARES, spanLimits(span).full));
      let taken = 0;
      for (const trade of sold) {
        expect(s.samples.has(trade.seller)).toBe(true);
        // Lots of more than one share come only while the allowance lasts, and never take the count past it.
        taken += trade.units;
        if (trade.units > 1) expect(taken).toBeLessThanOrEqual(SPAN_BARGAIN_SHARES);
        // And no sale leaves its seller with fewer shares than the floor.
        now.set(trade.seller, now.get(trade.seller)! - trade.units);
        expect(now.get(trade.seller)).toBeGreaterThanOrEqual(FLOOR_SHARES);
      }
      if (index === 0) expect(sold.some((trade) => trade.units > 1)).toBe(true);
    }
    const after = await holdings();
    expect(gains.length).toBeGreaterThan(1);
    expect(gains[0]).toBeGreaterThanOrEqual(SPAN_BARGAIN_SHARES);
    expect(after.get(s.id.sam)! - held.get(s.id.sam)!).toBe(gains.reduce((sum, gained) => sum + gained, 0));
    // Every sample member who held the floor or more when the bid began to wait has sold down to it and no further,
    // and one who held less has sold nothing. It was the floor that stopped them: the last span's allowance was not
    // spent, and that span went on to its end with the bid still standing.
    for (const id of atOrAbove) expect(after.get(id)).toBe(FLOOR_SHARES);
    for (const id of under) expect(after.get(id)).toBe(held.get(id));
    expect(gains.at(-1)).toBeLessThan(SPAN_BARGAIN_SHARES);
    expect((await orderNow(bid.order.id)).status).toBe("open");
  }, 180_000);
});

// --- far-off orders ---------------------------------------------------------------------------------

describe("a visitor's order left where a side of the book cannot form", () => {
  /** An order the housekeeping cancelled at that time, as its row then reads. */
  const clearedAt = (at: number) => ({ status: "cancelled", cancel_reason: CLEARED_REASON, closed_at: new Date(at) });

  /** The turns from when far-off orders were placed until both have been dealt with, and what each turn did. */
  async function untilCleared(placedAt: number, visitor: string) {
    const turns: { at: number; result: TickResult }[] = [];
    while (s.at < placedAt + CLEAR_AFTER_MS + 2 * TURN_MS.most) turns.push({ result: await turn(), at: s.at });
    const cleared = turns.filter(({ result }) => result.acted && result.action === "tidy" && result.memberId === visitor);
    const firstDue = turns.findIndex(({ at }) => at - placedAt >= CLEAR_AFTER_MS);
    return { turns, cleared, firstDue };
  }

  it("clear a bid far above the band after five minutes, one order a turn, and trade both ways again", async () => {
    await open(31);
    const sam = await member();
    await turnsFor(2 * MINUTE);
    const band = sampleBand(await bookValue());
    // "Buy 500 at $200" takes every offer in the book, and what is left of it waits where no offer can go under it.
    const far = await order(sam, "buy", 500, 20_000);
    const also = await order(sam, "buy", 1, 15_000);
    const placedAt = s.at;
    expect(20_000).toBeGreaterThan(band.highCents);
    expect(far.unitsTraded).toBeGreaterThan(50);
    expect(await ownPrices("sell")).toBe(0);
    const swept = await lastTrade();

    const { turns, cleared, firstDue } = await untilCleared(placedAt, s.id.sam);
    // Until then nothing of them is taken, and the sample members have no offer in the book.
    expect(await tradesAfter(swept)).toEqual([]);
    expect(cleared.map(({ result }) => result)).toEqual([
      { acted: true, action: "tidy", side: "buy", priceCents: 20_000, units: 500 - far.unitsTraded, memberId: s.id.sam },
      { acted: true, action: "tidy", side: "buy", priceCents: 15_000, units: 1, memberId: s.id.sam },
    ]);
    expect(turns[firstDue]).toBe(cleared[0]);
    expect(turns[firstDue + 1]).toBe(cleared[1]);
    for (const [index, id] of [far.order.id, also.order.id].entries()) {
      expect(await orderNow(id)).toMatchObject(clearedAt(cleared[index]!.at));
    }
    expect((await orderNow(far.order.id)).units_filled).toBe(far.unitsTraded);
    const logged = await s.ctx.db.query(
      `SELECT actor_user_id, entity_id, detail FROM audit_log WHERE action = 'market.clear' ORDER BY created_at, id`,
    );
    expect(logged.map((line) => [line.actor_user_id, line.entity_id, line.detail.orderId]).sort()).toEqual(
      [far.order.id, also.order.id].map((id) => [null, s.offeringId, id]).sort(),
    );

    const { boughtAfter, soldAfter } = await bothSidesTrade(15 * MINUTE);
    expect(boughtAfter).not.toBeNull();
    expect(soldAfter).not.toBeNull();
  }, 120_000);

  it("take nothing of a bid a quarter dollar above the band, and clear it after five minutes", async () => {
    await open(34);
    const sam = await member();
    await turnsFor(2 * MINUTE);
    const band = sampleBand(await bookValue());
    const price = band.highCents + 25;
    const near = await order(sam, "buy", 300, price);
    const placedAt = s.at;
    expect(near.order.status).toBe("open");
    const swept = await lastTrade();

    const { turns, cleared, firstDue } = await untilCleared(placedAt, s.id.sam);
    expect(await tradesAfter(swept)).toEqual([]);
    expect(cleared.map(({ result }) => result)).toEqual([
      { acted: true, action: "tidy", side: "buy", priceCents: price, units: 300 - near.unitsTraded, memberId: s.id.sam },
    ]);
    expect(turns[firstDue]).toBe(cleared[0]);
    expect(await orderNow(near.order.id)).toMatchObject(clearedAt(cleared[0]!.at));
  }, 120_000);

  it("clear an offer far below the band after five minutes, and trade both ways again", async () => {
    await open(32);
    const dana = await stable();
    await turnsFor(2 * MINUTE);
    const band = sampleBand(await bookValue());
    // "Sell 400 at $0.01" takes every bid in the book, and what is left of it waits where no bid can go over it.
    const far = await order(dana, "sell", 400, 1);
    const placedAt = s.at;
    expect(1).toBeLessThan(band.lowCents);
    expect(far.unitsTraded).toBeGreaterThan(50);
    expect(await ownPrices("buy")).toBe(0);
    const swept = await lastTrade();

    const { turns, cleared, firstDue } = await untilCleared(placedAt, s.id.dana);
    expect(await tradesAfter(swept)).toEqual([]);
    expect(cleared.map(({ result }) => result)).toEqual([
      { acted: true, action: "tidy", side: "sell", priceCents: 1, units: 400 - far.unitsTraded, memberId: s.id.dana },
    ]);
    expect(turns[firstDue]).toBe(cleared[0]);
    expect(await orderNow(far.order.id)).toMatchObject(clearedAt(cleared[0]!.at));
    // The stable's own offer from the sample history, above the price and in nobody's way, is left alone.
    const kept = await s.ctx.db.query(
      `SELECT limit_price_cents FROM market_orders WHERE user_id = $1 AND side = 'sell' AND status = 'open'`,
      [s.id.dana],
    );
    expect(kept.map((row) => row.limit_price_cents)).toEqual([10_100]);

    const { boughtAfter, soldAfter } = await bothSidesTrade(15 * MINUTE);
    expect(boughtAfter).not.toBeNull();
    expect(soldAfter).not.toBeNull();
  }, 120_000);

  it.each([
    {
      name: "the stable's offer from the sample history, once a $100,000 purse lifts the book value past it",
      result: { raceClass: "stakes", purseCents: 10_000_000, finishPosition: 1, claimingPriceCents: null },
      left: { side: "sell" as const, owner: "dana" as const },
    },
    {
      name: "the member's bid from the sample history, once a low claiming price drops the book value under it",
      result: { raceClass: "claiming", purseCents: 0, finishPosition: 6, claimingPriceCents: 1_000_000 },
      left: { side: "buy" as const, owner: "sam" as const },
    },
  ])("clear $name, and trade again once the book has formed around the new price", async ({ result, left }) => {
    await open(33);
    const dana = await stable();
    await turnsFor(2 * MINUTE);
    const [waiting] = await s.ctx.db.query(
      `SELECT id, limit_price_cents, units - units_filled AS units_left FROM market_orders
        WHERE user_id = $1 AND side = $2 AND status = 'open'`,
      [s.id[left.owner], left.side],
    );
    await dana
      .post(`/api/manage/offerings/${s.offeringId}/races`)
      .send({ ...RACE, ...result, raceDate: today() })
      .expect(201);
    const recordedAt = s.at;
    const band = sampleBand(await bookValue());
    const price = Number(waiting!.limit_price_cents);
    if (left.side === "sell") expect(price).toBeLessThan(band.lowCents);
    else expect(price).toBeGreaterThan(band.highCents);

    // It has stood since the sample history was made: the next turn clears it.
    expect(await turn()).toEqual({
      acted: true,
      action: "tidy",
      side: left.side,
      priceCents: price,
      units: Number(waiting!.units_left),
      memberId: s.id[left.owner],
    });
    expect(await orderNow(waiting!.id)).toMatchObject({ status: "cancelled", cancel_reason: CLEARED_REASON });

    // The sample members' own orders, all left far from the new price, are taken away and placed again around it,
    // one a turn, which takes about a quarter of an hour. Then they trade again, inside the new band, with their
    // fewest prices or more on each side.
    const from = await lastTrade();
    const results = await turnsFor(recordedAt + 20 * MINUTE - s.at, (each) => each.acted && each.action === "trade");
    expect(results.at(-1)).toMatchObject({ acted: true, action: "trade" });
    const trades = await tradesAfter(from);
    expect(trades).toHaveLength(1);
    expect([s.samples.has(trades[0]!.buyer), s.samples.has(trades[0]!.seller)]).toEqual([true, true]);
    expect(trades[0]!.priceCents).toBeGreaterThanOrEqual(band.lowCents);
    expect(trades[0]!.priceCents).toBeLessThanOrEqual(band.highCents);
    expect(await ownPrices("buy", band)).toBeGreaterThanOrEqual(LEVELS.fewest);
    expect(await ownPrices("sell", band)).toBeGreaterThanOrEqual(LEVELS.fewest);
  }, 120_000);
});

// --- the pace of a span -----------------------------------------------------------------------------

describe("the pace of a six-hour span", () => {
  it("is the same whatever visitors trade between themselves", async () => {
    /** Twenty minutes of turns; in one run the stable sells the member 100 shares between the best prices, twice. */
    const run = async (visitorsTrade: boolean) => {
      await open(51);
      const cross = async (atLastPrice: boolean) => {
        const [sam, dana] = [await member(), await stable()];
        const [bid, ask] = [await best("buy"), await best("sell")];
        const [last] = await s.ctx.db.query(
          `SELECT price_cents FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC, seq DESC LIMIT 1`,
          [s.offeringId],
        );
        const price = atLastPrice ? Number(last!.price_cents) : bid + 10;
        expect(price).toBeGreaterThan(bid);
        expect(price).toBeLessThan(ask);
        expect((await order(dana, "sell", 100, price)).unitsTraded).toBe(0);
        expect((await order(sam, "buy", 100, price)).unitsTraded).toBe(100);
      };
      // Once before the sample members have looked at the span, at the last price so that stays as it was.
      if (visitorsTrade) await cross(true);
      const results = await turnsFor(5 * MINUTE);
      // And once while they are trading in it.
      if (visitorsTrade) await cross(false);
      results.push(...(await turnsFor(15 * MINUTE)));
      const span = s.state.span;
      const traded = theirs(await tradesAfter(0)).filter((trade) => trade.at >= NOON).reduce((sum, trade) => sum + trade.units, 0);
      return { results, span, traded };
    };
    const quiet = await run(false);
    const busy = await run(true);
    expect(quiet.span).toMatchObject({ start: new Date(NOON).toISOString(), from: 0 });
    expect(busy.span).toEqual(quiet.span);
    // Turn for turn, the sample members did what they would have done without the visitors' 200 shares.
    expect(busy.results).toEqual(quiet.results);
    expect(quiet.traded).toBeGreaterThan(10);
    expect(quiet.traded).toBeLessThanOrEqual(spanLimits(quiet.span!).full);
  }, 120_000);

  it("goes by a typical bar measured once, through 24 days of spans nobody watched", async () => {
    await open(12);
    const { db } = s.ctx;
    const bars = (await marketCandles(db, s.offeringId, "6h"))
      .filter((candle) => Date.parse(candle.start) < NOON)
      .map((candle) => candle.units);
    const typical = typicalBar(bars.slice(-45));
    expect(await getState(db, TYPICAL_KEY)).toBeNull();
    // Each day someone looks in for three minutes of one span, at a different time of day; the day's other spans
    // go by unwatched.
    const seen: number[] = [];
    for (let day = 0; day < 24; day += 1) {
      pass(NOON + day * DAY_MS + (day % 4) * SPAN_MS + (day % 3) * 20 * MINUTE - s.at);
      await turnsFor(3 * MINUTE);
      expect(Date.parse(s.state.span!.start)).toBe(NOON + day * DAY_MS + (day % 4) * SPAN_MS);
      seen.push(s.state.span!.typical);
    }
    expect(seen).toEqual(seen.map(() => typical));
    expect(await getState(db, TYPICAL_KEY)).toBe(typical);
  }, 180_000);
});

// --- their own book ---------------------------------------------------------------------------------

describe("the sample members' own orders", () => {
  it("keep a full book of prices while visitors park nineteen small orders near the price on each side", async () => {
    await open(41);
    const [sam, dana] = [await member(), await stable()];
    await turnsFor(3 * MINUTE);
    const fair = s.state.fairCents!;
    // Nineteen one-share bids a cent apart between two of the sample members' prices three dollars under the fair
    // price, and nineteen offers as far over it: all within the reach they count the book's steps in.
    const under = Math.round((fair - 300) / 25) * 25;
    const above = Math.round((fair + 300) / 25) * 25;
    for (let index = 1; index <= 19; index += 1) {
      expect((await order(sam, "buy", 1, under - index)).unitsTraded).toBe(0);
      expect((await order(dana, "sell", 1, above + index)).unitsTraded).toBe(0);
    }
    const counts: { buy: number; sell: number }[] = [];
    await turnsFor(12 * MINUTE, async () => {
      counts.push({ buy: await ownPrices("buy"), sell: await ownPrices("sell") });
      return false;
    });
    const parked = await s.ctx.db.query(
      `SELECT COUNT(*) AS n FROM market_orders WHERE offering_id = $1 AND status = 'open' AND units = 1 AND user_id = ANY($2::uuid[])`,
      [s.offeringId, [s.id.sam, s.id.dana]],
    );
    for (const side of ["buy", "sell"] as const) {
      const sorted = counts.map((count) => count[side]).sort((a, b) => a - b);
      // Never fewer than their fewest for longer than the turn it takes to add one, and no more than their most.
      expect(sorted[0]).toBeGreaterThanOrEqual(LEVELS.fewest - 1);
      expect(sorted[Math.floor(sorted.length / 10)]).toBeGreaterThanOrEqual(LEVELS.fewest);
      expect(sorted.at(-1)).toBeLessThanOrEqual(LEVELS.most + 1);
      expect(counts.at(-1)![side]).toBeGreaterThanOrEqual(LEVELS.fewest);
    }
    // The visitors' orders are all still waiting: behind the sample members' own, none became the best on its side.
    expect(Number(parked[0]!.n)).toBe(38);
  }, 120_000);

  it("start again from the usual premium when the last trade is far from the book value", async () => {
    await open(53);
    const [sam, dana] = [await member(), await stable()];
    const book = await bookValue();
    await turnsFor(2 * MINUTE);
    /** The two visitors trade a share at `price`, above every offer; then nobody watches for eleven minutes. */
    const printAndWait = async (price: number) => {
      await order(dana, "sell", 1, price);
      const sweep = await order(sam, "buy", 400, price);
      await sam.post(`/api/orders/${sweep.order.id}/cancel`).send({}).expect(200);
      const [last] = await tradesAfter((await lastTrade()) - 1);
      expect(last).toMatchObject({ priceCents: price, buyer: s.id.sam, seller: s.id.dana });
      pass(FORGET_MS + MINUTE);
      await turn(1_000);
    };
    // $97.75 is a price the fair price could have: it starts again from there.
    const near = 9_775;
    expect(near).toBeLessThan(book * (1 + PREMIUM.highest));
    await printAndWait(near);
    expect(Math.abs(s.state.fairCents! / near - 1)).toBeLessThan(0.005);
    // $120.00 is not: it starts again from the book value plus the usual premium.
    await turnsFor(2 * MINUTE);
    const far = 12_000;
    expect(far).toBeGreaterThan(book * (1 + PREMIUM.highest));
    await printAndWait(far);
    expect(Math.abs(s.state.fairCents! / (book * (1 + USUAL_PREMIUM)) - 1)).toBeLessThan(0.005);
    expect(Math.abs(s.state.premium - USUAL_PREMIUM)).toBeLessThan(0.003);
  }, 120_000);

  it("stand in a band that never starts below a quarter dollar", () => {
    for (let cents = 1; cents <= 2_000; cents += 1) expect(sampleBand(cents).lowCents).toBeGreaterThanOrEqual(25);
    expect(sampleBand(442)).toEqual({ lowCents: 25, highCents: 900 });
    expect(sampleBand(9_056)).toEqual({ lowCents: 8_275, highCents: 10_375 });
  });

  it("are never priced at zero or less, at a book value of $4.42", async () => {
    await open(73);
    const dana = await stable();
    const { db } = s.ctx;
    // The stable runs the horse for a $1,500 claiming price and posts a bill that leaves $2,920 in the account:
    // $4,420 over 1,000 shares.
    await dana
      .post(`/api/manage/offerings/${s.offeringId}/races`)
      .send({ ...RACE, raceDate: today(), raceClass: "claiming", purseCents: 0, finishPosition: 6, claimingPriceCents: 150_000 })
      .expect(201);
    const [cash] = await db.query(`SELECT COALESCE(SUM(amount_cents), 0) AS cents FROM ledger_entries WHERE offering_id = $1`, [
      s.offeringId,
    ]);
    await dana
      .post(`/api/manage/offerings/${s.offeringId}/ledger`)
      .send({
        entryDate: today(),
        category: "veterinary",
        amountCents: Number(cash!.cents) - 292_000,
        memo: "Surgery and a long stay at the clinic",
        payee: null,
        documentUrl: null,
      })
      .expect(201);
    expect(await bookValue()).toBe(442);

    // The stable then offers 500 shares at $3.00. That takes every bid waiting from before, far above it, and the rest
    // of it waits there: bids can only go under it now, a quarter dollar apart down to $0.25, and there are fewer
    // such prices than the sample members keep.
    const offered = await order(dana, "sell", 500, 300);
    expect(offered.order.status).toBe("open");
    expect(await ownPrices("buy")).toBe(0);
    const lowest = async () => {
      const [bid] = await db.query(
        `SELECT MIN(limit_price_cents) AS price FROM market_orders
          WHERE offering_id = $1 AND status = 'open' AND side = 'buy' AND user_id = ANY($2::uuid[])`,
        [s.offeringId, [...s.samples]],
      );
      return Number(bid!.price);
    };
    // Until a bid of theirs waits at $0.25, and for five minutes more: no turn throws, and no bid goes lower.
    await turnsFor(25 * MINUTE, async () => (await lowest()) === 25);
    expect(await lowest()).toBe(25);
    await turnsFor(5 * MINUTE);
    expect(await lowest()).toBe(25);
    expect(await ownPrices("buy", sampleBand(442))).toBe(await ownPrices("buy"));
  }, 120_000);

  it("are placed for the sample members as they stand now: looked up again after five minutes, and at once after a refusal", async () => {
    await open(63);
    const { db } = s.ctx;
    const kept = (id: string) => s.state.members!.find((found) => found.id === id)!;
    await turn();
    const lookedUpAt = s.at;
    expect(kept(s.id.priya).phone).not.toBe("555 0100");
    // Something about a sample member changes. Priya neither buys nor has shares to sell, so the market refuses
    // nothing because of it: until the kept list is five minutes old the turns go by it, and then they look again.
    await db.query(`UPDATE users SET phone = '555 0100' WHERE id = $1`, [s.id.priya]);
    while (s.at + TURN_MS.most <= lookedUpAt + MEMBERS_FRESH_MS) {
      expect(await turn()).not.toEqual({ acted: false, reason: "refused" });
      expect(kept(s.id.priya).phone).not.toBe("555 0100");
    }
    pass(lookedUpAt + MEMBERS_FRESH_MS - s.at);
    await turn(1_000);
    expect(kept(s.id.priya).phone).toBe("555 0100");
    const lookedUpAgainAt = s.at;

    // Staff take Ana's and Marcus's accreditation away, and in these shares' first year only accredited members may
    // buy: the market refuses the next bid placed for one of them. That turn ends there, and the turn after it has
    // looked the members up again, well inside five minutes.
    await db.query(`UPDATE users SET accreditation_status = 'not_provided' WHERE id = ANY($1::uuid[])`, [[s.id.ana, s.id.marcus]]);
    const results = await turnsFor(4 * MINUTE, (result) => !result.acted && result.reason === "refused");
    expect(results.at(-1)).toEqual({ acted: false, reason: "refused" });
    await turn();
    expect(s.at - lookedUpAgainAt).toBeLessThan(MEMBERS_FRESH_MS);
    expect([kept(s.id.ana).accreditationStatus, kept(s.id.marcus).accreditationStatus]).toEqual(["not_provided", "not_provided"]);
    // Their bids already waiting are of no use to them now: each costs one more refusal as it comes up to be moved,
    // and then the refusals stop.
    const bids = await db.query(
      `SELECT COUNT(*) AS n FROM market_orders WHERE offering_id = $1 AND status = 'open' AND side = 'buy' AND user_id = ANY($2::uuid[])`,
      [s.offeringId, [...s.samples]],
    );
    const later = (await turnsFor(12 * MINUTE)).map((result) => !result.acted && result.reason === "refused");
    expect(later.filter(Boolean).length).toBeLessThanOrEqual(Number(bids[0]!.n));
    expect(later.slice(-15)).not.toContain(true);
  }, 120_000);
});
