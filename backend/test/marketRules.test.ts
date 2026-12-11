/**
 * The practice market's rules under pressure: race days when more than one
 * race has been chosen, news that is not a result, people who work with the
 * horse, limits that fall while a bid waits, and a market order facing one
 * far-off price, and a payout or a call for money landing on waiting orders.
 * Each case trades its own horse.
 */
import { randomUUID } from "node:crypto";
import { dollars, type MarketDto } from "@sodapop/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setState } from "../src/platform.ts";
import {
  acknowledgements,
  ADMIN,
  createTestApp,
  createVerifiedMember,
  createVerifiedStable,
  daysFromToday,
  goLive,
  sampleListing,
  signIn,
  today,
  type Agent,
  type TestApp,
} from "./helpers.ts";

type Member = { agent: Agent; id: string };
type Horse = { id: string; slug: string };

let test: TestApp;
let admin: Agent;
let stable: Awaited<ReturnType<typeof createVerifiedStable>>;
let members: Member[];
let horses = 0;

beforeAll(async () => {
  test = await createTestApp();
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
  stable = await createVerifiedStable(test, admin, "rules@example.test", "Rule Book Stable");
  members = [];
  for (const name of ["Ann", "Ben", "Cal", "Dee", "Eve", "Fay", "Gus"]) {
    members.push(await createVerifiedMember(test, admin, `${name.toLowerCase()}@rules.example.test`, `${name} Member`));
  }
  await setState(test.ctx.db, "demo_data", true);
});

afterAll(async () => {
  await test.close();
});

/** A racing horse of its own, with the first members holding the shares given. */
async function newHorse(holders: number[], terms: Record<string, unknown> = {}): Promise<Horse> {
  horses += 1;
  const horse = await goLive(
    stable.agent,
    admin,
    sampleListing(stable.stableId, { minUnitsToClose: 1, ...terms } as never, `Rule Horse ${horses}`),
    { securitiesPath: "reg_a" },
  );
  for (const [index, units] of holders.entries()) {
    if (units === 0) continue;
    const reserved = await members[index]!.agent.post(`/api/offerings/${horse.id}/reservations`).send({ units, acknowledgements }).expect(201);
    await stable.agent.post(`/api/manage/subscriptions/${reserved.body.id}/fund`).send({ paymentMethod: "ach", paymentReference: null }).expect(200);
  }
  await stable.agent.post(`/api/manage/offerings/${horse.id}/close`).send({}).expect(200);
  return horse;
}

const market = async (horse: Horse, who?: Member): Promise<MarketDto> =>
  (await (who?.agent ?? request(test.app)).get(`/api/offerings/${horse.slug}/market`).expect(200)).body;
const order = (horse: Horse, who: { agent: Agent }, body: Record<string, unknown>) => who.agent.post(`/api/offerings/${horse.id}/orders`).send(body);
const holding = async (horse: Horse, userId: string) =>
  Number((await test.ctx.db.query(`SELECT units FROM holdings WHERE offering_id = $1 AND user_id = $2`, [horse.id, userId]))[0]?.units ?? 0);
const ordersOf = (horse: Horse, userId: string) =>
  test.ctx.db.query(`SELECT status, cancel_reason, units_filled, created_at, closed_at FROM market_orders WHERE offering_id = $1 AND user_id = $2 ORDER BY seq`, [
    horse.id,
    userId,
  ]);

