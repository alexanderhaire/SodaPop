/**
 * Soda Pop's sample history made at a second time of day: four on a Saturday
 * morning in New York.
 *
 * sampleMarkets.test.ts holds Soda Pop's history to what it was before the
 * other sample horses were added, at half past ten on a Friday morning. At
 * that time the busy days' price stays well inside the limits the sample
 * members' fair price keeps to around the book value (PREMIUM in
 * sampleTraders.ts), so the rule that keeps every history's busy days inside
 * them (busyPriceWithin, demoMarket.ts) changes nothing there, and that test
 * would pass without the rule. At this time the rule is needed: made without
 * it, the busy days' price went under the lower limit, to a trade at $86.75
 * on 2 December at a book value of $90.56, where the limit is $86.94.
 *
 * Time is simulated as in that file: only Date is faked, and the embedded
 * database's own clock follows it, so this test always runs on the embedded
 * database.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addCalendarDays, valueOn } from "@sodapop/shared";
import { ensureAdmin } from "../src/auth.ts";
import { loadConfig, type Config } from "../src/config.ts";
import type { AppContext } from "../src/context.ts";
import { createDb, type Db } from "../src/db/index.ts";
import { migrate } from "../src/db/migrate.ts";
import { calendarDate, today } from "../src/lib/dates.ts";
import { seedDemo } from "../src/seed/demo.ts";
import { seedDemoMarket } from "../src/seed/demoMarket.ts";
import { SODA_POP, sampleMarketRow } from "../src/seed/sampleMarkets.ts";
import { LEVELS, newSampleTraderStates, noteMarketView, PREMIUM, sampleTradersRound } from "../src/seed/sampleTraders.ts";
import { bookValuePerShare, loadValueHistory } from "../src/services/value.ts";
import { ADMIN } from "./helpers.ts";

/** Four on a Saturday morning in New York. */
const SEEDED_AT = Date.parse("2026-12-12T09:00:00Z");

const config: Config = loadConfig({
  NODE_ENV: "test",
  ADMIN_EMAIL: ADMIN.email,
  ADMIN_PASSWORD: ADMIN.password,
  UPLOAD_DIR: `/tmp/sodapop-test-uploads-${process.pid}-soda-pop`,
});

/** The same numbers every run. */
function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

let db: Db;
let ctx: AppContext;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(SEEDED_AT);
  db = await createDb({ databaseUrl: null, dataDir: null });
  await migrate(db);
  ctx = { db, config };
  await ensureAdmin(ctx);
  const said = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(await seedDemo(ctx)).toBe(true);
    // Soda Pop's history alone: the later horses are there, as on any new site, with no trades yet.
    expect(await seedDemoMarket(ctx)).toBe(true);
  } finally {
    said.mockRestore();
  }
}, 240_000);
afterAll(async () => {
  await db.close();
  vi.useRealTimers();
});

describe("Soda Pop's sample history, made at four in the morning", () => {
  it("keeps its busy days inside the sample members' limits, where before that rule its price went under them", async () => {
    const row = (await sampleMarketRow(db, SODA_POP))!;
    const trades = await db.query(`SELECT traded_at, price_cents FROM market_trades WHERE offering_id = $1 ORDER BY seq`, [row.id]);
    // The months before the busy days begin as they always did: the rule is used only on the busy days.
    expect(new Date(trades[0]!.traded_at as string).toISOString()).toBe("2026-07-11T14:54:00.000Z");
    expect(Number(trades[0]!.price_cents)).toBe(9375);

    // Each busy day's trades lie inside the limits around that day's book value, where the sample members' fair price is.
    const points = (await loadValueHistory(db, row))!.points;
    const busyFrom = addCalendarDays(today(), -SODA_POP.history.busy.days);
    let busy = 0;
    let lowest = Number.POSITIVE_INFINITY;
    for (const trade of trades) {
      const day = calendarDate(trade.traded_at as Date | string);
      if (day < busyFrom) continue;
      busy += 1;
      const book = valueOn(points, day)?.perShareCents ?? points[0]!.perShareCents;
      const price = Number(trade.price_cents);
      lowest = Math.min(lowest, price / book - 1);
      expect(price, day).toBeGreaterThanOrEqual(book * (1 + PREMIUM.lowest));
      expect(price, day).toBeLessThanOrEqual(book * (1 + PREMIUM.highest));
    }
    expect(busy).toBeGreaterThan(500);
    // At this time the rule is at work: the price comes down to near the lower limit, though no further.
    expect(lowest).toBeLessThan(PREMIUM.lowest + 0.015);

    // And the history ends inside the limits, where the sample members carry on from it.
    const bookNow = (await bookValuePerShare(db, row))!;
    expect(bookNow).toBe(9056);
    const last = Number(trades.at(-1)!.price_cents) / bookNow - 1;
    expect(last).toBeGreaterThanOrEqual(PREMIUM.lowest);
    expect(last).toBeLessThanOrEqual(PREMIUM.highest);
  });

  it("leaves a market the sample members trade in at once, from the price it ends at", async () => {
    const row = (await sampleMarketRow(db, SODA_POP))!;
    const [before] = await db.query(`SELECT COALESCE(MAX(seq), 0) AS seq FROM market_trades WHERE offering_id = $1`, [row.id]);
    const [last] = await db.query(`SELECT price_cents FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC, seq DESC LIMIT 1`, [
      row.id,
    ]);
    // Half a dozen minutes of someone watching: a round every 13 seconds, and a turn in Soda Pop's market in each.
    const traders: AppContext = { ...ctx, config: { ...config, sampleTraders: true } };
    const states = newSampleTraderStates();
    const random = sequence(12_345);
    let at = SEEDED_AT;
    for (let round = 0; round < 30; round += 1) {
      at += 13_000;
      vi.setSystemTime(at);
      noteMarketView(at);
      await sampleTradersRound(traders, states, { now: at, random });
      // After the first turn the price they trade around is still the history's last, give or take a little.
      if (round === 0) expect(Math.abs(states.get(SODA_POP.key)!.fairCents! / Number(last!.price_cents) - 1)).toBeLessThan(0.005);
    }
    const [made] = await db.query(`SELECT COUNT(*) AS n FROM market_trades WHERE offering_id = $1 AND seq > $2`, [row.id, before!.seq]);
    expect(Number(made!.n)).toBeGreaterThan(0);
    // And the book the history left is still there: neither side was taken away to be formed again.
    const book = await db.query(
      `SELECT side, COUNT(DISTINCT limit_price_cents) AS prices FROM market_orders WHERE offering_id = $1 AND status = 'open' GROUP BY side`,
      [row.id],
    );
    for (const side of ["buy", "sell"]) {
      expect(Number(book.find((found) => found.side === side)?.prices ?? 0), side).toBeGreaterThanOrEqual(LEVELS.fewest);
    }
  }, 120_000);
});
