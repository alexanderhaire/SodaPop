/**
 * Listings by invitation: kept off the public pages, opened with the stable's
 * link, and reserved only by the people who came through it.
 */

import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ADMIN,
  acknowledgements,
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

let test: TestApp;
let admin: Agent;
let stable: Awaited<ReturnType<typeof createVerifiedStable>>;
let open: { id: string; slug: string };
let quiet: { id: string; slug: string };
let code: string;

const page = (slug: string, invite?: string) => `/api/offerings/${slug}${invite ? `?invite=${invite}` : ""}`;

async function inviteCodeOf(offeringId: string): Promise<string | null> {
  const view = await stable.agent.get(`/api/manage/offerings/${offeringId}`).expect(200);
  return view.body.inviteCode;
}

beforeAll(async () => {
  test = await createTestApp();
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
  stable = await createVerifiedStable(test, admin, "quiet@example.test", "Quiet Stable");
  open = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Open Paddock"));
  quiet = await goLive(stable.agent, admin, {
    ...sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Quiet Company"),
    audience: "invited",
  });
  code = (await inviteCodeOf(quiet.id))!;
});

afterAll(async () => {
  await test.close();
});

describe("a listing by invitation", () => {
  it("is left off the public list and the stable's public page", async () => {
    const list = await request(test.app).get("/api/offerings").expect(200);
    expect(list.body.map((offering: { horse: { name: string } }) => offering.horse.name)).toEqual(["Open Paddock"]);

    const publicPage = await request(test.app).get("/api/stables/quiet-stable").expect(200);
    expect(publicPage.body.offerings.map((offering: { horse: { name: string } }) => offering.horse.name)).toEqual(["Open Paddock"]);
    const ownPage = await stable.agent.get("/api/stables/quiet-stable").expect(200);
    expect(ownPage.body.offerings).toHaveLength(2);
    expect(JSON.stringify(ownPage.body)).not.toContain(code);
  });

  it("gives its stable a link, and a public listing none", async () => {
    expect(code).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(await inviteCodeOf(open.id)).toBeNull();
    const view = await stable.agent.get(`/api/manage/offerings/${quiet.id}`).expect(200);
    expect(view.body.offering.compliance.audience).toBe("invited");
  });

  it("does not exist for anyone without the link", async () => {
    await request(test.app).get(page(quiet.slug)).expect(404);
    await request(test.app).get(page(quiet.slug, "not-the-right-code-at-all")).expect(404);
    await request(test.app).get(page(quiet.slug, "short")).expect(404);
    const stranger = await signUp(test.app, "stranger@example.test", "Stranger Example");
    await stranger.agent.get(page(quiet.slug)).expect(404);
    // The public horse is unaffected, with or without a stray code.
    await request(test.app).get(page(open.slug)).expect(200);
    await request(test.app).get(page(open.slug, code)).expect(200);
  });

  it("opens with the link, and never repeats the code back", async () => {
    const visitor = await request(test.app).get(page(quiet.slug, code)).expect(200);
    expect(visitor.body.horse.name).toBe("Quiet Company");
    expect(visitor.body.compliance.audience).toBe("invited");
    expect(visitor.body.viewer).toMatchObject({ signedIn: false, invited: true });
    expect(JSON.stringify(visitor.body)).not.toContain(code);
    // Without an account nothing is remembered: the next visit needs the link again.
    await request(test.app).get(page(quiet.slug)).expect(404);
  });

  it("remembers a member who came through the link, and only they can reserve", async () => {
    const bob = await createVerifiedMember(test, admin, "bob@example.test", "Bob Example");
    const carol = await createVerifiedMember(test, admin, "carol@example.test", "Carol Example");

    await bob.agent.get(page(quiet.slug)).expect(404);
    expect((await bob.agent.get("/api/portfolio").expect(200)).body.invitations).toEqual([]);
    await bob.agent.get(page(quiet.slug, code)).expect(200);
    const again = await bob.agent.get(page(quiet.slug)).expect(200);
    expect(again.body.viewer).toMatchObject({ signedIn: true, invited: true });

    // Until they reserve, the member's own page is the only place the horse is listed for them.
    const waiting = await bob.agent.get("/api/portfolio").expect(200);
    expect(waiting.body.invitations.map((offering: { horse: { name: string } }) => offering.horse.name)).toEqual(["Quiet Company"]);
    expect((await carol.agent.get("/api/portfolio").expect(200)).body.invitations).toEqual([]);

    await bob.agent.post(`/api/offerings/${quiet.id}/reservations`).send({ units: 10, acknowledgements }).expect(201);
    const reserved = await bob.agent.get("/api/portfolio").expect(200);
    expect(reserved.body.invitations).toEqual([]);
    expect(reserved.body.reservations).toHaveLength(1);
    // Knowing the offering's id is not an invitation.
    await carol.agent.post(`/api/offerings/${quiet.id}/reservations`).send({ units: 1, acknowledgements }).expect(404);
    await carol.agent.get(page(quiet.slug)).expect(404);
  });

  it("can have its link replaced without shutting out the people already in", async () => {
    const outsider = await signUp(test.app, "outsider@example.test", "Outsider Example");
    await outsider.agent.post(`/api/manage/offerings/${quiet.id}/invite-link`).send({}).expect(404);
    await stable.agent.post(`/api/manage/offerings/${open.id}/invite-link`).send({}).expect(409);

    const reset = await stable.agent.post(`/api/manage/offerings/${quiet.id}/invite-link`).send({}).expect(200);
    expect(reset.body.inviteCode).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(reset.body.inviteCode).not.toBe(code);
    expect(await inviteCodeOf(quiet.id)).toBe(reset.body.inviteCode);

    await request(test.app).get(page(quiet.slug, code)).expect(404);
    await request(test.app).get(page(quiet.slug, reset.body.inviteCode)).expect(200);
    const bob = await signIn(test.app, "bob@example.test", "a-long-test-password");
    await bob.get(page(quiet.slug)).expect(200);
    code = reset.body.inviteCode;
  });

  it("stays private once the offering has closed and the horse is racing", async () => {
    const view = await stable.agent.get(`/api/manage/offerings/${quiet.id}`).expect(200);
    const reservation = view.body.subscriptions.find((subscription: { status: string }) => subscription.status === "reserved");
    await stable.agent
      .post(`/api/manage/subscriptions/${reservation.id}/fund`)
      .send({ paymentMethod: "wire", paymentReference: null })
      .expect(200);
    await stable.agent.post(`/api/manage/offerings/${quiet.id}/close`).send({}).expect(200);

    const list = await request(test.app).get("/api/offerings").expect(200);
    expect(list.body.map((offering: { horse: { name: string } }) => offering.horse.name)).toEqual(["Open Paddock"]);
    await request(test.app).get(page(quiet.slug)).expect(404);

    const bob = await signIn(test.app, "bob@example.test", "a-long-test-password");
    const portfolio = await bob.get("/api/portfolio").expect(200);
    expect(JSON.stringify(portfolio.body)).toContain("Quiet Company");
    const owned = await bob.get(page(quiet.slug)).expect(200);
    expect(owned.body.status).toBe("active");
    expect(owned.body.viewer.unitsOwned).toBe(10);
  });
});

