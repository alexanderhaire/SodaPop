/**
 * The read-only MCP server: what it answers, and what it never reaches.
 */
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN, createTestApp, createVerifiedStable, goLive, sampleListing, signIn, type Agent, type TestApp } from "./helpers.ts";

let test: TestApp;
let admin: Agent;
let stable: Awaited<ReturnType<typeof createVerifiedStable>>;
let open: { id: string; slug: string };
let quiet: { id: string; slug: string };
let pending: { id: string; slug: string };

let nextId = 1;
async function rpc(method: string, params: Record<string, unknown> = {}) {
  const response = await request(test.app)
    .post("/mcp")
    .set("Accept", "application/json, text/event-stream")
    .set("Content-Type", "application/json")
    .send({ jsonrpc: "2.0", id: nextId++, method, params });
  return response;
}

async function call(name: string, args: Record<string, unknown>) {
  const response = await rpc("tools/call", { name, arguments: args });
  expect(response.status).toBe(200);
  return response.body.result as {
    content: { type: string; text: string }[];
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
}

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
  it("introduces itself and offers four read-only tools", async () => {
    const init = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" },
    });
    expect(init.status).toBe(200);
    expect(init.body.result.serverInfo.name).toBe("sodapop");
    expect(init.body.result.capabilities.tools).toBeDefined();
    expect(init.body.result.instructions).toMatch(/cannot reserve, buy or sell/);

    const list = await rpc("tools/list");
    const tools = list.body.result.tools as { name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }[];
    expect(tools.map((tool) => tool.name).sort()).toEqual(["get_horse", "get_news", "list_horses", "race_day_payout"]);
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
});
