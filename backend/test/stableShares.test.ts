/**
 * Shares in a stable: a stable sells shares in itself, by invitation only, so
 * members own part of all its horses through it. Limits on each horse count
 * what a member owns through the stable, fees are charged once, and owners of
 * the stable have no vote on any horse's races.
 */

import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  dollars,
  STABLE_SHARE_ACKNOWLEDGEMENT_KEYS,
  type ManageStableSharesDto,
  type StableFundDto,
  type StableShareStatementDto,
} from "@sodapop/shared";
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
  today,
  type Agent,
  type TestApp,
} from "./helpers.ts";

let test: TestApp;
let admin: Agent;
let stable: Awaited<ReturnType<typeof createVerifiedStable>>;
let stableSlug: string;
/** Racing, the stable holds 800 of its 1,000 shares. */
let oldHand: { id: string; slug: string };
let ana: Awaited<ReturnType<typeof createVerifiedMember>>;
let bob: Awaited<ReturnType<typeof createVerifiedMember>>;
let carol: Awaited<ReturnType<typeof createVerifiedMember>>;
let dave: Awaited<ReturnType<typeof createVerifiedMember>>;
let fundId: string;
let inviteCode: string;

const terms = {
  unitsTotal: 1_000,
  unitsRetained: 600,
  unitPriceCents: dollars(120),
  feeBps: 200,
  priceBasis: "The stable's part of its horses at their listed values, plus the cash it puts in.",
  useOfMoney: "Claiming two more horses this spring and a year of the stable's own costs.",
  minUnitsToClose: 50,
  maxUnitsPerMember: 100,
  closesOn: null,
  riskNotes: null,
};

const stableAcks = [...STABLE_SHARE_ACKNOWLEDGEMENT_KEYS];

async function fundPage(agent?: Agent, invite?: string, expectStatus = 200): Promise<StableFundDto> {
  const query = invite ? `?invite=${invite}` : "";
  const response = await (agent ?? request(test.app)).get(`/api/stables/${stableSlug}/shares${query}`).expect(expectStatus);
  return response.body as StableFundDto;
}

async function office(): Promise<ManageStableSharesDto> {
  return (await stable.agent.get(`/api/manage/stables/${stable.stableId}/shares`).expect(200)).body as ManageStableSharesDto;
}

const reserve = (agent: Agent, units: number) =>
  agent.post(`/api/stable-shares/${fundId}/reservations`).send({ units, acknowledgements: stableAcks });

beforeAll(async () => {
  test = await createTestApp();
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
  stable = await createVerifiedStable(test, admin, "fund@example.test", "Fund Stable");
  stableSlug = (await stable.agent.get("/api/my/stables").expect(200)).body[0].slug;
  ana = await createVerifiedMember(test, admin, "ana@example.test", "Ana Example");
  bob = await createVerifiedMember(test, admin, "bob@example.test", "Bob Example");
  carol = await createVerifiedMember(test, admin, "carol@example.test", "Carol Example");
  dave = await createVerifiedMember(test, admin, "dave@example.test", "Dave Example");

  // A horse that has closed: Bob bought 200 shares, so the stable holds 800.
  oldHand = await goLive(stable.agent, admin, sampleListing(stable.stableId, {}, "Old Hand"));
  const bought = await bob.agent.post(`/api/offerings/${oldHand.id}/reservations`).send({ units: 49, acknowledgements }).expect(201);
  await stable.agent.post(`/api/manage/subscriptions/${bought.body.id}/fund`).send({ paymentMethod: "ach", paymentReference: null }).expect(200);
  // Bob is limited to 49; others make up the rest of the 200.
  for (const [index, units] of [49, 49, 49, 4].entries()) {
    const member = await createVerifiedMember(test, admin, `filler${index}@example.test`, `Filler ${index}`);
    const reserved = await member.agent.post(`/api/offerings/${oldHand.id}/reservations`).send({ units, acknowledgements }).expect(201);
    await stable.agent
      .post(`/api/manage/subscriptions/${reserved.body.id}/fund`)
      .send({ paymentMethod: "ach", paymentReference: null })
      .expect(200);
  }
  await stable.agent.post(`/api/manage/offerings/${oldHand.id}/close`).send({}).expect(200);
});

