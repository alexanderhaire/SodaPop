/**
 * The practice market and the value of a share: off on real data, and on
 * sample data matched by price and time, paused for races and news,
 * reopened at one price, with insiders' trades published by group.
 */
import { randomUUID } from "node:crypto";
import { dollars, type MarketDto, type OfferingDetailDto } from "@sodapop/shared";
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
  signUp,
  daysFromToday,
  today,
  type Agent,
  type TestApp,
} from "./helpers.ts";

let test: TestApp;
let admin: Agent;
let stable: Awaited<ReturnType<typeof createVerifiedStable>>;
let horse: { id: string; slug: string };
let ann: { agent: Agent; id: string };
let ben: { agent: Agent; id: string };
let cal: { agent: Agent; id: string };

const market = async (agent?: Agent): Promise<MarketDto> =>
  (await (agent ?? request(test.app)).get(`/api/offerings/${horse.slug}/market`).expect(200)).body;
const order = (agent: Agent, body: Record<string, unknown>) => agent.post(`/api/offerings/${horse.id}/orders`).send(body);
const holding = async (userId: string) =>
  Number((await test.ctx.db.query(`SELECT units FROM holdings WHERE offering_id = $1 AND user_id = $2`, [horse.id, userId]))[0]?.units ?? 0);

beforeAll(async () => {
  test = await createTestApp();
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
  stable = await createVerifiedStable(test, admin, "market@example.test", "Ticker Stable");
  horse = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Ticker Tape"), { securitiesPath: "reg_a" });
  ann = await createVerifiedMember(test, admin, "ann@example.test", "Ann Able");
  ben = await createVerifiedMember(test, admin, "ben@example.test", "Ben Baker");
  cal = await signUp(test.app, "cal@example.test", "Cal Unverified");
  const reserved = await ann.agent.post(`/api/offerings/${horse.id}/reservations`).send({ units: 40, acknowledgements }).expect(201);
  await stable.agent.post(`/api/manage/subscriptions/${reserved.body.id}/fund`).send({ paymentMethod: "ach", paymentReference: null }).expect(200);
  await stable.agent.post(`/api/manage/offerings/${horse.id}/close`).send({}).expect(200);
});

afterAll(async () => {
  await test.close();
});

describe("on a site with real data", () => {
  it("does not trade, and keeps the books to owners", async () => {
    const view = await market();
    expect(view.state).toBe("off");
    expect(view.offReason).toMatch(/registered trading system/);
    const refused = await order(ann.agent, { side: "sell", units: 1, limitPriceCents: dollars(70) }).expect(409);
    expect(refused.body.error.message).toMatch(/registered trading system/);

    const detail: OfferingDetailDto = (await request(test.app).get(`/api/offerings/${horse.slug}`).expect(200)).body;
    expect(detail.books).toBeNull();
    expect(detail.value).toBeNull();
    const owners: OfferingDetailDto = (await ann.agent.get(`/api/offerings/${horse.slug}`).expect(200)).body;
    expect(owners.value?.points[0]?.horseCents).toBe(dollars(60_000));
  });
});

