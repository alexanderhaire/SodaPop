/**
 * One horse from listing to wind-up, through the HTTP API, checking the money
 * at every step.
 */

import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closingStatement, dollars, MAX_CENTS, settleRace, unitPrice, runningCostBasis } from "@sodapop/shared";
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
  signUp,
  statementsDuring,
  today,
  type Agent,
  type TestApp,
} from "./helpers.ts";

let test: TestApp;
let admin: Agent;
let owner: Agent;
let stableId: string;
let alice: { agent: Agent; id: string };
let bob: { agent: Agent; id: string };
let offeringId: string;
let slug: string;
let unitPriceCents: number;

const balanceOf = async () => {
  const view = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
  return view.body.offering.books.balanceCents as number;
};

beforeAll(async () => {
  test = await createTestApp();
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
});
afterAll(async () => {
  await test.close();
});

describe("listing and review", () => {
  it("lets a member create a stable and draft a listing with a server-computed share price", async () => {
    const stable = await createVerifiedStable(test, admin, "owner@example.test", "Lifecycle Stable");
    owner = stable.agent;
    stableId = stable.stableId;
    // Start unverified again to prove approval is blocked.
    await admin.patch(`/api/admin/stables/${stableId}`).send({ verificationStatus: "unverified" }).expect(200);

    const listing = sampleListing(stableId);
    // A date Postgres cannot store is refused with the form's message, not a server error.
    const yearZero = sampleListing(stableId, { closesOn: "0000-01-01" });
    const refused = await owner.post("/api/manage/listings").send(yearZero).expect(400);
    expect(refused.body.error.fields["terms.closesOn"]).toMatch(/between 1900 and 2999/);
    const created = await owner.post("/api/manage/listings").send(listing).expect(201);
    offeringId = created.body.id;
    slug = created.body.slug;
    expect(slug).toBe("test-runner");

    const view = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
    const offering = view.body.offering;
    expect(offering.status).toBe("draft");
    // The servicing fee comes from the platform's schedule, not from the form.
    expect(offering.costProfile.platformMonthlyCents).toBe(test.ctx.config.servicingFeeMonthlyCents);
    const basis = runningCostBasis({
      costProfile: offering.costProfile,
      terms: offering.raceTerms,
      startsPerYear: 6,
    });
    expect(offering.terms.monthlyCostCents).toBe(basis.totalMonthlyCents);
    unitPriceCents = unitPrice({
      structure: "prepaid",
      valuationCents: dollars(60_000),
      unitsTotal: 1_000,
      unitsRetained: 300,
      reserveMonths: 12,
      monthlyCostCents: basis.totalMonthlyCents,
      setupCostsCents: dollars(2_000),
      placementFeeBps: test.ctx.config.placementFeeBps,
    });
    expect(offering.unitPriceCents).toBe(unitPriceCents);
    expect(unitPriceCents % 100).toBe(0);
  });

  it("hides a draft from everyone but the stable and SodaPop", async () => {
    const stranger = await signUp(test.app, "stranger@example.test", "Stranger Danger");
    await stranger.agent.get(`/api/offerings/${slug}`).expect(404);
    await stranger.agent.get(`/api/manage/offerings/${offeringId}`).expect(403);
    const list = await stranger.agent.get("/api/offerings").expect(200);
    expect(list.body).toHaveLength(0);
    await owner.get(`/api/offerings/${slug}`).expect(200);
    await admin.get(`/api/offerings/${slug}`).expect(200);
  });

  it("rejects an invalid listing with field-level messages", async () => {
    const broken = sampleListing(stableId, { unitsRetained: 1_000, valuationBasis: "short" });
    const response = await owner.post("/api/manage/listings").send(broken).expect(400);
    expect(response.body.error.code).toBe("validation_failed");
    expect(response.body.error.fields["terms.unitsRetained"]).toBeDefined();
    expect(response.body.error.fields["terms.valuationBasis"]).toBeDefined();
  });

  it("needs a verified stable and a securities path before going live", async () => {
    await owner.post(`/api/manage/listings/${offeringId}/submit`).send({}).expect(200);
    // Editing is locked while in review.
    await owner.put(`/api/manage/listings/${offeringId}`).send(sampleListing(stableId)).expect(409);

    const noPath = await admin.post(`/api/admin/offerings/${offeringId}/review`).send({ decision: "approve" }).expect(400);
    expect(noPath.body.error.fields.securitiesPath).toBeDefined();

    const review = { decision: "approve", securitiesPath: "reg_cf", licensingThresholdBps: 500 };
    const unverified = await admin.post(`/api/admin/offerings/${offeringId}/review`).send(review).expect(409);
    expect(unverified.body.error.message).toMatch(/verify the stable/i);

    await owner.post(`/api/admin/offerings/${offeringId}/review`).send(review).expect(403);
    // Verifying applies only to what staff saw.
    await admin
      .patch(`/api/admin/stables/${stableId}`)
      .send({ verificationStatus: "verified", name: "Lifecycle Stable", licenseInfo: "Changed since" })
      .expect(409);
    await admin.patch(`/api/admin/stables/${stableId}`).send({ verificationStatus: "verified" }).expect(400);
    await admin
      .patch(`/api/admin/stables/${stableId}`)
      .send({ verificationStatus: "verified", name: "Lifecycle Stable", licenseInfo: null })
      .expect(200);
    await admin.post(`/api/admin/offerings/${offeringId}/review`).send(review).expect(200);

    const page = await owner.get(`/api/offerings/${slug}`).expect(200);
    expect(page.body.status).toBe("live");
    expect(page.body.compliance.securitiesPath).toBe("reg_cf");
  });

  it("refuses a purse split that pays out far more than the purse", async () => {
    const listing = sampleListing(stableId, {}, "Generous Split");
    // 20% of the purse to every horse from sixth down: 140% with seven starters, 240% with twelve.
    const purseSchedule = { ...listing.purseSchedule, placeBps: [6_000, 2_000, 1_000, 500, 500], alsoRan: { kind: "bps_each", bps: 2_000 } };
    const refused = await owner.post("/api/manage/listings").send({ ...listing, purseSchedule }).expect(400);
    expect(refused.body.error.code).toBe("validation_failed");
    expect(refused.body.error.fields["purseSchedule.placeBps"]).toBe(
      "With 7 starters this pays out 140% of the purse. The most a purse split can pay is 125%",
    );
    // 5% each off the top would leave the winner nothing in a field of twenty-five.
    const offTheTop = { ...listing.purseSchedule, alsoRan: { kind: "bps_each_off_top", bps: 500 } };
    const nothingLeft = await owner.post("/api/manage/listings").send({ ...listing, purseSchedule: offTheTop }).expect(400);
    expect(nothingLeft.body.error.fields["purseSchedule.placeBps"]).toMatch(/leave the winner nothing/);
  });

  it("refuses terms too large to keep books for, in plain words", async () => {
    const huge = sampleListing(stableId, { valuationCents: MAX_CENTS }, "Heavy Purse");
    const refused = await owner.post("/api/manage/listings").send(huge).expect(400);
    expect(refused.body.error.message).toBe(
      "With this valuation, reserve and setup costs, all the shares together would cost more than $50,000,000,000, which is the most SodaPop keeps books for.",
    );
  });
});

