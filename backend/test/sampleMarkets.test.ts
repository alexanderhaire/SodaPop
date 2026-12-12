/**
 * The five sample markets: a new sample site ends with all of them, a site
 * seeded before four of the horses existed gains them once, Soda Pop's
 * history is what it was before the others were added, and the sample
 * members trade in every one of them, each market with its own records.
 *
 * Time is simulated here, as in sampleTradersRules.test.ts: only Date is
 * faked, and the embedded database's own clock follows it, so these tests
 * always run on the embedded database. Every history is made at half past ten
 * on a Friday morning in New York, so each is the same on every run.
 */

import { createHash } from "node:crypto";
import request from "supertest";
import type { Express } from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addCalendarDays, startOfDayIn, type MarketSummaryDto, type OfferingSummaryDto } from "@sodapop/shared";
import { createApp } from "../src/app.ts";
import { ensureAdmin } from "../src/auth.ts";
import { loadConfig, type Config } from "../src/config.ts";
import type { AppContext } from "../src/context.ts";
import { createDb, type Db } from "../src/db/index.ts";
import { migrate } from "../src/db/migrate.ts";
import { getState, setState } from "../src/platform.ts";
import { DEMO_ACCOUNTS, DEV_DEMO_PASSWORD } from "../src/seed/accounts.ts";
import { seedDemo } from "../src/seed/demo.ts";
import { busyPriceWithin, demoMarketUnderWay, SAMPLE_TRADES_UNDER_WAY, seedDemoMarket, seedDemoMarkets } from "../src/seed/demoMarket.ts";
import { addSampleHorses } from "../src/seed/moreHorses.ts";
import {
  MORE_HORSES_KEY,
  MORE_MARKETS,
  SAMPLE_MARKETS,
  SODA_POP,
  sampleMarketRow,
  type MoreHorses,
  type SampleMarket,
} from "../src/seed/sampleMarkets.ts";
import {
  DAILY_CAP,
  FORGET_MS,
  LEVELS,
  newSampleTraderState,
  newSampleTraderStates,
  noteMarketView,
  PREMIUM,
  sampleBand,
  sampleTraderKeys,
  sampleTradersTick,
  sampleTradersRound,
  sharesAtStep,
  SPAN_KEY,
  spanLimits,
  TURN_MS,
  TYPICAL_KEY,
  typicalBar,
  type SampleTraderState,
} from "../src/seed/sampleTraders.ts";
import { calendarTimeZone, today } from "../src/lib/dates.ts";
import { marketCandles } from "../src/services/market.ts";
import { bookValuePerShare } from "../src/services/value.ts";
import { ADMIN, signIn, signUp } from "./helpers.ts";

/** Half past ten on a Friday morning in New York. */
const SEEDED_AT = Date.parse("2026-12-11T15:30:00Z");
const NEW_HORSES = ["Cherry Cola", "Lemon Lime", "Root Beer Float", "Sarsaparilla"];

const config: Config = loadConfig({
  NODE_ENV: "test",
  ADMIN_EMAIL: ADMIN.email,
  ADMIN_PASSWORD: ADMIN.password,
  UPLOAD_DIR: `/tmp/sodapop-test-uploads-${process.pid}-markets`,
});

interface Site {
  ctx: AppContext;
  db: Db;
  app: Express;
}

const sites: Site[] = [];
/** A site on its own embedded database, with no sample data yet. */
async function newSite(): Promise<Site> {
  const db = await createDb({ databaseUrl: null, dataDir: null });
  await migrate(db);
  const ctx: AppContext = { db, config };
  await ensureAdmin(ctx);
  const site = { ctx, db, app: createApp(ctx) };
  sites.push(site);
  return site;
}

const sha = (rows: unknown) => createHash("sha256").update(JSON.stringify(rows)).digest("hex");
const iso = (value: unknown) => (value === null ? null : new Date(value as string).toISOString());

/** Every trade in a horse's shares, in the order they were made, with who took part. */
async function tradesOf(db: Db, offeringId: string): Promise<unknown[][]> {
  const rows = await db.query(
    `SELECT t.traded_at, t.price_cents, t.units, t.taker_side, t.auction, b.email AS buyer, s.email AS seller, t.buyer_insider, t.seller_insider
       FROM market_trades t JOIN users b ON b.id = t.buyer_user_id JOIN users s ON s.id = t.seller_user_id
      WHERE t.offering_id = $1 ORDER BY t.seq`,
    [offeringId],
  );
  return rows.map((row) => [
    iso(row.traded_at),
    Number(row.price_cents),
    Number(row.units),
    row.taker_side,
    row.auction,
    row.buyer,
    row.seller,
    row.buyer_insider,
    row.seller_insider,
  ]);
}

/** Every order in a horse's shares, in the order they were placed. */
async function ordersOf(db: Db, offeringId: string): Promise<unknown[][]> {
  const rows = await db.query(
    `SELECT u.email, o.side, o.type, o.limit_price_cents, o.units, o.units_filled, o.status, o.source, o.created_at, o.closed_at, o.cancel_reason
       FROM market_orders o JOIN users u ON u.id = o.user_id WHERE o.offering_id = $1 ORDER BY o.seq`,
    [offeringId],
  );
  return rows.map((row) => [
    row.email,
    row.side,
    row.type,
    Number(row.limit_price_cents),
    Number(row.units),
    Number(row.units_filled),
    row.status,
    row.source,
    iso(row.created_at),
    iso(row.closed_at),
    row.cancel_reason,
  ]);
}

async function holdingsOf(db: Db, offeringId: string): Promise<unknown[][]> {
  const rows = await db.query(
    `SELECT u.email, h.units, h.is_stable FROM holdings h JOIN users u ON u.id = h.user_id WHERE h.offering_id = $1 ORDER BY u.email`,
    [offeringId],
  );
  return rows.map((row) => [row.email, Number(row.units), row.is_stable]);
}