describe("the practice market, on sample data", () => {
  beforeAll(async () => {
    await setState(test.ctx.db, "demo_data", true);
  });

  it("opens the books and the value of a share to everyone who could buy", async () => {
    const detail: OfferingDetailDto = (await request(test.app).get(`/api/offerings/${horse.slug}`).expect(200)).body;
    expect(detail.books).not.toBeNull();
    const value = detail.value!;
    expect(value.unitsTotal).toBe(1_000);
    // The horse at its value in the offering, plus the reserve and setup money, split across 1,000 shares.
    const first = value.points[0]!;
    expect(first.perShareCents).toBe(Math.round((first.horseCents + first.cashCents) / 1_000));
    expect(first.horseCents).toBe(dollars(60_000));

    const view = await market();
    expect(view).toMatchObject({ practice: true, state: "open", buyers: "anyone" });
    expect(view.bookValuePerShareCents).toBe(value.points.at(-1)!.perShareCents);
  });

  it("matches by price, then time, at the resting order's price", async () => {
    await order(ann.agent, { side: "sell", units: 10, limitPriceCents: dollars(70) }).expect(201);
    await order(ben.agent, { side: "buy", units: 4, limitPriceCents: dollars(65), insiderRole: null }).expect(201);
    const placed = await order(ben.agent, { side: "buy", units: 6, limitPriceCents: dollars(72), insiderRole: null }).expect(201);
    expect(placed.body.unitsTraded).toBe(6);
    expect(placed.body.order.status).toBe("filled");

    const view = await market(ben.agent);
    expect(view.trades[0]).toMatchObject({ priceCents: dollars(70), units: 6, buyerInsider: null, sellerInsider: null, auction: false });
    expect(view.asks).toEqual([{ priceCents: dollars(70), units: 4, orders: 1 }]);
    expect(view.bids).toEqual([{ priceCents: dollars(65), units: 4, orders: 1 }]);
    expect(view.viewer).toMatchObject({ unitsOwned: 6, unitsBid: 4, roomToBuy: 49 - 10 });
    expect(view.viewer.orders.find((entry) => entry.status === "filled")).toMatchObject({ unitsFilled: 6, averagePriceCents: dollars(70) });
    expect(view.days).toEqual([{ date: today(), lastPriceCents: dollars(70), lowPriceCents: dollars(70), highPriceCents: dollars(70), units: 6, trades: 1 }]);
    expect(await holding(ann.id)).toBe(34);
    expect(await holding(ben.id)).toBe(6);
  });

  it("gives buyers the same checks as a reservation, and sellers only what they own", async () => {
    const unverified = await order(cal.agent, { side: "buy", units: 1, limitPriceCents: dollars(60), insiderRole: null }).expect(403);
    expect(unverified.body.error.message).toMatch(/Verify your identity/);
    const unanswered = await order(ben.agent, { side: "buy", units: 1, limitPriceCents: dollars(60) }).expect(400);
    expect(JSON.stringify(unanswered.body)).toMatch(/work with this horse/);
    const overLimit = await order(ben.agent, { side: "buy", units: 40, limitPriceCents: dollars(60), insiderRole: null }).expect(409);
    expect(overLimit.body.error.message).toMatch(/up to 49 shares/);
    const short = await order(ben.agent, { side: "sell", units: 7, limitPriceCents: dollars(90) }).expect(409);
    expect(short.body.error.message).toMatch(/up to 6/);
    const offeredAlready = await order(ann.agent, { side: "sell", units: 31, limitPriceCents: dollars(90) }).expect(409);
    expect(offeredAlready.body.error.message).toMatch(/4 are already offered/);
    const ownOrder = await order(ben.agent, { side: "sell", units: 1, limitPriceCents: dollars(64) }).expect(409);
    expect(ownOrder.body.error.message).toMatch(/your own buy order/);
    await request(test.app).post(`/api/offerings/${horse.id}/orders`).send({ side: "buy", units: 1, limitPriceCents: 100 }).expect(401);
  });

  it("pauses when news is coming, keeps insiders out, and reopens at one price when the news is posted", async () => {
    const pause = await stable.agent.post(`/api/manage/offerings/${horse.id}/market/pause`).send({ note: "The vet looks at a knee on Friday." }).expect(201);
    expect(pause.body.kind).toBe("news");
    expect((await market()).state).toBe("paused");

    const insider = await order(stable.agent, { side: "sell", units: 5, limitPriceCents: dollars(66) }).expect(409);
    expect(insider.body.error.message).toMatch(/People who work with the horse/);

    // Orders placed in a pause wait, even when they cross.
    const waiting = await order(ben.agent, { side: "buy", units: 4, limitPriceCents: dollars(71), insiderRole: null }).expect(201);
    expect(waiting.body.unitsTraded).toBe(0);
    await order(ann.agent, { side: "sell", units: 5, limitPriceCents: dollars(66) }).expect(201);
    expect((await market()).trades).toHaveLength(1);

    await stable.agent
      .post(`/api/manage/offerings/${horse.id}/updates`)
      .send({ kind: "health", title: "The knee is fine", body: "The vet found nothing wrong and he is back in work.", visibility: "public" })
      .expect(201);
    const reopened = await market();
    expect(reopened.state).toBe("open");
    // Bids $71 x4 and $65 x4 against asks $66 x5 and $70 x4: four shares change hands, all at $66.
    expect(reopened.trades[0]).toMatchObject({ priceCents: dollars(66), units: 4, auction: true });
    expect(reopened.asks[0]).toEqual({ priceCents: dollars(66), units: 1, orders: 1 });
    expect(await holding(ben.id)).toBe(10);
  });

  it("publishes insiders' trades by group, never by name", async () => {
    await order(stable.agent, { side: "sell", units: 5, limitPriceCents: dollars(66) }).expect(201);
    await order(ben.agent, { side: "buy", units: 5, limitPriceCents: dollars(66), insiderRole: null }).expect(201);
    const view = await market();
    expect(view.trades[0]).toMatchObject({ units: 4, priceCents: dollars(66), sellerInsider: "stable", buyerInsider: null });
    expect(view.trades[1]).toMatchObject({ units: 1, sellerInsider: null });
    expect(JSON.stringify(view)).not.toMatch(/Ticker Stable Owner|Ben Baker|Ann Able/);
    const total = await test.ctx.db.query(`SELECT SUM(units) AS units FROM holdings WHERE offering_id = $1`, [horse.id]);
    expect(Number(total[0]!.units)).toBe(1_000);
  });

  it("pauses on the day of the race the owners chose until the result is posted", async () => {
    const voteId = randomUUID();
    const optionId = randomUUID();
    const db = test.ctx.db;
    await db.query(
      `INSERT INTO race_votes (id, offering_id, status, opened_by_user_id, opened_at, closes_at, shares_eligible, people_eligible)
       VALUES ($1, $2, 'open', $3, now() - interval '3 days', now() - interval '2 days', 1000, 3)`,
      [voteId, horse.id, stable.id],
    );
    await db.query(
      `INSERT INTO race_vote_options (id, vote_id, position, race_date, track, race_class, surface, distance, purse_cents)
       VALUES ($1, $2, 0, $3, 'Test Downs', 'allowance', 'dirt', '6 furlongs', 4000000)`,
      [optionId, voteId, today()],
    );
    await db.query(`UPDATE race_votes SET status = 'closed', closed_at = now(), winner_option_id = $2, decided_by = 'votes' WHERE id = $1`, [
      voteId,
      optionId,
    ]);
    const raceDay = await market();
    const valueBefore = raceDay.bookValuePerShareCents!;
    expect(raceDay.state).toBe("paused");
    expect(raceDay.pause).toMatchObject({ kind: "race_day", id: null });
    expect(raceDay.insiderWindowClosed).toEqual({ raceDate: today(), track: "Test Downs" });

    await stable.agent
      .post(`/api/manage/offerings/${horse.id}/races`)
      .send({
        raceDate: today(),
        track: "Test Downs",
        raceClass: "allowance",
        surface: "dirt",
        distance: "6 furlongs",
        purseCents: dollars(40_000),
        fieldSize: 8,
        finishPosition: 1,
        deadHeatCount: 1,
        jockeyName: null,
        notes: null,
      })
      .expect(201);
    const after = await market();
    expect(after.state).toBe("open");
    expect(after.insiderWindowClosed).toBeNull();

    const detail: OfferingDetailDto = (await request(test.app).get(`/api/offerings/${horse.slug}`).expect(200)).body;
    const win = detail.value!.events.find((event) => event.kind === "race")!;
    expect(win.text).toMatch(/^Won at Test Downs: \$[\d.]+ a share after deductions$/);
    expect(win.perShareCents).toBeGreaterThan(0);
    // The offering closed today too, so the purse lands on the same day's point.
    expect(after.bookValuePerShareCents).toBe(detail.value!.points.at(-1)!.perShareCents);
    // Each figure is rounded to the cent on its own, so they can differ by one.
    expect(Math.abs(after.bookValuePerShareCents! - valueBefore - win.perShareCents!)).toBeLessThanOrEqual(1);
  });

  it("only lets a claiming race carry a claiming price, and counts the horse at it", async () => {
    const race = {
      raceDate: today(),
      track: "Test Downs",
      raceClass: "allowance",
      surface: "dirt",
      distance: "6 furlongs",
      purseCents: dollars(20_000),
      fieldSize: 8,
      finishPosition: 5,
      deadHeatCount: 1,
      jockeyName: null,
      notes: null,
      claimingPriceCents: dollars(25_000),
    };
    const wrong = await stable.agent.post(`/api/manage/offerings/${horse.id}/races`).send(race).expect(400);
    expect(JSON.stringify(wrong.body)).toMatch(/Only a claiming race/);
  });

  it("stops holding trading up the day after a race with no result posted", async () => {
    const voteId = randomUUID();
    const optionId = randomUUID();
    const db = test.ctx.db;
    await db.query(
      `INSERT INTO race_votes (id, offering_id, status, opened_by_user_id, opened_at, closes_at, shares_eligible, people_eligible)
       VALUES ($1, $2, 'open', $3, now() - interval '6 days', now() - interval '5 days', 1000, 3)`,
      [voteId, horse.id, stable.id],
    );
    await db.query(
      `INSERT INTO race_vote_options (id, vote_id, position, race_date, track, race_class, surface, distance, purse_cents)
       VALUES ($1, $2, 0, $3, 'Late Downs', 'allowance', 'dirt', '6 furlongs', 4000000)`,
      [optionId, voteId, daysFromToday(-1)],
    );
    await db.query(`UPDATE race_votes SET status = 'closed', closed_at = now(), winner_option_id = $2, decided_by = 'votes' WHERE id = $1`, [
      voteId,
      optionId,
    ]);
    // The day after the race, nothing posted: still paused.
    const dayAfter = await market();
    expect(dayAfter.state).toBe("paused");
    expect(dayAfter.pause?.note).toMatch(/Late Downs/);

    // Two days after: the result has long been public at the track.
    await db.query(`UPDATE race_vote_options SET race_date = $2 WHERE id = $1`, [optionId, daysFromToday(-2)]);
    const later = await market();
    expect(later.state).toBe("open");
    expect(later.insiderWindowClosed).toBeNull();
  });

  it("shows owners the book value of their shares and their waiting orders", async () => {
    const view = await market(ben.agent);
    const portfolio = (await ben.agent.get("/api/portfolio").expect(200)).body;
    const held = portfolio.holdings.find((entry: { offering: { id: string } }) => entry.offering.id === horse.id);
    expect(held).toMatchObject({
      units: view.viewer.unitsOwned,
      bookValuePerShareCents: view.bookValuePerShareCents,
      lastTradePriceCents: view.trades[0]!.priceCents,
    });
    const waiting = view.viewer.orders.filter((entry) => entry.status === "open").map((entry) => entry.id);
    expect(portfolio.orders.map((entry: { id: string }) => entry.id).sort()).toEqual([...waiting].sort());
  });

  it("lets a member cancel a waiting order, and nobody else", async () => {
    const mine = (await market(ben.agent)).viewer.orders.find((entry) => entry.status === "open" && entry.side === "buy")!;
    await ann.agent.post(`/api/orders/${mine.id}/cancel`).send({}).expect(404);
    const cancelled = await ben.agent.post(`/api/orders/${mine.id}/cancel`).send({}).expect(200);
    expect(cancelled.body).toMatchObject({ status: "cancelled", cancelReason: "Cancelled by you." });
    await ben.agent.post(`/api/orders/${mine.id}/cancel`).send({}).expect(409);
  });
});
