/**
 * Owner's licences: members track their progress with each authority, enter
 * the number when they have it, and SodaPop staff check it. Checked, current
 * licences for where a horse races raise the member's limit on that horse,
 * up to the higher limit its stable set for licensed owners.
 */

import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ADMIN,
  acknowledgements,
  createTestApp,
  createVerifiedMember,
  createVerifiedStable,
  daysFromToday,
  goLive,
  sampleListing,
  signIn,
  type Agent,
  type TestApp,
} from "./helpers.ts";

let test: TestApp;
let admin: Agent;
let stable: Awaited<ReturnType<typeof createVerifiedStable>>;
/** Races in Kentucky; 20 shares each, 120 for a licensed owner. */
let kentucky: { id: string; slug: string };
/** Races somewhere SodaPop has no guide for. */
let elsewhere: { id: string; slug: string };
/** Races in Kentucky but its stable set no higher limit. */
let noRaise: { id: string; slug: string };

const later = daysFromToday;

function reserve(agent: Agent, offeringId: string, units: number) {
  return agent.post(`/api/offerings/${offeringId}/reservations`).send({ units, acknowledgements });
}

async function idOf(memberEmail: string, authority: string): Promise<string> {
  const queue = await admin.get("/api/admin/licences").expect(200);
  const found = queue.body.licences.find(
    (licence: { member: { email: string }; authority: string }) =>
      licence.member.email === memberEmail && licence.authority === authority,
  );
  if (!found) throw new Error(`no ${authority} licence for ${memberEmail}`);
  return found.id;
}

/** The licence as staff see it in the queue: its id, and the number and expiry they are deciding on. */
async function seenBy(memberEmail: string, authority: string) {
  const queue = await admin.get("/api/admin/licences").expect(200);
  const found = queue.body.licences.find(
    (licence: { member: { email: string }; authority: string }) =>
      licence.member.email === memberEmail && licence.authority === authority,
  );
  if (!found) throw new Error(`no ${authority} licence for ${memberEmail}`);
  return { id: found.id as string, licenceNumber: found.licenceNumber as string | null, expiresOn: found.expiresOn as string | null };
}

async function decide(memberEmail: string, authority: string, body: { decision: string; note?: string }, status: number) {
  const { id, ...seen } = await seenBy(memberEmail, authority);
  return admin.post(`/api/admin/licences/${id}/decision`).send({ ...body, ...seen }).expect(status);
}

beforeAll(async () => {
  test = await createTestApp();
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
  stable = await createVerifiedStable(test, admin, "barn@example.test", "Licence Barn");
  const terms = { minUnitsToClose: 1, maxUnitsPerMember: 20 };
  kentucky = await goLive(
    stable.agent,
    admin,
    sampleListing(stable.stableId, { ...terms, licensedMaxUnitsPerMember: 120, jurisdiction: "Kentucky" }, "Bluegrass Runner"),
  );
  elsewhere = await goLive(
    stable.agent,
    admin,
    sampleListing(stable.stableId, { ...terms, licensedMaxUnitsPerMember: 120 }, "Far Away"),
  );
  noRaise = await goLive(
    stable.agent,
    admin,
    sampleListing(stable.stableId, { ...terms, jurisdiction: "Kentucky" }, "Same For All"),
  );
});

afterAll(async () => {
  await test.close();
});

describe("tracking a licence", () => {
  it("keeps the steps a member has done and whether they asked for help", async () => {
    const member = await createVerifiedMember(test, admin, "tracker@example.test", "Tess Tracker");
    const saved = await member.agent
      .put("/api/licences/us-ky")
      .send({ stepsDone: ["form", "id", "form"], helpRequested: true })
      .expect(200);
    expect(saved.body).toMatchObject({ authority: "us-ky", status: "in_progress", stepsDone: ["form", "id"], helpRequested: true });

    const mine = await member.agent.get("/api/licences").expect(200);
    expect(mine.body.licences).toHaveLength(1);

    const overview = await admin.get("/api/admin/overview").expect(200);
    expect(overview.body.counts.licencesToCheck).toBeGreaterThanOrEqual(1);
    const queue = await admin.get("/api/admin/licences").expect(200);
    expect(queue.body.licences[0]).toMatchObject({ helpRequested: true, member: { email: "tracker@example.test" } });

    const audit = await admin.get("/api/admin/audit").expect(200);
    expect(audit.body.some((entry: { action: string }) => entry.action === "licence.help")).toBe(true);
  });

  it("refuses steps and authorities it does not know, and strangers", async () => {
    const member = await createVerifiedMember(test, admin, "odd@example.test", "Odd Steps");
    const bad = await member.agent.put("/api/licences/us-ky").send({ stepsDone: ["bribe"], helpRequested: false }).expect(400);
    expect(bad.body.error.message).toContain("bribe");
    await member.agent.put("/api/licences/us-tx").send({ stepsDone: [], helpRequested: false }).expect(404);
    await request(test.app).get("/api/licences").expect(401);
    await member.agent.get("/api/admin/licences").expect(403);
  });

  it("will not take a licence that has already expired", async () => {
    const member = await createVerifiedMember(test, admin, "late@example.test", "Lee Late");
    const response = await member.agent
      .post("/api/licences/us-ny/submit")
      .send({ licenceNumber: "NY-1", expiresOn: "2020-01-01" })
      .expect(400);
    expect(response.body.error.fields.expiresOn).toContain("passed");
  });
});