describe("reservations", () => {
  it("requires every risk acknowledgement", async () => {
    alice = await signUp(test.app, "alice@example.test", "Alice Example");
    bob = await createVerifiedMember(test, admin, "bob@example.test", "Bob Example");
    const response = await alice.agent
      .post(`/api/offerings/${offeringId}/reservations`)
      .send({ units: 10, acknowledgements: acknowledgements.slice(1) })
      .expect(400);
    expect(response.body.error.fields.acknowledgements).toBeDefined();
  });

  it("requires an account", async () => {
    const anonymous = (await import("supertest")).default(test.app);
    await anonymous.post(`/api/offerings/${offeringId}/reservations`).send({ units: 1, acknowledgements }).expect(401);
  });

  it("reserves shares at the listed price and enforces the per-member cap", async () => {
    const reserved = await alice.agent
      .post(`/api/offerings/${offeringId}/reservations`)
      .send({ units: 40, acknowledgements })
      .expect(201);
    expect(reserved.body.totalCents).toBe(40 * unitPriceCents);

    const over = await alice.agent
      .post(`/api/offerings/${offeringId}/reservations`)
      .send({ units: 10, acknowledgements })
      .expect(409);
    expect(over.body.error.message).toMatch(/up to 9 more/);

    await bob.agent.post(`/api/offerings/${offeringId}/reservations`).send({ units: 49, acknowledgements }).expect(201);
    const page = await bob.agent.get(`/api/offerings/${slug}`).expect(200);
    expect(page.body.progress).toMatchObject({ unitsOffered: 700, unitsReserved: 89, unitsFunded: 0, unitsAvailable: 611 });
    expect(page.body.viewer).toMatchObject({ signedIn: true, canManage: false, unitsOwned: 0, unitsReserved: 49 });
  });

  it("does not let the stable reserve its own offering", async () => {
    await owner.post(`/api/offerings/${offeringId}/reservations`).send({ units: 1, acknowledgements }).expect(409);
  });

  it("records payment only for members whose identity is verified", async () => {
    const view = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
    const aliceReservation = view.body.subscriptions.find((s: { member: { id: string } }) => s.member.id === alice.id);
    const bobReservation = view.body.subscriptions.find((s: { member: { id: string } }) => s.member.id === bob.id);
    const payment = { paymentMethod: "wire", paymentReference: "FT-1001" };

    // A member cannot mark their own reservation paid.
    await alice.agent.post(`/api/manage/subscriptions/${aliceReservation.id}/fund`).send(payment).expect(404);

    const blocked = await owner.post(`/api/manage/subscriptions/${aliceReservation.id}/fund`).send(payment).expect(409);
    expect(blocked.body.error.message).toMatch(/identity/i);
    await admin.patch(`/api/admin/users/${alice.id}`).send({ kycStatus: "verified" }).expect(200);
    await owner.post(`/api/manage/subscriptions/${aliceReservation.id}/fund`).send(payment).expect(200);
    await owner.post(`/api/manage/subscriptions/${aliceReservation.id}/fund`).send(payment).expect(409);
    await owner.post(`/api/manage/subscriptions/${bobReservation.id}/fund`).send(payment).expect(200);

    const page = await alice.agent.get(`/api/offerings/${slug}`).expect(200);
    expect(page.body.progress).toMatchObject({ unitsReserved: 0, unitsFunded: 89, ownersCount: 2 });
    expect(page.body.viewer.unitsOwned).toBe(40);
  });

  it("refunds a paid reservation before closing and returns the shares", async () => {
    const carol = await createVerifiedMember(test, admin, "carol@example.test", "Carol Example");
    const reserved = await carol.agent.post(`/api/offerings/${offeringId}/reservations`).send({ units: 5, acknowledgements }).expect(201);
    await owner.post(`/api/manage/subscriptions/${reserved.body.id}/fund`).send({ paymentMethod: "check", paymentReference: null }).expect(200);
    await owner.post(`/api/manage/subscriptions/${reserved.body.id}/refund`).send({ reason: "Changed their mind" }).expect(200);
    const page = await carol.agent.get(`/api/offerings/${slug}`).expect(200);
    expect(page.body.progress.unitsFunded).toBe(89);
    expect(page.body.viewer.unitsOwned).toBe(0);

    // An unpaid reservation can be cancelled by the member, and lapses at closing otherwise.
    const second = await carol.agent.post(`/api/offerings/${offeringId}/reservations`).send({ units: 3, acknowledgements }).expect(201);
    await carol.agent.post(`/api/reservations/${second.body.id}/cancel`).send({}).expect(200);
    await carol.agent.post(`/api/reservations/${second.body.id}/cancel`).send({}).expect(409);
    await carol.agent.post(`/api/offerings/${offeringId}/reservations`).send({ units: 2, acknowledgements }).expect(201);
  });
});

