/**
 * A horse's limit per member, counted through its stable, when the numbers
 * have moved since the offering: a listing still on sale whose payments can
 * be returned, and a racing horse whose shares have changed hands.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dollars, STABLE_SHARE_ACKNOWLEDGEMENT_KEYS, type ManageStableSharesDto, type StableFundDto } from "@sodapop/shared";
import { setState } from "../src/platform.ts";
import {
  ADMIN,
  acknowledgements,
  createTestApp,
  createVerifiedMember,
  createVerifiedStable,
  goLive,
  sampleListing,
  signIn,
  statementsDuring,
  type Agent,
  type TestApp,
} from "./helpers.ts";

type Stable = Awaited<ReturnType<typeof createVerifiedStable>>;
type Member = Awaited<ReturnType<typeof createVerifiedMember>>;

let test: TestApp;
let admin: Agent;

const fundTerms = {
  unitsTotal: 1_000,
  unitsRetained: 600,
  unitPriceCents: dollars(100),
  feeBps: 200,
  priceBasis: "The stable's part of its horses at their listed values, plus the cash it puts in.",
  useOfMoney: "A year of the stable's own costs and one more horse this spring.",
  minUnitsToClose: 50,
  maxUnitsPerMember: 100,
  closesOn: null,
  riskNotes: null,
};

/** The stable offers shares in itself, and SodaPop approves them. */
async function openStableShares(stable: Stable): Promise<{ fundId: string; slug: string; inviteCode: string }> {
  const created = await stable.agent.post(`/api/manage/stables/${stable.stableId}/shares`).send(fundTerms).expect(201);
  const fundId: string = created.body.id;
  await stable.agent.post(`/api/manage/stable-shares/${fundId}/submit`).send({}).expect(200);
  await admin.post(`/api/admin/stable-shares/${fundId}/review`).send({ decision: "approve", securitiesPath: "reg_cf" }).expect(200);
  const view = (await stable.agent.get(`/api/manage/stables/${stable.stableId}/shares`).expect(200)).body as ManageStableSharesDto;
  return { fundId, slug: view.stable.slug, inviteCode: view.current!.inviteCode! };
}

/** A member buys shares of a horse in its offering, and the stable records the payment. */
async function buyInOffering(stable: Stable, member: Member, offeringId: string, units: number): Promise<void> {
  const reserved = await member.agent.post(`/api/offerings/${offeringId}/reservations`).send({ units, acknowledgements }).expect(201);
  await stable.agent
    .post(`/api/manage/subscriptions/${reserved.body.id}/fund`)
    .send({ paymentMethod: "ach", paymentReference: null })
    .expect(200);
}

beforeAll(async () => {
  test = await createTestApp();
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
});

afterAll(async () => {
  await test.close();
});

describe("a stable's shares while one of its horses is still on sale", () => {
  let stable: Stable;
  let shares: Awaited<ReturnType<typeof openStableShares>>;
  let horse: { id: string; slug: string };
  let nell: Member;

  const page = async (member: Member) =>
    (await member.agent.get(`/api/stables/${shares.slug}/shares?invite=${shares.inviteCode}`).expect(200)).body as StableFundDto;
  const reserve = (member: Member, units: number) =>
    member.agent.post(`/api/stable-shares/${shares.fundId}/reservations`).send({ units, acknowledgements: [...STABLE_SHARE_ACKNOWLEDGEMENT_KEYS] });

  beforeAll(async () => {
    stable = await createVerifiedStable(test, admin, "onsale@example.test", "On Sale Stable");
    shares = await openStableShares(stable);
    // 1,000 shares, 49 a member, and 100 must be paid for before the listing can close.
    horse = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 100 }, "Half Sold"));
    for (const index of [0, 1, 2]) {
      const buyer = await createVerifiedMember(test, admin, `paid${index}@example.test`, `Paid ${index}`);
      await buyInOffering(stable, buyer, horse.id, 49);
    }
    nell = await createVerifiedMember(test, admin, "nell@example.test", "Nell Member");
  });

  it("counts every share the listing could still leave with the stable, whatever has been paid for so far", async () => {
    // 147 shares are paid for, but a payment can be returned until the listing closes. The listing can close on
    // 100, so the stable could still end up with 900 of the 1,000: 54 shares of the stable come to 48.6 of the
    // horse, and 55 would come to 49.5.
    const view = await page(nell);
    expect(view.horses.find((candidate) => candidate.slug === horse.slug)).toMatchObject({
      stableUnits: 900,
      stableUnitsSettled: false,
      offeringStatus: "live",
    });
    expect(view.viewer.room).toEqual({
      units: 54,
      reason: "Half Sold's limit of 49 shares per member, counting what you would own through the stable",
    });
    const tooMany = await reserve(nell, 55).expect(409);
    expect(tooMany.body.error.message).toMatch(/up to 54 more shares/);
    await reserve(nell, 54).expect(201);
    expect((await page(nell)).viewer.room?.units).toBe(0);
  });
});