describe("a higher limit for licensed owners", () => {
  let owner: Awaited<ReturnType<typeof createVerifiedMember>>;

  beforeAll(async () => {
    owner = await createVerifiedMember(test, admin, "owner@example.test", "Kim Owner");
  });

  it("holds everyone to the usual limit until SodaPop has checked every licence the horse needs", async () => {
    await reserve(owner.agent, kentucky.id, 20).expect(201);
    const over = await reserve(owner.agent, kentucky.id, 1).expect(409);
    expect(over.body.error.message).toContain("limited to 20 shares per member");
    expect(over.body.error.message).toContain("can hold up to 120");

    // A number waiting for a check does not count yet.
    const submitted = await owner.agent
      .post("/api/licences/us-ky/submit")
      .send({ licenceNumber: "KY-55501", expiresOn: later(200) })
      .expect(200);
    expect(submitted.body).toMatchObject({ status: "submitted", current: false });
    await reserve(owner.agent, kentucky.id, 1).expect(409);

    // Kentucky alone is not enough for a Thoroughbred: HISA registration is needed too.
    await decide("owner@example.test", "us-ky", { decision: "verify" }, 200);
    let view = await owner.agent.get(`/api/offerings/${kentucky.slug}`).expect(200);
    expect(view.body.viewer).toMatchObject({ maxUnits: 20, hasLicences: false });
    await reserve(owner.agent, kentucky.id, 1).expect(409);

    await owner.agent.post("/api/licences/hisa/submit").send({ licenceNumber: "HISA-9001" }).expect(200);
    await decide("owner@example.test", "hisa", { decision: "verify" }, 200);

    view = await owner.agent.get(`/api/offerings/${kentucky.slug}`).expect(200);
    expect(view.body.viewer).toMatchObject({ maxUnits: 120, hasLicences: true });
    expect(view.body.terms.licensedMaxUnitsPerMember).toBe(120);
    await reserve(owner.agent, kentucky.id, 100).expect(201);
    const tooMany = await reserve(owner.agent, kentucky.id, 1).expect(409);
    expect(tooMany.body.error.message).toContain("120 shares for a licensed owner");
  });

  it("only raises the limit where SodaPop has a guide and the stable set a higher limit", async () => {
    const far = await owner.agent.get(`/api/offerings/${elsewhere.slug}`).expect(200);
    expect(far.body.viewer).toMatchObject({ maxUnits: 20, hasLicences: false });
    await reserve(owner.agent, elsewhere.id, 21).expect(409);

    const same = await owner.agent.get(`/api/offerings/${noRaise.slug}`).expect(200);
    expect(same.body.viewer).toMatchObject({ maxUnits: 20, hasLicences: true });
    await reserve(owner.agent, noRaise.id, 21).expect(409);
  });

  it("shows the stable which owners are licensed", async () => {
    const mine = await stable.agent.get(`/api/manage/offerings/${kentucky.id}`).expect(200);
    const reservation = mine.body.subscriptions.find((sub: { member: { id: string } }) => sub.member.id === owner.id);
    await stable.agent
      .post(`/api/manage/subscriptions/${reservation.id}/fund`)
      .send({ paymentMethod: "wire", paymentReference: "W-1" })
      .expect(200);
    const after = await stable.agent.get(`/api/manage/offerings/${kentucky.id}`).expect(200);
    const holder = after.body.holders.find((row: { userId: string }) => row.userId === owner.id);
    expect(holder).toMatchObject({ licensed: true });
    const csv = await stable.agent.get(`/api/manage/offerings/${kentucky.id}/owners.csv`).expect(200);
    expect(csv.text.split("\r\n")[0]).toContain("Licences checked by SodaPop");
  });

  it("keeps a check when the same details are sent again, and asks for a new one when they change", async () => {
    const same = await owner.agent.post("/api/licences/hisa/submit").send({ licenceNumber: "HISA-9001" }).expect(200);
    expect(same.body).toMatchObject({ status: "verified", current: true });

    const changed = await owner.agent.post("/api/licences/hisa/submit").send({ licenceNumber: "HISA-9002" }).expect(200);
    expect(changed.body).toMatchObject({ status: "submitted", current: false });
    const view = await owner.agent.get(`/api/offerings/${kentucky.slug}`).expect(200);
    expect(view.body.viewer.maxUnits).toBe(20);

    await decide("owner@example.test", "hisa", { decision: "verify" }, 200);
  });

  it("stops counting a licence once it expires", async () => {
    // Yesterday on SodaPop's calendar, which is not always yesterday in UTC.
    await test.ctx.db.query(`UPDATE owner_licences SET expires_on = $2 WHERE authority = 'us-ky' AND user_id = $1`, [
      owner.id,
      later(-1),
    ]);
    const view = await owner.agent.get(`/api/offerings/${kentucky.slug}`).expect(200);
    expect(view.body.viewer).toMatchObject({ maxUnits: 20, hasLicences: false });
    const mine = await owner.agent.get("/api/licences").expect(200);
    expect(mine.body.licences.find((licence: { authority: string }) => licence.authority === "us-ky").current).toBe(false);
  });
});

