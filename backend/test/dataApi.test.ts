/**
 * The public data API: the same horses as the public pages, as plain numbers,
 * and the practice market in their shares as a visitor sees it.
 */
import { dollars, settleRace, type MarketCandlesDto, type MarketDto, type MarketSummaryDto } from "@sodapop/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setState } from "../src/platform.ts";
import { lastMarketView } from "../src/seed/sampleTraders.ts";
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
let admin: Agent;
let stable: Awaited<ReturnType<typeof createVerifiedStable>>;
let open: { id: string; slug: string };
let quiet: { id: string; slug: string };
let pending: { id: string; slug: string };
/** A horse on the public list whose offering has closed: the one whose shares can trade. */
let racing: { id: string; slug: string };
let ann: { agent: Agent; id: string };
let ben: { agent: Agent; id: string };

beforeAll(async () => {
  test = await createTestApp();
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
  stable = await createVerifiedStable(test, admin, "data@example.test", "Figures Stable");
  open = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Open Paddock"));
  quiet = await goLive(stable.agent, admin, {
    ...sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Quiet Company"),
    audience: "invited",
  });
  const draft = await stable.agent.post("/api/manage/listings").send(sampleListing(stable.stableId, {}, "Not Yet")).expect(201);
  await stable.agent.post(`/api/manage/listings/${draft.body.id}/submit`).expect(200);
  pending = { id: draft.body.id, slug: draft.body.slug };
});

/** Wait until the clock has moved on, so that a look at a market noted after this is later than one before it. */
async function nextMoment(): Promise<number> {
  const from = Date.now();
  while (Date.now() <= from) await new Promise((resolve) => setTimeout(resolve, 2));
  return from;
}

afterAll(async () => {
  await test.close();
});