/** A horse's market as the history left it: its trades, and the orders waiting, without their ids. */
async function marketOf(db: Db, offeringId: string) {
  const trades = await tradesOf(db, offeringId);
  const waiting = (await ordersOf(db, offeringId)).filter((order) => order[6] === "open").map((order) => order.slice(0, 6));
  return { trades, waiting, holdings: await holdingsOf(db, offeringId) };
}

/** What the seed made of a horse apart from its market, without ids or the times rows were written. */
async function horseOf(db: Db, offeringId: string) {
  const [offering] = await db.query(
    `SELECT h.name, h.slug, h.trainer_name, o.status, o.audience, o.securities_path, o.investor_eligibility, o.units_total, o.unit_price_cents,
            o.max_units_per_member, o.closed_at, o.went_live_at, s.slug AS stable
       FROM offerings o JOIN horses h ON h.id = o.horse_id JOIN stables s ON s.id = h.stable_id WHERE o.id = $1`,
    [offeringId],
  );
  const ledger = await db.query(
    `SELECT entry_date, category, amount_cents, memo, payee FROM ledger_entries WHERE offering_id = $1 ORDER BY entry_date, category, amount_cents, memo`,
    [offeringId],
  );
  const races = await db.query(
    `SELECT race_date, track, race_class, finish_position, field_size, gross_purse_cents, deductions_cents, claiming_price_cents
       FROM races WHERE offering_id = $1 ORDER BY race_date`,
    [offeringId],
  );
  const payouts = await db.query(`SELECT declared_on, total_cents, status, memo FROM distributions WHERE offering_id = $1 ORDER BY declared_on`, [
    offeringId,
  ]);
  const news = await db.query(`SELECT kind, title, body, visibility, created_at FROM updates WHERE offering_id = $1 ORDER BY created_at, title`, [
    offeringId,
  ]);
  return { offering, ledger, races, payouts, news, holdings: await holdingsOf(db, offeringId) };
}

/** The same numbers every run. */
function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

const offeringIdOf = async (db: Db, key: string) => (await sampleMarketRow(db, SAMPLE_MARKETS.find((market) => market.key === key)!))!.id as string;

const publicHorses = async (app: Express) =>
  ((await request(app).get("/api/offerings").expect(200)).body as OfferingSummaryDto[]).map((offering) => offering.horse.name).sort();

let fresh: Site;
/** The four later horses on the new site, as the first load made them, before any trade. */
const loaded = new Map<string, Awaited<ReturnType<typeof horseOf>>>();
/** What the first load wrote in the log. */
let firstLoadLines: string[] = [];

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(SEEDED_AT);
  fresh = await newSite();
  const said = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(await seedDemo(fresh.ctx)).toBe(true);
    firstLoadLines = said.mock.calls.map((call) => String(call[0]));
  } finally {
    said.mockRestore();
  }
  for (const market of MORE_MARKETS) loaded.set(market.key, await horseOf(fresh.db, await offeringIdOf(fresh.db, market.key)));
  expect(await seedDemoMarkets(fresh.ctx)).toBe(true);
}, 240_000);
afterAll(async () => {
  for (const site of sites) await site.db.close();
  vi.useRealTimers();
});

