/**
 * The five sample markets: a new sample site ends with all of them, a site
 * seeded before four of the horses existed gains them once, and Soda Pop's
 * history is what it was before the others were added.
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
import type { MarketSummaryDto, OfferingSummaryDto } from "@sodapop/shared";
import { createApp } from "../src/app.ts";
import { ensureAdmin } from "../src/auth.ts";
import { loadConfig, type Config } from "../src/config.ts";
import type { AppContext } from "../src/context.ts";
import { createDb, type Db } from "../src/db/index.ts";
import { migrate } from "../src/db/migrate.ts";
import { getState, setState } from "../src/platform.ts";
import { DEMO_ACCOUNTS, DEV_DEMO_PASSWORD } from "../src/seed/accounts.ts";
import { seedDemo } from "../src/seed/demo.ts";
import { demoMarketUnderWay, SAMPLE_TRADES_UNDER_WAY, seedDemoMarkets } from "../src/seed/demoMarket.ts";
import { addSampleHorses } from "../src/seed/moreHorses.ts";
import { MORE_HORSES_KEY, MORE_MARKETS, SAMPLE_MARKETS, SODA_POP, sampleMarketRow, type MoreHorses } from "../src/seed/sampleMarkets.ts";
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

const offeringIdOf = async (db: Db, key: string) => (await sampleMarketRow(db, SAMPLE_MARKETS.find((market) => market.key === key)!))!.id as string;

const publicHorses = async (app: Express) =>
  ((await request(app).get("/api/offerings").expect(200)).body as OfferingSummaryDto[]).map((offering) => offering.horse.name).sort();

let fresh: Site;
/** The four later horses on the new site, as the first load made them, before any trade. */
const loaded = new Map<string, Awaited<ReturnType<typeof horseOf>>>();

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(SEEDED_AT);
  fresh = await newSite();
  expect(await seedDemo(fresh.ctx)).toBe(true);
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
      // A share trades near what the books say it is worth.
      const premium = market.stats.lastPriceCents! / market.bookValuePerShareCents! - 1;
      expect(premium, market.horseName).toBeGreaterThan(-0.06);
      expect(premium, market.horseName).toBeLessThan(0.12);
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
    expect(await addSampleHorses(old.ctx)).toBe(4);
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

  it("refuses members' orders only in a horse whose history is not in yet", async () => {
    const member = await signIn(old.app, DEMO_ACCOUNTS.member, DEV_DEMO_PASSWORD);
    const [cherryCola, lemonLime, sodaPop] = await Promise.all(["cherry-cola", "lemon-lime", "soda-pop"].map((key) => offeringIdOf(old.db, key)));
    expect(await demoMarketUnderWay(old.db)).toBe(false);
    const lemonLimeMark = MORE_MARKETS.find((market) => market.key === "lemon-lime")!.mark;
    // As seedDemoMarkets marks a horse whose history is to come after the ones before it.
    await setState(old.db, lemonLimeMark, "to come");
    expect(await demoMarketUnderWay(old.db)).toBe(true);
    expect(await demoMarketUnderWay(old.db, lemonLime!)).toBe(true);
    expect(await demoMarketUnderWay(old.db, cherryCola!)).toBe(false);
    expect(await demoMarketUnderWay(old.db, sodaPop!)).toBe(false);
    const refused = await sell(member, lemonLime!, 40_000).expect(409);
    expect(refused.body.error.message).toBe(SAMPLE_TRADES_UNDER_WAY);
    // The other horses trade meanwhile. (Taken back at once, so the history to come finds the book empty.)
    const placed = await sell(member, cherryCola!, 20_000).expect(201);
    await member.post(`/api/orders/${placed.body.order.id}/cancel`).expect(200);
    await old.db.query(`DELETE FROM platform_state WHERE key = $1`, [lemonLimeMark]);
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
  });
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
