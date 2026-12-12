/**
 * Programs acting for a member: keys made on the account page, apps connected
 * through OAuth, and the member's MCP server, which reads the member's shares
 * and, where the member allowed it, places and cancels practice orders.
 */
import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureAdmin } from "../src/auth.ts";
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
  type Agent,
  type TestApp,
} from "./helpers.ts";

const ORIGIN = "https://sodapop.test";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";

let test: TestApp;
let admin: Agent;
let horse: { id: string; slug: string };
let ann: { agent: Agent; id: string };
let ben: { agent: Agent; id: string };

interface ToolResult {
  content: { type: string; text: string }[];
  structuredContent?: Record<string, any>;
  isError?: boolean;
}

let nextId = 1;
function rpc(token: string | null, method: string, params: Record<string, unknown> = {}) {
  const call = request(test.app).post("/mcp/member").set("Accept", "application/json, text/event-stream").set("Content-Type", "application/json");
  if (token) call.set("Authorization", `Bearer ${token}`);
  return call.send({ jsonrpc: "2.0", id: nextId++, method, params });
}

async function tool(token: string, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  const response = await rpc(token, "tools/call", { name, arguments: args });
  expect(response.status).toBe(200);
  return response.body.result;
}

const text = (result: ToolResult) => result.content.map((part) => part.text).join("\n");

async function toolNames(token: string): Promise<string[]> {
  const response = await rpc(token, "tools/list");
  expect(response.status).toBe(200);
  return (response.body.result.tools as { name: string }[]).map((entry) => entry.name).sort();
}

async function makeKey(agent: Agent, name: string, trade: boolean): Promise<string> {
  const made = await agent.post("/api/account/api-keys").send({ name, trade }).expect(201);
  return made.body.secret;
}

beforeAll(async () => {
  // A fixed public address, so the resource programs ask for is the same on every request.
  test = await createTestApp({ publicUrl: ORIGIN });
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
  const stable = await createVerifiedStable(test, admin, "relay@example.test", "Relay Stable");
  horse = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Relay Runner"), { securitiesPath: "reg_a" });
  ann = await createVerifiedMember(test, admin, "ann.relay@example.test", "Ann Relay");
  ben = await createVerifiedMember(test, admin, "ben.relay@example.test", "Ben Relay");
  const reserved = await ann.agent.post(`/api/offerings/${horse.id}/reservations`).send({ units: 40, acknowledgements }).expect(201);
  await stable.agent.post(`/api/manage/subscriptions/${reserved.body.id}/fund`).send({ paymentMethod: "ach", paymentReference: null }).expect(200);
  await stable.agent.post(`/api/manage/offerings/${horse.id}/close`).send({}).expect(200);
});

afterAll(async () => {
  await test.close();
});