describe("a new sample site", () => {
  it("has five markets, each with a history of its own and a book with both sides", async () => {
    expect(await demoMarketUnderWay(fresh.db)).toBe(false);
    // Nothing is left to make.
    expect(await seedDemoMarkets(fresh.ctx)).toBe(false);
    const markets = (await request(fresh.app).get("/api/markets").expect(200)).body as MarketSummaryDto[];
    expect(markets.map((market) => market.horseName).sort()).toEqual([...NEW_HORSES, "Soda Pop"].sort());
    const priced: Record<string, number> = {};
    for (const market of markets) {
      expect(await getState(fresh.db, SAMPLE_MARKETS.find((sample) => sample.name === market.horseName)!.mark), market.horseName).toBe(true);
      expect(market.state, market.horseName).toBe("open");
      const trades = await tradesOf(fresh.db, market.offeringId);
      expect(trades.length, market.horseName).toBeGreaterThan(100);
      // Trades in the last day, and orders waiting on both sides of the last price.
      expect(market.stats.trades24h, market.horseName).toBeGreaterThan(0);
      expect(market.bestBidCents, market.horseName).not.toBeNull();
      expect(market.bestAskCents, market.horseName).not.toBeNull();
      expect(market.bestBidCents!, market.horseName).toBeLessThan(market.bestAskCents!);
      expect(market.stats.lastPriceCents!, market.horseName).toBeGreaterThanOrEqual(market.bestBidCents!);
      expect(market.stats.lastPriceCents!, market.horseName).toBeLessThanOrEqual(market.bestAskCents!);
      const waiting = await fresh.db.query(
        `SELECT side, COUNT(DISTINCT limit_price_cents) AS prices FROM market_orders WHERE offering_id = $1 AND status = 'open' GROUP BY side`,
        [market.offeringId],
      );
      expect(Object.fromEntries(waiting.map((side) => [side.side, Number(side.prices) >= 10])), market.horseName).toEqual({ buy: true, sell: true });
      // A share trades near what the books say it is worth: inside the limits the sample members' fair price keeps
      // to, so they carry on from the last trade.
      const premium = market.stats.lastPriceCents! / market.bookValuePerShareCents! - 1;
      expect(premium, market.horseName).toBeGreaterThanOrEqual(PREMIUM.lowest);
      expect(premium, market.horseName).toBeLessThanOrEqual(PREMIUM.highest);
      priced[market.horseName] = market.stats.lastPriceCents!;
    }
    // Five price levels, clearly apart.
    const byPrice = Object.entries(priced).sort((a, b) => a[1] - b[1]);
    expect(byPrice.map(([name]) => name)).toEqual(["Root Beer Float", "Cherry Cola", "Soda Pop", "Sarsaparilla", "Lemon Lime"]);
    for (let index = 1; index < byPrice.length; index += 1) expect(byPrice[index]![1] / byPrice[index - 1]![1]).toBeGreaterThan(1.2);

    // Each of the four has its own character: the day's change, and how much trades.
    const day = (name: string) => {
      const { stats } = markets.find((market) => market.horseName === name)!;
      return stats.lastPriceCents! / stats.priceDayAgoCents! - 1;
    };
    expect(day("Cherry Cola")).toBeGreaterThan(0.015);
    expect(day("Lemon Lime")).toBeGreaterThan(0.015);
    expect(day("Root Beer Float")).toBeLessThan(-0.015);
    expect(Math.abs(day("Sarsaparilla"))).toBeLessThan(0.01);
    const count = async (name: string) => (await tradesOf(fresh.db, markets.find((market) => market.horseName === name)!.offeringId)).length;
    expect(await count("Sarsaparilla")).toBeLessThan(await count("Cherry Cola"));
    expect(await count("Cherry Cola")).toBeLessThan(await count("Lemon Lime"));
    // A few hundred trades each at most, so a first start stays quick on a database server.
    for (const name of NEW_HORSES) expect(await count(name), name).toBeLessThan(500);
  });

  it("has each later horse racing for owners who include the sample member, open to every member", async () => {
    expect(await publicHorses(fresh.app)).toEqual(["Cream Soda", "Iron Comet", "Soda Pop", "Thunder Bolt", ...NEW_HORSES].sort());
    // They came with the first load, which says once that the sample data is in: no line of their own.
    expect(firstLoadLines.filter((line) => line.includes("sample horse"))).toEqual([]);
    for (const market of MORE_MARKETS) {
      const horse = loaded.get(market.key)!;
      expect(horse.offering, market.name).toMatchObject({
        name: market.name,
        slug: market.key,
        status: "active",
        audience: "public",
        securities_path: "reg_a",
        investor_eligibility: "all",
        max_units_per_member: null,
      });
      expect(horse.races.length, market.name).toBeGreaterThanOrEqual(2);
      expect(horse.payouts.map((payout) => payout.status), market.name).toEqual(["paid"]);
      const holders = horse.holdings.map((holding) => holding[0]);
      expect(holders, market.name).toContain(DEMO_ACCOUNTS.member);
      expect(holders, market.name).toContain(market.cast.stable);
      for (const email of [...market.cast.regulars, market.cast.occasional]) expect(holders, market.name).toContain(email);
    }
    // Two for each sample stable.
    expect([...loaded.values()].map((horse) => horse.offering!.stable).sort()).toEqual([
      "cherry-fizz-racing",
      "cherry-fizz-racing",
      "root-beer-stables",
      "root-beer-stables",
    ]);
  });

  it("keeps Soda Pop's history as it was before the other horses were added", async () => {
    // Taken from the code as it was when Soda Pop's was the only sample market, at this same time on this same day.
    const offeringId = await offeringIdOf(fresh.db, SODA_POP.key);
    const trades = await tradesOf(fresh.db, offeringId);
    const orders = await ordersOf(fresh.db, offeringId);
    const holdings = await holdingsOf(fresh.db, offeringId);
    expect(trades).toHaveLength(1362);
    expect(trades.slice(0, 2)).toEqual([
      ["2026-07-11T14:54:00.000Z", 9375, 3, "buy", false, "member@sodapop.test", "marcus@sodapop.test", null, null],
      ["2026-07-16T13:27:00.000Z", 9300, 6, "buy", false, "marcus@sodapop.test", "ana@sodapop.test", null, null],
    ]);
    expect(trades.at(-1)).toEqual(["2026-12-11T15:08:00.000Z", 9175, 1, "buy", false, "marcus@sodapop.test", "ana@sodapop.test", null, null]);
    expect(sha(trades)).toBe("7d8de86a0780380c9498cda5e43fffb143f8d243807f0fb8b91073b5c8c8c5ab");
    expect(orders).toHaveLength(2119);
    expect(sha(orders)).toBe("921c746a501152f5b0ba70a9c25505cade8487a1f080bcaae1e95abb9793a1f4");
    expect(holdings).toEqual([
      ["ana@sodapop.test", 191, false],
      ["marcus@sodapop.test", 77, false],
      ["member@sodapop.test", 67, false],
      ["priya@sodapop.test", 0, false],
      ["reed@sodapop.test", 8, false],
      ["stable@sodapop.test", 657, true],
    ]);
    const open = orders.filter((order) => order[6] === "open");
    expect(open).toHaveLength(30);
    expect(sha(open)).toBe("cd930e6aea4418be0467fdd73744f9b04b957c0b93d6c67e58dc6a3b42ecdb1f");
  });
});

