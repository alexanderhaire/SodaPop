/**
 * The trading API (/trade/v1): a member's own program, signed in with a key
 * the member made, reads their account and the practice market and places and
 * cancels practice orders. Nothing else signs in there, and every answer is
 * JSON that no cache may keep.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dollars, type MarketDto, type MarketOrderDto, type PortfolioDto } from "@sodapop/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashToken } from "../src/lib/security.ts";
import { setState } from "../src/platform.ts";
import { SAMPLE_TRADES_UNDER_WAY } from "../src/seed/demoMarket.ts";
import { MORE_HORSES_KEY, MORE_MARKETS } from "../src/seed/sampleMarkets.ts";
import { lastMarketView } from "../src/seed/sampleTraders.ts";
import { newSecret } from "../src/services/programs.ts";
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
  type Agent,
  type TestApp,
} from "./helpers.ts";

type Method = "get" | "post" | "put" | "patch" | "delete" | "options";

let webApp: string;
let test: TestApp;
let admin: Agent;
let stable: Awaited<ReturnType<typeof createVerifiedStable>>;
/** On the public list, its offering closed: the horse whose shares can trade. */
let racing: { id: string; slug: string };
/** Offered by invitation: only its stable and the members it let in know it exists. */
let quiet: { id: string; slug: string };
let ann: { agent: Agent; id: string };
let ben: { agent: Agent; id: string };
let annReads: string;
let annTrades: string;
let benTrades: string;
let stableReads: string;

async function makeKey(agent: Agent, name: string, trade: boolean): Promise<{ id: string; secret: string }> {
  const made = await agent.post("/api/account/api-keys").send({ name, trade }).expect(201);
  return { id: made.body.key.id, secret: made.body.secret };
}

/** One request to the trading API, with a key or without. */
function call(method: Method, address: string, key?: string | null, app = test.app): request.Test {
  const sent = request(app)[method](`/trade/v1${address}`);
  if (key) sent.set("Authorization", `Bearer ${key}`);
  return sent;
}

const read = (address: string, key?: string | null) => call("get", address, key);
const place = (slug: string, key: string | null, order: Record<string, unknown>) => call("post", `/markets/${slug}/orders`, key).send(order);
const cancel = (id: string, key: string | null) => call("delete", `/orders/${id}`, key);

/** Every answer here is JSON in the server's usual shape, and none may be kept by a cache or sets a cookie. */
function expectRefusal(response: request.Response, status: number, code: string): { code: string; message: string; fields?: Record<string, string> } {
  expect(response.status, JSON.stringify(response.body)).toBe(status);
  expect(response.headers["content-type"]).toMatch(/^application\/json/);
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(response.headers["set-cookie"]).toBeUndefined();
  expect(response.headers["access-control-allow-origin"]).toBeUndefined();
  expect(Object.keys(response.body)).toEqual(["error"]);
  expect(response.body.error.code).toBe(code);
  expect(typeof response.body.error.message).toBe("string");
  expect(response.body.error.message).not.toBe("");
  return response.body.error;
}

/** Wait until the clock has moved on, so that a look at a market noted after this is later than one before it. */
async function nextMoment(): Promise<number> {
  const from = Date.now();
  while (Date.now() <= from) await new Promise((resolve) => setTimeout(resolve, 2));
  return from;
}

/** An app the member approved through OAuth, with a working access token, written straight to the database. */
async function approvedApp(memberId: string): Promise<string> {
  const db = test.ctx.db;
  const clientId = crypto.randomUUID();
  await db.query(`INSERT INTO oauth_clients (client_id, info) VALUES ($1, $2::jsonb)`, [
    clientId,
    JSON.stringify({ client_name: "Approved app", redirect_uris: ["https://app.example.test/back"] }),
  ]);
  const grantId = crypto.randomUUID();
  await db.query(`INSERT INTO oauth_grants (id, client_id, user_id, scopes) VALUES ($1, $2, $3, 'read trade')`, [grantId, clientId, memberId]);
  const secret = newSecret("access");
  await db.query(`INSERT INTO oauth_tokens (token_hash, grant_id, kind, expires_at) VALUES ($1, $2, 'access', now() + interval '1 hour')`, [
    hashToken(secret),
    grantId,
  ]);
  return secret;
}

