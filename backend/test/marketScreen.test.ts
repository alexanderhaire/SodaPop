/**
 * What the trading screen reads and does beyond the order book: which side
 * took each trade, market orders, the last 24 hours, candles and the list of
 * markets.
 */
import { dollars, MARKET_ORDER_BAND_BPS, type MarketCandlesDto, type MarketDto, type MarketSummaryDto } from "@sodapop/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setState } from "../src/platform.ts";
import {
  acknowledgements,
  ADMIN,
  createTestApp,
  createVerifiedMember,
  createVerifiedStable,
  goLive,
  sampleListing,
  signIn,
  type Agent,
  type TestApp,
} from "./helpers.ts";

let test: TestApp;
let stable: Awaited<ReturnType<typeof createVerifiedStable>>;
let horse: { id: string; slug: string };
let ann: { agent: Agent; id: string };
let ben: { agent: Agent; id: string };
let cal: { agent: Agent; id: string };

const market = async (agent?: Agent): Promise<MarketDto> =>
  (await (agent ?? request(test.app)).get(`/api/offerings/${horse.slug}/market`).expect(200)).body;
const order = (agent: Agent, body: Record<string, unknown>) => agent.post(`/api/offerings/${horse.id}/orders`).send(body);
const candles = async (interval: string): Promise<MarketCandlesDto> =>
  (await request(test.app).get(`/api/offerings/${horse.slug}/market/candles?interval=${interval}`).expect(200)).body;

beforeAll(async () => {
  test = await createTestApp();
  const admin = await signIn(test.app, ADMIN.email, ADMIN.password);
  stable = await createVerifiedStable(test, admin, "screen@example.test", "Screen Stable");
  horse = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Ticker Lights"), {
    securitiesPath: "reg_a",
  });
  ann = await createVerifiedMember(test, admin, "ann@screen.test", "Ann Able");
  ben = await createVerifiedMember(test, admin, "ben@screen.test", "Ben Baker");
  cal = await createVerifiedMember(test, admin, "cal@screen.test", "Cal Carter");
  const reserved = await ann.agent.post(`/api/offerings/${horse.id}/reservations`).send({ units: 40, acknowledgements }).expect(201);
  await stable.agent
    .post(`/api/manage/subscriptions/${reserved.body.id}/fund`)
    .send({ paymentMethod: "ach", paymentReference: null })
    .expect(200);
  await stable.agent.post(`/api/manage/offerings/${horse.id}/close`).send({}).expect(200);
});

afterAll(async () => {
  await test.close();
});

describe("on a site with real data", () => {
  it("lists no markets and draws no candles", async () => {
    expect((await request(test.app).get("/api/markets").expect(200)).body).toEqual([]);
    expect((await candles("1d")).candles).toEqual([]);
    expect((await market()).stats).toMatchObject({ lastPriceCents: null, volume24hUnits: 0, trades24h: 0 });
  });
});