describe("a horse's limit after its shares have changed hands", () => {
  let stable: Stable;
  let shares: Awaited<ReturnType<typeof openStableShares>>;
  let horse: { id: string; slug: string };
  /** Bought 49 shares in the offering and sold them all. */
  let seller: Member;
  /** Bought 49 shares from another owner. */
  let buyer: Member;
  /** Owns none, and has asked to buy 20. */
  let bidder: Member;

  const room = async (member: Member) =>
    ((await member.agent.get(`/api/stables/${shares.slug}/shares?invite=${shares.inviteCode}`).expect(200)).body as StableFundDto).viewer.room;
  const reserve = (member: Member, units: number) =>
    member.agent.post(`/api/stable-shares/${shares.fundId}/reservations`).send({ units, acknowledgements: [...STABLE_SHARE_ACKNOWLEDGEMENT_KEYS] });
  const order = (member: Member, body: Record<string, unknown>) => member.agent.post(`/api/offerings/${horse.id}/orders`).send(body);
  const limit = "Changed Hands's limit of 49 shares per member, counting what you would own through the stable";

  beforeAll(async () => {
    // Shares change hands on the practice market, which runs on sample data only.
    await setState(test.ctx.db, "demo_data", true);
    stable = await createVerifiedStable(test, admin, "hands@example.test", "Hands Stable");
    horse = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Changed Hands"), { securitiesPath: "reg_a" });
    seller = await createVerifiedMember(test, admin, "seller@example.test", "Sal Seller");
    await buyInOffering(stable, seller, horse.id, 49);
    for (const index of [0, 1, 2]) {
      const other = await createVerifiedMember(test, admin, `other${index}@example.test`, `Other ${index}`);
      await buyInOffering(stable, other, horse.id, 49);
    }
    // Members hold 196 of the 1,000 shares, so the stable holds 804.
    await stable.agent.post(`/api/manage/offerings/${horse.id}/close`).send({}).expect(200);
    shares = await openStableShares(stable);

    buyer = await createVerifiedMember(test, admin, "buyer@example.test", "Bea Buyer");
    await order(seller, { side: "sell", units: 49, limitPriceCents: dollars(70) }).expect(201);
    const bought = await order(buyer, { side: "buy", units: 49, limitPriceCents: dollars(72), insiderRole: null }).expect(201);
    expect(bought.body.unitsTraded).toBe(49);

    bidder = await createVerifiedMember(test, admin, "bidder@example.test", "Bo Bidder");
    const resting = await order(bidder, { side: "buy", units: 20, limitPriceCents: dollars(40), insiderRole: null }).expect(201);
    expect(resting.body.unitsTraded).toBe(0);
  });

  it("counts shares bought from another owner", async () => {
    // With 49 shares in their own name, any share of the stable would take them past the horse's limit.
    expect(await room(buyer)).toEqual({ units: 0, reason: limit });
    const refused = await reserve(buyer, 1).expect(409);
    expect(refused.body.error.message).toMatch(/You cannot reserve more shares in this stable/);
  });

  it("gives a member who sold their shares the room back", async () => {
    // Nothing in their own name any more: 60 shares of the stable come to 48.24 of the horse.
    expect(await room(seller)).toEqual({ units: 60, reason: limit });
    await reserve(seller, 61).expect(409);
    await reserve(seller, 60).expect(201);
  });

  it("counts shares a member has asked to buy and not yet bought", async () => {
    // 20 bid for leaves 29 under the limit: 36 shares of the stable come to 28.9 of the horse.
    expect(await room(bidder)).toEqual({ units: 36, reason: limit });
    await reserve(bidder, 37).expect(409);
    await reserve(bidder, 36).expect(201);
  });
});

describe("a member's room in a stable with several horses", () => {
  it("is worked out in the same number of statements however many horses the stable has", async () => {
    const stable = await createVerifiedStable(test, admin, "several@example.test", "Several Stable");
    const shares = await openStableShares(stable);
    const reserveOne = (member: Member) =>
      member.agent.post(`/api/stable-shares/${shares.fundId}/reservations`).send({ units: 1, acknowledgements: [...STABLE_SHARE_ACKNOWLEDGEMENT_KEYS] });

    await goLive(stable.agent, admin, sampleListing(stable.stableId, {}, "First Of Four"));
    // The stable's shares are offered by invitation: a member is let in by opening the link.
    const letIn = (member: Member) => member.agent.get(`/api/stables/${shares.slug}/shares?invite=${shares.inviteCode}`).expect(200);
    const early = await createVerifiedMember(test, admin, "early@example.test", "Early Member");
    await letIn(early);
    const withOneHorse = await statementsDuring(test, () => reserveOne(early).expect(201));

    for (const name of ["Second Of Four", "Third Of Four", "Fourth Of Four"]) {
      await goLive(stable.agent, admin, sampleListing(stable.stableId, {}, name));
    }
    const late = await createVerifiedMember(test, admin, "late@example.test", "Late Member");
    await letIn(late);
    const withFourHorses = await statementsDuring(test, () => reserveOne(late).expect(201));

    // The member's licences and their own shares in every horse are each read once, not once a horse.
    expect(withFourHorses.length).toBe(withOneHorse.length);
    expect(withFourHorses.filter((sql) => sql.includes("owner_licences")).length).toBe(1);
  });
});
