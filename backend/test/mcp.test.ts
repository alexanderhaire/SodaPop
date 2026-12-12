/**
 * The read-only MCP server: what it answers, and what it never reaches. The
 * list of markets, which the member's server offers too, is tried on both.
 */
import { dollars } from "@sodapop/shared";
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

interface ToolResult {
  content: { type: string; text: string }[];
  structuredContent?: Record<string, any>;
  isError?: boolean;
}

let nextId = 1;
/** One request to the public server, or with a member's key to the member's. */
async function rpc(method: string, params: Record<string, unknown> = {}, key?: string) {
  const sent = request(test.app)
    .post(key ? "/mcp/member" : "/mcp")
    .set("Accept", "application/json, text/event-stream")
    .set("Content-Type", "application/json");
  if (key) sent.set("Authorization", `Bearer ${key}`);
  const response = await sent.send({ jsonrpc: "2.0", id: nextId++, method, params });
  return response;
}

async function call(name: string, args: Record<string, unknown>, key?: string) {
  const response = await rpc("tools/call", { name, arguments: args }, key);
  expect(response.status).toBe(200);
  return response.body.result as ToolResult;
}

/** A body of the caller's own making, sent to either server: one message, or a list of them. */
function post(path: "/mcp" | "/mcp/member", body: object, key?: string) {
  const sent = request(test.app).post(path).set("Accept", "application/json, text/event-stream").set("Content-Type", "application/json");
  if (key) sent.set("Authorization", `Bearer ${key}`);
  return sent.send(body);
}

const ping = (id: number) => ({ jsonrpc: "2.0", id, method: "ping" });

/** What either server answers to a list of more than one message. */
const ONE_MESSAGE = {
  jsonrpc: "2.0",
  error: { code: -32600, message: "Send one message in each request. This server does not take a list of them." },
  id: null,
};

beforeAll(async () => {
  test = await createTestApp();
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
  stable = await createVerifiedStable(test, admin, "mcp@example.test", "Open Book Stable");
  open = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Open Paddock"));
  quiet = await goLive(stable.agent, admin, {
    ...sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Quiet Company"),
    audience: "invited",
  });
  // Written and sent for review, but not approved.
  const draft = await stable.agent.post("/api/manage/listings").send(sampleListing(stable.stableId, {}, "Not Yet")).expect(201);
  await stable.agent.post(`/api/manage/listings/${draft.body.id}/submit`).expect(200);
  pending = { id: draft.body.id, slug: draft.body.slug };
});

afterAll(async () => {
  await test.close();
});