describe("the data API", () => {
  it("lists only approved horses on the public list, readable from any site", async () => {
    const response = await request(test.app).get("/data/v1/horses?which=all").expect(200);
    expect(response.headers["access-control-allow-origin"]).toBe("*");
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(response.body.horses.map((horse: { horse: { name: string } }) => horse.horse.name)).toEqual(["Open Paddock"]);
    expect(typeof response.body.horses[0].unitPriceCents).toBe("number");
  });

  it("gives one horse in full, with an illustration of a year, and nothing meant for a signed-in page", async () => {
    const response = await request(test.app).get(`/data/v1/horses/${open.slug}`).expect(200);
    expect(response.body.horse.horse.name).toBe("Open Paddock");
    expect(response.body.horse.viewer).toBeUndefined();
    expect(response.body.horse.books).toBeUndefined();
    expect(response.body.yearOfRacing.starts).toBeGreaterThan(0);
    expect(JSON.stringify(response.body)).not.toMatch(/inviteCode|@example\.test/);
  });

  it("answers 404 for listings by invitation, unapproved listings and unknown slugs", async () => {
    for (const slug of [quiet.slug, pending.slug, "no-such-horse"]) {
      await request(test.app).get(`/data/v1/horses/${slug}`).expect(404);
      await request(test.app).get(`/data/v1/horses/${slug}/race-day-payout?purse=40000&finish=1`).expect(404);
    }
  });

  it("works out a race-day payout with the shared engine, in cents", async () => {
    const response = await request(test.app).get(`/data/v1/horses/${open.slug}/race-day-payout?purse=40000&finish=2&fieldSize=9`).expect(200);
    const detail = await request(test.app).get(`/data/v1/horses/${open.slug}`).expect(200);
    const expected = settleRace({
      purseCents: 4_000_000,
      schedule: detail.body.horse.purseSchedule,
      finishPosition: 2,
      fieldSize: 9,
      terms: detail.body.horse.raceTerms,
    });
    expect(response.body.settlement).toEqual(expected);
    expect(response.body.perShareCents).toBe(Math.round(expected.netToOperatingCents / response.body.sharesInHorse));
  });

  it("says what is wrong with a query", async () => {
    const missing = await request(test.app).get(`/data/v1/horses/${open.slug}/race-day-payout?finish=1`).expect(400);
    expect(missing.body.error.fields.purse).toBeDefined();
    await request(test.app).get(`/data/v1/horses/${open.slug}/race-day-payout?purse=40000&finish=9&fieldSize=8`).expect(400);
    await request(test.app).get("/data/v1/horses?which=everything").expect(400);
  });

  it("is read-only, and names the methods it takes", async () => {
    for (const refused of [
      await request(test.app).post("/data/v1/horses").send({}).expect(405),
      await request(test.app).delete(`/data/v1/horses/${open.slug}`).expect(405),
    ]) {
      expect(refused.headers["allow"]).toBe("GET, HEAD");
      expect(refused.body.error.code).toBe("read_only");
    }
  });

  it("answers 404 to a name that is not a slug, without asking the database", async () => {
    // %00 is a NUL character, which the database refuses to read; the others are simply in no slug.
    for (const name of ["%00", "open%00paddock", "Open%20Paddock!", "open--paddock", "open_paddock", "-open"]) {
      for (const address of [`/horses/${name}`, `/horses/${name}/race-day-payout?purse=40000&finish=1`, `/markets/${name}`, `/markets/${name}/candles`]) {
        const response = await request(test.app).get(`/data/v1${address}`);
        expect(response.status, address).toBe(404);
        expect(response.body.error, address).toEqual({ code: "not_found", message: "There is no horse with that slug on SodaPop's public list." });
      }
      const news = await request(test.app).get(`/data/v1/news?horse=${name}`);
      expect(news.status, name).toBe(400);
      expect(news.body.error.message, name).toBe("`horse` is a horse's slug, such as soda-pop.");
    }
    // Capitals, and spaces around a slug, are forgiven as before.
    await request(test.app).get(`/data/v1/horses/%20${open.slug.toUpperCase()}%20`).expect(200);
  });

  it("lets a cache keep an answer and never a refusal, and lets a page on another site read both", async () => {
    const answer = await request(test.app).get("/data/v1/horses").expect(200);
    expect(answer.headers["cache-control"]).toBe("public, max-age=30");
    expect(answer.headers["access-control-allow-origin"]).toBe("*");
    expect(answer.headers["access-control-expose-headers"]).toBe("RateLimit, RateLimit-Policy, Retry-After, X-SodaPop-Data-Version");
    const refusals: [string, number][] = [
      ["/horses/no-such-horse", 404],
      [`/horses/${quiet.slug}`, 404],
      ["/horses?which=everything", 400],
      ["/news?since=last%20Tuesday", 400],
      ["/markets/no-such-horse", 404],
      ["/markets/no-such-horse/candles?interval=2h", 400],
      ["/markets/%E0%A4%A", 400],
      ["/nothing-here", 404],
    ];
    for (const [address, status] of refusals) {
      const response = await request(test.app).get(`/data/v1${address}`);
      expect(response.status, address).toBe(status);
      expect(response.headers["cache-control"], address).toBe("no-store");
      expect(response.headers["access-control-allow-origin"], address).toBe("*");
    }
    const posted = await request(test.app).post("/data/v1/horses").send({}).expect(405);
    expect(posted.headers["cache-control"]).toBe("no-store");
    expect(posted.headers["access-control-allow-origin"]).toBe("*");
  });
});

