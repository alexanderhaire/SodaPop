/**
 * The things that must never happen: logging in without the password,
 * reading someone else's data, selling more shares than exist.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { ensureAdmin } from "../src/auth.ts";
import {
  ADMIN,
  PASSWORD,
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

beforeAll(async () => {
  test = await createTestApp();
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
});
afterAll(async () => {
  await test.close();
});

describe("accounts", () => {
  it("registers, signs in and out, and never returns the password hash", async () => {
    const { agent } = await signUp(test.app, "pat@example.test", "Pat Example");
    const session = await agent.get("/api/session").expect(200);
    expect(session.body.user).toMatchObject({ email: "pat@example.test", role: "member", kycStatus: "not_started" });
    expect(JSON.stringify(session.body.user)).not.toMatch(/scrypt|password|hash/i);
    expect(session.body.platform).toMatchObject({ demoMode: false, demoLogins: [], demoPassword: null });

    await agent.post("/api/auth/logout").send({}).expect(200);
    const after = await agent.get("/api/session").expect(200);
    expect(after.body.user).toBeNull();
  });

  it("sets a cookie scripts cannot read", async () => {
    const response = await request(test.app).post("/api/auth/login").send({ email: "pat@example.test", password: PASSWORD }).expect(200);
    const cookie = String(response.headers["set-cookie"]);
    expect(cookie).toMatch(/sodapop_session=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
  });

  it("rejects wrong passwords and unknown emails the same way", async () => {
    const wrong = await request(test.app).post("/api/auth/login").send({ email: "pat@example.test", password: "not-the-password" }).expect(401);
    const unknown = await request(test.app).post("/api/auth/login").send({ email: "nobody@example.test", password: "not-the-password" }).expect(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it("refuses duplicate emails, weak passwords and malformed input", async () => {
    await request(test.app).post("/api/auth/register").send({ email: "PAT@example.test", password: PASSWORD, fullName: "Pat Again" }).expect(409);
    const weak = await request(test.app).post("/api/auth/register").send({ email: "weak@example.test", password: "short", fullName: "Weak" }).expect(400);
    expect(weak.body.error.fields.password).toBeDefined();
    await request(test.app).post("/api/auth/register").set("Content-Type", "application/json").send("{not json").expect(400);
  });

  it("changes a password and signs out other devices", async () => {
    await signUp(test.app, "rotate@example.test", "Rotate Example");
    const laptop = await signIn(test.app, "rotate@example.test", PASSWORD);
    const phone = await signIn(test.app, "rotate@example.test", PASSWORD);
    await laptop.post("/api/auth/password").send({ currentPassword: "wrong-password-here", newPassword: "another-long-password" }).expect(400);
    await laptop.post("/api/auth/password").send({ currentPassword: PASSWORD, newPassword: "another-long-password" }).expect(200);
    expect((await laptop.get("/api/session")).body.user.email).toBe("rotate@example.test");
    expect((await phone.get("/api/session")).body.user).toBeNull();
    await request(test.app).post("/api/auth/login").send({ email: "rotate@example.test", password: PASSWORD }).expect(401);
    await signIn(test.app, "rotate@example.test", "another-long-password");
  });

  it("lets a member self-certify accreditation but never overrides a verified status", async () => {
    const { agent, id } = await signUp(test.app, "accredited@example.test", "Accredited Example");
    const profile = { fullName: "Accredited Example", country: "us", region: "NY", phone: null };
    const certified = await agent.patch("/api/me").send({ ...profile, accreditationSelfCertified: true }).expect(200);
    expect(certified.body.user).toMatchObject({ accreditationStatus: "self_certified", country: "US" });
    await admin.patch(`/api/admin/users/${id}`).send({ accreditationStatus: "verified" }).expect(200);
    const kept = await agent.patch("/api/me").send({ ...profile, accreditationSelfCertified: false }).expect(200);
    expect(kept.body.user.accreditationStatus).toBe("verified");
    // Members cannot grant themselves anything else.
    await agent.patch(`/api/admin/users/${id}`).send({ kycStatus: "verified" }).expect(403);
  });
});

describe("access control", () => {
  it("keeps staff tools for staff", async () => {
    const { agent } = await signUp(test.app, "curious@example.test", "Curious Example");
    await agent.get("/api/admin/overview").expect(403);
    await agent.get("/api/admin/audit").expect(403);
    await request(test.app).get("/api/admin/overview").expect(401);
    await request(test.app).get("/api/portfolio").expect(401);
    await request(test.app).get("/api/manage/offerings").expect(401);
    const overview = await admin.get("/api/admin/overview").expect(200);
    expect(overview.body.counts.users).toBeGreaterThan(1);
  });

  it("refuses state-changing requests from another site", async () => {
    const { agent } = await signUp(test.app, "csrf@example.test", "Csrf Example");
    const response = await agent.post("/api/auth/logout").set("Origin", "https://evil.example").send({}).expect(403);
    expect(response.body.error.code).toBe("bad_origin");
    await agent.post("/api/auth/logout").set("Sec-Fetch-Site", "cross-site").send({}).expect(403);
    expect((await agent.get("/api/session")).body.user).not.toBeNull();
  });

  it("sends security headers and JSON errors", async () => {
    const response = await request(test.app).get("/api/nothing-here").expect(404);
    expect(response.body.error.code).toBe("not_found");
    expect(response.headers["content-security-policy"]).toMatch(/default-src 'self'/);
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-powered-by"]).toBeUndefined();
    expect(response.headers["cache-control"]).toBe("no-store");
    await request(test.app).get("/api/offerings/..%2F..%2Fetc").expect(404);
    await request(test.app).get("/api/manage/offerings/not-a-uuid").expect(404);
    const health = await request(test.app).get("/healthz").expect(200);
    expect(health.body.ok).toBe(true);
  });

  it("stops one stable touching another stable's horse", async () => {
    const one = await createVerifiedStable(test, admin, "one@example.test", "Stable One");
    const two = await createVerifiedStable(test, admin, "two@example.test", "Stable Two");
    const listing = await one.agent.post("/api/manage/listings").send(sampleListing(one.stableId, {}, "Private Draft")).expect(201);

    await two.agent.put(`/api/manage/listings/${listing.body.id}`).send(sampleListing(one.stableId, {}, "Hijacked")).expect(404);
    await two.agent.post(`/api/manage/listings/${listing.body.id}/submit`).send({}).expect(404);
    await two.agent.post(`/api/manage/listings/${listing.body.id}/withdraw`).send({}).expect(404);
    // Nor can it list a horse under someone else's stable.
    await two.agent.post("/api/manage/listings").send(sampleListing(one.stableId, {}, "Impostor")).expect(404);
    await two.agent.put(`/api/my/stables/${one.stableId}`).send({ name: "Renamed", location: null, about: null, licenseInfo: null, silks: (await import("./helpers.ts")).silks }).expect(404);

    const mine = await two.agent.get("/api/manage/offerings").expect(200);
    expect(mine.body).toHaveLength(0);
    const stablePage = await two.agent.get("/api/stables/stable-one").expect(200);
    expect(stablePage.body.offerings).toHaveLength(0);
    const ownPage = await one.agent.get("/api/stables/stable-one").expect(200);
    expect(ownPage.body.offerings).toHaveLength(1);
  });

  it("keeps owners-only updates and documents from the public", async () => {
    const stable = await createVerifiedStable(test, admin, "posts@example.test", "Posting Stable");
    const listing = await goLive(stable.agent, admin, sampleListing(stable.stableId, {}, "Quiet Word"));
    await stable.agent.post(`/api/manage/offerings/${listing.id}/updates`).send({ kind: "general", title: "Hello everyone", body: "A public note about the horse.", visibility: "public" }).expect(201);
    await stable.agent.post(`/api/manage/offerings/${listing.id}/updates`).send({ kind: "owners_note", title: "Owners only", body: "A morning at the barn on Saturday, for owners.", visibility: "owners" }).expect(201);
    await stable.agent.post(`/api/manage/offerings/${listing.id}/documents`).send({ kind: "vet_exam", title: "Vet report", url: "https://example.org/report.pdf", visibility: "owners" }).expect(201);
    await stable.agent.post(`/api/manage/offerings/${listing.id}/documents`).send({ kind: "registration", title: "Papers", url: "https://example.org/papers.pdf", visibility: "public" }).expect(201);
    await stable.agent.post(`/api/manage/offerings/${listing.id}/documents`).send({ kind: "other", title: "Sneaky", url: "javascript:alert(1)", visibility: "public" }).expect(400);

    const publicPage = await request(test.app).get(`/api/offerings/${listing.slug}`).expect(200);
    expect(publicPage.body.updates.map((u: { title: string }) => u.title)).toEqual(["Hello everyone"]);
    expect(publicPage.body.updates[0].authorName).toBe("Posting Stable");
    expect(publicPage.body.documents.map((d: { title: string }) => d.title)).toEqual(["Papers"]);
    expect(publicPage.body.review).toBeNull();
    expect(JSON.stringify(publicPage.body)).not.toMatch(/posts@example\.test|owner_user_id|ownerUserId/);

    const managerPage = await stable.agent.get(`/api/offerings/${listing.slug}`).expect(200);
    expect(managerPage.body.updates).toHaveLength(2);
    expect(managerPage.body.documents).toHaveLength(2);
  });
});

describe("eligibility", () => {
  it("limits accredited-only offerings to members who qualify", async () => {
    const stable = await createVerifiedStable(test, admin, "regd@example.test", "Private Placement Stable");
    const listing = await goLive(stable.agent, admin, sampleListing(stable.stableId, {}, "Accredited Only"), {
      securitiesPath: "reg_d_506c",
      investorEligibility: "all", // ignored: Regulation D is always accredited-only
    });
    const page = await request(test.app).get(`/api/offerings/${listing.slug}`).expect(200);
    expect(page.body.compliance.investorEligibility).toBe("accredited_only");

    const member = await createVerifiedMember(test, admin, "retail@example.test", "Retail Example");
    const order = { units: 1, acknowledgements };
    await member.agent.post(`/api/offerings/${listing.id}/reservations`).send(order).expect(403);
    await member.agent.patch("/api/me").send({ fullName: "Retail Example", country: null, region: null, phone: null, accreditationSelfCertified: true }).expect(200);
    // Rule 506(c) needs verification, not a tick-box.
    await member.agent.post(`/api/offerings/${listing.id}/reservations`).send(order).expect(403);
    await admin.patch(`/api/admin/users/${member.id}`).send({ accreditationStatus: "verified" }).expect(200);
    await member.agent.post(`/api/offerings/${listing.id}/reservations`).send(order).expect(201);
  });
});

describe("share supply", () => {
  it("never sells more shares than exist, however many people ask at once", async () => {
    const stable = await createVerifiedStable(test, admin, "rush@example.test", "Rush Stable");
    const listing = await goLive(
      stable.agent,
      admin,
      sampleListing(stable.stableId, { unitsTotal: 20, unitsRetained: 10, minUnitsToClose: 1, maxUnitsPerMember: 4 }, "Hot Ticket"),
    );
    const buyers = await Promise.all(
      Array.from({ length: 6 }, (_, index) => signUp(test.app, `rush-${index}@example.test`, `Rush Buyer ${index}`)),
    );
    const results = await Promise.all(
      buyers.map((buyer) => buyer.agent.post(`/api/offerings/${listing.id}/reservations`).send({ units: 4, acknowledgements })),
    );
    const accepted = results.filter((response) => response.status === 201).length;
    const refused = results.filter((response) => response.status === 409).length;
    expect(accepted).toBe(2); // 10 shares on offer, 4 each
    expect(refused).toBe(4);

    const page = await request(test.app).get(`/api/offerings/${listing.slug}`).expect(200);
    expect(page.body.progress).toMatchObject({ unitsOffered: 10, unitsReserved: 8, unitsAvailable: 2 });
    // On a real database server any two of the six can win the race, so carry on
    // with two who were turned away, not with whoever happened to ask last.
    const [late, later] = buyers.filter((_, index) => results[index]!.status === 409);
    const tooMany = await late!.agent.post(`/api/offerings/${listing.id}/reservations`).send({ units: 3, acknowledgements }).expect(409);
    expect(tooMany.body.error.message).toMatch(/Only 2 shares are still available/);
    await late!.agent.post(`/api/offerings/${listing.id}/reservations`).send({ units: 2, acknowledgements }).expect(201);
    const soldOut = await later!.agent.post(`/api/offerings/${listing.id}/reservations`).send({ units: 1, acknowledgements }).expect(409);
    expect(soldOut.body.error.message).toMatch(/Every share/);
  });

  it("withdraws an open offering only once paid reservations are refunded", async () => {
    const stable = await createVerifiedStable(test, admin, "withdraw@example.test", "Withdrawing Stable");
    const listing = await goLive(stable.agent, admin, sampleListing(stable.stableId, {}, "Second Thoughts"));
    const member = await createVerifiedMember(test, admin, "early@example.test", "Early Bird");
    const paid = await member.agent.post(`/api/offerings/${listing.id}/reservations`).send({ units: 5, acknowledgements }).expect(201);
    const unpaid = await member.agent.post(`/api/offerings/${listing.id}/reservations`).send({ units: 5, acknowledgements }).expect(201);
    await stable.agent.post(`/api/manage/subscriptions/${paid.body.id}/fund`).send({ paymentMethod: "wire", paymentReference: null }).expect(200);

    await stable.agent.post(`/api/manage/listings/${listing.id}/withdraw`).send({}).expect(409);
    await stable.agent.post(`/api/manage/subscriptions/${paid.body.id}/refund`).send({ reason: "Offering withdrawn" }).expect(200);
    await stable.agent.post(`/api/manage/listings/${listing.id}/withdraw`).send({ reason: "Horse injured" }).expect(200);

    await request(test.app).get(`/api/offerings/${listing.slug}`).expect(404);
    const portfolio = await member.agent.get("/api/portfolio").expect(200);
    expect(portfolio.body.holdings).toHaveLength(0);
    expect(portfolio.body.reservations).toHaveLength(0);
    const row = await test.ctx.db.query(`SELECT status FROM subscriptions WHERE id = $1`, [unpaid.body.id]);
    expect(row[0]!.status).toBe("cancelled");
  });

  it("sends a listing back for changes and lets the stable resubmit", async () => {
    const stable = await createVerifiedStable(test, admin, "redo@example.test", "Redo Stable");
    const created = await stable.agent.post("/api/manage/listings").send(sampleListing(stable.stableId, {}, "Needs Work")).expect(201);
    await stable.agent.post(`/api/manage/listings/${created.body.id}/submit`).send({}).expect(200);
    await admin.post(`/api/admin/offerings/${created.body.id}/review`).send({ decision: "request_changes" }).expect(400);
    await admin.post(`/api/admin/offerings/${created.body.id}/review`).send({ decision: "request_changes", notes: "Please attach the vet report." }).expect(200);

    const view = await stable.agent.get(`/api/manage/offerings/${created.body.id}`).expect(200);
    expect(view.body.offering.status).toBe("changes_requested");
    expect(view.body.offering.review.notes).toBe("Please attach the vet report.");

    const renamed = await stable.agent.put(`/api/manage/listings/${created.body.id}`).send(sampleListing(stable.stableId, { valuationCents: 5_000_000 }, "Works Now")).expect(200);
    expect(renamed.body.slug).toBe("works-now");
    await stable.agent.post(`/api/manage/listings/${created.body.id}/submit`).send({}).expect(200);
    const queue = await admin.get("/api/admin/overview").expect(200);
    expect(queue.body.reviewQueue.map((o: { horse: { name: string } }) => o.horse.name)).toContain("Works Now");
  });
});

describe("text the database cannot store", () => {
  it("answers 400 to a NUL character in what a form sends, and keeps nothing of it", async () => {
    // JSON can carry the character and no column can hold it. The form's own checks let it by.
    const refused = await request(test.app)
      .post("/api/auth/register")
      .send({ email: "nul@example.test", password: PASSWORD, fullName: "Nul\u0000 Byte" })
      .expect(400);
    expect(refused.body.error).toEqual({ code: "bad_request", message: "That request holds a character that cannot be stored." });
    expect(refused.headers["cache-control"]).toBe("no-store");
    await request(test.app).post("/api/auth/login").send({ email: "nul@example.test", password: PASSWORD }).expect(401);
  });
});

describe("the administrator's email", () => {
  it("takes the configured password, and ends every session, when an existing account is promoted", async () => {
    // Someone signs up with the address before the operator sets it as the administrator's.
    const early = await signUp(test.app, "ops@example.test", "Early Bird");
    await ensureAdmin({ ...test.ctx, config: { ...test.ctx.config, adminEmail: "ops@example.test", adminPassword: "the-operators-own-password" } });

    await early.agent.get("/api/portfolio").expect(401);
    await request(test.app).post("/api/auth/login").send({ email: "ops@example.test", password: PASSWORD }).expect(401);
    const operator = await signIn(test.app, "ops@example.test", "the-operators-own-password");
    const session = await operator.get("/api/session").expect(200);
    expect(session.body.user.role).toBe("admin");
  });
});