afterAll(async () => {
  await test.close();
});

describe("offering shares in a stable", () => {
  it("checks the terms and allows one offering per stable", async () => {
    await stable.agent
      .post(`/api/manage/stables/${stable.stableId}/shares`)
      .send({ ...terms, unitsRetained: 1_000 })
      .expect(400);
    await stable.agent
      .post(`/api/manage/stables/${stable.stableId}/shares`)
      .send({ ...terms, feeBps: 600 })
      .expect(400);
    const created = await stable.agent.post(`/api/manage/stables/${stable.stableId}/shares`).send(terms).expect(201);
    fundId = created.body.id;
    await stable.agent.post(`/api/manage/stables/${stable.stableId}/shares`).send(terms).expect(409);
    // Nobody else can run it.
    await ana.agent.put(`/api/manage/stable-shares/${fundId}`).send(terms).expect(404);
    await ana.agent.get(`/api/manage/stables/${stable.stableId}/shares`).expect(404);
  });

  it("shows the stable what a share would be a share of", async () => {
    const view = await office();
    expect(view.current?.fund.status).toBe("draft");
    const horse = view.horses.find((candidate) => candidate.slug === oldHand.slug)!;
    expect(horse).toMatchObject({ stableUnits: 800, stableUnitsSettled: true, offeringStatus: "active" });
    expect(view.current?.fund.terms).toMatchObject({
      unitsOffered: 400,
      raiseIfSoldCents: dollars(48_000),
      feeYearlyIfSoldCents: dollars(960),
      feeMonthlyIfSoldCents: dollars(80),
    });
  });

  it("stays hidden until SodaPop approves it, and then only by invitation", async () => {
    await fundPage(undefined, undefined, 404);
    await fundPage(ana.agent, undefined, 404);
    expect((await fundPage(stable.agent)).status).toBe("draft");

    await stable.agent.post(`/api/manage/stable-shares/${fundId}/submit`).send({}).expect(200);
    const overview = await admin.get("/api/admin/overview").expect(200);
    expect(overview.body.stableFundsToReview.map((item: { id: string }) => item.id)).toContain(fundId);

    await admin.post(`/api/admin/stable-shares/${fundId}/review`).send({ decision: "approve" }).expect(400);
    await admin.post(`/api/admin/stable-shares/${fundId}/review`).send({ decision: "approve", securitiesPath: "reg_cf" }).expect(200);
    const view = await office();
    expect(view.current?.fund.status).toBe("live");
    inviteCode = view.current!.inviteCode!;
    expect(inviteCode).toBeTruthy();

    await fundPage(undefined, undefined, 404);
    await fundPage(ana.agent, undefined, 404);
    await fundPage(ana.agent, "not-the-code-at-all-1234", 404);
    const visitor = await fundPage(undefined, inviteCode);
    expect(visitor.viewer).toMatchObject({ canReserve: false, canManage: false });
  });

  it("limits each member by every horse's limit, counted through the stable", async () => {
    const page = await fundPage(ana.agent, inviteCode);
    expect(page.viewer.canReserve).toBe(true);
    // Old Hand allows 49 shares a member; through 800 of its shares, 61 shares of the stable come to 48.8.
    expect(page.viewer.room).toEqual({
      units: 61,
      reason: "Old Hand's limit of 49 shares per member, counting what you would own through the stable",
    });
    // Remembered: the link is needed only once.
    await fundPage(ana.agent);

    const tooMany = await reserve(ana.agent, 62).expect(409);
    expect(tooMany.body.error.message).toMatch(/up to 61 more shares/);
    await reserve(ana.agent, 61).expect(201);
    expect((await fundPage(ana.agent)).viewer.room?.units).toBe(0);
    // The stable keeps its principals' shares; it does not reserve its own.
    await reserve(stable.agent, 1).expect(409);
  });

  it("will not list a horse that would put an owner of the stable over its limit", async () => {
    // With only 100 shares needed to close, the stable could end up with 900: Ana's part would be 54.9.
    const listing = await stable.agent
      .post("/api/manage/listings")
      .send(sampleListing(stable.stableId, { minUnitsToClose: 100 }, "Too Close"))
      .expect(201);
    await stable.agent.post(`/api/manage/listings/${listing.body.id}/submit`).send({}).expect(200);
    const refused = await admin
      .post(`/api/admin/offerings/${listing.body.id}/review`)
      .send({ decision: "approve", securitiesPath: "reg_cf", licensingThresholdBps: 500 })
      .expect(409);
    expect(refused.body.error.message).toMatch(/One owner of Fund Stable would own more of Too Close/);

    // Needing 400 to close, the stable holds at most 600: Ana's part is 36.6, and she has room for 12 in her own name.
    const roomy = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 400 }, "Room Enough"));
    const over = await ana.agent.post(`/api/offerings/${roomy.id}/reservations`).send({ units: 13, acknowledgements }).expect(409);
    expect(over.body.error.message).toMatch(/you own the same as 36.6 of its shares, so you can reserve up to 12 more/);
    await ana.agent.post(`/api/offerings/${roomy.id}/reservations`).send({ units: 12, acknowledgements }).expect(201);

    const page = await fundPage(ana.agent);
    const horse = page.horses.find((candidate) => candidate.slug === roomy.slug)!;
    expect(horse).toMatchObject({ stableUnits: 600, stableUnitsSettled: false, offeringStatus: "live" });
  });

  it("records payment only for verified members, and lets the stable refund", async () => {
    await fundPage(carol.agent, inviteCode);
    const carols = await reserve(carol.agent, 40).expect(201);

    const eve = await signUp(test.app, "eve@example.test", "Eve Unverified");
    await fundPage(eve.agent, inviteCode);
    const eves = await reserve(eve.agent, 5).expect(201);
    const refused = await stable.agent
      .post(`/api/manage/stable-reservations/${eves.body.id}/fund`)
      .send({ paymentMethod: "ach", paymentReference: null })
      .expect(409);
    expect(refused.body.error.message).toMatch(/identity has not been verified/);
    await eve.agent.post(`/api/stable-reservations/${eves.body.id}/cancel`).send({}).expect(200);

    await fundPage(dave.agent, inviteCode);
    const daves = await reserve(dave.agent, 10).expect(201);
    await stable.agent
      .post(`/api/manage/stable-reservations/${daves.body.id}/fund`)
      .send({ paymentMethod: "wire", paymentReference: "W-1" })
      .expect(200);
    await dave.agent.post(`/api/stable-reservations/${daves.body.id}/cancel`).send({}).expect(409);
    await stable.agent.post(`/api/manage/stable-reservations/${daves.body.id}/refund`).send({ reason: "Changed his mind" }).expect(200);

    const view = await office();
    const anas = view.current!.reservations.find((row) => row.userId === ana.id)!;
    for (const id of [anas.id, carols.body.id]) {
      await stable.agent.post(`/api/manage/stable-reservations/${id}/fund`).send({ paymentMethod: "ach", paymentReference: null }).expect(200);
    }
    const statuses = Object.fromEntries((await office()).current!.reservations.map((row) => [row.name, row.status]));
    expect(statuses).toEqual({ "Ana Example": "funded", "Carol Example": "funded", "Dave Example": "refunded", "Eve Unverified": "cancelled" });
  });

  it("issues the shares at closing and opens the stable's account with the money paid in", async () => {
    const closed = await stable.agent.post(`/api/manage/stable-shares/${fundId}/close`).send({}).expect(200);
    expect(closed.body).toMatchObject({
      unitsSold: 101,
      unitsKeptByPrincipals: 899,
      paidInCents: dollars(12_120),
      feeYearlyCents: dollars(242.4),
      feeMonthlyCents: dollars(20.2),
    });
    const view = await office();
    expect(view.current!.balanceCents).toBe(dollars(12_120));
    expect(view.current!.owners.map((owner) => [owner.name, owner.units, owner.isPrincipal])).toEqual([
      ["Fund Stable Owner", 899, true],
      ["Ana Example", 61, false],
      ["Carol Example", 40, false],
    ]);
    // The link no longer lets anyone new in; owners still see the page.
    const frank = await createVerifiedMember(test, admin, "frank@example.test", "Frank Late");
    await fundPage(frank.agent, inviteCode, 404);
    expect((await fundPage(ana.agent)).viewer).toMatchObject({ unitsHeld: 61, canReserve: false });
    await stable.agent.post(`/api/manage/stable-shares/${fundId}/withdraw`).send({}).expect(409);
  });
});