describe("the trading screen, on sample data", () => {
  beforeAll(async () => {
    await setState(test.ctx.db, "demo_data", true);
  });

  it("records which side took each trade", async () => {
    await order(ann.agent, { side: "sell", units: 5, limitPriceCents: dollars(70) }).expect(201);
    await order(ben.agent, { side: "buy", units: 2, limitPriceCents: dollars(72), insiderRole: null }).expect(201);
    await order(ben.agent, { side: "buy", units: 3, limitPriceCents: dollars(65), insiderRole: null }).expect(201);
    await order(ann.agent, { side: "sell", units: 1, limitPriceCents: dollars(60) }).expect(201);
    const view = await market();
    // Newest first: Ann's sale met Ben's bid at $65, after Ben's bid took Ann's offer at $70.
    expect(view.trades.map((trade) => [trade.priceCents, trade.units, trade.takerSide])).toEqual([
      [dollars(65), 1, "sell"],
      [dollars(70), 2, "buy"],
    ]);
  });

  it("fills a market order at the best prices on offer and keeps nothing waiting", async () => {
    const placed = await order(cal.agent, { side: "buy", type: "market", units: 3, insiderRole: null }).expect(201);
    expect(placed.body.unitsTraded).toBe(3);
    expect(placed.body.order).toMatchObject({
      type: "market",
      status: "filled",
      unitsFilled: 3,
      averagePriceCents: dollars(70),
      limitPriceCents: Math.ceil((dollars(70) * (10_000 + MARKET_ORDER_BAND_BPS)) / 10_000),
    });
    expect((await market()).asks).toEqual([]);
  });

  it("refuses a market order with nothing on the other side, and a limit order without a price", async () => {
    const empty = await order(cal.agent, { side: "buy", type: "market", units: 1, insiderRole: null }).expect(409);
    expect(empty.body.error.message).toMatch(/Nobody is selling/);
    const noPrice = await order(cal.agent, { side: "buy", units: 1, insiderRole: null }).expect(400);
    expect(JSON.stringify(noPrice.body)).toMatch(/Enter a price/);
  });

  it("goes no more than 5% past the best price, and cancels the rest", async () => {
    await order(ann.agent, { side: "sell", units: 2, limitPriceCents: dollars(70) }).expect(201);
    await order(ann.agent, { side: "sell", units: 5, limitPriceCents: dollars(80) }).expect(201);
    const placed = await order(cal.agent, { side: "buy", type: "market", units: 4, insiderRole: null }).expect(201);
    expect(placed.body.unitsTraded).toBe(2);
    expect(placed.body.order).toMatchObject({ status: "cancelled", unitsFilled: 2, averagePriceCents: dollars(70) });
    expect(placed.body.order.cancelReason).toMatch(/other 2 within 5% of the best price/);
    // The $80 offer was too far past $70, so it still waits.
    expect((await market()).asks).toEqual([{ priceCents: dollars(80), units: 5, orders: 1 }]);
    expect((await market(cal.agent)).viewer.orders.filter((entry) => entry.status === "open")).toEqual([]);
  });

  it("will not let a market order trade with the member's own order", async () => {
    // Ben still bids $65 for 2.
    const own = await order(ben.agent, { side: "sell", type: "market", units: 1 }).expect(409);
    expect(own.body.error.message).toMatch(/your own buy order/);
    const sold = await order(cal.agent, { side: "sell", type: "market", units: 1 }).expect(201);
    expect(sold.body).toMatchObject({ unitsTraded: 1, order: { status: "filled", averagePriceCents: dollars(65) } });
    expect((await market()).trades[0]).toMatchObject({ priceCents: dollars(65), takerSide: "sell" });
  });

  it("refuses market orders while trading is paused, and reopens with an auction no side took", async () => {
    const pause = await stable.agent
      .post(`/api/manage/offerings/${horse.id}/market/pause`)
      .send({ note: "A buyer has made an offer for him." })
      .expect(201);
    const refused = await order(cal.agent, { side: "buy", type: "market", units: 1, insiderRole: null }).expect(409);
    expect(refused.body.error.message).toMatch(/paused/);
    // A limit order that crosses waits for the reopening.
    await order(cal.agent, { side: "buy", units: 1, limitPriceCents: dollars(81), insiderRole: null }).expect(201);
    await stable.agent.post(`/api/market/pauses/${pause.body.id}/lift`).send({}).expect(200);
    const reopened = await market();
    expect(reopened.state).toBe("open");
    expect(reopened.trades[0]).toMatchObject({ priceCents: dollars(80), units: 1, auction: true, takerSide: null });
  });

  it("sums up the last 24 hours, and measures the change from the price a day ago", async () => {
    const now = await market();
    expect(now.stats).toMatchObject({
      lastPriceCents: dollars(80),
      priceDayAgoCents: null,
      high24hCents: dollars(80),
      low24hCents: dollars(65),
      trades24h: 6,
      volume24hUnits: 2 + 1 + 3 + 2 + 1 + 1,
    });
    expect(now.stats.volume24hCents).toBe(now.trades.reduce((sum, trade) => sum + trade.units * trade.priceCents, 0));

    // Move the first two trades back two days: they leave the 24 hours, and the later one sets the price a day ago.
    const [first, second] = await test.ctx.db.query(`SELECT id FROM market_trades WHERE offering_id = $1 ORDER BY seq LIMIT 2`, [horse.id]);
    await test.ctx.db.query(`UPDATE market_trades SET traded_at = now() - interval '50 hours' WHERE id = $1`, [first!.id]);
    await test.ctx.db.query(`UPDATE market_trades SET traded_at = now() - interval '49 hours' WHERE id = $1`, [second!.id]);
    const later = await market();
    expect(later.stats).toMatchObject({ priceDayAgoCents: dollars(65), trades24h: 4, volume24hUnits: 3 + 2 + 1 + 1 });
  });

  it("draws candles for each span on SodaPop's calendar", async () => {
    // Three trades one Monday morning in New York, and one the next day.
    const at = ["2026-11-02 09:20:00-05", "2026-11-02 09:50:00-05", "2026-11-02 10:10:00-05", "2026-11-03 15:30:00-05"];
    const ids = await test.ctx.db.query(`SELECT id FROM market_trades WHERE offering_id = $1 ORDER BY seq LIMIT 4`, [horse.id]);
    for (const [index, { id }] of ids.entries()) {
      await test.ctx.db.query(`UPDATE market_trades SET traded_at = $2::timestamptz WHERE id = $1`, [id, at[index]]);
    }
    // In order of time: $70 x2, $65 x1, $70 x3, $70 x2.
    const hourly = (await candles("1h")).candles.slice(0, 3);
    expect(
      hourly.map((candle) => [
        candle.start,
        candle.openCents,
        candle.highCents,
        candle.lowCents,
        candle.closeCents,
        candle.units,
        candle.trades,
      ]),
    ).toEqual([
      ["2026-11-02T14:00:00.000Z", dollars(70), dollars(70), dollars(65), dollars(65), 3, 2],
      ["2026-11-02T15:00:00.000Z", dollars(70), dollars(70), dollars(70), dollars(70), 3, 1],
      ["2026-11-03T20:00:00.000Z", dollars(70), dollars(70), dollars(70), dollars(70), 2, 1],
    ]);
    const fourHourly = (await candles("4h")).candles[0]!;
    expect(fourHourly).toMatchObject({
      start: "2026-11-02T13:00:00.000Z",
      openCents: dollars(70),
      closeCents: dollars(70),
      units: 6,
      trades: 3,
    });
    // Quarter hours: 9:15, 9:45 and 10:00 in New York, then 3:30 the next day.
    const quarterHourly = (await candles("15m")).candles.slice(0, 4);
    expect(quarterHourly.map((candle) => [candle.start, candle.units, candle.trades])).toEqual([
      ["2026-11-02T14:15:00.000Z", 2, 1],
      ["2026-11-02T14:45:00.000Z", 1, 1],
      ["2026-11-02T15:00:00.000Z", 3, 1],
      ["2026-11-03T20:30:00.000Z", 2, 1],
    ]);
    // Six hours from midnight in New York: 6 a.m. to noon, then noon to 6 p.m. the next day.
    const sixHourly = (await candles("6h")).candles.slice(0, 2);
    expect(sixHourly.map((candle) => [candle.start, candle.lowCents, candle.units, candle.trades])).toEqual([
      ["2026-11-02T11:00:00.000Z", dollars(65), 6, 3],
      ["2026-11-03T17:00:00.000Z", dollars(70), 2, 1],
    ]);
    const daily = await candles("1d");
    expect(daily.interval).toBe("1d");
    expect(daily.candles[0]).toMatchObject({
      start: "2026-11-02T05:00:00.000Z",
      lowCents: dollars(65),
      units: 6,
      valueCents: dollars(70) * 5 + dollars(65),
    });
    const weekly = (await candles("1w")).candles[0]!;
    expect(weekly).toMatchObject({ start: "2026-11-02T05:00:00.000Z", units: 8, trades: 4 });
    // Anything else is read as days.
    expect((await candles("toString")).interval).toBe("1d");
  });

  it("lists the horse among the markets, with its best prices and its last 24 hours", async () => {
    const markets: MarketSummaryDto[] = (await request(test.app).get("/api/markets").expect(200)).body;
    const listed = markets.find((entry) => entry.slug === horse.slug)!;
    const view = await market();
    expect(listed).toMatchObject({
      offeringId: horse.id,
      horseName: "Ticker Lights",
      stableName: "Screen Stable",
      state: "open",
      bestBidCents: view.bids[0]?.priceCents ?? null,
      bestAskCents: view.asks[0]?.priceCents ?? null,
      bookValuePerShareCents: view.bookValuePerShareCents,
      stats: view.stats,
    });
  });

  it("lets an order pass the member's own order only when other members fill it first", async () => {
    // Ben still bids $65 for 1. Cal bids $66 for 2, ahead of him.
    await order(cal.agent, { side: "buy", units: 2, limitPriceCents: dollars(66), insiderRole: null }).expect(201);
    const sold = await order(ben.agent, { side: "sell", type: "market", units: 2 }).expect(201);
    expect(sold.body).toMatchObject({ unitsTraded: 2, order: { status: "filled", averagePriceCents: dollars(66) } });

    await order(cal.agent, { side: "buy", units: 1, limitPriceCents: dollars(66), insiderRole: null }).expect(201);
    const tooFar = await order(ben.agent, { side: "sell", type: "market", units: 2 }).expect(409);
    expect(tooFar.body.error.message).toBe(
      "This order would trade with your own buy order at $65.00. Cancel that one first, or trade 1 share or fewer.",
    );
    // A limit order that would be left waiting below his own bid is refused the same way.
    const waiting = await order(ben.agent, { side: "sell", units: 2, limitPriceCents: dollars(64) }).expect(409);
    expect(waiting.body.error.message).toMatch(/your own buy order at \$65\.00/);
    const filled = await order(ben.agent, { side: "sell", units: 1, limitPriceCents: dollars(64) }).expect(201);
    expect(filled.body).toMatchObject({ unitsTraded: 1, order: { status: "filled", averagePriceCents: dollars(66) } });
    expect((await market()).bids).toEqual([{ priceCents: dollars(65), units: 1, orders: 1 }]);
  });

  it("while trading is paused, refuses an order that would wait across the member's own", async () => {
    const pause = await stable.agent.post(`/api/manage/offerings/${horse.id}/market/pause`).send({ note: "News on Friday." }).expect(201);
    // Cal's bid at $70 waits ahead of Ben's at $65, but nothing trades while paused, so Ben's sale would wait below his own bid.
    const cal70 = await order(cal.agent, { side: "buy", units: 2, limitPriceCents: dollars(70), insiderRole: null }).expect(201);
    const refused = await order(ben.agent, { side: "sell", units: 1, limitPriceCents: dollars(60) }).expect(409);
    expect(refused.body.error.message).toBe("This order would trade with your own buy order at $65.00. Cancel that one first.");
    await stable.agent.post(`/api/market/pauses/${pause.body.id}/lift`).send({}).expect(200);
    await cal.agent.post(`/api/orders/${cal70.body.order.id}/cancel`).send({}).expect(200);
  });

  it("shows a member every order they have waiting, however many they have finished", async () => {
    const waiting = await order(cal.agent, { side: "buy", units: 1, limitPriceCents: dollars(50), insiderRole: null }).expect(201);
    // A long history of finished orders after it.
    for (let index = 0; index < 105; index += 1) {
      await test.ctx.db.query(
        `INSERT INTO market_orders (id, offering_id, user_id, side, type, limit_price_cents, units, units_filled, status, source, created_at, closed_at, cancel_reason)
         VALUES (gen_random_uuid(), $1, $2, 'buy', 'limit', 100, 1, 0, 'cancelled', 'web', now() + make_interval(secs => $3), now(), 'Cancelled by you.')`,
        [horse.id, cal.id, index + 1],
      );
    }
    const orders = (await market(cal.agent)).viewer.orders;
    expect(orders.filter((entry) => entry.status === "open").map((entry) => entry.id)).toEqual([waiting.body.order.id]);
    expect(orders.filter((entry) => entry.status !== "open")).toHaveLength(10);
    await cal.agent.post(`/api/orders/${waiting.body.order.id}/cancel`).send({}).expect(200);
  });
});
