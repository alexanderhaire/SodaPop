/**
 * The public data API: the same horses as the public pages, as plain numbers.
 */
import { settleRace } from "@sodapop/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN, createTestApp, createVerifiedStable, goLive, sampleListing, signIn, type Agent, type TestApp } from "./helpers.ts";

let test: TestApp;
let admin: Agent;
let stable: Awaited<ReturnType<typeof createVerifiedStable>>;
let open: { id: string; slug: string };
let quiet: { id: string; slug: string };
let pending: { id: string; slug: string };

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

  it("is read-only", async () => {
    await request(test.app).post("/data/v1/horses").send({}).expect(405);
    await request(test.app).delete(`/data/v1/horses/${open.slug}`).expect(405);
  });
});