describe("the stable's account", () => {
  it("takes in the stable's part of its horses' payouts and pays its part of their calls", async () => {
    const declared = await stable.agent
      .post(`/api/manage/offerings/${oldHand.id}/distributions`)
      .send({ declaredOn: today(), totalCents: dollars(1_000), memo: "Spring payout", kind: "earnings" })
      .expect(201);
    await stable.agent.post(`/api/manage/distributions/${declared.body.id}/pay`).send({ paymentMethod: "ach", paymentReference: null }).expect(200);

    const call = await stable.agent
      .post(`/api/manage/offerings/${oldHand.id}/capital-calls`)
      .send({ calledOn: today(), dueOn: today(), totalCents: dollars(500), purpose: "Vet bills" })
      .expect(201);
    const horse = await stable.agent.get(`/api/manage/offerings/${oldHand.id}`).expect(200);
    const stableLine = horse.body.capitalCalls[0].lines.find((line: { userId: string }) => line.userId === stable.id);
    expect(stableLine.amountCents).toBe(dollars(400));
    await stable.agent
      .post(`/api/manage/capital-calls/${call.body.id}/lines/${stableLine.id}`)
      .send({ action: "paid", paymentMethod: "ach", paymentReference: null })
      .expect(200);

    const view = await office();
    const byCategory = (category: string) => view.current!.entries.filter((entry) => entry.category === category);
    expect(byCategory("horse_payout").map((entry) => entry.amountCents)).toEqual([dollars(800)]);
    expect(byCategory("horse_call").map((entry) => entry.amountCents)).toEqual([-dollars(400)]);
    expect(byCategory("horse_payout")[0]).toMatchObject({ horseName: "Old Hand", reversible: false });
    expect(view.current!.balanceCents).toBe(dollars(12_120 + 800 - 400));
  });

  it("charges management fees once: a horse's fee to the stable comes into the stable's account", async () => {
    const before = (await office()).current!.balanceCents;
    const fee = await stable.agent
      .post(`/api/manage/offerings/${oldHand.id}/ledger`)
      .send({ entryDate: today(), category: "management_fee", amountCents: dollars(250), memo: "Management, this month", payee: null, documentUrl: null })
      .expect(201);
    let view = await office();
    expect(view.current!.balanceCents).toBe(before + dollars(250));
    expect(view.current!.entries[0]).toMatchObject({ category: "horse_fee", amountCents: dollars(250), reversible: false });

    // Corrected on the horse, corrected here too.
    await stable.agent.post(`/api/manage/ledger/${fee.body.id}/reverse`).send({}).expect(201);
    view = await office();
    expect(view.current!.balanceCents).toBe(before);
    // Reversed where it came from, not here.
    const mirrored = view.current!.entries.find((entry) => entry.category === "horse_fee" && entry.amountCents > 0)!;
    await stable.agent.post(`/api/manage/stable-entries/${mirrored.id}/reverse`).send({}).expect(409);
  });

  it("has no fee to charge until a month has ended, and takes the stable's own costs", async () => {
    // The shares were issued today. The fee for this month can be charged once the month is over, for the days
    // from today to its end, so for now there is nothing to charge.
    const view = await office();
    const month = today().slice(0, 7);
    expect(view.current!.feeMonths).toEqual([]);
    const running = await stable.agent.post(`/api/manage/stable-shares/${fundId}/fees`).send({ month }).expect(400);
    expect(running.body.error.message).toMatch(/is not over yet\. A month's fee can be charged once the month has ended\.$/);
    await stable.agent.post(`/api/manage/stable-shares/${fundId}/fees`).send({ month: "2020-01" }).expect(400);
    expect((await office()).current!.entries.filter((entry) => entry.category === "stable_fee")).toEqual([]);

    await stable.agent
      .post(`/api/manage/stable-shares/${fundId}/entries`)
      .send({ entryDate: today(), category: "stable_cost", amountCents: dollars(100), memo: "Accountant" })
      .expect(201);
    await stable.agent
      .post(`/api/manage/stable-shares/${fundId}/entries`)
      .send({ entryDate: "2020-01-01", category: "stable_cost", amountCents: dollars(100), memo: "Too early" })
      .expect(400);
    await stable.agent
      .post(`/api/manage/stable-shares/${fundId}/entries`)
      .send({ entryDate: today(), category: "horse_payout", amountCents: dollars(100), memo: "Not by hand" })
      .expect(400);
    expect((await office()).current!.balanceCents).toBe(dollars(12_520 - 100));
  });

  it("refuses a payout or a call for money that comes to less than a cent a share", async () => {
    // The stable has 1,000 shares, so under $10 cannot be shared out fairly: the odd cents all go to the largest owners.
    const before = (await office()).current!;
    const payout = await stable.agent
      .post(`/api/manage/stable-shares/${fundId}/payouts`)
      .send({ declaredOn: today(), totalCents: 999, memo: "A little each" })
      .expect(400);
    expect(payout.body.error.message).toBe("A payout has to come to at least one cent a share: $10 for the stable's 1,000 shares.");
    expect(payout.body.error.fields.totalCents).toBe("Enter at least $10");
    const call = await stable.agent
      .post(`/api/manage/stable-shares/${fundId}/calls`)
      .send({ calledOn: today(), dueOn: today(), totalCents: 999, purpose: "Small change" })
      .expect(400);
    expect(call.body.error.message).toBe("A call for money has to come to at least one cent a share: $10 for the stable's 1,000 shares.");
    expect(call.body.error.fields.totalCents).toBe("Enter at least $10");
    const after = (await office()).current!;
    expect(after.balanceCents).toBe(before.balanceCents);
    expect(after.payouts).toEqual([]);
    expect(after.calls).toEqual([]);
  });

  it("pays owners in proportion to their shares, one payout at a time", async () => {
    const payout = await stable.agent
      .post(`/api/manage/stable-shares/${fundId}/payouts`)
      .send({ declaredOn: today(), totalCents: dollars(1_000), memo: "First payout" })
      .expect(201);
    await stable.agent
      .post(`/api/manage/stable-shares/${fundId}/payouts`)
      .send({ declaredOn: today(), totalCents: dollars(10), memo: "Another" })
      .expect(409);
    await stable.agent
      .post(`/api/manage/stable-shares/${fundId}/payouts`)
      .send({ declaredOn: today(), totalCents: dollars(1_000_000), memo: "Too much" })
      .expect(409);
    let view = await office();
    expect(view.current!.payouts[0]!.lines.map((line) => [line.name, line.amountCents])).toEqual([
      ["Fund Stable Owner", dollars(899)],
      ["Ana Example", dollars(61)],
      ["Carol Example", dollars(40)],
    ]);
    await stable.agent.post(`/api/manage/stable-payouts/${payout.body.id}/pay`).send({ paymentMethod: "ach", paymentReference: null }).expect(200);
    await stable.agent.post(`/api/manage/stable-payouts/${payout.body.id}/cancel`).send({}).expect(409);
    view = await office();
    expect(view.current!.payouts[0]!.status).toBe("paid");
    expect(view.current!.balanceCents).toBe(dollars(12_520 - 100 - 1_000));
  });

  it("asks owners for more money, and the principals cannot let themselves off", async () => {
    const call = await stable.agent
      .post(`/api/manage/stable-shares/${fundId}/calls`)
      .send({ calledOn: today(), dueOn: today(), totalCents: dollars(500), purpose: "Insurance for the barn" })
      .expect(201);
    const lines = (await office()).current!.calls[0]!.lines;
    expect(lines.map((line) => line.amountCents)).toEqual([dollars(449.5), dollars(30.5), dollars(20)]);
    const [principal, anas, carols] = lines;
    await stable.agent.post(`/api/manage/stable-calls/${call.body.id}/lines/${principal!.id}`).send({ action: "waived" }).expect(409);
    await stable.agent
      .post(`/api/manage/stable-calls/${call.body.id}/lines/${anas!.id}`)
      .send({ action: "paid", paymentMethod: "ach", paymentReference: null })
      .expect(200);
    await stable.agent.post(`/api/manage/stable-calls/${call.body.id}/lines/${carols!.id}`).send({ action: "waived" }).expect(200);
    await stable.agent
      .post(`/api/manage/stable-calls/${call.body.id}/lines/${principal!.id}`)
      .send({ action: "paid", paymentMethod: "ach", paymentReference: null })
      .expect(200);
    const view = await office();
    expect(view.current!.calls[0]!.status).toBe("settled");
    expect(view.current!.balanceCents).toBe(dollars(12_520 - 100 - 1_000 + 30.5 + 449.5));
  });
});

describe("owners of the stable", () => {
  it("see their part of each horse and of the account on their statement", async () => {
    const statement = (await ana.agent.get(`/api/portfolio/stables/${fundId}/statement`).expect(200)).body as StableShareStatementDto;
    expect(statement).toMatchObject({ units: 61, fraction: 0.061 });
    const oldHandPart = statement.horses.find((horse) => horse.slug === oldHand.slug)!;
    expect(oldHandPart.shares).toBeCloseTo(48.8, 6);
    expect(oldHandPart.fraction).toBeCloseTo(0.0488, 6);
    expect(statement.myBalanceCents).toBe(Math.floor((statement.balanceCents * 61) / 1_000));
    expect(statement.payouts.map((line) => [line.memo, line.amountCents, line.status])).toEqual([["First payout", dollars(61), "paid"]]);
    expect(statement.calls.map((line) => [line.purpose, line.amountCents, line.status])).toEqual([
      ["Insurance for the barn", dollars(30.5), "paid"],
    ]);
    // Only owners have a statement.
    await dave.agent.get(`/api/portfolio/stables/${fundId}/statement`).expect(404);
  });

  it("find their shares in the stable in their portfolio", async () => {
    const portfolio = await ana.agent.get("/api/portfolio").expect(200);
    expect(portfolio.body.stableShares).toEqual([
      expect.objectContaining({ fundId, status: "active", unitsHeld: 61, unitsTotal: 1_000, unitPriceCents: dollars(120), reservations: [] }),
    ]);
    const principal = await stable.agent.get("/api/portfolio").expect(200);
    expect(principal.body.stableShares).toEqual([]);
  });

  it("have no vote on a horse's races through the stable", async () => {
    const inDays = (days: number) => {
      const date = new Date(`${today()}T12:00:00Z`);
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10);
    };
    const option = (raceDate: string, raceNumber: number) => ({
      raceDate,
      track: "Test Downs",
      raceNumber,
      raceName: null,
      raceClass: "allowance",
      surface: "dirt",
      distance: "6 furlongs",
      purseCents: dollars(40_000),
      claimingPriceCents: null,
      conditions: null,
    });
    const vote = await stable.agent
      .post(`/api/manage/offerings/${oldHand.id}/race-votes`)
      .send({
        options: [option(inDays(6), 4), option(inDays(8), 2)],
        trainerPick: 0,
        closesAt: new Date(Date.now() + 48 * 3_600_000).toISOString(),
        note: null,
        eligibleAndFit: true,
      })
      .expect(201);
    const page = await bob.agent.get(`/api/offerings/${oldHand.slug}`).expect(200);
    const optionId = page.body.raceVotes[0].options[0].id;
    await bob.agent.post(`/api/race-votes/${vote.body.id}/ballot`).send({ optionId }).expect(200);
    const refused = await ana.agent.post(`/api/race-votes/${vote.body.id}/ballot`).send({ optionId }).expect(403);
    expect(refused.body.error.message).toMatch(/Only owners who held shares/);
  });
});
