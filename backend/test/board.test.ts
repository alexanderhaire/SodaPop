/**
 * The board: news from every horse on the public list goes to everyone at
 * the same moment, and the shares held by the people closest to each horse
 * are shown on its page, by what they do and never by name.
 */

import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findUserById } from "../src/auth.ts";
import { closeOffering } from "../src/services/closing.ts";
import {
  ADMIN,
  acknowledgements,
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
let invited: { id: string; slug: string };
let pending: { id: string; slug: string };

interface Item {
  id: string;
  postedAt: string;
  kind: string;
  title: string;
  horse: { slug: string };
}

function post(offeringId: string, kind: string, title: string, visibility: "public" | "owners" = "public") {
  return stable.agent
    .post(`/api/manage/offerings/${offeringId}/updates`)
    .send({ kind, title, body: `${title}. Posted for the board test.`, visibility });
}

const titles = (items: Item[]) => items.map((item) => item.title);

beforeAll(async () => {
  test = await createTestApp();
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
  stable = await createVerifiedStable(test, admin, "board@example.test", "Notice Board Stable");
  open = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Front Page"));
  invited = await goLive(stable.agent, admin, { ...sampleListing(stable.stableId, {}, "Back Room"), audience: "invited" });
  const draft = await stable.agent.post("/api/manage/listings").send(sampleListing(stable.stableId, {}, "Not Approved")).expect(201);
  await stable.agent.post(`/api/manage/listings/${draft.body.id}/submit`).expect(200);
  pending = draft.body;

  await post(open.id, "training", "Breezed half a mile").expect(201);
  await post(open.id, "health", "Clean scope after the work").expect(201);
  await post(open.id, "race_entry", "Entered for Saturday").expect(201);
  await post(open.id, "owners_note", "Barn visit for owners", "owners").expect(201);
  await post(invited.id, "training", "Private horse works").expect(201);
});

afterAll(async () => {
  await test.close();
});

describe("posting", () => {
  it("sends news about the horse to everyone, and keeps only notes for owners to owners", async () => {
    const refused = await post(open.id, "health", "A vet report for owners", "owners").expect(400);
    expect(refused.body.error.fields.visibility).toMatch(/goes to everyone at the same moment/);
    await post(open.id, "race_result", "Results for owners only", "owners").expect(400);
    const mixedUp = await post(open.id, "owners_note", "A note for owners, posted to everyone").expect(400);
    expect(mixedUp.body.error.fields.kind).toMatch(/stays with the owners/);
    // The stable sees its note for owners on the horse's page; the public never does.
    const ownersPage = await stable.agent.get(`/api/offerings/${open.slug}`).expect(200);
    expect(titles(ownersPage.body.updates)).toContain("Barn visit for owners");
  });
});

describe("the board", () => {
  it("lists news from horses on the public list, newest first, with nothing kept to owners", async () => {
    const board = await request(test.app).get("/api/board").expect(200);
    expect(titles(board.body.items)).toEqual(["Entered for Saturday", "Clean scope after the work", "Breezed half a mile"]);
    expect(board.body.next).toBeNull();
    const first = board.body.items[0];
    expect(first.horse.slug).toBe(open.slug);
    expect(first.stable.name).toBe("Notice Board Stable");
    // Posting times are given to the microsecond, so following the board never skips or repeats an item.
    expect(first.postedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
    const text = JSON.stringify(board.body);
    expect(text).not.toContain("Barn visit for owners");
    expect(text).not.toContain("Private horse works");
    expect(text).not.toContain(pending.slug);
    expect(text).not.toMatch(/board@example\.test/);
  });

  it("narrows to one kind or one horse, and refuses what it cannot read", async () => {
    const health = await request(test.app).get("/api/board?kind=health").expect(200);
    expect(titles(health.body.items)).toEqual(["Clean scope after the work"]);
    const horse = await request(test.app).get(`/api/board?horse=${open.slug}`).expect(200);
    expect(horse.body.items).toHaveLength(3);
    const none = await request(test.app).get(`/api/board?horse=${invited.slug}`).expect(200);
    expect(none.body.items).toHaveLength(0);

    await request(test.app).get("/api/board?kind=owners_note").expect(400);
    await request(test.app).get("/api/board?kind=gossip").expect(400);
    await request(test.app).get("/api/board?limit=0").expect(400);
    await request(test.app).get("/api/board?since=yesterday").expect(400);
    // Dates that do not exist are refused, not passed to the database.
    await request(test.app).get("/api/board?since=2026-02-30T10:00Z").expect(400);
    await request(test.app).get("/api/board?since=2026-12-09T25:00:00Z").expect(400);
    await request(test.app)
      .get(`/api/board?before=${encodeURIComponent("2026-02-30T00:00:00.000000Z_00000000-0000-4000-8000-000000000000")}`)
      .expect(400);
    await request(test.app).get("/data/v1/news?since=2026-02-31T10:00:00Z").expect(400);
    await request(test.app).get("/api/board?before=not-a-cursor").expect(400);
    await request(test.app).get("/api/board?horse=Robert');DROP").expect(400);
  });

  it("pages back without skipping or repeating, and follows on from a moment", async () => {
    const seen: string[] = [];
    let before: string | null = null;
    do {
      const query: string = before ? `?limit=1&before=${encodeURIComponent(before)}` : "?limit=1";
      const page = await request(test.app).get(`/api/board${query}`).expect(200);
      seen.push(...titles(page.body.items));
      before = page.body.next;
    } while (before);
    expect(seen).toEqual(["Entered for Saturday", "Clean scope after the work", "Breezed half a mile"]);

    const all = (await request(test.app).get("/api/board").expect(200)).body.items as Item[];
    const newest = all[0]!;
    const caughtUp = await request(test.app).get(`/api/board?since=${encodeURIComponent(newest.postedAt)}`).expect(200);
    expect(caughtUp.body.items).toHaveLength(0);
    await post(open.id, "race_result", "Won on Saturday").expect(201);
    const fresh = await request(test.app).get(`/api/board?since=${encodeURIComponent(newest.postedAt)}`).expect(200);
    expect(titles(fresh.body.items)).toEqual(["Won on Saturday"]);
  });

  it("is the same through the data API and the MCP server", async () => {
    const data = await request(test.app).get("/data/v1/news?kind=race_result").expect(200);
    expect(titles(data.body.items)).toEqual(["Won on Saturday"]);
    expect(data.headers["access-control-allow-origin"]).toBe("*");

    const response = await request(test.app)
      .post("/mcp")
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_news", arguments: { horse: open.slug, limit: 2 } } })
      .expect(200);
    const result = response.body.result;
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent.items.map((item: { title: string }) => item.title)).toEqual(["Won on Saturday", "Entered for Saturday"]);
    expect(result.structuredContent.more).toBe(true);
    expect(result.content[0].text).toContain("Race result: Won on Saturday");

    const bad = await request(test.app)
      .post("/mcp")
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_news", arguments: { since: "last Tuesday" } } })
      .expect(200);
    expect(bad.body.result.isError).toBe(true);
  });
});

describe("insiders", () => {
  it("shows what the stable will keep, and what people who work with the horse hold, without names", async () => {
    const before = (await request(test.app).get(`/api/offerings/${open.slug}`).expect(200)).body;
    const stableRow = before.insiders.find((insider: { kind: string }) => insider.kind === "stable");
    expect(stableRow).toMatchObject({ label: "Notice Board Stable, which manages the horse", units: before.terms.unitsRetained, since: null });

    const trainer = await createVerifiedMember(test, admin, "trainer@example.test", "Tess Trainer");
    const plain = await createVerifiedMember(test, admin, "plain@example.test", "Pat Plain");
    await trainer.agent
      .post(`/api/offerings/${open.id}/reservations`)
      .send({ units: 5, acknowledgements, insiderRole: "astrologer" })
      .expect(400);
    const reservation = await trainer.agent
      .post(`/api/offerings/${open.id}/reservations`)
      .send({ units: 5, acknowledgements, insiderRole: "trainer" })
      .expect(201);
    await plain.agent.post(`/api/offerings/${open.id}/reservations`).send({ units: 7, acknowledgements }).expect(201);

    const reserved = (await request(test.app).get(`/api/offerings/${open.slug}`).expect(200)).body;
    const trainerRow = reserved.insiders.find((insider: { kind: string }) => insider.kind === "trainer");
    expect(trainerRow).toMatchObject({ label: "Its trainer and the trainer's staff", people: 1, units: 0, unitsReserved: 5 });
    expect(reserved.insiders.map((insider: { kind: string }) => insider.kind)).toEqual(["stable", "trainer"]);
    expect(JSON.stringify(reserved.insiders)).not.toMatch(/Tess|trainer@example/);

    // A later reservation without the question answered does not undo the declaration.
    await trainer.agent.post(`/api/offerings/${open.id}/reservations`).send({ units: 2, acknowledgements }).expect(201);
    await stable.agent
      .post(`/api/manage/subscriptions/${reservation.body.id}/fund`)
      .send({ paymentMethod: "ach", paymentReference: "Board test" })
      .expect(200);
    const paid = (await request(test.app).get(`/api/offerings/${open.slug}`).expect(200)).body;
    const total = paid.terms.unitsTotal as number;
    expect(paid.insiders.find((insider: { kind: string }) => insider.kind === "trainer")).toMatchObject({
      units: 5,
      unitsReserved: 2,
      percent: Math.round((5 / total) * 10_000) / 100,
    });

    const office = await stable.agent.get(`/api/manage/offerings/${open.id}`).expect(200);
    const holder = office.body.holders.find((entry: { fullName: string }) => entry.fullName === "Tess Trainer");
    expect(holder.insiderRole).toBe("trainer");
    const csv = await stable.agent.get(`/api/manage/offerings/${open.id}/owners.csv`).expect(200);
    expect(csv.text.split("\n")[0]).toContain("Works with the horse");
    expect(csv.text).toContain("Its trainer and the trainer's staff");

    const audit = await admin.get("/api/admin/audit").expect(200);
    const declared = audit.body.filter((entry: { action: string }) => entry.action === "insider.declare");
    expect(declared).toHaveLength(1);
    expect(declared[0].detail).toEqual({ role: "trainer" });
  });

  it("dates the shares a stable keeps from the day its offering closed", async () => {
    const horse = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Kept At Closing"));
    const buyer = await createVerifiedMember(test, admin, "kept.buyer@example.test", "Kim Buyer");
    const reserved = await buyer.agent.post(`/api/offerings/${horse.id}/reservations`).send({ units: 3, acknowledgements }).expect(201);
    await stable.agent
      .post(`/api/manage/subscriptions/${reserved.body.id}/fund`)
      .send({ paymentMethod: "ach", paymentReference: null })
      .expect(200);
    const principal = (await findUserById(test.ctx.db, stable.id))!;
    await closeOffering(test.ctx, principal, horse.id, { asOf: new Date("2026-05-01T14:00:00.000Z") });

    const page = (await request(test.app).get(`/api/offerings/${horse.slug}`).expect(200)).body;
    expect(page.insiders.find((insider: { kind: string }) => insider.kind === "stable").since).toBe("2026-05-01T14:00:00.000Z");
  });

  it("gives the same insiders to the data API and the MCP server", async () => {
    const data = await request(test.app).get(`/data/v1/horses/${open.slug}`).expect(200);
    expect(data.body.horse.insiders.map((insider: { kind: string }) => insider.kind)).toEqual(["stable", "trainer"]);
    const response = await request(test.app)
      .post("/mcp")
      .set("Accept", "application/json, text/event-stream")
      .set("Content-Type", "application/json")
      .send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_horse", arguments: { slug: open.slug } } })
      .expect(200);
    const insiders = response.body.result.structuredContent.insiders as { who: string; sharesPaidFor: number }[];
    expect(insiders.map((insider) => insider.who)).toEqual(["Notice Board Stable, which manages the horse", "Its trainer and the trainer's staff"]);
    expect(response.body.result.content[0].text).toContain("Insiders: Notice Board Stable, which manages the horse");
  });
});