describe("the data API's allowance", () => {
  it("answers 429 to an address that has asked 900 times, in a way a page on another site can read and no cache keeps", async () => {
    // Development, not test: the limits are switched off in tests.
    const limited = await createTestApp({ env: "development" });
    try {
      for (let sent = 1; sent <= 900; sent++) {
        // Asked for in a way the API refuses at once, to keep the test quick: a refusal counts like any answer.
        const response = await request(limited.app).get("/data/v1/horses?which=everything");
        if (response.status !== 400) throw new Error(`request ${sent} was answered ${response.status}`);
      }
      const over = await request(limited.app).get("/data/v1/horses").expect(429);
      expect(over.body).toEqual({ error: { code: "rate_limited", message: "Too many requests. Please slow down and try again shortly." } });
      expect(Number(over.headers["retry-after"])).toBeGreaterThan(0);
      expect(over.headers["cache-control"]).toBe("no-store");
      expect(over.headers["access-control-allow-origin"]).toBe("*");
      expect(over.headers["access-control-expose-headers"]).toMatch(/Retry-After/);
    } finally {
      await limited.close();
    }
  }, 60_000);
});

describe("the data API's markets", () => {
  const order = (agent: Agent, body: Record<string, unknown>) => agent.post(`/api/offerings/${racing.id}/orders`).send(body);

  beforeAll(async () => {
    // After the tests above, which count the horses on the public list: one more, with its offering closed.
    racing = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Ticker Tape"), { securitiesPath: "reg_a" });
    ann = await createVerifiedMember(test, admin, "ann.data@example.test", "Ann Figures");
    ben = await createVerifiedMember(test, admin, "ben.data@example.test", "Ben Figures");
    const reserved = await ann.agent.post(`/api/offerings/${racing.id}/reservations`).send({ units: 40, acknowledgements }).expect(201);
    await stable.agent.post(`/api/manage/subscriptions/${reserved.body.id}/fund`).send({ paymentMethod: "ach", paymentReference: null }).expect(200);
    await stable.agent.post(`/api/manage/offerings/${racing.id}/close`).send({}).expect(200);
  });

  it("has no markets on a site with real data, and says why a horse's shares do not trade", async () => {
    const before = lastMarketView();
    const list = await request(test.app).get("/data/v1/markets").expect(200);
    expect(list.body).toEqual({ markets: [] });
    const one = await request(test.app).get(`/data/v1/markets/${racing.slug}`).expect(200);
    expect(one.body.market).toMatchObject({ practice: true, state: "off", bids: [], asks: [], trades: [] });
    expect(one.body.market.offReason).toMatch(/registered trading system/);
    expect(one.body.market.viewer).toBeUndefined();
    const candles = await request(test.app).get(`/data/v1/markets/${racing.slug}/candles`).expect(200);
    expect(candles.body).toEqual({ interval: "1d", candles: [] });
    // Nothing trades, so nobody is watching a market.
    expect(lastMarketView()).toBe(before);
  });

  it("answers 400 to an address that cannot be decoded", async () => {
    // A percent sign that starts no character.
    for (const address of ["/data/v1/markets/%E0%A4%A", "/data/v1/markets/%E0%A4%A/candles", "/data/v1/horses/%E0%A4%A"]) {
      const response = await request(test.app).get(address).expect(400);
      expect(response.body.error, address).toEqual({ code: "bad_request", message: "That request could not be read." });
    }
  });

  describe("on sample data", () => {
    beforeAll(async () => {
      await setState(test.ctx.db, "demo_data", true);
      // Ann offers 10 at $70; Ben takes 4 of them and bids $65 for 2 more.
      await order(ann.agent, { side: "sell", units: 10, limitPriceCents: dollars(70) }).expect(201);
      await order(ben.agent, { side: "buy", units: 4, limitPriceCents: dollars(72), insiderRole: null }).expect(201);
      await order(ben.agent, { side: "buy", units: 2, limitPriceCents: dollars(65), insiderRole: null }).expect(201);
    });

    it("lists the horses whose shares trade, by slug, without the site's own ids", async () => {
      const response = await request(test.app).get("/data/v1/markets").expect(200);
      expect(response.headers["cache-control"]).toBe("public, max-age=2");
      expect(response.headers["access-control-allow-origin"]).toBe("*");
      expect(response.headers["set-cookie"]).toBeUndefined();
      // The same figures as the site's own list, with a symbol in place of the offering's id.
      const site: MarketSummaryDto[] = (await request(test.app).get("/api/markets").expect(200)).body;
      expect(site).toHaveLength(1);
      const { offeringId, ...figures } = site[0]!;
      expect(offeringId).toBe(racing.id);
      expect(response.body).toEqual({ markets: [{ ...figures, symbol: "TICKERTAPE-USD" }] });
      expect(response.body.markets[0]).toMatchObject({
        slug: racing.slug,
        horseName: "Ticker Tape",
        stableName: "Figures Stable",
        state: "open",
        bestBidCents: dollars(65),
        bestAskCents: dollars(70),
        stats: { lastPriceCents: dollars(70), volume24hUnits: 4, volume24hCents: 4 * dollars(70), trades24h: 1 },
      });
      expect(typeof response.body.markets[0].bookValuePerShareCents).toBe("number");
      expect(JSON.stringify(response.body)).not.toMatch(new RegExp(`offeringId|${racing.id}`));
    });

    it("gives one market as a visitor sees it, with no member's part", async () => {
      const response = await request(test.app).get(`/data/v1/markets/${racing.slug}`).expect(200);
      expect(response.headers["cache-control"]).toBe("public, max-age=2");
      expect(response.headers["access-control-allow-origin"]).toBe("*");
      const { viewer, ...page }: MarketDto = (await request(test.app).get(`/api/offerings/${racing.slug}/market`).expect(200)).body;
      expect(viewer.signedIn).toBe(false);
      expect(response.body).toEqual({ market: page });
      expect(response.body.market).toMatchObject({
        practice: true,
        state: "open",
        offReason: null,
        buyers: "anyone",
        bids: [{ priceCents: dollars(65), units: 2, orders: 1 }],
        asks: [{ priceCents: dollars(70), units: 6, orders: 1 }],
        stats: { lastPriceCents: dollars(70), trades24h: 1 },
      });
      expect(response.body.market.trades).toHaveLength(1);
      expect(response.body.market.trades[0]).toMatchObject({ priceCents: dollars(70), units: 4, buyerInsider: null, sellerInsider: null });
      expect(response.body.market.rule).toMatch(/Regulation A/);
      expect(JSON.stringify(response.body)).not.toMatch(/Ann Figures|Ben Figures|@example\.test|viewer|userId/);
      // However the slug is written, as for a horse.
      await request(test.app).get(`/data/v1/markets/${racing.slug.toUpperCase()}`).expect(200);
    });

    it("shows a pause, and the market open again when it is lifted", async () => {
      const pause = await stable.agent.post(`/api/manage/offerings/${racing.id}/market/pause`).send({ note: "The vet looks at a knee on Friday." }).expect(201);
      const list = await request(test.app).get("/data/v1/markets").expect(200);
      expect(list.body.markets[0].state).toBe("paused");
      const one = await request(test.app).get(`/data/v1/markets/${racing.slug}`).expect(200);
      expect(one.body.market).toMatchObject({ state: "paused", pause: { kind: "news", note: "The vet looks at a knee on Friday." } });
      await stable.agent.post(`/api/market/pauses/${pause.body.id}/lift`).send({}).expect(200);
      expect((await request(test.app).get(`/data/v1/markets/${racing.slug}`).expect(200)).body.market).toMatchObject({ state: "open", pause: null });
    });

    it("answers for a public horse whose shares do not trade, and 404 for a horse not on the public list", async () => {
      // Open Paddock is on the public list, and its offering is still open.
      const waiting = await request(test.app).get(`/data/v1/markets/${open.slug}`).expect(200);
      expect(waiting.body.market).toMatchObject({ state: "off", bids: [], asks: [], trades: [], bookValuePerShareCents: null });
      expect(waiting.body.market.offReason).toBe("Shares can be bought and sold once the offering closes.");
      expect(waiting.body.market.viewer).toBeUndefined();
      expect((await request(test.app).get(`/data/v1/markets/${open.slug}/candles`).expect(200)).body).toEqual({ interval: "1d", candles: [] });
      expect((await request(test.app).get("/data/v1/markets").expect(200)).body.markets.map((market: { slug: string }) => market.slug)).toEqual([racing.slug]);

      for (const slug of [quiet.slug, pending.slug, "no-such-horse"]) {
        const market = await request(test.app).get(`/data/v1/markets/${slug}`).expect(404);
        expect(market.body.error).toEqual({ code: "not_found", message: "There is no horse with that slug on SodaPop's public list." });
        await request(test.app).get(`/data/v1/markets/${slug}/candles`).expect(404);
      }
    });

    it("draws candles for each span it knows, and names the spans when asked for another", async () => {
      const daily = await request(test.app).get(`/data/v1/markets/${racing.slug}/candles`).expect(200);
      expect(daily.headers["cache-control"]).toBe("public, max-age=2");
      expect(daily.body.interval).toBe("1d");
      expect(daily.body.candles).toHaveLength(1);
      expect(daily.body.candles[0]).toMatchObject({
        openCents: dollars(70),
        highCents: dollars(70),
        lowCents: dollars(70),
        closeCents: dollars(70),
        units: 4,
        valueCents: 4 * dollars(70),
        trades: 1,
      });
      for (const interval of ["15m", "1h", "4h", "6h", "1d", "1w"]) {
        const answer = await request(test.app).get(`/data/v1/markets/${racing.slug}/candles?interval=${interval}`).expect(200);
        const site: MarketCandlesDto = (await request(test.app).get(`/api/offerings/${racing.slug}/market/candles?interval=${interval}`).expect(200)).body;
        expect(answer.body).toEqual(site);
        expect(answer.body.interval).toBe(interval);
      }
      for (const interval of ["2h", "", "toString", "1D"]) {
        const refused = await request(test.app).get(`/data/v1/markets/${racing.slug}/candles?interval=${interval}`).expect(400);
        expect(refused.body.error.code).toBe("bad_query");
        expect(refused.body.error.fields.interval).toBe("Use one of 15m, 1h, 4h, 6h, 1d or 1w.");
      }
    });

    it("counts a program's look at a market that is on as someone watching it", async () => {
      for (const path of ["/data/v1/markets", `/data/v1/markets/${racing.slug}`, `/data/v1/markets/${racing.slug}/candles`]) {
        const from = await nextMoment();
        await request(test.app).get(path).expect(200);
        expect(lastMarketView(), path).toBeGreaterThan(from);
      }
      // A horse whose shares do not trade has no market to watch.
      await nextMoment();
      const before = lastMarketView();
      await request(test.app).get(`/data/v1/markets/${open.slug}`).expect(200);
      await request(test.app).get(`/data/v1/markets/${open.slug}/candles`).expect(200);
      expect(lastMarketView()).toBe(before);
    });

    it("takes no orders", async () => {
      const waiting = await request(test.app).get(`/data/v1/markets/${racing.slug}`).expect(200);
      const refused = await request(test.app)
        .post(`/data/v1/markets/${racing.slug}/orders`)
        .send({ side: "buy", units: 1, limitPriceCents: dollars(70), insiderRole: null })
        .expect(405);
      expect(refused.body.error.code).toBe("read_only");
      await request(test.app).post("/data/v1/markets").send({}).expect(405);
      await request(test.app).post(`/data/v1/markets/${racing.slug}`).send({}).expect(405);
      await request(test.app).delete(`/data/v1/markets/${racing.slug}`).expect(405);
      const after = await request(test.app).get(`/data/v1/markets/${racing.slug}`).expect(200);
      expect(after.body.market.bids).toEqual(waiting.body.market.bids);
      expect(after.body.market.asks).toEqual(waiting.body.market.asks);
    });
  });
});