describe("a site seeded before the four horses were added", () => {
  let old: Site;
  let before: { users: number; offerings: number };
  let visitorOrderId: string;

  const counts = async (db: Db) => {
    const [row] = await db.query(`SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM offerings) AS offerings`);
    return { users: Number(row!.users), offerings: Number(row!.offerings) };
  };
  const sell = (agent: Awaited<ReturnType<typeof signIn>>, offeringId: string, limitPriceCents: number) =>
    agent.post(`/api/offerings/${offeringId}/orders`).send({ side: "sell", units: 1, limitPriceCents });

  beforeAll(async () => {
    old = await newSite();
    // As the earlier code left a site: the first sample data, Soda Pop's history marked done, then visitors.
    expect(await seedDemo(old.ctx, { moreHorses: false })).toBe(true);
    await setState(old.db, SODA_POP.mark, true);
    await signUp(old.app, "visitor@example.test", "Vera Visitor");
    const member = await signIn(old.app, DEMO_ACCOUNTS.member, DEV_DEMO_PASSWORD);
    const placed = await sell(member, await offeringIdOf(old.db, SODA_POP.key), 12_000).expect(201);
    visitorOrderId = placed.body.order.id;
    before = await counts(old.db);
  }, 120_000);

  it("has no sample horse but the first six until the top-up runs", async () => {
    expect(await publicHorses(old.app)).toEqual(["Cream Soda", "Iron Comet", "Soda Pop", "Thunder Bolt"]);
    expect(await getState(old.db, MORE_HORSES_KEY)).toBeNull();
    for (const market of MORE_MARKETS) expect(await sampleMarketRow(old.db, market)).toBeNull();
  });

  it("gains the four horses once, as a new site has them, and a second start adds nothing", async () => {
    const said = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await addSampleHorses(old.ctx)).toBe(4);
      expect(said.mock.calls.map((call) => String(call[0]))).toEqual(["[seed] added 4 sample horses whose shares trade"]);
    } finally {
      said.mockRestore();
    }
    expect(await publicHorses(old.app)).toEqual(["Cream Soda", "Iron Comet", "Soda Pop", "Thunder Bolt", ...NEW_HORSES].sort());
    expect(await counts(old.db)).toEqual({ users: before.users, offerings: before.offerings + 4 });
    const record = (await getState<MoreHorses>(old.db, MORE_HORSES_KEY))!;
    expect(Object.keys(record).sort()).toEqual(MORE_MARKETS.map((market) => market.key).sort());
    // Each horse is what the first load makes on a new site: its terms, books, races, payouts, news and owners.
    for (const market of MORE_MARKETS) expect(await horseOf(old.db, record[market.key]!), market.name).toEqual(loaded.get(market.key));

    expect(await addSampleHorses(old.ctx)).toBe(0);
    expect(await counts(old.db)).toEqual({ users: before.users, offerings: before.offerings + 4 });
    expect(await getState(old.db, MORE_HORSES_KEY)).toEqual(record);
    // The first load on a site that has them adds nothing either.
    expect(await seedDemo(old.ctx)).toBe(false);
    expect(await counts(old.db)).toEqual({ users: before.users, offerings: before.offerings + 4 });
  });

  it("refuses members' orders in each added horse from the moment it is there until its history is in, and in no other", async () => {
    const member = await signIn(old.app, DEMO_ACCOUNTS.member, DEV_DEMO_PASSWORD);
    const [cherryCola, lemonLime, sodaPop] = await Promise.all(["cherry-cola", "lemon-lime", "soda-pop"].map((key) => offeringIdOf(old.db, key)));
    // The step that added each horse marked its history as still to come, so no order could slip in before it.
    expect(await demoMarketUnderWay(old.db)).toBe(true);
    for (const market of MORE_MARKETS) {
      expect(await getState(old.db, market.mark), market.name).toBe("to come");
      const offeringId = await offeringIdOf(old.db, market.key);
      expect(await demoMarketUnderWay(old.db, offeringId), market.name).toBe(true);
      const refused = await sell(member, offeringId, 40_000).expect(409);
      expect(refused.body.error.message, market.name).toBe(SAMPLE_TRADES_UNDER_WAY);
    }
    // Soda Pop's history is in, so his market trades meanwhile.
    expect(await demoMarketUnderWay(old.db, sodaPop!)).toBe(false);
    const inSodaPop = await sell(member, sodaPop!, 13_000).expect(201);
    await member.post(`/api/orders/${inSodaPop.body.order.id}/cancel`).expect(200);

    // The histories are made one horse after another: a horse whose history is in trades while the rest wait.
    // (Marked done by hand and put back, with the order taken back at once, so the history to come finds the
    // book empty.)
    const cherryColaMark = MORE_MARKETS.find((market) => market.key === "cherry-cola")!.mark;
    await setState(old.db, cherryColaMark, true);
    try {
      expect(await demoMarketUnderWay(old.db, cherryCola!)).toBe(false);
      expect(await demoMarketUnderWay(old.db, lemonLime!)).toBe(true);
      const placed = await sell(member, cherryCola!, 20_000).expect(201);
      await member.post(`/api/orders/${placed.body.order.id}/cancel`).expect(200);
      await sell(member, lemonLime!, 40_000).expect(409);
    } finally {
      await setState(old.db, cherryColaMark, "to come");
    }
  });

  it("then gets each new horse's history, the same as a new site's, and leaves what visitors did alone", async () => {
    expect(await seedDemoMarkets(old.ctx)).toBe(true);
    expect(await demoMarketUnderWay(old.db)).toBe(false);
    for (const market of MORE_MARKETS) {
      expect(await getState(old.db, market.mark), market.name).toBe(true);
      const here = await marketOf(old.db, await offeringIdOf(old.db, market.key));
      const there = await marketOf(fresh.db, await offeringIdOf(fresh.db, market.key));
      expect(here.trades.length, market.name).toBeGreaterThan(50);
      expect(sha(here.trades), market.name).toBe(sha(there.trades));
      expect(here.waiting, market.name).toEqual(there.waiting);
      expect(here.holdings, market.name).toEqual(there.holdings);
    }
    // Soda Pop's market was marked done, so nothing was made in it; the visitor's account and order are as they were.
    const sodaPop = await offeringIdOf(old.db, SODA_POP.key);
    expect(await tradesOf(old.db, sodaPop)).toEqual([]);
    expect(await old.db.query(`SELECT status FROM market_orders WHERE id = $1`, [visitorOrderId])).toEqual([{ status: "open" }]);
    expect(await old.db.query(`SELECT full_name FROM users WHERE email = 'visitor@example.test'`)).toEqual([{ full_name: "Vera Visitor" }]);
    expect((await counts(old.db)).users).toBe(before.users);
    expect(await seedDemoMarkets(old.ctx)).toBe(false);
  }, 120_000);
});