describe("closing", () => {
  it("will not close below the minimum", async () => {
    const response = await owner.post(`/api/manage/offerings/${offeringId}/close`).send({}).expect(409);
    expect(response.body.error.message).toMatch(/at least 100 shares/);
  });

  it("closes, issues the stable its shares and opens the operating account", async () => {
    const dave = await createVerifiedMember(test, admin, "dave@example.test", "Dave Example");
    const reserved = await dave.agent.post(`/api/offerings/${offeringId}/reservations`).send({ units: 21, acknowledgements }).expect(201);
    await owner.post(`/api/manage/subscriptions/${reserved.body.id}/fund`).send({ paymentMethod: "ach", paymentReference: null }).expect(200);

    const closed = await owner.post(`/api/manage/offerings/${offeringId}/close`).send({}).expect(200);
    const statement = closed.body;
    const view = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
    const { offering, holders, subscriptions } = view.body;

    expect(offering.status).toBe("active");
    expect(statement).toEqual(closingStatement({ ...offering.terms }, 110));
    expect(statement.unitsSold).toBe(110);
    expect(statement.unitsHeldBySeller).toBe(890);

    // Every dollar that came in is accounted for.
    const paidIn = statement.grossRaisedCents + statement.reserveFromSellerCents + statement.setupFromSellerCents;
    const paidOut =
      statement.placementFeeCents + statement.horseEquitySoldCents + statement.reserveFundedCents + offering.terms.setupCostsCents;
    expect(paidIn).toBe(paidOut);

    // The books open with the reserve and the setup money.
    expect(offering.books.balanceCents).toBe(statement.reserveFundedCents + offering.terms.setupCostsCents);
    expect(offering.books.entries).toHaveLength(2);

    // Cap table: all 1,000 shares are held, the stable's flagged as its own.
    expect(holders.reduce((sum: number, holder: { units: number }) => sum + holder.units, 0)).toBe(1_000);
    const stableHolding = holders.find((holder: { isStable: boolean }) => holder.isStable);
    expect(stableHolding.units).toBe(890);
    expect(stableHolding.needsRacingLicence).toBe(true);
    expect(holders.filter((holder: { needsRacingLicence: boolean }) => holder.needsRacingLicence)).toHaveLength(1);

    // Carol's unpaid reservation lapsed.
    const lapsed = subscriptions.filter((s: { status: string }) => s.status === "cancelled");
    expect(lapsed.length).toBeGreaterThanOrEqual(1);
    expect(subscriptions.some((s: { status: string }) => s.status === "reserved")).toBe(false);

    // No more reservations, payments or refunds once closed.
    await alice.agent.post(`/api/offerings/${offeringId}/reservations`).send({ units: 1, acknowledgements }).expect(409);
    await owner.post(`/api/manage/offerings/${offeringId}/close`).send({}).expect(409);
  });

  it("answers in plain words when a horse's saved terms are too large to close on", async () => {
    // Terms like these can no longer be saved. A listing saved before that was checked still gets an answer, not a server error.
    const heavy = await goLive(owner, admin, sampleListing(stableId, { minUnitsToClose: 1 }, "Heavy Going"));
    const erin = await createVerifiedMember(test, admin, "erin@example.test", "Erin Example");
    const reserved = await erin.agent.post(`/api/offerings/${heavy.id}/reservations`).send({ units: 1, acknowledgements }).expect(201);
    await owner.post(`/api/manage/subscriptions/${reserved.body.id}/fund`).send({ paymentMethod: "wire", paymentReference: null }).expect(200);
    await test.ctx.db.query(`UPDATE offerings SET valuation_cents = $2 WHERE id = $1`, [heavy.id, MAX_CENTS]);
    const refused = await owner.post(`/api/manage/offerings/${heavy.id}/close`).send({}).expect(400);
    expect(refused.body.error.message).toMatch(/all the shares together would cost more than \$50,000,000,000/);
    // Nothing was closed, so with terms that fit it closes as usual.
    await test.ctx.db.query(`UPDATE offerings SET valuation_cents = $2 WHERE id = $1`, [heavy.id, dollars(60_000)]);
    const closed = await owner.post(`/api/manage/offerings/${heavy.id}/close`).send({}).expect(200);
    expect(closed.body.unitsSold).toBe(1);
  });

  it("shows the books to owners and managers only", async () => {
    const asOwner = await alice.agent.get(`/api/offerings/${slug}`).expect(200);
    expect(asOwner.body.books).not.toBeNull();
    expect(asOwner.body.closingStatement).not.toBeNull();

    const outsider = await signIn(test.app, "stranger@example.test", "a-long-test-password");
    const asOutsider = await outsider.get(`/api/offerings/${slug}`).expect(200);
    expect(asOutsider.body.books).toBeNull();
    expect(asOutsider.body.closingStatement).toBeNull();
    await outsider.get(`/api/portfolio/${offeringId}/statement`).expect(403);
    await outsider
      .post(`/api/manage/offerings/${offeringId}/ledger`)
      .send({ entryDate: today(), category: "training", amountCents: 100, memo: "Not my horse", payee: null, documentUrl: null })
      .expect(404);
  });
});