describe("checking licences", () => {
  it("checks the number staff saw, not one the member sent after they opened it", async () => {
    const member = await createVerifiedMember(test, admin, "switch@example.test", "Sasha Switch");
    await member.agent.post("/api/licences/us-ny/submit").send({ licenceNumber: "NY-REAL-1", expiresOn: later(90) }).expect(200);
    const opened = await seenBy("switch@example.test", "us-ny");
    await member.agent.post("/api/licences/us-ny/submit").send({ licenceNumber: "FAKE-999", expiresOn: later(90) }).expect(200);

    const { id, ...seen } = opened;
    const stale = await admin.post(`/api/admin/licences/${id}/decision`).send({ decision: "verify", ...seen }).expect(409);
    expect(stale.body.error.message).toMatch(/changed this licence/);
    const mine = await member.agent.get("/api/licences").expect(200);
    expect(mine.body.licences.find((licence: { authority: string }) => licence.authority === "us-ny")).toMatchObject({
      status: "submitted",
      licenceNumber: "FAKE-999",
    });

    await decide("switch@example.test", "us-ny", { decision: "reject", note: "This number is not on the board's list." }, 200);
  });

  it("needs a note to turn one down, and tells the member why", async () => {
    const member = await createVerifiedMember(test, admin, "reject@example.test", "Rory Reject");
    await member.agent.post("/api/licences/us-ca/submit").send({ licenceNumber: "CA-1", expiresOn: later(90) }).expect(200);

    await decide("reject@example.test", "us-ca", { decision: "reject" }, 400);
    await decide("reject@example.test", "us-ca", { decision: "reject", note: "The board's search shows a different name for this number." }, 200);
    await decide("reject@example.test", "us-ca", { decision: "verify" }, 409);

    const mine = await member.agent.get("/api/licences").expect(200);
    expect(mine.body.licences[0]).toMatchObject({ status: "rejected", reviewNote: expect.stringContaining("different name") });
  });

  it("lets a member stop tracking an authority", async () => {
    const member = await createVerifiedMember(test, admin, "quit@example.test", "Quinn Quit");
    await member.agent.put("/api/licences/us-fl").send({ stepsDone: ["form"], helpRequested: false }).expect(200);
    await member.agent.delete("/api/licences/us-fl").expect(200);
    await member.agent.delete("/api/licences/us-fl").expect(404);
    const mine = await member.agent.get("/api/licences").expect(200);
    expect(mine.body.licences).toEqual([]);
  });
});

describe("the stable's higher limit", () => {
  it("must sit above the usual limit and within the shares on offer", async () => {
    const listing = (terms: Record<string, unknown>) => sampleListing(stable.stableId, terms, "Rule Checker");
    const noBase = await stable.agent
      .post("/api/manage/listings")
      .send(listing({ maxUnitsPerMember: null, licensedMaxUnitsPerMember: 50 }))
      .expect(400);
    expect(noBase.body.error.fields["terms.licensedMaxUnitsPerMember"]).toContain("limit for each member first");
    const notHigher = await stable.agent
      .post("/api/manage/listings")
      .send(listing({ maxUnitsPerMember: 49, licensedMaxUnitsPerMember: 49 }))
      .expect(400);
    expect(notHigher.body.error.fields["terms.licensedMaxUnitsPerMember"]).toContain("more than the limit");
    const tooMany = await stable.agent
      .post("/api/manage/listings")
      .send(listing({ maxUnitsPerMember: 49, licensedMaxUnitsPerMember: 701 }))
      .expect(400);
    expect(tooMany.body.error.fields["terms.licensedMaxUnitsPerMember"]).toContain("shares on offer");
  });
});