describe("a top-up that cannot add a horse", () => {
  it("leaves that horse out whole, says why in one line, and adds it at a later start", async () => {
    const site = await newSite();
    expect(await seedDemo(site.ctx, { moreHorses: false })).toBe(true);
    // A visitor signed in as the second sample stable changed its name, so its listings cannot be approved until
    // SodaPop has checked it again; another, signed in as staff, turned down the sample member's identity check.
    await site.db.query(`UPDATE stables SET verification_status = 'pending' WHERE slug = 'root-beer-stables'`);
    await site.db.query(`UPDATE users SET kyc_status = 'rejected' WHERE email = $1`, [DEMO_ACCOUNTS.member]);
    const horsesBefore = (await site.db.query(`SELECT COUNT(*) AS horses FROM horses`))[0]!.horses;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const lines = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await addSampleHorses(site.ctx)).toBe(2);
      expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([
        expect.stringMatching(/^\[seed\] could not add the sample horse Root Beer Float; the site is as it was, and the next start tries again: /),
        expect.stringMatching(/^\[seed\] could not add the sample horse Lemon Lime; the site is as it was, and the next start tries again: /),
      ]);
      for (const call of errors.mock.calls) expect(call).toHaveLength(1);
      // Nothing of the two is left: no horse, no listing, on no list.
      expect(await publicHorses(site.app)).toEqual(["Cherry Cola", "Cream Soda", "Iron Comet", "Sarsaparilla", "Soda Pop", "Thunder Bolt"]);
      expect(Number((await site.db.query(`SELECT COUNT(*) AS horses FROM horses`))[0]!.horses)).toBe(Number(horsesBefore) + 2);
      expect(await site.db.query(`SELECT name FROM horses WHERE name IN ('Root Beer Float', 'Lemon Lime')`)).toEqual([]);
      expect(Object.keys((await getState<MoreHorses>(site.db, MORE_HORSES_KEY))!).sort()).toEqual(["cherry-cola", "sarsaparilla"]);
      // A horse's mark is written with the horse: the two added wait for their histories, the two left out have none.
      for (const market of MORE_MARKETS) {
        expect(await getState(site.db, market.mark), market.name).toBe(["cherry-cola", "sarsaparilla"].includes(market.key) ? "to come" : null);
      }
      // The two that could be added are whole, but for the shares the sample member could not buy.
      const told = lines.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("could not buy shares"));
      expect(told).toHaveLength(2);
      const cherryCola = await horseOf(site.db, await offeringIdOf(site.db, "cherry-cola"));
      expect(cherryCola.holdings.map((holding) => holding[0])).not.toContain(DEMO_ACCOUNTS.member);
      expect(cherryCola.holdings.reduce((sum, holding) => sum + (holding[1] as number), 0)).toBe(Number(cherryCola.offering!.units_total));
      expect(cherryCola.races).toEqual(loaded.get("cherry-cola")!.races);

      // SodaPop checks the stable again and the member's identity; the next start adds the other two, whole.
      await site.db.query(`UPDATE stables SET verification_status = 'verified' WHERE slug = 'root-beer-stables'`);
      await site.db.query(`UPDATE users SET kyc_status = 'verified' WHERE email = $1`, [DEMO_ACCOUNTS.member]);
      errors.mockClear();
      expect(await addSampleHorses(site.ctx)).toBe(2);
      expect(errors).not.toHaveBeenCalled();
      expect(await publicHorses(site.app)).toEqual(["Cream Soda", "Iron Comet", "Soda Pop", "Thunder Bolt", ...NEW_HORSES].sort());
      for (const key of ["root-beer-float", "lemon-lime"]) expect(await horseOf(site.db, await offeringIdOf(site.db, key)), key).toEqual(loaded.get(key));
      expect(await addSampleHorses(site.ctx)).toBe(0);
    } finally {
      errors.mockRestore();
      lines.mockRestore();
    }
  }, 120_000);

  it("adds nothing to a site without sample data", async () => {
    const site = await newSite();
    expect(await addSampleHorses(site.ctx)).toBe(0);
    expect(await site.db.query(`SELECT 1 FROM horses`)).toEqual([]);
    expect(await getState(site.db, MORE_HORSES_KEY)).toBeNull();
    expect(await seedDemoMarkets(site.ctx)).toBe(false);
  });
});

describe("a history made late in a busy day", () => {
  it("keeps its busy days' price inside the sample members' limits, with room for an order's own prices", () => {
    // Soda Pop's steps, at a book value of $100: the limits are $96 and $110, and an order's prices reach four steps.
    expect(busyPriceWithin(10_000, 10_000, 25)).toBe(10_000);
    expect(busyPriceWithin(11_500, 10_000, 25)).toBe(10_900);
    expect(busyPriceWithin(9_000, 10_000, 25)).toBe(9_700);
    // Lemon Lime's, at the book value it had when its history ended above the limit.
    expect(busyPriceWithin(23_600, 21_360, 50)).toBeCloseTo(21_360 * 1.1 - 200, 6);
    // Where the limits leave no room, at a book value of a few dollars, the price between them.
    expect(busyPriceWithin(900, 400, 25)).toBeCloseTo(400 * 1.03, 6);
  });

  it("ends at a price the sample members carry on from, and they trade at once", async () => {
    // A quarter past seven on a Friday evening in New York. Lemon Lime's history made then ended 10.25% over the
    // book value, above the 10% the sample members' fair price keeps to: the last trade was no guide to them, and
    // they took their bids away and formed the book again lower down before they traded at all.
    const was = Date.now();
    let at = Date.parse("2026-12-12T00:16:00Z");
    vi.setSystemTime(at);
    try {
      const site = await newSite();
      const said = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        expect(await seedDemo(site.ctx)).toBe(true);
        // Soda Pop's history is left out: it takes longest, and it is not what is looked at here.
        for (const market of MORE_MARKETS) expect(await seedDemoMarket(site.ctx, market), market.name).toBe(true);
      } finally {
        said.mockRestore();
      }
      const markets = (await request(site.app).get("/api/markets").expect(200)).body as MarketSummaryDto[];
      const last = new Map<string, number>();
      for (const market of MORE_MARKETS) {
        const summary = markets.find((candidate) => candidate.horseName === market.name)!;
        const premium = summary.stats.lastPriceCents! / summary.bookValuePerShareCents! - 1;
        expect(premium, market.name).toBeGreaterThanOrEqual(PREMIUM.lowest);
        expect(premium, market.name).toBeLessThanOrEqual(PREMIUM.highest);
        const [newest] = await site.db.query(`SELECT COALESCE(MAX(seq), 0) AS seq FROM market_trades WHERE offering_id = $1`, [
          summary.offeringId,
        ]);
        last.set(market.key, Number(newest!.seq));
      }

      // Half a dozen minutes of someone watching: a round every 13 seconds.
      const ctx: AppContext = { ...site.ctx, config: { ...config, sampleTraders: true } };
      const states = newSampleTraderStates();
      const random = sequence(12_345);
      for (let round = 0; round < 30; round += 1) {
        at += 13_000;
        vi.setSystemTime(at);
        noteMarketView(at);
        await sampleTradersRound(ctx, states, { now: at, random });
      }
      for (const market of MORE_MARKETS) {
        const offeringId = await offeringIdOf(site.db, market.key);
        const [made] = await site.db.query(`SELECT COUNT(*) AS n FROM market_trades WHERE offering_id = $1 AND seq > $2`, [
          offeringId,
          last.get(market.key),
        ]);
        expect(Number(made!.n), market.name).toBeGreaterThan(0);
        // And the book the history left is still there: neither side was taken away to be formed again.
        const book = await site.db.query(
          `SELECT side, COUNT(DISTINCT limit_price_cents) AS prices FROM market_orders WHERE offering_id = $1 AND status = 'open' GROUP BY side`,
          [offeringId],
        );
        for (const side of ["buy", "sell"]) {
          expect(Number(book.find((row) => row.side === side)?.prices ?? 0), `${market.name} ${side}`).toBeGreaterThanOrEqual(LEVELS.fewest);
        }
      }
    } finally {
      vi.setSystemTime(was);
    }
  }, 240_000);
});