describe("the books", () => {
  it("posts expenses as money out and rejects dates outside the life of the co-ownership", async () => {
    const before = await balanceOf();
    const entry = { entryDate: today(), category: "training", amountCents: dollars(3_100), memo: "Training, day rate $100", payee: "Terry Trainer", documentUrl: null };
    await owner.post(`/api/manage/offerings/${offeringId}/ledger`).send(entry).expect(201);
    expect(await balanceOf()).toBe(before - dollars(3_100));

    await owner.post(`/api/manage/offerings/${offeringId}/ledger`).send({ ...entry, entryDate: "2020-01-01" }).expect(400);
    await owner.post(`/api/manage/offerings/${offeringId}/ledger`).send({ ...entry, entryDate: "2999-01-01" }).expect(400);
    await owner.post(`/api/manage/offerings/${offeringId}/ledger`).send({ ...entry, category: "distribution" }).expect(400);
    await owner.post(`/api/manage/offerings/${offeringId}/ledger`).send({ ...entry, amountCents: -5 }).expect(400);
  });

  it("reverses a mistaken entry instead of editing it", async () => {
    const before = await balanceOf();
    const wrong = await owner
      .post(`/api/manage/offerings/${offeringId}/ledger`)
      .send({ entryDate: today(), category: "veterinary", amountCents: dollars(9_999), memo: "Typo: should be $99.99", payee: null, documentUrl: null })
      .expect(201);
    await owner.post(`/api/manage/ledger/${wrong.body.id}/reverse`).send({}).expect(201);
    expect(await balanceOf()).toBe(before);
    await owner.post(`/api/manage/ledger/${wrong.body.id}/reverse`).send({}).expect(409);

    // The database itself refuses to rewrite history.
    await expect(test.ctx.db.query(`UPDATE ledger_entries SET amount_cents = 1 WHERE id = $1`, [wrong.body.id])).rejects.toThrow(
      /cannot be changed/,
    );
    await expect(test.ctx.db.query(`DELETE FROM ledger_entries WHERE id = $1`, [wrong.body.id])).rejects.toThrow(/cannot be changed/);
  });

  it("settles a win through the agreed waterfall", async () => {
    const before = await balanceOf();
    const view = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
    const result = {
      raceDate: today(),
      track: "Somewhere Downs",
      raceName: null,
      raceClass: "allowance",
      surface: "dirt",
      distance: "6 furlongs",
      purseCents: dollars(50_000),
      fieldSize: 8,
      finishPosition: 1,
      deadHeatCount: 1,
      jockeyName: "Jo Jockey",
      notes: null,
    };
    const expected = settleRace({
      purseCents: dollars(50_000),
      schedule: view.body.offering.purseSchedule,
      finishPosition: 1,
      fieldSize: 8,
      terms: view.body.offering.raceTerms,
    });
    const recorded = await owner.post(`/api/manage/offerings/${offeringId}/races`).send(result).expect(201);
    expect(recorded.body.settlement.netToOperatingCents).toBe(expected.netToOperatingCents);
    // 60% of $50,000 = $30,000; jockey 10%, trainer 10%, barn 1%, dues 1%, aftercare 0.3%, $50 per start.
    expect(expected.grossPurseCents).toBe(dollars(30_000));
    expect(expected.totalDeductionsCents).toBe(dollars(3_000 + 3_000 + 300 + 300 + 90 + 50));
    expect(await balanceOf()).toBe(before + expected.netToOperatingCents);

    // One result per day.
    await owner.post(`/api/manage/offerings/${offeringId}/races`).send(result).expect(409);

    // The public sees the result; only owners see the deductions.
    const anonymous = (await import("supertest")).default(test.app);
    const publicPage = await anonymous.get(`/api/offerings/${slug}`).expect(200);
    expect(publicPage.body.races).toHaveLength(1);
    expect(publicPage.body.races[0].deductions).toBeNull();
    expect(publicPage.body.horse.record.wins).toBe(2);
    expect(publicPage.body.horse.record.earningsCents).toBe(dollars(30_000 + 30_000));
    const ownerPage = await alice.agent.get(`/api/offerings/${slug}`).expect(200);
    expect(ownerPage.body.races[0].deductions.length).toBeGreaterThan(3);
  });

  it("voids a race result by reversing every entry", async () => {
    const view = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
    const race = view.body.offering.races[0];
    const before = await balanceOf();
    await owner.post(`/api/manage/races/${race.id}/void`).send({}).expect(200);
    expect(await balanceOf()).toBe(before - race.netCents);
    await owner.post(`/api/manage/races/${race.id}/void`).send({}).expect(409);
    const after = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
    expect(after.body.offering.races).toHaveLength(0);

    // Record it again from the bookkeeper statement, with the actual figures.
    const recorded = await owner
      .post(`/api/manage/offerings/${offeringId}/races`)
      .send({
        raceDate: today(),
        track: "Somewhere Downs",
        raceName: null,
        raceClass: "allowance",
        surface: "dirt",
        distance: null,
        purseCents: dollars(50_000),
        fieldSize: 8,
        finishPosition: 1,
        deadHeatCount: 1,
        jockeyName: "Jo Jockey",
        grossPurseCents: dollars(30_000),
        deductions: [
          { key: "jockey", category: "jockey_fee", label: "Jockey", amountCents: dollars(3_000) },
          { key: "trainer", category: "trainer_commission", label: "Trainer", amountCents: dollars(3_000) },
          { key: "misc", category: "race_day", label: "Pony and Lasix", amountCents: dollars(62) },
        ],
        notes: null,
      })
      .expect(201);
    expect(recorded.body.settlement.netToOperatingCents).toBe(dollars(30_000 - 6_062));

    const bad = await owner
      .post(`/api/manage/offerings/${offeringId}/races`)
      .send({ raceDate: today(), track: "X Downs", raceClass: "allowance", surface: null, purseCents: 0, fieldSize: 5, finishPosition: 6, deadHeatCount: 1 })
      .expect(400);
    expect(bad.body.error.fields.finishPosition).toBeDefined();

    // Money paid to owners is a payout with its own lines, never a race deduction.
    const asPayout = await owner
      .post(`/api/manage/offerings/${offeringId}/races`)
      .send({
        raceDate: today(),
        track: "Elsewhere Park",
        raceName: null,
        raceClass: "allowance",
        surface: "dirt",
        distance: null,
        purseCents: dollars(50_000),
        fieldSize: 8,
        finishPosition: 2,
        deadHeatCount: 1,
        jockeyName: null,
        grossPurseCents: dollars(10_000),
        deductions: [{ key: "owners", category: "distribution", label: "To the owners", amountCents: dollars(5_000) }],
        notes: null,
      })
      .expect(400);
    expect(asPayout.body.error.fields["deductions.0.category"]).toBeDefined();
  });
});