describe("the MCP server", () => {
  it("introduces itself and offers six read-only tools", async () => {
    const init = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" },
    });
    expect(init.status).toBe(200);
    expect(init.body.result.serverInfo.name).toBe("sodapop");
    expect(init.body.result.capabilities.tools).toBeDefined();
    expect(init.body.result.instructions).toMatch(/cannot reserve, buy or sell/);
    expect(init.body.result.instructions).toMatch(/practice market.*no money moves and no real shares change hands/);

    const list = await rpc("tools/list");
    const tools = list.body.result.tools as { name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }[];
    expect(tools.map((tool) => tool.name).sort()).toEqual(["get_horse", "get_market", "get_news", "list_horses", "list_markets", "race_day_payout"]);
    for (const tool of tools) {
      expect(tool.annotations.readOnlyHint).toBe(true);
      expect(tool.annotations.destructiveHint).toBe(false);
    }
  });

  it("lists only approved horses on the public list", async () => {
    const result = await call("list_horses", { which: "all" });
    const names = (result.structuredContent!.horses as { name: string }[]).map((horse) => horse.name);
    expect(names).toEqual(["Open Paddock"]);
    expect(result.content[0]!.text).not.toMatch(/Quiet Company|Not Yet/);
  });

  it("describes a public horse, with a link to its page", async () => {
    const result = await call("get_horse", { slug: open.slug });
    expect(result.isError).toBeFalsy();
    const horse = result.structuredContent!;
    expect(horse.name).toBe("Open Paddock");
    expect(horse.page).toMatch(new RegExp(`/horses/${open.slug}$`));
    expect(horse.aYearOfRacing).toBeDefined();
    expect(JSON.stringify(horse)).not.toMatch(/inviteCode|invite=|@example\.test/);
  });

  it("answers as if listings by invitation and unapproved listings do not exist", async () => {
    for (const slug of [quiet.slug, pending.slug, "no-such-horse"]) {
      const horse = await call("get_horse", { slug });
      expect(horse.isError).toBe(true);
      expect(horse.content[0]!.text).toMatch(/no horse with that name on SodaPop's public list/);
      const payout = await call("race_day_payout", { slug, purse: 40_000, finish: 1 });
      expect(payout.isError).toBe(true);
    }
  });

  it("works out a race-day payout line by line, and per share", async () => {
    const result = await call("race_day_payout", { slug: open.slug, purse: 40_000, finish: 1, fieldSize: 8 });
    expect(result.isError).toBeFalsy();
    const payout = result.structuredContent as {
      purseMoneyEarned: string;
      deductions: { item: string; amount: string }[];
      toTheHorsesAccount: string;
      perShare: string;
      sharesInHorse: number;
    };
    const cents = (text: string) => Math.round(Number(text.replace(/[$,]/g, "")) * 100);
    const deducted = payout.deductions.reduce((sum, line) => sum + cents(line.amount), 0);
    expect(cents(payout.purseMoneyEarned)).toBeGreaterThan(0);
    expect(cents(payout.purseMoneyEarned) + deducted).toBe(cents(payout.toTheHorsesAccount));
    expect(Math.abs(cents(payout.perShare) * payout.sharesInHorse - cents(payout.toTheHorsesAccount))).toBeLessThanOrEqual(payout.sharesInHorse);
    expect(payout.deductions.some((line) => /jockey/i.test(line.item))).toBe(true);
  });

  it("refuses a finish the field could not produce", async () => {
    const result = await call("race_day_payout", { slug: open.slug, purse: 40_000, finish: 9, fieldSize: 8 });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toMatch(/cannot finish 9th in a field of 8/);
  });

  it("accepts only POST", async () => {
    await request(test.app).get("/mcp").expect(405);
    await request(test.app).delete("/mcp").expect(405);
  });

  it("looks up nothing that is not a slug, and says so in its own words", async () => {
    // A NUL character is text the database refuses to read; the rest is simply in no slug.
    for (const slug of ["\u0000", "open\u0000paddock", "Open Paddock!", "../open-paddock", "open--paddock", "-open", "open_paddock"]) {
      for (const result of [
        await call("get_horse", { slug }),
        await call("race_day_payout", { slug, purse: 40_000, finish: 1 }),
        await call("get_market", { slug }),
      ]) {
        expect(result.isError, JSON.stringify(slug)).toBe(true);
        expect(result.content[0]!.text, JSON.stringify(slug)).toMatch(/^There is no horse with that name on SodaPop's public list\./);
      }
      const news = await call("get_news", { horse: slug });
      expect(news.isError, JSON.stringify(slug)).toBe(true);
      expect(news.content[0]!.text, JSON.stringify(slug)).toBe("`horse` is a horse's slug, such as soda-pop.");
    }
    // Capitals, and spaces around a slug, are forgiven as before.
    const shouted = ` ${open.slug.toUpperCase()} `;
    expect((await call("get_horse", { slug: shouted })).structuredContent!.name).toBe("Open Paddock");
    expect((await call("get_news", { horse: shouted })).isError).toBeFalsy();
    // What the news cannot read as a date is still refused in the board's words.
    const when = await call("get_news", { since: "last Tuesday" });
    expect(when.isError).toBe(true);
    expect(when.content[0]!.text).toMatch(/^Give `since` as a date and time/);
  });

  it("takes one message in each request, and runs none of a list of them", async () => {
    const refused = await post("/mcp", [ping(1), ping(2)]).expect(400);
    expect(refused.body).toEqual(ONE_MESSAGE);
    // A hundred tool calls in one request would have counted once against the allowance of requests.
    const calls = Array.from({ length: 100 }, (_, index) => ({ jsonrpc: "2.0", id: index + 1, method: "tools/call", params: { name: "list_horses", arguments: {} } }));
    expect((await post("/mcp", calls).expect(400)).body).toEqual(ONE_MESSAGE);
    // One message is answered, on its own or as a list of one.
    expect((await post("/mcp", ping(3)).expect(200)).body).toEqual({ jsonrpc: "2.0", id: 3, result: {} });
    await post("/mcp", [ping(4)]).expect(200);
  });
});