beforeAll(async () => {
  // With the web app built, as in production: an address the server does not know gets the app's page.
  webApp = fs.mkdtempSync(path.join(os.tmpdir(), "sodapop-web-"));
  fs.writeFileSync(path.join(webApp, "index.html"), `<!doctype html>\n<html lang="en"><head><title>SodaPop</title></head><body><div id="root"></div></body></html>\n`);
  test = await createTestApp({ frontendDist: webApp });
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
  stable = await createVerifiedStable(test, admin, "trade@example.test", "Program Stable");
  racing = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Ticker Tape"), { securitiesPath: "reg_a" });
  quiet = await goLive(stable.agent, admin, { ...sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Quiet Company"), audience: "invited" });
  ann = await createVerifiedMember(test, admin, "ann.trade@example.test", "Ann Program");
  ben = await createVerifiedMember(test, admin, "ben.trade@example.test", "Ben Program");
  const reserved = await ann.agent.post(`/api/offerings/${racing.id}/reservations`).send({ units: 40, acknowledgements }).expect(201);
  await stable.agent.post(`/api/manage/subscriptions/${reserved.body.id}/fund`).send({ paymentMethod: "ach", paymentReference: null }).expect(200);
  await stable.agent.post(`/api/manage/offerings/${racing.id}/close`).send({}).expect(200);

  annReads = (await makeKey(ann.agent, "Reads", false)).secret;
  annTrades = (await makeKey(ann.agent, "Trades", true)).secret;
  benTrades = (await makeKey(ben.agent, "Trades", true)).secret;
  stableReads = (await makeKey(stable.agent, "Reads", false)).secret;
});

afterAll(async () => {
  await test.close();
  fs.rmSync(webApp, { recursive: true, force: true });
});

describe("signing in to the trading API", () => {
  /** Every address the trading API has. */
  const addresses: [Method, string][] = [
    ["get", "/account"],
    ["get", "/portfolio"],
    ["get", "/markets/ticker-tape"],
    ["get", "/orders"],
    ["post", "/markets/ticker-tape/orders"],
    ["delete", `/orders/${crypto.randomUUID()}`],
  ];

  it("turns away a request with no key, and says where keys are made", async () => {
    for (const [method, address] of addresses) {
      const response = await call(method, address);
      const error = expectRefusal(response, 401, "unauthorized");
      expect(response.headers["www-authenticate"], address).toBe("Bearer");
      expect(error.message).toBe(
        'Send a key with every request, in the header "Authorization: Bearer sp_key_...". A member makes keys on SodaPop under Account, API and assistants.',
      );
    }
    // Nothing that is not "Bearer" and one key is a key.
    for (const authorization of ["", "Bearer", `Basic ${Buffer.from("ann:secret").toString("base64")}`, annTrades, `Bearer ${annTrades} and more`]) {
      const response = await request(test.app).get("/trade/v1/account").set("Authorization", authorization);
      expectRefusal(response, 401, "unauthorized");
      expect(response.headers["www-authenticate"], authorization.replace(annTrades, "<key>")).toBe("Bearer");
    }
  });

  it("does not sign a member in by the site's own cookie", async () => {
    await ann.agent.get("/api/portfolio").expect(200);
    const response = await ann.agent.get("/trade/v1/account");
    expectRefusal(response, 401, "unauthorized");
    const order = await ann.agent.post(`/trade/v1/markets/${racing.slug}/orders`).send({ side: "sell", units: 1, limitPriceCents: dollars(70) });
    expectRefusal(order, 401, "unauthorized");
  });

  it("turns away a key that is made up, garbled or revoked", async () => {
    const spare = await makeKey(ben.agent, "Soon revoked", true);
    await read("/account", spare.secret).expect(200);
    await ben.agent.post(`/api/account/api-keys/${spare.id}/revoke`).expect(200);

    for (const key of [`sp_key_${"A".repeat(43)}`, "sp_key_short", "something-else-entirely", annTrades.slice(0, -1), spare.secret]) {
      for (const [method, address] of addresses) {
        const response = await call(method, address, key);
        const error = expectRefusal(response, 401, "unauthorized");
        expect(response.headers["www-authenticate"]).toBe('Bearer error="invalid_token", error_description="The key is not valid or was revoked."');
        expect(error.message).toBe("That key is not valid, or it was revoked. A member makes keys on SodaPop under Account, API and assistants.");
      }
    }
  });

  it("turns away an app the member approved through OAuth, which is for the MCP server", async () => {
    const token = await approvedApp(ann.id);
    // The approval is a real one: the member's MCP server takes it.
    await request(test.app)
      .post("/mcp/member")
      .set("Authorization", `Bearer ${token}`)
      .set("Accept", "application/json, text/event-stream")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" })
      .expect(200);

    for (const [method, address] of addresses) {
      const response = await call(method, address, token);
      const error = expectRefusal(response, 401, "unauthorized");
      expect(response.headers["www-authenticate"]).toBe(
        'Bearer error="invalid_token", error_description="This address takes a key from the account page, not an OAuth token."',
      );
      expect(error.message).toMatch(/^This address takes a key from the account page\. An approval a member gave an app through OAuth is for SodaPop's MCP server/);
      expect(error.message).toMatch(/Account, API and assistants\.$/);
    }
    const order = await place(racing.slug, token, { side: "sell", units: 1, limitPriceCents: dollars(70) });
    expectRefusal(order, 401, "unauthorized");
    expect(await test.ctx.db.query(`SELECT 1 FROM market_orders WHERE user_id = $1`, [ann.id])).toHaveLength(0);
  });

  it("sends nothing that lets another site's page call it from a browser", async () => {
    // A browser asks first whether a page from elsewhere may send the header that carries the key. It may not.
    const preflight = await call("options", "/account")
      .set("Origin", "https://elsewhere.example")
      .set("Access-Control-Request-Method", "GET")
      .set("Access-Control-Request-Headers", "authorization");
    expectRefusal(preflight, 405, "method_not_allowed");
    const signedIn = await read("/account", annReads).set("Origin", "https://elsewhere.example").expect(200);
    const refused = await read("/account").set("Origin", "https://elsewhere.example");
    expectRefusal(refused, 401, "unauthorized");
    for (const response of [preflight, signedIn, refused]) {
      const cors = Object.keys(response.headers).filter((name) => name.startsWith("access-control-"));
      expect(cors).toEqual([]);
    }
  });
});

describe("the trading API on a site with real data", () => {
  it("says who a key acts for and what it may do", async () => {
    const reader = await read("/account", annReads).expect(200);
    expect(reader.body).toEqual({ member: { name: "Ann Program" }, scopes: ["read"], canTrade: false, practiceMarket: false });
    expect(reader.headers["cache-control"]).toBe("no-store");
    expect(reader.headers["set-cookie"]).toBeUndefined();
    const trader = await read("/account", annTrades).expect(200);
    expect(trader.body).toEqual({ member: { name: "Ann Program" }, scopes: ["read", "trade"], canTrade: true, practiceMarket: false });
    // However "Bearer" is written.
    const shouted = await request(test.app).get("/trade/v1/account").set("Authorization", `BEARER   ${benTrades} `).expect(200);
    expect(shouted.body.member).toEqual({ name: "Ben Program" });
  });

  it("gives the member's shares as their own page of the site does", async () => {
    const site: PortfolioDto = (await ann.agent.get("/api/portfolio").expect(200)).body;
    for (const key of [annReads, annTrades]) {
      const response = await read("/portfolio", key).expect(200);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.body).toEqual(site);
    }
    expect(site.holdings).toHaveLength(1);
    expect(site.holdings[0]).toMatchObject({ units: 40 });
    // Each key reads its own member's.
    const bens: PortfolioDto = (await read("/portfolio", benTrades).expect(200)).body;
    expect(bens.holdings).toEqual([]);
  });

  it("refuses every order, because no shares trade there", async () => {
    const market: MarketDto = (await read(`/markets/${racing.slug}`, annTrades).expect(200)).body.market;
    expect(market).toMatchObject({ practice: true, state: "off", bids: [], asks: [], trades: [] });
    expect(market.offReason).toMatch(/registered trading system/);
    expect(market.viewer).toMatchObject({ signedIn: true, orders: [] });

    const refused = await place(racing.slug, annTrades, { side: "sell", units: 1, limitPriceCents: dollars(70) });
    const error = expectRefusal(refused, 409, "conflict");
    expect(error.message).toBe("Shares in a horse can only be traded on a registered trading system, and none is connected to SodaPop yet.");
    expect((await read("/orders?which=all", annTrades).expect(200)).body).toEqual({ orders: [] });
    expect(await test.ctx.db.query(`SELECT 1 FROM market_orders`)).toHaveLength(0);
  });
});

describe("the trading API on sample data", () => {
  let waiting: MarketOrderDto;

  beforeAll(async () => {
    await setState(test.ctx.db, "demo_data", true);
  });

  it("says that the practice market runs", async () => {
    expect((await read("/account", annReads).expect(200)).body).toMatchObject({ canTrade: false, practiceMarket: true });
  });

  it("places a limit order that waits, as a program's, and shows it among the member's orders and in the market", async () => {
    const placed = await place(racing.slug, annTrades, { side: "sell", units: 10, limitPriceCents: dollars(70) });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    expect(placed.headers["cache-control"]).toBe("no-store");
    expect(Object.keys(placed.body).sort()).toEqual(["order", "unitsTraded"]);
    expect(placed.body.unitsTraded).toBe(0);
    waiting = placed.body.order;
    expect(waiting).toMatchObject({
      offeringId: racing.id,
      horseName: "Ticker Tape",
      horseSlug: racing.slug,
      side: "sell",
      type: "limit",
      limitPriceCents: dollars(70),
      units: 10,
      unitsFilled: 0,
      averagePriceCents: null,
      status: "open",
      source: "api",
      closedAt: null,
      cancelReason: null,
    });
    const stored = await test.ctx.db.query(`SELECT source, user_id FROM market_orders WHERE id = $1`, [waiting.id]);
    expect(stored).toEqual([{ source: "api", user_id: ann.id }]);

    // Among the member's orders, whichever of their keys asks, and on the site.
    for (const key of [annTrades, annReads]) {
      for (const query of ["", "?which=open", "?which=all", `?horse=${racing.slug}`, `?which=open&horse=${racing.slug}`]) {
        expect((await read(`/orders${query}`, key).expect(200)).body, query).toEqual({ orders: [waiting] });
      }
    }
    expect((await ann.agent.get("/api/orders").expect(200)).body).toEqual([waiting]);
    expect((await read("/orders?which=all", benTrades).expect(200)).body).toEqual({ orders: [] });

    // In the market, with the member's part in it: the same answer the horse's page on the site gets.
    const response = await read(`/markets/${racing.slug}`, annReads).expect(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(Object.keys(response.body)).toEqual(["market"]);
    const market: MarketDto = response.body.market;
    expect(market).toMatchObject({
      practice: true,
      state: "open",
      offReason: null,
      bids: [],
      asks: [{ priceCents: dollars(70), units: 10, orders: 1 }],
      viewer: { signedIn: true, unitsOwned: 40, unitsOffered: 10, unitsBid: 0, sellBlocked: null, orders: [waiting] },
    });
    expect(market).toEqual((await ann.agent.get(`/api/offerings/${racing.slug}/market`).expect(200)).body);
    // Another member's key sees the same book, and none of Ann's part.
    const bens: MarketDto = (await read(`/markets/${racing.slug}`, benTrades).expect(200)).body.market;
    expect(bens.asks).toEqual(market.asks);
    expect(bens.viewer).toMatchObject({ unitsOwned: 0, unitsOffered: 0, orders: [] });
  });

  it("lists the member's orders newest first", async () => {
    const second: MarketOrderDto = (await place(racing.slug, annTrades, { side: "sell", units: 2, limitPriceCents: dollars(75) }).expect(201)).body.order;
    const listed: MarketOrderDto[] = (await read("/orders", annTrades).expect(200)).body.orders;
    expect(listed.map((order) => order.id)).toEqual([second.id, waiting.id]);
    const cancelled = await cancel(second.id, annTrades).expect(200);
    expect(cancelled.body.order).toMatchObject({ id: second.id, status: "cancelled" });
  });

  it("lets a key that only reads place and cancel nothing", async () => {
    const message =
      "This key cannot place or cancel orders. The member can make one that can on their SodaPop account page, under Account, API and assistants.";
    const order = await place(racing.slug, annReads, { side: "sell", units: 1, limitPriceCents: dollars(70) });
    expect(expectRefusal(order, 403, "key_cannot_trade").message).toBe(message);
    // Whatever it asks for: the key is turned away before the order is read or the horse looked up.
    expectRefusal(await place("no-such-horse", annReads, { side: "sideways" }), 403, "key_cannot_trade");
    expectRefusal(await call("post", `/markets/${racing.slug}/orders`, annReads), 403, "key_cannot_trade");

    const cancelling = await cancel(waiting.id, annReads);
    expect(expectRefusal(cancelling, 403, "key_cannot_trade").message).toBe(message);
    expectRefusal(await cancel("not-an-id", annReads), 403, "key_cannot_trade");

    // Nothing was placed, and the order still waits.
    expect((await read("/orders?which=all", annReads).expect(200)).body.orders.map((each: MarketOrderDto) => [each.id, each.status])).toEqual([
      [expect.any(String), "cancelled"],
      [waiting.id, "open"],
    ]);
  });

  it("does not let one member's key cancel another member's order", async () => {
    const error = expectRefusal(await cancel(waiting.id, benTrades), 404, "not_found");
    expect(error.message).toBe("That order could not be found.");
    // The same answer as for an order that does not exist, or an id that could not be one.
    expect(expectRefusal(await cancel(crypto.randomUUID(), benTrades), 404, "not_found").message).toBe(error.message);
    expect(expectRefusal(await cancel("not-an-id", benTrades), 404, "not_found").message).toBe(error.message);
    expect((await read("/orders", annReads).expect(200)).body.orders).toEqual([waiting]);
  });

  it("trades at once when a buy meets a waiting sell", async () => {
    const bought = await place(racing.slug, benTrades, { side: "buy", units: 4, limitPriceCents: dollars(72), insiderRole: null });
    expect(bought.status, JSON.stringify(bought.body)).toBe(201);
    expect(bought.body.unitsTraded).toBe(4);
    // At the price of the order that was waiting, not the price the buyer would have gone to.
    expect(bought.body.order).toMatchObject({
      side: "buy",
      type: "limit",
      units: 4,
      unitsFilled: 4,
      averagePriceCents: dollars(70),
      status: "filled",
      source: "api",
    });

    const bens: PortfolioDto = (await read("/portfolio", benTrades).expect(200)).body;
    expect(bens.holdings).toHaveLength(1);
    expect(bens.holdings[0]).toMatchObject({ units: 4 });
    expect(bens.orders).toEqual([]);
    expect((await read("/orders", benTrades).expect(200)).body).toEqual({ orders: [] });
    expect((await read("/orders?which=all", benTrades).expect(200)).body.orders).toEqual([bought.body.order]);

    const market: MarketDto = (await read(`/markets/${racing.slug}`, annTrades).expect(200)).body.market;
    expect(market.asks).toEqual([{ priceCents: dollars(70), units: 6, orders: 1 }]);
    expect(market.trades).toHaveLength(1);
    expect(market.trades[0]).toMatchObject({ priceCents: dollars(70), units: 4 });
    expect(market.stats).toMatchObject({ lastPriceCents: dollars(70), volume24hUnits: 4 });
    expect(market.viewer).toMatchObject({ unitsOwned: 36, unitsOffered: 6 });
    expect(market.viewer.orders[0]).toMatchObject({ id: waiting.id, status: "open", unitsFilled: 4, averagePriceCents: dollars(70) });
    waiting = market.viewer.orders[0]!;

    // An order at the market's price takes the best one on offer.
    const atMarket = await place(racing.slug, benTrades, { side: "buy", type: "market", units: 1, insiderRole: null });
    expect(atMarket.status, JSON.stringify(atMarket.body)).toBe(201);
    expect(atMarket.body).toMatchObject({ unitsTraded: 1, order: { type: "market", status: "filled", averagePriceCents: dollars(70), source: "api" } });
  });

  it("cancels a waiting order, once", async () => {
    const response = await cancel(waiting.id, annTrades).expect(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(Object.keys(response.body)).toEqual(["order"]);
    // The shares that had traded stay traded.
    expect(response.body.order).toMatchObject({ id: waiting.id, status: "cancelled", unitsFilled: 5, cancelReason: "Cancelled by you.", source: "api" });
    expect(response.body.order.closedAt).not.toBeNull();

    expect((await read("/orders", annTrades).expect(200)).body).toEqual({ orders: [] });
    const all: MarketOrderDto[] = (await read(`/orders?which=all&horse=${racing.slug}`, annTrades).expect(200)).body.orders;
    expect(all.find((order) => order.id === waiting.id)).toEqual(response.body.order);
    const market: MarketDto = (await read(`/markets/${racing.slug}`, annTrades).expect(200)).body.market;
    expect(market.asks).toEqual([]);
    expect(market.viewer).toMatchObject({ unitsOwned: 35, unitsOffered: 0 });

    const again = expectRefusal(await cancel(waiting.id, annTrades), 409, "conflict");
    expect(again.message).toBe("This order is no longer waiting: it has traded or was cancelled.");
  });

  it("applies the checks the site applies to an order", async () => {
    // More shares than the member has.
    const tooMany = expectRefusal(await place(racing.slug, annTrades, { side: "sell", units: 36, limitPriceCents: dollars(70) }), 409, "conflict");
    expect(tooMany.message).toMatch(/You own 35 shares in this horse/);
    // A member SodaPop has not verified cannot buy: the site's refusal, not the key's.
    const cara = await signUp(test.app, "cara.trade@example.test", "Cara Program");
    const caraTrades = (await makeKey(cara.agent, "Trades", true)).secret;
    const order = { side: "buy", units: 1, limitPriceCents: dollars(60), insiderRole: null };
    const unverified = expectRefusal(await place(racing.slug, caraTrades, order), 403, "forbidden");
    const site = await cara.agent.post(`/api/offerings/${racing.id}/orders`).send(order).expect(403);
    expect(unverified.message).toBe(site.body.error.message);
    // Nobody is selling now.
    const nothing = expectRefusal(await place(racing.slug, benTrades, { side: "buy", type: "market", units: 1, insiderRole: null }), 409, "conflict");
    expect(nothing.message).toMatch(/^Nobody is selling right now/);
  });

  it("answers 400 with the fields that need attention", async () => {
    const fieldsOf = async (order: unknown) => {
      const error = expectRefusal(await place(racing.slug, annTrades, order as Record<string, unknown>), 400, "validation_failed");
      expect(error.message).toBe("Some of the order's fields need attention.");
      return error.fields!;
    };
    // A buyer says whether they work with the horse; null says they do not.
    expect(await fieldsOf({ side: "buy", units: 1, limitPriceCents: dollars(60) })).toEqual({ insiderRole: "Say whether you work with this horse" });
    expect(await fieldsOf({ side: "sell", units: 1 })).toEqual({ limitPriceCents: "Enter a price" });
    expect(Object.keys(await fieldsOf({ side: "sell", units: 0, limitPriceCents: dollars(70) }))).toEqual(["units"]);
    expect(Object.keys(await fieldsOf({ side: "sell", units: 1.5, limitPriceCents: dollars(70) }))).toEqual(["units"]);
    expect(Object.keys(await fieldsOf({ side: "sell", units: 1, limitPriceCents: 70.5 }))).toEqual(["limitPriceCents"]);
    expect(Object.keys(await fieldsOf({ side: "sideways", units: 1, limitPriceCents: dollars(70) }))).toEqual(["side"]);
    expect(Object.keys(await fieldsOf({ side: "sell", type: "stop", units: 1, limitPriceCents: dollars(70) }))).toEqual(["type"]);
    expect(Object.keys(await fieldsOf({})).sort()).toEqual(["side", "units"]);

    // A body that is not a JSON object is not an order.
    const send = (type: string, body: string) => call("post", `/markets/${racing.slug}/orders`, annTrades).set("Content-Type", type).send(body);
    const notJson = "Send the order as a JSON object, with the header Content-Type: application/json.";
    expect(expectRefusal(await call("post", `/markets/${racing.slug}/orders`, annTrades), 400, "bad_request").message).toBe(notJson);
    expect(expectRefusal(await send("text/plain", "side=sell&units=1"), 400, "bad_request").message).toBe(notJson);
    expect(expectRefusal(await send("application/x-www-form-urlencoded", "side=sell&units=1"), 400, "bad_request").message).toBe(notJson);
    expect(expectRefusal(await send("application/json", "[]"), 400, "bad_request").message).toBe(notJson);
    expect(expectRefusal(await send("application/json", "{not json"), 400, "bad_request").message).toBe("The request was not valid JSON.");
    const large = JSON.stringify({ side: "sell", units: 1, limitPriceCents: dollars(70), note: "x".repeat(70_000) });
    expectRefusal(await send("application/json", large), 413, "too_large");

    // What a list of orders may be asked for.
    const which = expectRefusal(await read("/orders?which=sideways", annTrades), 400, "bad_query");
    expect(which).toMatchObject({ message: "Some of the query parameters need attention.", fields: { which: "Use open or all." } });
    const twice = expectRefusal(await read(`/orders?horse=${racing.slug}&horse=${quiet.slug}`, annTrades), 400, "bad_query");
    expect(twice.fields).toEqual({ horse: "Give one horse's slug." });

    // Nothing above placed an order.
    expect((await read("/orders", annTrades).expect(200)).body).toEqual({ orders: [] });
  });

  it("answers a request it cannot read as the sender's mistake, not a fault of its own", async () => {
    // A percent sign that starts no character, where the horse or the order is named.
    const unreadable: [Method, string][] = [
      ["get", "/markets/%E0%A4%A"],
      ["post", "/markets/%E0%A4%A/orders"],
      ["delete", "/orders/%E0%A4%A"],
    ];
    for (const [method, address] of unreadable) {
      const error = expectRefusal(await call(method, address, annTrades), 400, "bad_request");
      expect(error.message, `${method} ${address}`).toBe("That request could not be read.");
    }
    // The site's own API answers the same way.
    const site = await ann.agent.get("/api/offerings/%E0%A4%A/market").expect(400);
    expect(site.body.error).toEqual({ code: "bad_request", message: "That request could not be read." });
    // An order written in a character set nobody reads.
    const odd = await call("post", `/markets/${racing.slug}/orders`, annTrades)
      .set("Content-Type", "application/json; charset=klingon")
      .send('{"side": "sell", "units": 1, "limitPriceCents": 7000}');
    expectRefusal(odd, 415, "bad_request");
    expect((await read("/orders", annTrades).expect(200)).body).toEqual({ orders: [] });
  });

  it("answers 404 for a horse the member cannot see, as for one that does not exist", async () => {
    const message = "There is no horse with that slug that this member can see on SodaPop.";
    const order = { side: "buy", units: 1, limitPriceCents: dollars(60), insiderRole: null };
    for (const slug of ["no-such-horse", quiet.slug, "Not A Slug!", "x".repeat(300)]) {
      const address = encodeURIComponent(slug);
      expect(expectRefusal(await read(`/markets/${address}`, benTrades), 404, "not_found").message, slug).toBe(message);
      expect(expectRefusal(await place(address, benTrades, order), 404, "not_found").message, slug).toBe(message);
      expect(expectRefusal(await read(`/orders?horse=${address}`, benTrades), 404, "not_found").message, slug).toBe(message);
    }
    // The stable that offers a horse by invitation sees it, and that its shares do not trade on a market.
    const own: MarketDto = (await read(`/markets/${quiet.slug}`, stableReads).expect(200)).body.market;
    expect(own).toMatchObject({ state: "off", offReason: "Shares can be bought and sold once the offering closes." });
    expect((await read(`/orders?horse=${quiet.slug}`, stableReads).expect(200)).body).toEqual({ orders: [] });
    // Capitals in a slug are forgiven, as the member's MCP server forgives them.
    const shouted: MarketDto = (await read(`/markets/${racing.slug.toUpperCase()}`, benTrades).expect(200)).body.market;
    expect(shouted.state).toBe("open");
  });

  it("refuses orders in a horse while its sample trades are still being written, and in no other horse", async () => {
    const order = { side: "sell", units: 1, limitPriceCents: dollars(70) };
    // As for a sample horse added after the first sample data, whose history is not in yet.
    const later = MORE_MARKETS[0]!;
    await setState(test.ctx.db, MORE_HORSES_KEY, { [later.key]: racing.id });
    await setState(test.ctx.db, later.mark, "started");
    try {
      expect(expectRefusal(await place(racing.slug, annTrades, order), 409, "conflict").message).toBe(SAMPLE_TRADES_UNDER_WAY);
      // Reading goes on.
      await read(`/markets/${racing.slug}`, annTrades).expect(200);
    } finally {
      await test.ctx.db.query(`DELETE FROM platform_state WHERE key = ANY($1::text[])`, [[MORE_HORSES_KEY, later.mark]]);
    }
    expect((await read("/orders", annTrades).expect(200)).body).toEqual({ orders: [] });
    // Another horse's history, still being written, holds nothing back in this one.
    await setState(test.ctx.db, "demo_market", "started");
    try {
      const placed = await place(racing.slug, annTrades, order).expect(201);
      await cancel(placed.body.order.id, annTrades).expect(200);
    } finally {
      await setState(test.ctx.db, "demo_market", true);
    }
    expect((await read("/orders", annTrades).expect(200)).body).toEqual({ orders: [] });
  });

  it("counts a program's look at a market that is on as someone watching it", async () => {
    const from = await nextMoment();
    await read(`/markets/${racing.slug}`, annReads).expect(200);
    expect(lastMarketView()).toBeGreaterThan(from);
    // A horse whose shares do not trade has no market to watch, and the other addresses are not looks at one.
    await nextMoment();
    const before = lastMarketView();
    await read(`/markets/${quiet.slug}`, stableReads).expect(200);
    await read("/account", annReads).expect(200);
    await read("/portfolio", annReads).expect(200);
    await read("/orders", annReads).expect(200);
    expect(lastMarketView()).toBe(before);
  });
});

describe("an address the trading API does not have", () => {
  it("answers 404 in JSON, with a key or without, never with the web app's page", async () => {
    // The web app is there: any other address the server does not know gets its page.
    const page = await request(test.app).get("/trade/somewhere-else").expect(200);
    expect(page.headers["content-type"]).toMatch(/^text\/html/);

    const nowhere: [Method, string][] = [
      ["get", ""],
      ["get", "/"],
      ["get", "/no-such-thing"],
      ["get", "/markets"],
      ["get", "/account/more"],
      ["get", `/markets/${racing.slug}/candles`],
      ["post", "/no-such-thing"],
      ["post", `/orders/${crypto.randomUUID()}/cancel`],
      ["delete", "/markets"],
      ["get", "/index.html"],
    ];
    for (const key of [annTrades, annReads, null, `sp_key_${"A".repeat(43)}`]) {
      for (const [method, address] of nowhere) {
        const response = await call(method, address, key);
        const error = expectRefusal(response, 404, "not_found");
        expect(error.message, `${method} ${address}`).toBe("There is nothing at this address.");
        expect(response.text).not.toMatch(/<html/i);
      }
    }
  });

  it("names the one method each address takes, with a key or without", async () => {
    const wrong: [Method, string, string][] = [
      ["post", "/account", "GET"],
      ["put", "/account", "GET"],
      ["delete", "/portfolio", "GET"],
      ["post", `/markets/${racing.slug}`, "GET"],
      ["get", `/markets/${racing.slug}/orders`, "POST"],
      ["delete", `/markets/${racing.slug}/orders`, "POST"],
      ["post", "/orders", "GET"],
      ["delete", "/orders", "GET"],
      ["get", `/orders/${crypto.randomUUID()}`, "DELETE"],
      ["patch", `/orders/${crypto.randomUUID()}`, "DELETE"],
    ];
    for (const key of [annTrades, null]) {
      for (const [method, address, allowed] of wrong) {
        const response = await call(method, address, key).send(method === "get" ? undefined : { side: "sell", units: 1, limitPriceCents: dollars(70) });
        const error = expectRefusal(response, 405, "method_not_allowed");
        expect(response.headers["allow"], `${method} ${address}`).toBe(allowed);
        expect(error.message).toBe(`Use ${allowed} at this address.`);
      }
    }
    // None of it placed or cancelled anything.
    expect((await read("/orders", annTrades).expect(200)).body).toEqual({ orders: [] });
  });
});

describe("the trading API's limit on requests", () => {
  let limited: TestApp;
  let member: { agent: Agent; id: string };
  const make = async (name: string): Promise<{ id: string; secret: string }> => makeKey(member.agent, name, false);
  /** A request from one address, as the proxy in front names it. */
  const ask = (address: string, from: string, key?: string) => call("get", address, key, limited.app).set("X-Real-IP", from);
  /** What is left of the limit, from the draft 8 header: `"1200-in-15min"; r=1199; t=900`. */
  const left = (response: request.Response): number => {
    const found = /"1200-in-15min";\s*r=(\d+)/.exec(String(response.headers["ratelimit"] ?? ""));
    if (!found) throw new Error(`no limit named in ${response.status} ${JSON.stringify(response.headers)}`);
    return Number(found[1]);
  };

  beforeAll(async () => {
    // Development, not test: the limits are switched off in tests. Behind a proxy that names each visitor.
    limited = await createTestApp({ env: "development", clientIpHeader: "x-real-ip", trustProxy: 1 });
    member = await signUp(limited.app, "counted.trade@example.test", "Counted Member");
  });

  afterAll(async () => {
    await limited.close();
  });

  it("counts each key on its own, wherever its requests come from, and no request that did not sign in", async () => {
    const first = await make("First");
    const second = await make("Second");

    const start = left(await ask("/account", "203.0.113.1", first.secret).expect(200));
    expect(start).toBe(1_199);
    // Every answer one of the API's addresses gives a key counts, the refusals too, from whichever address it was sent.
    expect(left(await ask("/markets/no-such-horse", "203.0.113.2", first.secret).expect(404))).toBe(start - 1);
    expect(left(await ask("/orders?which=sideways", "203.0.113.3", first.secret).expect(400))).toBe(start - 2);
    // Another key of the same member, from the same address, has a count of its own.
    expect(left(await ask("/account", "203.0.113.1", second.secret).expect(200))).toBe(start);

    // A request that does not sign in is turned away and not counted: a key that no longer works takes nothing
    // from the others.
    await member.agent.post(`/api/account/api-keys/${second.id}/revoke`).expect(200);
    for (const key of [undefined, `sp_key_${"A".repeat(43)}`, second.secret]) {
      const response = await ask("/account", "203.0.113.1", key);
      expect(response.status).toBe(401);
      expect(response.headers["ratelimit"]).toBeUndefined();
      expect(response.headers["ratelimit-policy"]).toBeUndefined();
    }
    // Nor is a request to an address the API does not have, or by a method the address does not take.
    for (const response of [await ask("/no-such-thing", "203.0.113.1", first.secret), await call("post", "/account", first.secret, limited.app)]) {
      expect([404, 405]).toContain(response.status);
      expect(response.headers["ratelimit"]).toBeUndefined();
    }
    expect(left(await ask("/account", "203.0.113.1", first.secret).expect(200))).toBe(start - 3);
  });

  it("answers 429 in JSON to a key that has used its 1,200 requests, and goes on answering the member's other keys", async () => {
    const busy = (await make("Busy")).secret;
    const other = (await make("Other")).secret;
    for (let sent = 1; sent <= 1_200; sent++) {
      // Asked for in a way the API refuses at once, to keep the test quick: a refusal counts like any answer.
      const response = await ask("/orders?which=sideways", `203.0.113.${sent % 250}`, busy);
      if (response.status !== 400) throw new Error(`request ${sent} was answered ${response.status}`);
    }
    const over = await ask("/account", "203.0.113.251", busy);
    const error = expectRefusal(over, 429, "rate_limited");
    expect(error.message).toBe("Too many requests. Please slow down and try again shortly.");
    expect(Number(over.headers["retry-after"])).toBeGreaterThan(0);
    expect(left(over)).toBe(0);
    expect(left(await ask("/account", "203.0.113.251", other).expect(200))).toBe(1_199);
  }, 60_000);
});