describe("distributions and capital calls", () => {
  it("never pays out more than the account holds", async () => {
    const balance = await balanceOf();
    await owner
      .post(`/api/manage/offerings/${offeringId}/distributions`)
      .send({ declaredOn: today(), totalCents: balance + 1, memo: "Too much", kind: "earnings" })
      .expect(409);
  });

  it("splits a distribution pro rata to the cent", async () => {
    const before = await balanceOf();
    const total = 1_000_001; // $10,000.01: forces a rounding decision
    const declared = await owner
      .post(`/api/manage/offerings/${offeringId}/distributions`)
      .send({ declaredOn: today(), totalCents: total, memo: "After the win", kind: "earnings" })
      .expect(201);
    expect(await balanceOf()).toBe(before - total);
    // The same request again (a double click, a retry) does not pay owners twice.
    const twice = await owner
      .post(`/api/manage/offerings/${offeringId}/distributions`)
      .send({ declaredOn: today(), totalCents: total, memo: "After the win", kind: "earnings" })
      .expect(409);
    expect(twice.body.error.message).toMatch(/still waiting to be paid/);
    expect(await balanceOf()).toBe(before - total);

    const view = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
    const distribution = view.body.distributions.find((d: { id: string }) => d.id === declared.body.id);
    const lines: { userId: string; units: number; amountCents: number; id: string }[] = distribution.lines;
    expect(lines.reduce((sum, line) => sum + line.amountCents, 0)).toBe(total);
    for (const line of lines) {
      const exact = (total * line.units) / 1_000;
      expect(Math.abs(line.amountCents - exact)).toBeLessThan(1);
    }
    const aliceLine = lines.find((line) => line.userId === alice.id)!;
    expect(aliceLine.amountCents).toBe(Math.floor((total * 40) / 1_000)); // 4%

    // Members see what is coming to them.
    const portfolio = await alice.agent.get("/api/portfolio").expect(200);
    expect(portfolio.body.holdings[0].distributionsPendingCents).toBe(aliceLine.amountCents);
    expect(portfolio.body.holdings[0].paidInCents).toBe(40 * unitPriceCents);

    // Pay one owner, then the rest.
    await owner
      .post(`/api/manage/distributions/${distribution.id}/pay`)
      .send({ lineId: aliceLine.id, paymentMethod: "ach", paymentReference: "PAY-1" })
      .expect(200);
    await owner.post(`/api/manage/distributions/${distribution.id}/cancel`).send({}).expect(409);
    await owner.post(`/api/manage/distributions/${distribution.id}/pay`).send({ paymentMethod: "ach", paymentReference: "PAY-ALL" }).expect(200);
    const paid = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
    expect(paid.body.distributions[0].status).toBe("paid");
    const after = await alice.agent.get("/api/portfolio").expect(200);
    expect(after.body.holdings[0].distributionsPaidCents).toBe(aliceLine.amountCents);
    expect(after.body.totals.distributionsPaidCents).toBe(aliceLine.amountCents);
  });

  it("cancels an unpaid distribution and puts the money back", async () => {
    const before = await balanceOf();
    const declared = await owner
      .post(`/api/manage/offerings/${offeringId}/distributions`)
      .send({ declaredOn: today(), totalCents: dollars(500), memo: "Declared by mistake", kind: "earnings" })
      .expect(201);
    expect(await balanceOf()).toBe(before - dollars(500));
    await owner.post(`/api/manage/distributions/${declared.body.id}/cancel`).send({}).expect(200);
    expect(await balanceOf()).toBe(before);
  });

  it("refuses a payout or a call for money that comes to less than a cent a share", async () => {
    // With 1,000 shares, under $10 cannot be shared out fairly: the odd cents all go to the largest owners,
    // and a hundred payouts of one cent would pay them the whole dollar.
    const before = await balanceOf();
    const payout = await owner
      .post(`/api/manage/offerings/${offeringId}/distributions`)
      .send({ declaredOn: today(), totalCents: 999, memo: "A little each", kind: "earnings" })
      .expect(400);
    expect(payout.body.error.message).toBe("A payout has to come to at least one cent a share: $10 for this horse's 1,000 shares.");
    expect(payout.body.error.fields.totalCents).toBe("Enter at least $10");
    const call = await owner
      .post(`/api/manage/offerings/${offeringId}/capital-calls`)
      .send({ calledOn: today(), dueOn: today(), totalCents: 999, purpose: "Small change" })
      .expect(400);
    expect(call.body.error.message).toBe("A call for money has to come to at least one cent a share: $10 for this horse's 1,000 shares.");
    expect(call.body.error.fields.totalCents).toBe("Enter at least $10");
    expect(await balanceOf()).toBe(before);

    // A cent a share is the least that can be paid, and then every owner gets a cent for each share.
    const smallest = await owner
      .post(`/api/manage/offerings/${offeringId}/distributions`)
      .send({ declaredOn: today(), totalCents: 1_000, memo: "A cent a share", kind: "earnings" })
      .expect(201);
    const view = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
    const lines: { units: number; amountCents: number }[] = view.body.distributions.find((d: { id: string }) => d.id === smallest.body.id).lines;
    expect(lines).toHaveLength(4);
    for (const line of lines) expect(line.amountCents).toBe(line.units);
    await owner.post(`/api/manage/distributions/${smallest.body.id}/cancel`).send({}).expect(200);
    expect(await balanceOf()).toBe(before);
  });

  it("writes every owner's line of a payout or a call in one statement", async () => {
    const linesWritten = (statements: string[], table: string) => statements.filter((sql) => sql.startsWith(`INSERT INTO ${table} `));
    let payoutId = "";
    const payout = await statementsDuring(test, async () => {
      const declared = await owner
        .post(`/api/manage/offerings/${offeringId}/distributions`)
        .send({ declaredOn: today(), totalCents: dollars(500), memo: "Counted", kind: "earnings" })
        .expect(201);
      payoutId = declared.body.id;
    });
    expect(linesWritten(payout, "distribution_lines")).toHaveLength(1);
    let callId = "";
    const call = await statementsDuring(test, async () => {
      const created = await owner
        .post(`/api/manage/offerings/${offeringId}/capital-calls`)
        .send({ calledOn: today(), dueOn: today(), totalCents: dollars(500), purpose: "Counted" })
        .expect(201);
      callId = created.body.id;
    });
    expect(linesWritten(call, "capital_call_lines")).toHaveLength(1);

    // The lines are what they always were: one for each of the four owners, largest first, adding up to the total.
    const view = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
    const holders: { userId: string; units: number }[] = view.body.holders;
    const expected = holders.map((holder) => ({ userId: holder.userId, units: holder.units, amountCents: (dollars(500) * holder.units) / 1_000 }));
    const strip = (lines: { userId: string; units: number; amountCents: number }[]) =>
      lines.map((line) => ({ userId: line.userId, units: line.units, amountCents: line.amountCents }));
    expect(strip(view.body.distributions.find((d: { id: string }) => d.id === payoutId).lines)).toEqual(expected);
    expect(strip(view.body.capitalCalls.find((c: { id: string }) => c.id === callId).lines)).toEqual(expected);
    const ids = await test.ctx.db.query(
      `SELECT id FROM distribution_lines WHERE distribution_id = $1 UNION ALL SELECT id FROM capital_call_lines WHERE capital_call_id = $2`,
      [payoutId, callId],
    );
    expect(new Set(ids.map((row) => row.id)).size).toBe(8);

    await owner.post(`/api/manage/distributions/${payoutId}/cancel`).send({}).expect(200);
    await owner.post(`/api/manage/capital-calls/${callId}/cancel`).send({}).expect(200);
  });

  it("raises a capital call pro rata and books money only when it arrives", async () => {
    const before = await balanceOf();
    const call = await owner
      .post(`/api/manage/offerings/${offeringId}/capital-calls`)
      .send({ calledOn: today(), dueOn: today(), totalCents: dollars(12_345), purpose: "Colic surgery" })
      .expect(201);
    expect(await balanceOf()).toBe(before);
    // Only one open call at a time.
    await owner
      .post(`/api/manage/offerings/${offeringId}/capital-calls`)
      .send({ calledOn: today(), dueOn: today(), totalCents: dollars(10), purpose: "Another one" })
      .expect(409);

    const view = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
    const lines: { id: string; userId: string; amountCents: number }[] = view.body.capitalCalls[0].lines;
    expect(lines.reduce((sum, line) => sum + line.amountCents, 0)).toBe(dollars(12_345));

    const statement = await alice.agent.get(`/api/portfolio/${offeringId}/statement`).expect(200);
    expect(statement.body.capitalCalls[0]).toMatchObject({ status: "due", purpose: "Colic surgery" });
    expect(statement.body.units).toBe(40);

    let received = 0;
    for (const line of lines) {
      if (line.userId === bob.id) {
        await owner.post(`/api/manage/capital-calls/${call.body.id}/lines/${line.id}`).send({ action: "waived" }).expect(200);
      } else {
        await owner
          .post(`/api/manage/capital-calls/${call.body.id}/lines/${line.id}`)
          .send({ action: "paid", paymentMethod: "wire", paymentReference: null })
          .expect(200);
        received += line.amountCents;
      }
    }
    expect(await balanceOf()).toBe(before + received);
    const settled = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
    expect(settled.body.capitalCalls[0].status).toBe("settled");
    await owner.post(`/api/manage/capital-calls/${call.body.id}/cancel`).send({}).expect(409);
  });

  it("does not let the stable waive its own part of a call", async () => {
    const call = await owner
      .post(`/api/manage/offerings/${offeringId}/capital-calls`)
      .send({ calledOn: today(), dueOn: today(), totalCents: dollars(1_000), purpose: "Feed and bedding" })
      .expect(201);
    const view = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
    const stableUserId: string = view.body.holders.find((holder: { isStable: boolean }) => holder.isStable).userId;
    const lines: { id: string; userId: string; amountCents: number }[] = view.body.capitalCalls.find((c: { id: string }) => c.id === call.body.id).lines;
    const stableLine = lines.find((line) => line.userId === stableUserId)!;
    expect(stableLine.amountCents).toBe(dollars(890));

    // Waiving it would leave the other owners to carry the cost: the stable holds 890 of the 1,000 shares.
    const before = await balanceOf();
    const refused = await owner.post(`/api/manage/capital-calls/${call.body.id}/lines/${stableLine.id}`).send({ action: "waived" }).expect(409);
    expect(refused.body.error.message).toBe("The stable's principals cannot waive their own part of a call.");
    const still = await owner.get(`/api/manage/offerings/${offeringId}`).expect(200);
    const stillOwed = still.body.capitalCalls.find((c: { id: string }) => c.id === call.body.id).lines.find((line: { id: string }) => line.id === stableLine.id);
    expect(stillOwed.status).toBe("due");

    // A member's part can still be waived, and the stable's own part paid.
    for (const line of lines) {
      const action = line.id === stableLine.id ? { action: "paid", paymentMethod: "wire", paymentReference: null } : { action: "waived" };
      await owner.post(`/api/manage/capital-calls/${call.body.id}/lines/${line.id}`).send(action).expect(200);
    }
    expect(await balanceOf()).toBe(before + dollars(890));
  });

  it("exports the owner list for the stewards without formulas", async () => {
    const csv = await owner.get(`/api/manage/offerings/${offeringId}/owners.csv`).expect(200);
    expect(csv.headers["content-type"]).toMatch(/text\/csv/);
    expect(csv.text.split("\r\n")[0]).toMatch(/^Owner,Email,Shares/);
    expect(csv.text).toMatch(/Alice Example,alice@example.test,40,4.0000,no,no/);
    await alice.agent.get(`/api/manage/offerings/${offeringId}/owners.csv`).expect(403);
  });
});