describe("keys for programs", () => {
  it("shows a new key once, and afterwards only its first characters", async () => {
    const made = await ann.agent.post("/api/account/api-keys").send({ name: "Claude Code", trade: true }).expect(201);
    const secret: string = made.body.secret;
    expect(secret).toMatch(/^sp_key_[A-Za-z0-9_-]{43}$/);
    expect(made.body.key).toMatchObject({ name: "Claude Code", prefix: secret.slice(0, 11), scopes: ["read", "trade"], lastUsedAt: null });

    const listed = await ann.agent.get("/api/account/programs").expect(200);
    expect(listed.body.memberMcpUrl).toBe(`${ORIGIN}/mcp/member`);
    expect(listed.body.keys).toHaveLength(1);
    expect(JSON.stringify(listed.body)).not.toContain(secret.slice(11));
    const stored = await test.ctx.db.query(`SELECT secret_hash FROM api_keys WHERE user_id = $1`, [ann.id]);
    expect(stored[0]!.secret_hash).not.toContain(secret.slice(11));

    await request(test.app).get("/api/account/programs").expect(401);
    await request(test.app).post("/api/account/api-keys").send({ name: "Nobody", trade: false }).expect(401);
    await ann.agent.post("/api/account/api-keys").send({ name: "x", trade: true }).expect(400);
  });

  it("tells an MCP client with no key, or a bad one, where to sign in", async () => {
    const missing = await rpc(null, "tools/list");
    expect(missing.status).toBe(401);
    expect(missing.headers["www-authenticate"]).toBe(
      `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp/member", scope="read trade"`,
    );
    const wrong = await rpc("sp_key_" + "A".repeat(43), "tools/list");
    expect(wrong.status).toBe(401);
    expect(wrong.headers["www-authenticate"]).toMatch(/^Bearer error="invalid_token"/);
    await rpc("not a key at all", "tools/list").expect(401);

    const resource = await request(test.app).get("/.well-known/oauth-protected-resource/mcp/member").expect(200);
    expect(resource.body).toMatchObject({ resource: `${ORIGIN}/mcp/member`, authorization_servers: [ORIGIN], scopes_supported: ["read", "trade"] });
    const server = await request(test.app).get("/.well-known/oauth-authorization-server").expect(200);
    expect(server.body).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/oauth/token`,
      registration_endpoint: `${ORIGIN}/oauth/register`,
      code_challenge_methods_supported: ["S256"],
    });
    await request(test.app).get("/mcp/member").expect(405);
  });

  it("offers trading tools only to a key that may trade", async () => {
    const trader = await makeKey(ann.agent, "Trading key", true);
    const reader = await makeKey(ann.agent, "Reading key", false);
    const everything = ["get_horse", "get_market", "get_news", "list_horses", "list_markets", "my_orders", "my_shares", "race_day_payout", "value_history"];
    expect(await toolNames(trader)).toEqual([...everything, "cancel_order", "place_order"].sort());
    expect(await toolNames(reader)).toEqual(everything);

    const init = await rpc(reader, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.body.result.instructions).toMatch(/cannot place or cancel orders/);
    expect(init.body.result.instructions).toMatch(/practice market/);
    const used = await test.ctx.db.query(`SELECT last_used_at FROM api_keys WHERE user_id = $1 AND name = 'Reading key'`, [ann.id]);
    expect(used[0]!.last_used_at).not.toBeNull();
  });

  it("reads the member's own shares, and nobody else's", async () => {
    const annKey = await makeKey(ann.agent, "Shares", false);
    const shares = await tool(annKey, "my_shares");
    expect(shares.isError).toBeFalsy();
    expect(shares.structuredContent!.holdings).toHaveLength(1);
    expect(shares.structuredContent!.holdings[0]).toMatchObject({ horse: "Relay Runner", shares: 40, sharesInHorse: 1_000 });
    expect(text(shares)).toMatch(/Relay Runner \(relay-runner\): 40 shares of 1000/);

    const benKey = await makeKey(ben.agent, "Ben's", false);
    const none = await tool(benKey, "my_shares");
    expect(none.structuredContent!.holdings).toEqual([]);
    expect(text(none)).toMatch(/You hold no shares/);
  });

  it("does not trade while the site holds real data", async () => {
    const key = await makeKey(ann.agent, "Too soon", true);
    const refused = await tool(key, "place_order", { slug: horse.slug, side: "sell", shares: 1, limit_price: 70 });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toMatch(/registered trading system/);
    const market = await tool(key, "get_market", { slug: horse.slug });
    expect(market.structuredContent).toMatchObject({ state: "not trading here" });
  });

  it("lets a member keep ten keys at most", async () => {
    const cal = await signUp(test.app, "cal.relay@example.test", "Cal Relay");
    for (let n = 1; n <= 10; n++) await makeKey(cal.agent, `Key ${n}`, false);
    const refused = await cal.agent.post("/api/account/api-keys").send({ name: "Key 11", trade: false }).expect(409);
    expect(refused.body.error.message).toMatch(/You have 10 keys already/);
  });
});

describe("trading through an assistant, on sample data", () => {
  let annKey: string;
  let benKey: string;

  beforeAll(async () => {
    await setState(test.ctx.db, "demo_data", true);
    annKey = await makeKey(ann.agent, "Ann trades", true);
    benKey = await makeKey(ben.agent, "Ben trades", true);
  });

  it("places, matches and cancels orders for the member, marked as an assistant's", async () => {
    const sell = await tool(annKey, "place_order", { slug: horse.slug, side: "sell", shares: 10, limit_price: 70 });
    expect(sell.isError).toBeFalsy();
    expect(text(sell)).toMatch(/Nothing matched yet. The order waits in the book./);
    expect(sell.structuredContent!.order).toMatchObject({ side: "sell", shares: 10, status: "Waiting", placedThrough: "AI assistant" });

    // A buyer is asked whether they work with the horse, as at a reservation; the assistant must not guess.
    const unasked = await tool(benKey, "place_order", { slug: horse.slug, side: "buy", shares: 4, limit_price: 72 });
    expect(unasked.isError).toBe(true);
    expect(text(unasked)).toMatch(/ask the member whether they work with Relay Runner/);

    const buy = await tool(benKey, "place_order", { slug: horse.slug, side: "buy", shares: 4, limit_price: 72, works_with_horse: "no" });
    expect(buy.isError).toBeFalsy();
    expect(text(buy)).toMatch(/^Bought 4 shares in Relay Runner at \$70\.00 on average\./);
    const sources = await test.ctx.db.query(`SELECT DISTINCT source FROM market_orders WHERE offering_id = $1`, [horse.id]);
    expect(sources.map((row) => row.source)).toEqual(["mcp"]);

    const market = await tool(benKey, "get_market", { slug: horse.slug });
    expect(market.structuredContent).toMatchObject({ state: "open", you: { sharesOwned: 4 } });
    expect(market.structuredContent!.latestTrades[0]).toMatchObject({ price: "$70.00", shares: 4, boughtBy: "a member", soldBy: "a member" });
    expect(market.structuredContent!.sellOrders).toEqual([{ price: "$70.00", shares: 6, orders: 1 }]);
    expect(text(market)).toMatch(/Sellers ask: \$70\.00 for 6 shares/);

    const waiting = await tool(annKey, "my_orders");
    const order = waiting.structuredContent!.orders[0];
    expect(order).toMatchObject({ side: "sell", shares: 10, sharesTraded: 4, averagePrice: "$70.00" });

    // Only the member who placed an order can cancel it.
    const theirs = await tool(benKey, "cancel_order", { order_id: order.id });
    expect(theirs.isError).toBe(true);
    expect(text(theirs)).toMatch(/could not be found/);
    const cancelled = await tool(annKey, "cancel_order", { order_id: order.id });
    expect(cancelled.isError).toBeFalsy();
    expect(text(cancelled)).toBe(
      "Cancelled the order to sell 10 shares in Relay Runner at $70.00 or more. 4 shares had already traded at $70.00 on average; those trades stand.",
    );
    expect(cancelled.structuredContent!.order).toMatchObject({ status: "Cancelled", sharesTraded: 4 });
    const again = await tool(annKey, "cancel_order", { order_id: order.id });
    expect(text(again)).toMatch(/no longer waiting/);

    const cents = await tool(benKey, "place_order", { slug: horse.slug, side: "buy", shares: 1, limit_price: 70.005, works_with_horse: "no" });
    expect(text(cents)).toMatch(/whole cents/);
    // A hair under a cent is not that cent: this was taken for $1,000,000.00.
    const hair = await tool(benKey, "place_order", { slug: horse.slug, side: "buy", shares: 1, limit_price: 999_999.999999999, works_with_horse: "no" });
    expect(text(hair)).toMatch(/whole cents/);
    // A price in whole cents passes that check however its decimals sit in binary: this one is stopped later, for not
    // saying whether the buyer works with the horse.
    const awkward = await tool(benKey, "place_order", { slug: horse.slug, side: "buy", shares: 1, limit_price: 64.35 });
    expect(text(awkward)).not.toMatch(/whole cents/);
    expect(awkward.isError).toBeTruthy();
    const unknown = await tool(benKey, "get_market", { slug: "no-such-horse" });
    expect(text(unknown)).toMatch(/no horse by that name that you can see/);
  });

  it("places market orders, and says what part of one could not trade", async () => {
    const empty = await tool(benKey, "place_order", { slug: horse.slug, side: "buy", shares: 1, order_type: "market", works_with_horse: "no" });
    expect(empty.isError).toBe(true);
    expect(text(empty)).toMatch(/Nobody is selling right now/);
    const priced = await tool(benKey, "place_order", { slug: horse.slug, side: "buy", shares: 1, order_type: "market", limit_price: 70, works_with_horse: "no" });
    expect(text(priced)).toMatch(/has no limit_price/);
    const unpriced = await tool(benKey, "place_order", { slug: horse.slug, side: "buy", shares: 1, works_with_horse: "no" });
    expect(text(unpriced)).toMatch(/A limit order needs limit_price/);

    await tool(annKey, "place_order", { slug: horse.slug, side: "sell", shares: 3, limit_price: 70 });
    await tool(annKey, "place_order", { slug: horse.slug, side: "sell", shares: 3, limit_price: 90 });
    const bought = await tool(benKey, "place_order", { slug: horse.slug, side: "buy", shares: 5, order_type: "market", works_with_horse: "no" });
    expect(bought.isError).toBeFalsy();
    expect(text(bought).split("\n")[0]).toBe(
      "Bought 3 shares in Relay Runner at $70.00 on average. No seller offered the other 2 within 5% of the best price, so they were not bought.",
    );
    expect(text(bought)).toMatch(/Buy 5 shares in Relay Runner at the best prices on offer \(no more than \$73\.50\): 3 traded at \$70\.00 on average, the rest cancelled\./);
    expect(bought.structuredContent!.order).toMatchObject({ type: "market", shares: 5, sharesTraded: 3, status: "Cancelled" });

    // Selling them back at market meets Ann's bid.
    await tool(annKey, "place_order", { slug: horse.slug, side: "buy", shares: 3, limit_price: 69, works_with_horse: "no" });
    const sold = await tool(benKey, "place_order", { slug: horse.slug, side: "sell", shares: 3, order_type: "market" });
    expect(text(sold)).toMatch(
      /^Sold 3 shares in Relay Runner at \$69\.00 on average\.\nSell 3 shares in Relay Runner at the best prices on offer \(no less than \$65\.55\): all traded at \$69\.00 on average\./,
    );
  });

  it("gives the value of a share, to members and on the public server", async () => {
    const history = await tool(benKey, "value_history", { slug: horse.slug });
    expect(history.isError).toBeFalsy();
    expect(history.structuredContent).toMatchObject({ horse: "Relay Runner", aShareCost: expect.stringMatching(/^\$/), sharesInHorse: 1_000 });
    expect(history.structuredContent!.values.length).toBeGreaterThan(0);
    expect(history.structuredContent!.practiceTradesByDay).toHaveLength(1);

    const publicAnswer = await request(test.app)
      .post("/mcp")
      .set("Accept", "application/json, text/event-stream")
      .send({ jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name: "get_horse", arguments: { slug: horse.slug } } })
      .expect(200);
    const result: ToolResult = publicAnswer.body.result;
    expect(result.structuredContent!.valueOfAShare).toMatchObject({ estimate: expect.stringMatching(/^\$/) });
    expect(text(result)).toMatch(/Estimated value of a share on the books/);
  });

  it("stops a revoked key at once", async () => {
    const listed = await ann.agent.get("/api/account/programs").expect(200);
    const entry = listed.body.keys.find((key: { name: string }) => key.name === "Ann trades");
    await ann.agent.post(`/api/account/api-keys/${entry.id}/revoke`).send({}).expect(200);
    await rpc(annKey, "tools/list").expect(401);
    await ann.agent.post(`/api/account/api-keys/${entry.id}/revoke`).send({}).expect(404);
    // Nobody else can revoke a member's key.
    const benList = await ben.agent.get("/api/account/programs").expect(200);
    await ann.agent.post(`/api/account/api-keys/${benList.body.keys[0].id}/revoke`).send({}).expect(404);
  });
});

// --- OAuth ---------------------------------------------------------------------------

interface Client {
  client_id: string;
  client_secret?: string;
  redirect_uris: string[];
}

function pkce() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  return { verifier, challenge: crypto.createHash("sha256").update(verifier).digest("base64url") };
}

async function register(body: Record<string, unknown>) {
  return request(test.app).post("/oauth/register").send(body);
}

async function registerClaude(): Promise<Client> {
  const made = await register({
    client_name: "Claude",
    redirect_uris: [CALLBACK],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "client_secret_post",
  });
  expect(made.status).toBe(201);
  return made.body;
}

function authorizeUrl(client: Client, challenge: string, extra: Record<string, string> = {}) {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: client.redirect_uris[0]!,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "state-from-the-program",
    scope: "read trade",
    resource: `${ORIGIN}/mcp/member`,
    ...extra,
  });
  return `/oauth/authorize?${params}`;
}

/** The member's browser goes to /oauth/authorize, lands on the approval page and answers. */
async function connect(member: Agent, client: Client, approval: { trade: boolean } | null, extra: Record<string, string> = {}) {
  const { verifier, challenge } = pkce();
  const started = await member.get(authorizeUrl(client, challenge, extra)).redirects(0);
  expect(started.status).toBe(302);
  const consent = new URL(started.headers.location!, ORIGIN);
  expect(consent.pathname).toBe("/oauth/consent");
  const requestId = consent.searchParams.get("request")!;
  const answered = await member.post(`/api/oauth/requests/${requestId}/${approval ? "approve" : "deny"}`).send(approval ?? {});
  expect(answered.status).toBe(200);
  return { back: new URL(answered.body.redirectTo), verifier, requestId };
}

function token(form: Record<string, string>, basic?: string) {
  const call = request(test.app).post("/oauth/token").type("form");
  if (basic) call.set("Authorization", `Basic ${basic}`);
  return call.send(form);
}

function codeForm(client: Client, code: string, verifier: string): Record<string, string> {
  return {
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    redirect_uri: client.redirect_uris[0]!,
    client_id: client.client_id,
    client_secret: client.client_secret ?? "",
    resource: `${ORIGIN}/mcp/member`,
  };
}

describe("connecting an app through OAuth", () => {
  it("registers, asks the member, and gives tokens that act for that member", async () => {
    const claude = await registerClaude();
    expect(claude.client_secret).toBeTruthy();

    // The approval page shows the program as it named itself, and where it sends the member back to.
    const { challenge, verifier } = pkce();
    const started = await ben.agent.get(authorizeUrl(claude, challenge)).redirects(0).expect(302);
    const requestId = new URL(started.headers.location!, ORIGIN).searchParams.get("request")!;
    const shown = await ben.agent.get(`/api/oauth/requests/${requestId}`).expect(200);
    expect(shown.body).toMatchObject({ program: { name: "Claude", website: null }, returnsTo: "claude.ai", scopes: ["read", "trade"] });
    // Only the browser the program sent can answer: a link passed to someone else does nothing.
    const elsewhere = await ann.agent.get(`/api/oauth/requests/${requestId}`).expect(403);
    expect(elsewhere.body.error.message).toMatch(/only works in the browser the program sent here/);
    await ann.agent.post(`/api/oauth/requests/${requestId}/approve`).send({ trade: true }).expect(403);
    await request(test.app).get(`/api/oauth/requests/${requestId}`).expect(401);

    const approved = await ben.agent.post(`/api/oauth/requests/${requestId}/approve`).send({ trade: true }).expect(200);
    const back = new URL(approved.body.redirectTo);
    expect(`${back.origin}${back.pathname}`).toBe(CALLBACK);
    expect(back.searchParams.get("state")).toBe("state-from-the-program");
    expect(back.searchParams.get("iss")).toBe(ORIGIN);
    const code = back.searchParams.get("code")!;
    expect(code).toMatch(/^sp_ac_/);
    // An answered request cannot be answered again.
    await ben.agent.post(`/api/oauth/requests/${requestId}/approve`).send({ trade: true }).expect(404);

    // The code needs the verifier that matches the challenge.
    const guessed = await token(codeForm(claude, code, pkce().verifier)).expect(400);
    expect(guessed.body.error).toBe("invalid_grant");
    const tokens = await token(codeForm(claude, code, verifier)).expect(200);
    expect(tokens.body).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "read trade" });
    expect(tokens.body.access_token).toMatch(/^sp_at_/);
    expect(tokens.body.refresh_token).toMatch(/^sp_rt_/);
    expect(tokens.headers["cache-control"]).toBe("no-store");

    const access: string = tokens.body.access_token;
    expect(await toolNames(access)).toContain("place_order");
    const shares = await tool(access, "my_shares");
    expect(shares.structuredContent!.holdings[0]).toMatchObject({ horse: "Relay Runner", shares: 4 });

    const listed = await ben.agent.get("/api/account/programs").expect(200);
    expect(listed.body.apps).toHaveLength(1);
    expect(listed.body.apps[0]).toMatchObject({ name: "Claude", sites: ["claude.ai"], scopes: ["read", "trade"] });
    expect(listed.body.apps[0].lastUsedAt).not.toBeNull();

    // A refresh token works once, and gives a new pair.
    const refreshed = await token({
      grant_type: "refresh_token",
      refresh_token: tokens.body.refresh_token,
      client_id: claude.client_id,
      client_secret: claude.client_secret!,
    }).expect(200);
    const fresh: string = refreshed.body.access_token;
    await rpc(fresh, "tools/list").expect(200);

    // The member disconnects it: every token stops at once.
    await ben.agent.post(`/api/account/apps/${listed.body.apps[0].id}/disconnect`).send({}).expect(200);
    await rpc(fresh, "tools/list").expect(401);
    await rpc(access, "tools/list").expect(401);
    const after = await token({
      grant_type: "refresh_token",
      refresh_token: refreshed.body.refresh_token,
      client_id: claude.client_id,
      client_secret: claude.client_secret!,
    }).expect(400);
    expect(after.body.error).toBe("invalid_grant");
    expect((await ben.agent.get("/api/account/programs").expect(200)).body.apps).toEqual([]);
  });

  it("ends everything a code or a refresh token gave when either is used twice", async () => {
    const claude = await registerClaude();
    const { back, verifier } = await connect(ben.agent, claude, { trade: true });
    const code = back.searchParams.get("code")!;
    const first = await token(codeForm(claude, code, verifier)).expect(200);
    await rpc(first.body.access_token, "tools/list").expect(200);
    const second = await token(codeForm(claude, code, verifier)).expect(400);
    expect(second.body.error).toBe("invalid_grant");
    await rpc(first.body.access_token, "tools/list").expect(401);

    const again = await connect(ben.agent, claude, { trade: true });
    const pair = await token(codeForm(claude, again.back.searchParams.get("code")!, again.verifier)).expect(200);
    const form = { grant_type: "refresh_token", refresh_token: pair.body.refresh_token, client_id: claude.client_id, client_secret: claude.client_secret! };
    const next = await token(form).expect(200);
    await token(form).expect(400);
    await rpc(next.body.access_token, "tools/list").expect(401);
    // Connecting the same program again reuses its entry on the account page.
    const apps = (await ben.agent.get("/api/account/programs").expect(200)).body.apps;
    expect(apps.filter((app: { name: string }) => app.name === "Claude")).toHaveLength(1);
  });

  it("lets the member refuse, or allow reading only", async () => {
    const claude = await registerClaude();
    const refused = await connect(ann.agent, claude, null);
    expect(refused.back.searchParams.get("error")).toBe("access_denied");
    expect(refused.back.searchParams.get("state")).toBe("state-from-the-program");
    expect(refused.back.searchParams.get("code")).toBeNull();

    const reading = await connect(ann.agent, claude, { trade: false });
    const tokens = await token(codeForm(claude, reading.back.searchParams.get("code")!, reading.verifier)).expect(200);
    expect(tokens.body.scope).toBe("read");
    expect(await toolNames(tokens.body.access_token)).not.toContain("place_order");

    // A program that asks only to read is never given trading, whatever the member ticks.
    const modest = await connect(ann.agent, claude, { trade: true }, { scope: "read" });
    const modestTokens = await token(codeForm(claude, modest.back.searchParams.get("code")!, modest.verifier)).expect(200);
    expect(modestTokens.body.scope).toBe("read");
  });

  it("serves programs on this computer and apps with their own schemes, with HTTP Basic or no secret", async () => {
    const cli = await register({ client_name: "Claude Code", redirect_uris: ["http://localhost:33418/callback"], token_endpoint_auth_method: "none" });
    expect(cli.status).toBe(201);
    expect(cli.body.client_secret).toBeUndefined();
    // A program on this computer may come back on any port.
    const local = await connect(ann.agent, cli.body, { trade: true }, { redirect_uri: "http://localhost:51515/callback" });
    expect(local.back.host).toBe("localhost:51515");
    const form = codeForm(cli.body, local.back.searchParams.get("code")!, local.verifier);
    const tokens = await token({ ...form, redirect_uri: "http://localhost:51515/callback", client_secret: "" }).expect(200);
    expect(tokens.body.access_token).toMatch(/^sp_at_/);

    const app = await register({ client_name: "Desk App", redirect_uris: ["com.example.desk:/oauth"], token_endpoint_auth_method: "client_secret_basic" });
    expect(app.status).toBe(201);
    const desk = await connect(ann.agent, app.body, { trade: false });
    expect(desk.back.protocol).toBe("com.example.desk:");
    const { client_id, client_secret, ...rest } = codeForm(app.body, desk.back.searchParams.get("code")!, desk.verifier);
    expect(client_id && client_secret).toBeTruthy();
    const basic = Buffer.from(`${encodeURIComponent(app.body.client_id)}:${encodeURIComponent(app.body.client_secret)}`).toString("base64");
    await token(rest, basic).expect(200);
    await token(rest, Buffer.from(`${app.body.client_id}:wrong`).toString("base64")).expect(400);
  });

  it("refuses addresses it would not send members to, and tokens for anywhere else", async () => {
    for (const uri of ["http://evil.example/callback", "javascript:alert(1)", "https://ok.example/callback#part", "file:///etc/passwd"]) {
      const refused = await register({ client_name: "Bad", redirect_uris: [uri] });
      expect(refused.status, uri).toBe(400);
      expect(refused.body.error).toBe("invalid_client_metadata");
    }
    const claude = await registerClaude();
    const { challenge } = pkce();
    const elsewhere = await ann.agent.get(authorizeUrl(claude, challenge, { resource: "https://other.example/mcp" })).redirects(0).expect(302);
    const back = new URL(elsewhere.headers.location!);
    expect(back.searchParams.get("error")).toBe("invalid_target");
    // A redirect address the program did not register gets no redirect at all.
    await ann.agent.get(authorizeUrl(claude, challenge, { redirect_uri: "https://evil.example/callback" })).redirects(0).expect(400);
    await ann.agent.get(authorizeUrl({ ...claude, client_id: "nobody" }, challenge)).redirects(0).expect(400);
  });
});

describe("an account that startup makes the administrator's", () => {
  it("loses the keys made on it and the apps connected to it, with its sessions", async () => {
    // Someone signs up with the address, makes a key and connects an app, before the operator sets the address
    // as the administrator's. Email addresses are not verified, so this could be anyone.
    const early = await signUp(test.app, "ops.relay@example.test", "Early Bird");
    const key = await makeKey(early.agent, "Left behind", true);
    const claude = await registerClaude();
    const first = await connect(early.agent, claude, { trade: true });
    const tokens = (await token(codeForm(claude, first.back.searchParams.get("code")!, first.verifier)).expect(200)).body;
    // And an approval whose code the program has not exchanged yet.
    const waiting = await connect(early.agent, claude, { trade: false });
    await rpc(key, "tools/list").expect(200);
    await rpc(tokens.access_token, "tools/list").expect(200);

    await ensureAdmin({ ...test.ctx, config: { ...test.ctx.config, adminEmail: "ops.relay@example.test", adminPassword: "the-operators-own-password" } });

    // Neither the key nor the app acts for the administrator the account has become.
    await rpc(key, "tools/list").expect(401);
    await rpc(tokens.access_token, "tools/list").expect(401);
    const refreshed = await token({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: claude.client_id,
      client_secret: claude.client_secret!,
    }).expect(400);
    expect(refreshed.body.error).toBe("invalid_grant");
    const late = await token(codeForm(claude, waiting.back.searchParams.get("code")!, waiting.verifier)).expect(400);
    expect(late.body.error).toBe("invalid_grant");
    await request(test.app).get("/trade/v1/account").set("Authorization", `Bearer ${key}`).expect(401);
    await early.agent.get("/api/account/programs").expect(401);

    // The operator, signed in with the configured password, finds an administrator's account with nothing connected.
    const operator = await signIn(test.app, "ops.relay@example.test", "the-operators-own-password");
    expect((await operator.get("/api/session").expect(200)).body.user.role).toBe("admin");
    const listed = await operator.get("/api/account/programs").expect(200);
    expect(listed.body.keys).toEqual([]);
    expect(listed.body.apps).toEqual([]);
  });
});