describe("sample members trading while someone watches", () => {
  // These stay last in this file: they trade in the new site's markets, which the tests above compare the others with.
  let ctx: AppContext;
  let at = SEEDED_AT;
  const offerings = new Map<string, string>();

  const pacing = sequence(1_041);
  /** The time of the next round, 6 to 20 seconds after the one before, with someone watching. */
  const next = () => {
    at += TURN_MS.least + Math.floor(pacing() * (TURN_MS.most - TURN_MS.least));
    vi.setSystemTime(at);
    noteMarketView(at);
    return at;
  };
  const castOf = (market: SampleMarket) =>
    [...market.cast.regulars, market.cast.occasional, market.cast.trainer].filter((email): email is string => email !== null);
  /** The latest order and trade in each market, by the order they were made in. */
  const latest = async () => {
    const found = new Map<string, { order: number; trade: number }>();
    for (const [key, offeringId] of offerings) {
      const [row] = await fresh.db.query(
        `SELECT (SELECT COALESCE(MAX(seq), 0) FROM market_orders WHERE offering_id = $1) AS orders,
                (SELECT COALESCE(MAX(seq), 0) FROM market_trades WHERE offering_id = $1) AS trades`,
        [offeringId],
      );
      found.set(key, { order: Number(row!.orders), trade: Number(row!.trades) });
    }
    return found;
  };
  /** The trades the market's sample members' orders started today, as the day's limit counts them. */
  const startedToday = async (market: SampleMarket) => {
    const day = today(new Date(at));
    const [row] = await fresh.db.query(
      `SELECT COUNT(*) AS n FROM market_trades t
        WHERE t.offering_id = $1 AND t.traded_at >= $2 AND t.traded_at < $3 AND NOT t.auction
          AND (SELECT email FROM users WHERE id = CASE t.taker_side WHEN 'buy' THEN t.buyer_user_id ELSE t.seller_user_id END) = ANY($4::text[])`,
      [offerings.get(market.key), startOfDayIn(calendarTimeZone(), day), startOfDayIn(calendarTimeZone(), addCalendarDays(day, 1)), castOf(market)],
    );
    return Number(row!.n);
  };

  beforeAll(async () => {
    ctx = { ...fresh.ctx, config: { ...config, sampleTraders: true } };
    for (const market of SAMPLE_MARKETS) offerings.set(market.key, await offeringIdOf(fresh.db, market.key));
  });

  it("take turns in every market in each round of the one timer, each market with its own members, prices and records", async () => {
    const db = fresh.db;
    const before = await latest();
    // What each market's six-hour bars were before anyone watched: each measures its typical bar from its own.
    const spanStart = Date.parse("2026-12-11T11:00:00Z");
    const typical = new Map<string, number>();
    for (const market of SAMPLE_MARKETS) {
      const bars = (await marketCandles(db, offerings.get(market.key)!, "6h"))
        .filter((candle) => Date.parse(candle.start) < spanStart)
        .slice(-45)
        .map((candle) => candle.units);
      typical.set(market.key, Math.max(1, typicalBar(bars, market.traders.pace)));
    }

    // The last price of each history, which the sample members carry on from.
    const lastPrice = new Map<string, number>();
    for (const market of SAMPLE_MARKETS) {
      const [last] = await db.query(`SELECT price_cents FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC, seq DESC LIMIT 1`, [
        offerings.get(market.key),
      ]);
      lastPrice.set(market.key, Number(last!.price_cents));
    }

    const states = newSampleTraderStates();
    const random = sequence(41);
    const turnsHad = new Map<string, number>();
    const ROUNDS = 120;
    for (let round = 0; round < ROUNDS; round += 1) {
      const results = await sampleTradersRound(ctx, states, { now: next(), random });
      for (const key of results.keys()) {
        turnsHad.set(key, (turnsHad.get(key) ?? 0) + 1);
        // After a market's first turn the price they trade around is still the history's last, give or take a little.
        if (turnsHad.get(key) === 1) expect(Math.abs(states.get(key)!.fairCents! / lastPrice.get(key)! - 1), key).toBeLessThan(0.005);
      }
    }
    // Every round of the timer brings a turn in Soda Pop's market; each other market has fewer, the quiet one fewest.
    expect(turnsHad.get(SODA_POP.key)).toBe(ROUNDS);
    for (const market of MORE_MARKETS) {
      expect(turnsHad.get(market.key), market.name).toBeGreaterThan(0);
      expect(turnsHad.get(market.key), market.name).toBeLessThan(ROUNDS);
      expect(market.traders.dailyCap, market.name).toBeLessThan(DAILY_CAP);
    }
    const quiet = MORE_MARKETS.find((market) => market.key === "sarsaparilla")!;
    for (const market of MORE_MARKETS) {
      if (market !== quiet) expect(turnsHad.get(quiet.key), market.name).toBeLessThan(turnsHad.get(market.key)!);
    }

    const after = await latest();
    for (const market of SAMPLE_MARKETS) {
      const offeringId = offerings.get(market.key)!;
      const state = states.get(market.key)!;
      const band = sampleBand((await bookValuePerShare(db, (await sampleMarketRow(db, market))!))!, market.step);
      // They traded here, among themselves, at the market's own prices and in its own small lots.
      const made = await db.query(
        `SELECT t.units, t.price_cents, b.email AS buyer, s.email AS seller FROM market_trades t
           JOIN users b ON b.id = t.buyer_user_id JOIN users s ON s.id = t.seller_user_id
          WHERE t.offering_id = $1 AND t.seq > $2 ORDER BY t.seq`,
        [offeringId, before.get(market.key)!.trade],
      );
      expect(made.length, market.name).toBeGreaterThan(0);
      for (const trade of made) {
        expect(castOf(market), market.name).toContain(trade.buyer);
        expect(castOf(market), market.name).toContain(trade.seller);
        expect(Number(trade.units), market.name).toBeLessThanOrEqual(market.traders.lot);
        expect(Number(trade.price_cents) % market.step, market.name).toBe(0);
        expect(Number(trade.price_cents), market.name).toBeGreaterThanOrEqual(band.lowCents);
        expect(Number(trade.price_cents), market.name).toBeLessThanOrEqual(band.highCents);
      }
      // The price they trade around is this market's own, and so is the book: both sides, a step of the price apart.
      expect(state.fairCents!, market.name).toBeGreaterThan(band.lowCents);
      expect(state.fairCents!, market.name).toBeLessThan(band.highCents);
      const book = await db.query(
        `SELECT o.side, COUNT(DISTINCT o.limit_price_cents) AS prices, MIN(o.limit_price_cents) AS low, MAX(o.limit_price_cents) AS high,
                BOOL_AND(o.limit_price_cents % $3 = 0) AS on_step
           FROM market_orders o JOIN users u ON u.id = o.user_id
          WHERE o.offering_id = $1 AND o.status = 'open' AND u.email = ANY($2::text[]) GROUP BY o.side`,
        [offeringId, castOf(market), market.step],
      );
      const side = (name: string) => book.find((row) => row.side === name)!;
      for (const name of ["buy", "sell"]) {
        expect(Number(side(name).prices), `${market.name} ${name}`).toBeGreaterThanOrEqual(LEVELS.fewest);
        expect(side(name).on_step, `${market.name} ${name}`).toBe(true);
      }
      expect(Number(side("buy").high), market.name).toBeLessThan(Number(side("sell").low));

      // Its first look at the six-hour span, and its typical bar, are kept under its own names and are its own figures.
      const keys = sampleTraderKeys(market);
      expect(await getState(db, keys.span), market.name).toEqual(state.span);
      expect(state.span, market.name).toMatchObject({ start: "2026-12-11T11:00:00.000Z", typical: typical.get(market.key) });
      expect(await getState(db, keys.typical), market.name).toBe(typical.get(market.key));
      expect(after.get(market.key)!.order, market.name).toBeGreaterThan(before.get(market.key)!.order);
    }
    // Soda Pop's records keep the names they have always had; each later horse's has the horse's key added.
    expect(sampleTraderKeys(SODA_POP)).toEqual({ span: SPAN_KEY, typical: TYPICAL_KEY });
    const kept = await db.query(`SELECT key FROM platform_state WHERE key LIKE 'sample_traders_%' ORDER BY key`);
    expect(kept.map((row) => row.key)).toEqual(
      [SPAN_KEY, TYPICAL_KEY, ...MORE_MARKETS.flatMap((market) => [`${SPAN_KEY}:${market.key}`, `${TYPICAL_KEY}:${market.key}`])].sort(),
    );
    // The quiet market's typical bar is a small part of Soda Pop's, so its six-hour span stops far sooner.
    expect(typical.get(quiet.key)!).toBeLessThan(typical.get(SODA_POP.key)! / 3);
    expect(new Set(SAMPLE_MARKETS.map((market) => states.get(market.key))).size).toBe(SAMPLE_MARKETS.length);
  }, 120_000);

  it("leave every other market alone in one market's turn, and trade in Soda Pop's when no market is named", async () => {
    const random = sequence(77);
    const turnsIn = async (market: SampleMarket | undefined, state: SampleTraderState, count: number) => {
      const before = await latest();
      for (let turn = 0; turn < count; turn += 1) {
        await sampleTradersTick(ctx, state, market ? { now: next(), random, market } : { now: next(), random });
      }
      const after = await latest();
      return SAMPLE_MARKETS.filter((sample) => after.get(sample.key)!.order !== before.get(sample.key)!.order).map((sample) => sample.key);
    };
    const lemonLime = MORE_MARKETS.find((market) => market.key === "lemon-lime")!;
    expect(await turnsIn(lemonLime, newSampleTraderState(), 25)).toEqual([lemonLime.key]);
    // As the callers written before the other markets call it.
    expect(await turnsIn(undefined, newSampleTraderState(), 25)).toEqual([SODA_POP.key]);
  }, 60_000);

  it("stop for the day in one market at that market's own limit, while the others go on", async () => {
    const random = sequence(5);
    const cherryCola = MORE_MARKETS.find((market) => market.key === "cherry-cola")!;
    const started = await startedToday(cherryCola);
    expect(started).toBeGreaterThan(0);
    const reached: SampleMarket = { ...cherryCola, traders: { ...cherryCola.traders, dailyCap: started } };
    const states = newSampleTraderStates();
    expect(await sampleTradersTick(ctx, states.get(cherryCola.key)!, { now: next(), random, market: reached })).toEqual({
      acted: false,
      reason: "enough for today",
    });
    // The same turn in the other markets, and in this one with its limit as it is.
    for (const market of SAMPLE_MARKETS) {
      const result = await sampleTradersTick(ctx, states.get(market.key)!, { now: next(), random, market });
      expect(result, market.name).not.toMatchObject({ reason: "enough for today" });
      expect(result, market.name).not.toMatchObject({ reason: "no sample history" });
    }
    // A horse whose history is not in yet has no turn; the others still do.
    await setState(fresh.db, cherryCola.mark, "to come");
    try {
      const results = await sampleTradersRound(ctx, states, { now: next(), random: () => 0 });
      expect(results.get(cherryCola.key)).toEqual({ acted: false, reason: "no sample history" });
      for (const market of SAMPLE_MARKETS) {
        if (market !== cherryCola) expect(results.get(market.key), market.name).not.toMatchObject({ reason: "no sample history" });
      }
    } finally {
      await setState(fresh.db, cherryCola.mark, true);
    }
  }, 60_000);

  it("start again from the end of their range when the last trade is a few steps of the market's own price past it", async () => {
    // Lemon Lime's market, whose step is a half dollar. This test stays the last to trade: it empties the offers.
    const lemonLime = MORE_MARKETS.find((market) => market.key === "lemon-lime")!;
    const offeringId = offerings.get(lemonLime.key)!;
    const book = (await bookValuePerShare(fresh.db, (await sampleMarketRow(fresh.db, lemonLime))!))!;
    const top = book * (1 + PREMIUM.highest);
    const firstPast = Math.ceil(top / lemonLime.step) * lemonLime.step;
    const buyer = await signIn(fresh.app, DEMO_ACCOUNTS.member, DEV_DEMO_PASSWORD);
    const seller = await signIn(fresh.app, DEMO_ACCOUNTS.secondStable, DEV_DEMO_PASSWORD);
    const random = sequence(23);
    const state = newSampleTraderState();
    /** Two visitors trade a share at `price`, above every offer; nobody watches for eleven minutes; then the sample members have a turn. */
    const printAndWait = async (price: number) => {
      await seller.post(`/api/offerings/${offeringId}/orders`).send({ side: "sell", units: 1, limitPriceCents: price }).expect(201);
      const sweep = await buyer
        .post(`/api/offerings/${offeringId}/orders`)
        .send({ side: "buy", units: 400, limitPriceCents: price, insiderRole: null })
        .expect(201);
      await buyer.post(`/api/orders/${sweep.body.order.id}/cancel`).send({}).expect(200);
      const [last] = await fresh.db.query(`SELECT price_cents FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC, seq DESC LIMIT 1`, [
        offeringId,
      ]);
      expect(Number(last!.price_cents)).toBe(price);
      at += FORGET_MS + 60_000;
      await sampleTradersTick(ctx, state, { now: next(), random, market: lemonLime });
    };
    // Four half dollars past the highest price the fair price could have, as a trade of their own may be while the
    // price is up there: they start again from that highest price. Six steps past is as far as they allow, and the
    // steps are this market's own: six of Soda Pop's quarter dollars would not reach this price.
    const near = firstPast + 4 * lemonLime.step;
    expect(near - top).toBeGreaterThan(6 * SODA_POP.step);
    await printAndWait(near);
    expect(Math.abs(state.fairCents! / top - 1)).toBeLessThan(0.005);
    expect(state.premium).toBeGreaterThan(PREMIUM.highest - 0.003);
    // Eight past it, though still a price their orders may stand at, is no guide: the market's usual premium again.
    const far = firstPast + 8 * lemonLime.step;
    expect(far).toBeLessThanOrEqual(sampleBand(book, lemonLime.step).highCents);
    await printAndWait(far);
    expect(Math.abs(state.fairCents! / (book * (1 + lemonLime.traders.usualPremium)) - 1)).toBeLessThan(0.005);
    expect(Math.abs(state.premium - lemonLime.traders.usualPremium)).toBeLessThan(0.003);
  }, 60_000);

  it("size each market's book, band and six-hour span by that market's settings, and Soda Pop's as before", () => {
    // With no market's figures given, each is Soda Pop's.
    expect(sampleBand(10_000)).toEqual(sampleBand(10_000, SODA_POP.step));
    expect(sampleBand(10_000)).toEqual({ lowCents: 9_200, highCents: 11_400 });
    expect(sampleBand(3_488, 10)).toEqual({ lowCents: 3_180, highCents: 4_000 });
    expect([1, 5, 14].map((steps) => sharesAtStep(steps))).toEqual([3, 6, 12]);
    expect([1, 5, 14].map((steps) => sharesAtStep(steps, 2.2))).toEqual([7, 13, 26]);
    expect([1, 5, 14].map((steps) => sharesAtStep(steps, 0.6))).toEqual([2, 4, 7]);
    expect(spanLimits({ from: 40, size: 50 })).toEqual({ slow: 100, full: 130 });
    expect(spanLimits({ from: 40, size: 50 }, 0.2)).toEqual({ slow: 52, full: 58 });
    expect(spanLimits({ from: 0, size: 50 }, 0.2)).toEqual({ slow: 30, full: 50 });
    expect(typicalBar([])).toBe(90);
    expect(typicalBar([], 0.2)).toBe(18);
    expect(typicalBar([10, 20, 30, 40, 1_000], 0.2)).toBe(40);
  });
});