/** A vote the owners have closed, with one race chosen. */
async function chosenRace(horse: Horse, raceDate: string, track: string): Promise<void> {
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
     VALUES ($1, $2, 0, $3, $4, 'allowance', 'dirt', '6 furlongs', 4000000)`,
    [optionId, voteId, raceDate, track],
  );
  await db.query(
    `UPDATE race_votes SET status = 'closed', closed_at = now() - interval '2 days', winner_option_id = $2, decided_by = 'votes' WHERE id = $1`,
    [voteId, optionId],
  );
}

const news = (horse: Horse, kind: string, title: string) =>
  stable.agent
    .post(`/api/manage/offerings/${horse.id}/updates`)
    .send({ kind, title, body: "A few words from the barn, long enough to post.", visibility: "public" })
    .expect(201);

describe("race day", () => {
  it("pauses trading even when owners have already chosen the race after it", async () => {
    const [ann, ben] = members as [Member, Member];
    const horse = await newHorse([40, 40]);
    await chosenRace(horse, today(), "Today Downs");
    await chosenRace(horse, daysFromToday(7), "Next Week Park");

    const raceDay = await market(horse);
    expect(raceDay.state).toBe("paused");
    expect(raceDay.pause).toMatchObject({ kind: "race_day", since: today() });
    expect(raceDay.pause!.note).toMatch(/Today Downs/);
    expect(raceDay.insiderWindowClosed).toEqual({ raceDate: today(), track: "Today Downs" });
    await order(horse, ann, { side: "sell", units: 1, limitPriceCents: dollars(70) }).expect(201);
    const atMarket = await order(horse, ben, { side: "buy", type: "market", units: 1, insiderRole: null }).expect(409);
    expect(atMarket.body.error.message).toMatch(/paused/);

    // Today's result is in: trading reopens, and the race after it still keeps people who work with the horse out.
    await news(horse, "race_result", "Third at Today Downs");
    const after = await market(horse);
    expect(after.state).toBe("open");
    expect(after.insiderWindowClosed).toEqual({ raceDate: daysFromToday(7), track: "Next Week Park" });
    const insider = await order(horse, stable, { side: "sell", units: 1, limitPriceCents: dollars(90) }).expect(409);
    expect(insider.body.error.message).toMatch(/Next Week Park/);
  });

  it("stays paused for news that is not a result, such as the next vote opening", async () => {
    const [ann, ben] = members as [Member, Member];
    const horse = await newHorse([40, 40]);
    await chosenRace(horse, today(), "Today Downs");
    await order(horse, ann, { side: "sell", units: 5, limitPriceCents: dollars(70) }).expect(201);
    await order(horse, ben, { side: "buy", units: 5, limitPriceCents: dollars(70), insiderRole: null }).expect(201);

    // The stable opens the vote on the race after this one, which SodaPop posts as race news.
    const race = (days: number, track: string) => ({
      raceDate: daysFromToday(days),
      track,
      raceNumber: 5,
      raceName: null,
      raceClass: "allowance",
      surface: "dirt",
      distance: "6 furlongs",
      purseCents: 4_000_000,
      claimingPriceCents: null,
      conditions: null,
    });
    await stable.agent
      .post(`/api/manage/offerings/${horse.id}/race-votes`)
      .send({
        options: [race(10, "Later Downs"), race(12, "Other Park")],
        trainerPick: 0,
        closesAt: new Date(Date.now() + 48 * 3_600_000).toISOString(),
        note: "Which race after today's?",
        eligibleAndFit: true,
      })
      .expect(201);
    await news(horse, "race_entry", "He shipped in well");
    await news(horse, "general", "A word from the barn");

    const still = await market(horse);
    expect(still.state).toBe("paused");
    expect(still.trades).toHaveLength(0);
    expect(still.insiderWindowClosed).toEqual({ raceDate: today(), track: "Today Downs" });
    await order(horse, stable, { side: "sell", units: 1, limitPriceCents: dollars(71) }).expect(409);

    // A posted result is what reopens it, at one price.
    await news(horse, "race_result", "Second at Today Downs");
    const reopened = await market(horse);
    expect(reopened.state).toBe("open");
    expect(reopened.insiderWindowClosed).toBeNull();
    expect(reopened.trades[0]).toMatchObject({ units: 5, priceCents: dollars(70), auction: true });
  });
});

describe("people who work with the horse", () => {
  it("are kept out from the very order in which they say so", async () => {
    const [ann, ben, cal] = members as [Member, Member, Member];
    const horse = await newHorse([40]);
    await order(horse, ann, { side: "sell", units: 10, limitPriceCents: dollars(70) }).expect(201);
    await chosenRace(horse, daysFromToday(3), "Future Downs");

    const trainer = await order(horse, ben, { side: "buy", units: 2, limitPriceCents: dollars(70), insiderRole: "trainer" }).expect(409);
    expect(trainer.body.error.message).toMatch(/People who work with the horse cannot trade from the moment the owners chose its next race/);
    expect(await holding(horse, ben.id)).toBe(0);
    const declared = await test.ctx.db.query(`SELECT 1 FROM insider_declarations WHERE offering_id = $1 AND user_id = $2`, [horse.id, ben.id]);
    expect(declared).toHaveLength(0);
    // A member who does not work with it trades as usual.
    expect((await order(horse, cal, { side: "buy", units: 2, limitPriceCents: dollars(70), insiderRole: null }).expect(201)).body.unitsTraded).toBe(2);

    const paused = await newHorse([40]);
    await stable.agent.post(`/api/manage/offerings/${paused.id}/market/pause`).send({ note: "The vet looks at a knee on Friday." }).expect(201);
    const vet = await order(paused, ben, { side: "buy", units: 1, limitPriceCents: dollars(70), insiderRole: "vet" }).expect(409);
    expect(vet.body.error.message).toMatch(/People who work with the horse cannot trade while trading is paused/);
  });

  it("take no part in the auction that reopens trading", async () => {
    const [ann, ben, cal] = members as [Member, Member, Member];
    const horse = await newHorse([40, 0, 40]);
    // Cal said at an earlier order that she rides the horse; the stable is always counted.
    await order(horse, cal, { side: "buy", units: 1, limitPriceCents: dollars(1), insiderRole: "rider" }).expect(201);
    await order(horse, stable, { side: "sell", units: 9, limitPriceCents: dollars(70) }).expect(201);
    await order(horse, cal, { side: "sell", units: 4, limitPriceCents: dollars(72) }).expect(201);
    await order(horse, ann, { side: "sell", units: 3, limitPriceCents: dollars(88) }).expect(201);

    const pause = await stable.agent
      .post(`/api/manage/offerings/${horse.id}/market/pause`)
      .send({ note: "An offer for the horse is being discussed." })
      .expect(201);
    await order(horse, ben, { side: "buy", units: 9, limitPriceCents: dollars(90), insiderRole: null }).expect(201);
    // The stable lifts its own pause without posting anything.
    await stable.agent.post(`/api/market/pauses/${pause.body.id}/lift`).send({}).expect(200);

    const reopened = await market(horse);
    expect(reopened.state).toBe("open");
    // Only Ann's three shares meet the bid: the stable's nine and Cal's four were left out.
    expect(reopened.trades).toHaveLength(1);
    expect(reopened.trades[0]).toMatchObject({ units: 3, auction: true, sellerInsider: null });
    expect(await holding(horse, ben.id)).toBe(3);
    const stableOrders = await ordersOf(horse, stable.id);
    expect(stableOrders).toHaveLength(1);
    expect(stableOrders[0]).toMatchObject({ status: "cancelled", units_filled: 0 });
    expect(stableOrders[0]!.cancel_reason).toMatch(/take no part in the auction that reopens it/);
    const calSell = (await ordersOf(horse, cal.id)).at(-1)!;
    expect(calSell).toMatchObject({ status: "cancelled", units_filled: 0 });
    // Once trading is open they can place the order again, and it trades like anyone's.
    expect((await order(horse, stable, { side: "sell", units: 6, limitPriceCents: dollars(90) }).expect(201)).body.unitsTraded).toBe(6);
  });
});

describe("a bid that waits while the member's limit falls", () => {
  it("is cancelled when it no longer fits, instead of filling past the limit", async () => {
    const buyer = members[6]!;
    const horse = await newHorse([20, 20, 20], { maxUnitsPerMember: 20, licensedMaxUnitsPerMember: 120, jurisdiction: "Kentucky" });
    const db = test.ctx.db;
    for (const authority of ["us-ky", "hisa"]) {
      await db.query(
        `INSERT INTO owner_licences (id, user_id, authority, status, licence_number, expires_on, submitted_at, reviewed_at)
         VALUES ($1, $2, $3, 'verified', 'L-1', $4, now(), now())`,
        [randomUUID(), buyer.id, authority, today()],
      );
    }
    expect((await market(horse, buyer)).viewer.roomToBuy).toBe(120);
    await order(horse, buyer, { side: "buy", units: 100, limitPriceCents: dollars(70), insiderRole: null }).expect(201);

    // The licences' last day was yesterday: the limit is back to 20.
    await db.query(`UPDATE owner_licences SET expires_on = $2 WHERE user_id = $1`, [buyer.id, daysFromToday(-1)]);
    const sold = await order(horse, members[0]!, { side: "sell", units: 20, limitPriceCents: dollars(70) }).expect(201);
    expect(sold.body.unitsTraded).toBe(0);
    expect(await holding(horse, buyer.id)).toBe(0);
    const [bid] = await ordersOf(horse, buyer.id);
    expect(bid).toMatchObject({ status: "cancelled", units_filled: 0 });
    expect(bid!.cancel_reason).toMatch(/up to 20 shares/);

    // A bid within the limit meets the offer that is now waiting.
    const fits = await order(horse, buyer, { side: "buy", units: 20, limitPriceCents: dollars(70), insiderRole: null }).expect(201);
    expect(fits.body.unitsTraded).toBe(20);
    expect(await holding(horse, buyer.id)).toBe(20);
  });
});

describe("two bids from one member that wait through a pause while the limit falls", () => {
  it("are counted together when trading reopens, so the second does not fill past the limit", async () => {
    const [ann, ben] = members as [Member, Member];
    const buyer = members[5]!;
    const horse = await newHorse([20, 20, 20], { maxUnitsPerMember: 20, licensedMaxUnitsPerMember: 120, jurisdiction: "Kentucky" });
    const db = test.ctx.db;
    for (const authority of ["us-ky", "hisa"]) {
      await db.query(
        `INSERT INTO owner_licences (id, user_id, authority, status, licence_number, expires_on, submitted_at, reviewed_at)
         VALUES ($1, $2, $3, 'verified', 'L-2', $4, now(), now())`,
        [randomUUID(), buyer.id, authority, today()],
      );
    }
    const pause = await stable.agent.post(`/api/manage/offerings/${horse.id}/market/pause`).send({ note: "A workout report is coming." }).expect(201);
    await order(horse, buyer, { side: "buy", units: 15, limitPriceCents: dollars(72), insiderRole: null }).expect(201);
    await order(horse, buyer, { side: "buy", units: 15, limitPriceCents: dollars(70), insiderRole: null }).expect(201);
    await order(horse, ann, { side: "sell", units: 20, limitPriceCents: dollars(70) }).expect(201);
    await order(horse, ben, { side: "sell", units: 10, limitPriceCents: dollars(70) }).expect(201);

    // The licences' last day was yesterday: the limit is back to 20. Each bid alone still fits it.
    await db.query(`UPDATE owner_licences SET expires_on = $2 WHERE user_id = $1`, [buyer.id, daysFromToday(-1)]);
    await admin.post(`/api/market/pauses/${pause.body.id}/lift`).send({}).expect(200);

    expect(await holding(horse, buyer.id)).toBe(15);
    const [first, second] = await ordersOf(horse, buyer.id);
    expect(first).toMatchObject({ status: "filled", units_filled: 15 });
    expect(second).toMatchObject({ status: "cancelled", units_filled: 0 });
    expect(second!.cancel_reason).toMatch(/up to 20 shares.*your orders ahead of it/);
    // The other fifteen shares on offer wait for another buyer.
    expect((await market(horse)).asks).toEqual([{ priceCents: dollars(70), units: 15, orders: 2 }]);
  });
});

describe("the price a paused market reopens at", () => {
  it("leaves nobody out who bid more than it, whatever the last trade was", async () => {
    const [ann, ben, cal, dee, eve] = members as [Member, Member, Member, Member, Member];
    const horse = await newHorse([40, 40]);
    // The last trade before the pause is one share at $46.
    await order(horse, ann, { side: "sell", units: 1, limitPriceCents: dollars(46) }).expect(201);
    expect((await order(horse, cal, { side: "buy", units: 1, limitPriceCents: dollars(46), insiderRole: null }).expect(201)).body.unitsTraded).toBe(1);

    const pause = await stable.agent.post(`/api/manage/offerings/${horse.id}/market/pause`).send({ note: "The entries come out today." }).expect(201);
    await order(horse, ann, { side: "sell", units: 15, limitPriceCents: dollars(46) }).expect(201);
    await order(horse, ben, { side: "sell", units: 10, limitPriceCents: dollars(49) }).expect(201);
    await order(horse, cal, { side: "buy", units: 10, limitPriceCents: dollars(50), insiderRole: null }).expect(201);
    await order(horse, dee, { side: "buy", units: 10, limitPriceCents: dollars(48), insiderRole: null }).expect(201);
    await order(horse, eve, { side: "buy", units: 20, limitPriceCents: dollars(45), insiderRole: null }).expect(201);
    await admin.post(`/api/market/pauses/${pause.body.id}/lift`).send({}).expect(200);

    // From $46 to $48 fifteen shares trade and five are left wanted. At $46, the last price, Dee would have bid
    // $2 more than the price and still gone short. At $48 the five she is short are the ones she bid $48 for.
    const reopened = await market(horse);
    const auction = reopened.trades.filter((trade) => trade.auction);
    expect(auction.map((trade) => trade.priceCents)).toEqual([dollars(48), dollars(48)]);
    expect(auction.reduce((sum, trade) => sum + trade.units, 0)).toBe(15);
    expect(await holding(horse, cal.id)).toBe(11);
    expect(await holding(horse, dee.id)).toBe(5);
    expect(reopened.bids[0]).toEqual({ priceCents: dollars(48), units: 5, orders: 1 });
    expect(reopened.asks[0]).toEqual({ priceCents: dollars(49), units: 10, orders: 1 });
  });
});

describe("a market order and one far-off price", () => {
  it("is refused when the best price is a long way from the value on the books or the last price", async () => {
    const [ann, ben, cal] = members as [Member, Member, Member];
    const horse = await newHorse([40, 0, 40]);
    const books = (await market(horse)).bookValuePerShareCents!;
    expect(books).toBeGreaterThan(dollars(50));

    // Nothing has traded: the value on the books is the measure. One offer at twice that is the best there is.
    await order(horse, ann, { side: "sell", units: 2, limitPriceCents: books * 2 }).expect(201);
    const far = await order(horse, ben, { side: "buy", type: "market", units: 1, insiderRole: null }).expect(409);
    expect(far.body.error.message).toMatch(/more than 20% above the value on the books/);
    expect(far.body.error.message).toMatch(/place a limit order/);
    expect(await holding(horse, ben.id)).toBe(0);
    // Saying the price is the member's own decision, and a limit order does that.
    expect((await order(horse, ben, { side: "buy", units: 1, limitPriceCents: books * 2, insiderRole: null }).expect(201)).body.unitsTraded).toBe(1);

    // Now the last price is the measure. A lone bid at one cent does not take a market sell.
    await order(horse, cal, { side: "buy", units: 1, limitPriceCents: 1, insiderRole: null }).expect(201);
    const low = await order(horse, ben, { side: "sell", type: "market", units: 1 }).expect(409);
    expect(low.body.error.message).toMatch(/more than 20% below the last price/);
    expect(await holding(horse, ben.id)).toBe(1);

    // Within a fifth of the last price a market order trades as before; what it cannot reach is cancelled as it is placed.
    await order(horse, cal, { side: "buy", units: 1, limitPriceCents: Math.ceil(books * 2 * 0.85), insiderRole: null }).expect(201);
    const near = await order(horse, ben, { side: "sell", type: "market", units: 1 }).expect(201);
    expect(near.body.unitsTraded).toBe(1);
    await order(horse, ann, { side: "sell", units: 1, limitPriceCents: Math.ceil(books * 2 * 0.9) }).expect(201);
    const part = await order(horse, cal, { side: "buy", type: "market", units: 3, insiderRole: null }).expect(201);
    expect(part.body.unitsTraded).toBe(1);
    const cancelled = (await ordersOf(horse, cal.id)).at(-1)!;
    expect(cancelled.status).toBe("cancelled");
    expect(new Date(cancelled.closed_at).getTime()).toBe(new Date(cancelled.created_at).getTime());
  });
});

describe("the most orders a member may have waiting", () => {
  it("does not stop a limit order the book fills at once, and says how many shares would", async () => {
    const [ann, , cal] = members as [Member, Member, Member];
    const horse = await newHorse([40]);
    for (let bid = 0; bid < 20; bid += 1) {
      await order(horse, cal, { side: "buy", units: 1, limitPriceCents: dollars(10 + bid), insiderRole: null }).expect(201);
    }
    // Nothing to meet it: the twenty-first would wait.
    const waits = await order(horse, cal, { side: "buy", units: 1, limitPriceCents: dollars(30), insiderRole: null }).expect(409);
    expect(waits.body.error.message).toBe("You already have 20 orders waiting in this horse. Cancel one first.");

    // Three on offer at $70. An order for five would leave two waiting; one for three trades at once and is let in.
    await order(horse, ann, { side: "sell", units: 3, limitPriceCents: dollars(70) }).expect(201);
    const part = await order(horse, cal, { side: "buy", units: 5, limitPriceCents: dollars(70), insiderRole: null }).expect(409);
    expect(part.body.error.message).toBe(
      "You already have 20 orders waiting in this horse. Cancel one first, or trade 3 shares or fewer, which would trade at once.",
    );
    const whole = await order(horse, cal, { side: "buy", units: 3, limitPriceCents: dollars(70), insiderRole: null }).expect(201);
    expect(whole.body).toMatchObject({ unitsTraded: 3, order: { status: "filled" } });
    expect(await holding(horse, cal.id)).toBe(3);

    // Ann offers two more and then, in the books, no longer has them: her order cannot trade when Cal's meets it.
    // Cal's was let in to be filled at once, so what is left of it is not left waiting.
    await order(horse, ann, { side: "sell", units: 2, limitPriceCents: dollars(70) }).expect(201);
    await test.ctx.db.query(`UPDATE holdings SET units = 1 WHERE offering_id = $1 AND user_id = $2`, [horse.id, ann.id]);
    const left = await order(horse, cal, { side: "buy", units: 2, limitPriceCents: dollars(70), insiderRole: null }).expect(201);
    expect(left.body).toMatchObject({ unitsTraded: 0, order: { status: "cancelled" } });
    expect(left.body.order.cancelReason).toBe(
      "You already have 20 orders waiting in this horse, so the 2 shares that did not trade at once were not left waiting.",
    );
    expect((await ordersOf(horse, cal.id)).filter((mine) => mine.status === "open")).toHaveLength(20);
  });
});

describe("a payout and a call for more money", () => {
  const balanceOf = async (horse: Horse) =>
    Number((await test.ctx.db.query(`SELECT COALESCE(SUM(amount_cents), 0) AS cents FROM ledger_entries WHERE offering_id = $1`, [horse.id]))[0]!.cents);
  const waiting = async (horse: Horse) => {
    const view = await market(horse);
    return { bids: view.bids.map((level) => level.priceCents), asks: view.asks.map((level) => level.priceCents) };
  };

  it("a payout cancels the bids that were waiting, since a share bought now comes without it, and cancelling it clears the offers", async () => {
    const [ann, ben] = members as [Member, Member];
    const horse = await newHorse([40, 40]);
    await order(horse, ann, { side: "sell", units: 5, limitPriceCents: dollars(72) }).expect(201);
    await order(horse, ben, { side: "buy", units: 5, limitPriceCents: dollars(60), insiderRole: null }).expect(201);
    expect(await waiting(horse)).toEqual({ bids: [dollars(60)], asks: [dollars(72)] });

    // $3 a share goes to the owners of today. Ann would keep hers and could still sell to Ben at the old price.
    expect(await balanceOf(horse)).toBeGreaterThanOrEqual(dollars(3_000));
    const before = (await market(horse)).bookValuePerShareCents!;
    const payout = await stable.agent
      .post(`/api/manage/offerings/${horse.id}/distributions`)
      .send({ declaredOn: today(), totalCents: dollars(3_000), memo: "After the win", kind: "earnings" })
      .expect(201);
    expect((await market(horse)).bookValuePerShareCents).toBe(before - dollars(3));
    expect(await waiting(horse)).toEqual({ bids: [], asks: [dollars(72)] });
    const bid = (await ordersOf(horse, ben.id)).at(-1)!;
    expect(bid.status).toBe("cancelled");
    expect(bid.cancel_reason).toBe(
      "Cancelled: a payout of $3.00 a share was declared, and a share bought now comes without it. Bid again at a price that allows for that.",
    );
    expect((await ordersOf(horse, ann.id)).at(-1)!.status).toBe("open");
    // A market order finds no bid left to take.
    expect((await order(horse, ann, { side: "sell", type: "market", units: 1 }).expect(409)).body.error.message).toMatch(/Nobody is bidding/i);

    // Ben bids again knowing of the payout. Then the stable takes the payout back: the money is in the account
    // again, and it is Ann's offer, priced without it, that would now go too cheaply.
    await order(horse, ben, { side: "buy", units: 5, limitPriceCents: dollars(57), insiderRole: null }).expect(201);
    await stable.agent.post(`/api/manage/distributions/${payout.body.id}/cancel`).send({}).expect(200);
    expect((await market(horse)).bookValuePerShareCents).toBe(before);
    expect(await waiting(horse)).toEqual({ bids: [dollars(57)], asks: [] });
    expect((await ordersOf(horse, ann.id)).at(-1)!.cancel_reason).toBe(
      "Cancelled: the payout of $3.00 a share was cancelled, so a share carries that money again. Offer again at a price that allows for that.",
    );
    expect(await holding(horse, ann.id)).toBe(40);
    expect(await holding(horse, ben.id)).toBe(40);
  });

  it("a call for more money cancels the offers that were waiting, which could no longer trade, and cancelling it clears the bids", async () => {
    const [ann, ben] = members as [Member, Member];
    const horse = await newHorse([40, 40]);
    await order(horse, ann, { side: "sell", units: 5, limitPriceCents: dollars(72) }).expect(201);
    await order(horse, ben, { side: "buy", units: 5, limitPriceCents: dollars(60), insiderRole: null }).expect(201);

    const call = await stable.agent
      .post(`/api/manage/offerings/${horse.id}/capital-calls`)
      .send({ calledOn: today(), dueOn: daysFromToday(14), totalCents: dollars(2_000), purpose: "Colic surgery" })
      .expect(201);
    expect(await waiting(horse)).toEqual({ bids: [dollars(60)], asks: [] });
    const offer = (await ordersOf(horse, ann.id)).at(-1)!;
    expect(offer.status).toBe("cancelled");
    expect(offer.cancel_reason).toBe(
      "Cancelled: a call for $2.00 a share went out to today's owners. Pay your part, then offer again at a price that allows for it.",
    );
    expect((await ordersOf(horse, ben.id)).at(-1)!.status).toBe("open");

    // Until Ann pays her part she cannot offer again. Ben bids more, counting on the money the call brings in.
    expect((await order(horse, ann, { side: "sell", units: 5, limitPriceCents: dollars(74) }).expect(409)).body.error.message).toMatch(/Pay it before selling/);
    await order(horse, ben, { side: "buy", units: 4, limitPriceCents: dollars(62), insiderRole: null }).expect(201);

    // The call is cancelled: the money will not come in, Ann may sell again, and it is the bids that counted on it.
    await stable.agent.post(`/api/manage/capital-calls/${call.body.id}/cancel`).send({}).expect(200);
    expect(await waiting(horse)).toEqual({ bids: [], asks: [] });
    for (const bid of (await ordersOf(horse, ben.id)).slice(-2)) {
      expect(bid.cancel_reason).toBe(
        "Cancelled: the call for $2.00 a share was cancelled, so that money will not come in. Bid again at a price that allows for that.",
      );
    }
    expect((await order(horse, ann, { side: "sell", units: 5, limitPriceCents: dollars(72) }).expect(201)).body.unitsTraded).toBe(0);
  });
});