describe("wind-up", () => {
  it("takes a wind-up date only from the day the offering closed to today", async () => {
    const windUp = { reason: "sold", note: "Sold privately to another stable for a fair price." };
    const future = await owner
      .post(`/api/manage/offerings/${offeringId}/wind-up`)
      .send({ ...windUp, effectiveOn: daysFromToday(1) })
      .expect(400);
    expect(future.body.error.message).toBe("The wind-up date cannot be in the future.");
    expect(future.body.error.fields.effectiveOn).toBe("Use today's date or earlier");
    // The offering closed today, so yesterday is before the co-ownership began.
    const early = await owner
      .post(`/api/manage/offerings/${offeringId}/wind-up`)
      .send({ ...windUp, effectiveOn: daysFromToday(-1) })
      .expect(400);
    expect(early.body.error.message).toBe("The wind-up date is before the offering closed. A co-ownership cannot end before it began.");
    expect(early.body.error.fields.effectiveOn).toBe("Use the day the offering closed or later");
    const page = await owner.get(`/api/offerings/${slug}`).expect(200);
    expect(page.body.status).toBe("active");
  });

  it("needs the account emptied by a final distribution first", async () => {
    const windUp = { reason: "sold", note: "Sold privately to another stable for a fair price.", effectiveOn: today() };
    const early = await owner.post(`/api/manage/offerings/${offeringId}/wind-up`).send(windUp).expect(409);
    expect(early.body.error.message).toMatch(/still holds/);

    await owner
      .post(`/api/manage/offerings/${offeringId}/ledger`)
      .send({ entryDate: today(), category: "sale_proceeds", amountCents: dollars(45_000), memo: "Private sale", payee: null, documentUrl: null })
      .expect(201);
    const balance = await balanceOf();
    await owner
      .post(`/api/manage/offerings/${offeringId}/distributions`)
      .send({ declaredOn: today(), totalCents: balance - 100, memo: "Final", kind: "final" })
      .expect(409);
    const final = await owner
      .post(`/api/manage/offerings/${offeringId}/distributions`)
      .send({ declaredOn: today(), totalCents: balance, memo: "Sale proceeds and remaining reserve", kind: "final" })
      .expect(201);
    expect(await balanceOf()).toBe(0);

    const unpaid = await owner.post(`/api/manage/offerings/${offeringId}/wind-up`).send(windUp).expect(409);
    expect(unpaid.body.error.message).toMatch(/unpaid/);
    await owner.post(`/api/manage/distributions/${final.body.id}/pay`).send({ paymentMethod: "ach", paymentReference: null }).expect(200);
    await owner.post(`/api/manage/offerings/${offeringId}/wind-up`).send(windUp).expect(200);

    const page = await alice.agent.get(`/api/offerings/${slug}`).expect(200);
    expect(page.body.status).toBe("wound_up");
    expect(page.body.horse.status).toBe("sold");
    expect(page.body.windUp).toMatchObject({ reason: "sold", note: windUp.note });
    // The note is written for the owners: the public sees why and when, not what was said.
    const visitor = await request(test.app).get(`/api/offerings/${slug}`).expect(200);
    expect(visitor.body.windUp).toEqual({ reason: "sold", effectiveOn: today(), note: null });
    const data = await request(test.app).get(`/data/v1/horses/${slug}`).expect(200);
    expect(JSON.stringify(data.body)).not.toContain("Sold privately");
    // The books are closed for good.
    await owner
      .post(`/api/manage/offerings/${offeringId}/ledger`)
      .send({ entryDate: today(), category: "training", amountCents: 100, memo: "Late bill", payee: null, documentUrl: null })
      .expect(409);
  });

  it("leaves a ledger whose entries explain every cent", async () => {
    const rows = await test.ctx.db.query(`SELECT COALESCE(SUM(amount_cents), 0) AS balance, COUNT(*) AS n FROM ledger_entries WHERE offering_id = $1`, [
      offeringId,
    ]);
    expect(Number(rows[0]!.balance)).toBe(0);
    const paidOut = await test.ctx.db.query(
      `SELECT COALESCE(SUM(l.amount_cents), 0) AS paid, (SELECT COALESCE(SUM(total_cents), 0) FROM distributions WHERE offering_id = $1 AND status = 'paid') AS declared
         FROM distribution_lines l JOIN distributions d ON d.id = l.distribution_id
        WHERE d.offering_id = $1 AND l.status = 'paid'`,
      [offeringId],
    );
    expect(Number(paidOut[0]!.paid)).toBe(Number(paidOut[0]!.declared));
    const audit = await admin.get("/api/admin/audit").expect(200);
    const actions = new Set(audit.body.map((entry: { action: string }) => entry.action));
    for (const action of ["listing.create", "review.approve", "reservation.fund", "offering.close", "race.record", "distribution.declare", "offering.wind_up"]) {
      expect(actions.has(action)).toBe(true);
    }
  });
});