describe("the markets, before any horse's offering has closed", () => {
  it("says that no horse's shares trade yet, on a site whose practice market runs", async () => {
    await setState(test.ctx.db, "demo_data", true);
    try {
      const list = await call("list_markets", {});
      expect(list.isError).toBeFalsy();
      expect(list.structuredContent!.markets).toEqual([]);
      expect(list.content[0]!.text).toBe(
        "No horse's shares trade on this site right now. A horse's shares trade in the practice market once its offering has closed.",
      );
    } finally {
      await setState(test.ctx.db, "demo_data", false);
    }
  });
});

describe("the markets, for assistants", () => {
  /** A horse on the public list whose offering has closed: the one whose shares can trade. */
  let racing: { id: string; slug: string };
  let ann: { agent: Agent; id: string };
  let ben: { agent: Agent; id: string };
  let annKey: string;
  const order = (agent: Agent, body: Record<string, unknown>) => agent.post(`/api/offerings/${racing.id}/orders`).send(body);

  beforeAll(async () => {
    // After the tests above, which count the horses on the public list.
    racing = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Ticker Tape"), { securitiesPath: "reg_a" });
    ann = await createVerifiedMember(test, admin, "ann.mcp@example.test", "Ann Asker");
    ben = await createVerifiedMember(test, admin, "ben.mcp@example.test", "Ben Asker");
    const reserved = await ann.agent.post(`/api/offerings/${racing.id}/reservations`).send({ units: 40, acknowledgements }).expect(201);
    await stable.agent.post(`/api/manage/subscriptions/${reserved.body.id}/fund`).send({ paymentMethod: "ach", paymentReference: null }).expect(200);
    await stable.agent.post(`/api/manage/offerings/${racing.id}/close`).send({}).expect(200);
    annKey = (await ann.agent.post("/api/account/api-keys").send({ name: "Reads the markets", trade: false }).expect(201)).body.secret;
  });

  it("refuses a list of messages on the member's server too, once the request has signed in", async () => {
    expect((await post("/mcp/member", [ping(1), ping(2)], annKey).expect(400)).body).toEqual(ONE_MESSAGE);
    await post("/mcp/member", ping(3), annKey).expect(200);
    // Signing in comes first: without a key the answer is where to sign in, whatever the request carries.
    await post("/mcp/member", [ping(4), ping(5)]).expect(401);
    // The tools both servers share look up nothing that is not a slug here either.
    const news = await call("get_news", { horse: "\u0000" }, annKey);
    expect(news.isError).toBe(true);
    expect(news.content[0]!.text).toBe("`horse` is a horse's slug, such as soda-pop.");
    const horse = await call("get_horse", { slug: "\u0000" }, annKey);
    expect(horse.isError).toBe(true);
    expect(horse.content[0]!.text).toMatch(/^There is no horse by that name that you can see on SodaPop\./);
  });

  it("says plainly that no shares trade on a site with real data, on both servers", async () => {
    for (const key of [undefined, annKey]) {
      const list = await call("list_markets", {}, key);
      expect(list.isError).toBeFalsy();
      expect(list.structuredContent!.markets).toEqual([]);
      expect(list.content[0]!.text).toBe(
        "No shares trade on this site. Shares in a horse can only be traded on a registered trading system, and none is connected to SodaPop yet.",
      );
    }
    const market = await call("get_market", { slug: racing.slug });
    expect(market.isError).toBeFalsy();
    expect(market.structuredContent).toMatchObject({ horse: "Ticker Tape", state: "not trading here" });
    expect(market.structuredContent!.you).toBeUndefined();
    expect(market.content[0]!.text).toMatch(/^Ticker Tape's shares do not trade here\. Shares in a horse can only be traded on a registered trading system/);
  });

  describe("on sample data", () => {
    beforeAll(async () => {
      await setState(test.ctx.db, "demo_data", true);
    });

    it("lists a horse whose shares trade before anyone has traded them", async () => {
      const list = await call("list_markets", {});
      expect(list.structuredContent!.markets).toHaveLength(1);
      expect(list.structuredContent!.markets[0]).toMatchObject({
        horse: "Ticker Tape",
        slug: racing.slug,
        symbol: "TICKERTAPE-USD",
        stable: "Open Book Stable",
        state: "open",
        lastPrice: null,
        lastTradeAt: null,
        changeOver24Hours: null,
        sharesTradedIn24Hours: 0,
        bestBuyPrice: null,
        bestSellPrice: null,
      });
      expect(list.content[0]!.text.split("\n")).toEqual([
        "The practice market: sample accounts and sample horses, no money and no real shares.",
        expect.stringMatching(/^Ticker Tape \(ticker-tape\), Open Book Stable: open\. No trades yet\. No orders are waiting\. Book value \$[\d,.]+ a share \(an estimate\)\.$/),
      ]);
    });

    it("lists each market with its last price, the last 24 hours, the best prices and the book value, on both servers", async () => {
      // Ann offers 10 at $70; Ben takes 4 of them and bids $65 for 2 more.
      await order(ann.agent, { side: "sell", units: 10, limitPriceCents: dollars(70) }).expect(201);
      await order(ben.agent, { side: "buy", units: 4, limitPriceCents: dollars(72), insiderRole: null }).expect(201);
      await order(ben.agent, { side: "buy", units: 2, limitPriceCents: dollars(65), insiderRole: null }).expect(201);

      const list = await call("list_markets", {});
      expect(list.isError).toBeFalsy();
      const [market] = list.structuredContent!.markets;
      expect(market).toMatchObject({
        horse: "Ticker Tape",
        slug: racing.slug,
        state: "open",
        lastPrice: "$70.00",
        // Nothing had traded 24 hours ago, so there is no change to give.
        changeOver24Hours: null,
        sharesTradedIn24Hours: 4,
        bestBuyPrice: "$65.00",
        bestSellPrice: "$70.00",
        bookValuePerShare: expect.stringMatching(/^\$[\d,]+\.\d\d$/),
      });
      expect(market.tradingScreen).toMatch(new RegExp(`/horses/${racing.slug}/trade$`));
      expect(list.structuredContent!.practice).toMatch(/no money and no real shares/);
      expect(list.content[0]!.text.split("\n")[1]).toMatch(
        /^Ticker Tape \(ticker-tape\), Open Book Stable: open\. Last price \$70\.00; 4 shares traded in 24 hours\. Buyers offer up to \$65\.00 and sellers ask \$70\.00 or more\. Book value \$[\d,.]+ a share \(an estimate\)\.$/,
      );
      // Only horses on the public list, whose shares trade.
      expect(JSON.stringify(list)).not.toMatch(/Open Paddock|Quiet Company|Not Yet|Ann Asker|Ben Asker|@example\.test/);

      // The member's server gives the same list, whoever the member is.
      const members = await call("list_markets", {}, annKey);
      const figures = ({ tradingScreen: _link, ...rest }: Record<string, unknown>) => rest;
      expect(members.structuredContent!.markets.map(figures)).toEqual(list.structuredContent!.markets.map(figures));
      expect(members.content[0]!.text).toBe(list.content[0]!.text);
    });

    it("measures the change from the price 24 hours before", async () => {
      const market = async () => {
        const list = await call("list_markets", {});
        return { ...list.structuredContent!.markets[0], line: list.content[0]!.text.split("\n")[1]! };
      };
      const aDayPasses = () =>
        test.ctx.db.query(`UPDATE market_trades SET traded_at = traded_at - interval '30 hours' WHERE offering_id = $1`, [racing.id]);

      // The one trade, at $70, is now more than a day old: the price has not moved since, and nothing traded today.
      await aDayPasses();
      expect(await market()).toMatchObject({
        lastPrice: "$70.00",
        changeOver24Hours: { direction: "unchanged", amount: "$0.00", percent: "0%" },
        sharesTradedIn24Hours: 0,
        line: expect.stringContaining("Last price $70.00, unchanged over 24 hours; 0 shares traded in 24 hours."),
      });

      // Ann sells one share to Ben's bid at $65: down $5 on $70.
      await order(ann.agent, { side: "sell", units: 1, limitPriceCents: dollars(65) }).expect(201);
      expect(await market()).toMatchObject({
        lastPrice: "$65.00",
        changeOver24Hours: { direction: "down", amount: "$5.00", percent: "7.14%" },
        sharesTradedIn24Hours: 1,
        bestBuyPrice: "$65.00",
        line: expect.stringContaining("Last price $65.00, down $5.00 (7.14%) over 24 hours; 1 share traded in 24 hours."),
      });

      // Another day on, Ben takes one of Ann's shares at $70: up $5 on $65.
      await aDayPasses();
      await order(ben.agent, { side: "buy", units: 1, limitPriceCents: dollars(70), insiderRole: null }).expect(201);
      expect(await market()).toMatchObject({
        lastPrice: "$70.00",
        changeOver24Hours: { direction: "up", amount: "$5.00", percent: "7.69%" },
        sharesTradedIn24Hours: 1,
        line: expect.stringContaining("Last price $70.00, up $5.00 (7.69%) over 24 hours; 1 share traded in 24 hours."),
      });
    });

    it("does not call a change too small to show as a percentage no change", async () => {
      // A cent on $250 is 0.004%. No order here reaches such a price, so the trades' prices are set by hand and put back.
      const rows = await test.ctx.db.query(`SELECT id, price_cents FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC, seq DESC`, [racing.id]);
      expect(rows).toHaveLength(3);
      const price = (cents: number, id: string) => test.ctx.db.query(`UPDATE market_trades SET price_cents = $1 WHERE id = $2`, [cents, id]);
      try {
        for (const [index, row] of rows.entries()) await price(index === 0 ? dollars(250.01) : dollars(250), String(row.id));
        const list = await call("list_markets", {});
        expect(list.structuredContent!.markets[0].changeOver24Hours).toEqual({ direction: "up", amount: "$0.01", percent: "under 0.01%" });
        expect(list.content[0]!.text).toContain("Last price $250.01, up $0.01 (under 0.01%) over 24 hours;");
      } finally {
        for (const row of rows) await price(Number(row.price_cents), String(row.id));
      }
      expect((await call("list_markets", {})).structuredContent!.markets[0].lastPrice).toBe("$70.00");
    });

    it("gives one horse's market as anyone sees it, without any member's part", async () => {
      const result = await call("get_market", { slug: racing.slug });
      expect(result.isError).toBeFalsy();
      const market = result.structuredContent!;
      expect(market).toMatchObject({
        horse: "Ticker Tape",
        slug: racing.slug,
        state: "open",
        whyNotTrading: null,
        pause: null,
        whoMayBuy: "any verified member",
        buyOrders: [{ price: "$65.00", shares: 1, orders: 1 }],
        sellOrders: [{ price: "$70.00", shares: 5, orders: 1 }],
        bookValuePerShare: expect.stringMatching(/^\$[\d,]+\.\d\d$/),
      });
      expect(market.page).toMatch(new RegExp(`/horses/${racing.slug}$`));
      expect(market.practice).toMatch(/no money and no real shares/);
      expect(market.rule).toMatch(/Regulation A/);
      expect(market.latestTrades).toHaveLength(3);
      expect(market.latestTrades[0]).toMatchObject({ price: "$70.00", shares: 1, boughtBy: "a member", soldBy: "a member", reopeningAuction: false });
      expect(market.insidersCannotTrade).toBeNull();
      expect(market.you).toBeUndefined();
      const text = result.content[0]!.text;
      expect(text).toMatch(/^Ticker Tape's shares \(practice market\): open\.\nBook value of a share: \$[\d,.]+ \(an estimate\)\.\nLast trade: 1 share at \$70\.00, /);
      expect(text).toMatch(/\nBuyers offer: \$65\.00 for 1 share\.\nSellers ask: \$70\.00 for 5 shares\.\n/);
      expect(text.endsWith(market.rule)).toBe(true);
      expect(text).not.toMatch(/You own|You may|You cannot|Waiting:/);
      expect(JSON.stringify(result)).not.toMatch(/Ann Asker|Ben Asker|@example\.test/);

      // The member's server keeps its own get_market, with the member's part.
      const members = await call("get_market", { slug: racing.slug }, annKey);
      const { you, ...shared } = members.structuredContent!;
      expect(you).toMatchObject({ sharesOwned: 34, sharesInYourSellOrders: 5 });
      expect(members.content[0]!.text).toMatch(/\nYou own 34 shares, 5 of them offered in sell orders\./);
      const { page: _page, ...publicView } = market;
      const { page: _memberPage, ...memberView } = shared;
      expect(memberView).toEqual(publicView);
    });

    it("says a market is paused and why, and why a horse's shares do not trade", async () => {
      const pause = await stable.agent.post(`/api/manage/offerings/${racing.id}/market/pause`).send({ note: "The vet looks at a knee on Friday." }).expect(201);
      const paused = await call("get_market", { slug: racing.slug });
      expect(paused.structuredContent).toMatchObject({ state: "paused", pause: { kind: "News coming", note: "The vet looks at a knee on Friday." } });
      expect(paused.content[0]!.text).toMatch(/^Ticker Tape's shares \(practice market\): paused\. The vet looks at a knee on Friday\./);
      const list = await call("list_markets", {});
      expect(list.structuredContent!.markets[0].state).toBe("paused");
      expect(list.content[0]!.text).toMatch(/Open Book Stable: paused\./);
      await stable.agent.post(`/api/market/pauses/${pause.body.id}/lift`).send({}).expect(200);

      // Open Paddock is on the public list, and its offering is still open.
      const waiting = await call("get_market", { slug: open.slug });
      expect(waiting.isError).toBeFalsy();
      expect(waiting.structuredContent).toMatchObject({ state: "not trading here", whyNotTrading: "Shares can be bought and sold once the offering closes." });
      expect(waiting.content[0]!.text).toBe("Open Paddock's shares do not trade here. Shares can be bought and sold once the offering closes.");
    });

    it("answers as if the markets of listings by invitation and unapproved listings do not exist", async () => {
      for (const slug of [quiet.slug, pending.slug, "no-such-horse", "Not A Slug!"]) {
        const market = await call("get_market", { slug });
        expect(market.isError).toBe(true);
        expect(market.content[0]!.text).toMatch(/no horse with that name on SodaPop's public list/);
      }
    });

    it("does not count an assistant's look as someone watching the market", async () => {
      const before = lastMarketView();
      await call("list_markets", {});
      await call("get_market", { slug: racing.slug });
      expect(lastMarketView()).toBe(before);
    });
  });
});