describe("choosing who can find a listing", () => {
  it("keeps the same link when a draft is switched to public and back", async () => {
    const listing = sampleListing(stable.stableId, {}, "Back And Forth");
    const draft = await stable.agent.post("/api/manage/listings").send({ ...listing, audience: "invited" }).expect(201);
    const first = await inviteCodeOf(draft.body.id);
    expect(first).toMatch(/^[A-Za-z0-9_-]{24}$/);
    // Nobody outside the stable sees a draft, link or no link.
    await request(test.app).get(page(draft.body.slug, first!)).expect(404);

    await stable.agent.put(`/api/manage/listings/${draft.body.id}`).send({ ...listing, audience: "public" }).expect(200);
    expect(await inviteCodeOf(draft.body.id)).toBeNull();
    // Leaving the choice out keeps it as it was.
    await stable.agent.put(`/api/manage/listings/${draft.body.id}`).send(listing).expect(200);
    expect(await inviteCodeOf(draft.body.id)).toBeNull();
    await stable.agent.put(`/api/manage/listings/${draft.body.id}`).send({ ...listing, audience: "invited" }).expect(200);
    expect(await inviteCodeOf(draft.body.id)).toBe(first);

    await stable.agent.put(`/api/manage/listings/${draft.body.id}`).send({ ...listing, audience: "everyone" }).expect(400);
  });

  it("will not approve a public listing on a route that forbids advertising", async () => {
    const draft = await stable.agent.post("/api/manage/listings").send(sampleListing(stable.stableId, {}, "Private Placement")).expect(201);
    await stable.agent.post(`/api/manage/listings/${draft.body.id}/submit`).send({}).expect(200);
    const review = `/api/admin/offerings/${draft.body.id}/review`;

    const refused = await admin.post(review).send({ decision: "approve", securitiesPath: "reg_d_506b" }).expect(409);
    expect(refused.body.error.message).toMatch(/may not be advertised/);
    await admin.post(review).send({ decision: "approve", securitiesPath: "reg_d_506b", audience: "public" }).expect(400);

    await admin.post(review).send({ decision: "approve", securitiesPath: "reg_d_506b", audience: "invited" }).expect(200);
    const link = await inviteCodeOf(draft.body.id);
    expect(link).toMatch(/^[A-Za-z0-9_-]{24}$/);
    const opened = await request(test.app).get(page(draft.body.slug, link!)).expect(200);
    expect(opened.body.compliance).toMatchObject({ audience: "invited", securitiesPath: "reg_d_506b", investorEligibility: "accredited_only" });
    await request(test.app).get(page(draft.body.slug)).expect(404);
  });

  it("lets SodaPop open an invitation-only listing to the public at review", async () => {
    const draft = await stable.agent
      .post("/api/manage/listings")
      .send({ ...sampleListing(stable.stableId, {}, "Change Of Plan"), audience: "invited" })
      .expect(201);
    await stable.agent.post(`/api/manage/listings/${draft.body.id}/submit`).send({}).expect(200);
    await admin
      .post(`/api/admin/offerings/${draft.body.id}/review`)
      .send({ decision: "approve", securitiesPath: "reg_cf", audience: "public" })
      .expect(200);
    await request(test.app).get(page(draft.body.slug)).expect(200);
    expect(await inviteCodeOf(draft.body.id)).toBeNull();
  });
});
