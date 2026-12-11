/**
 * A stable with owners of its own, some time after its shares were issued:
 * what moves between its account and its horses' books is decided by when a
 * record is made, never by the date typed on it, and its own fee is charged a
 * month at a time without ever coming to more than the yearly fee.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  dollars,
  formatFeeMonth,
  STABLE_SHARE_ACKNOWLEDGEMENT_KEYS,
  type ManageStableFundDto,
  type ManageStableSharesDto,
  type RaceSettlement,
  type StableAccountCategory,
  type StableShareStatementDto,
} from "@sodapop/shared";
import { findUserById } from "../src/auth.ts";
import { closeOffering } from "../src/services/closing.ts";
import { closeStableFund } from "../src/services/stableShares.ts";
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
  statementsDuring,
  today,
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
  feeBps: 500,
  priceBasis: "The stable's part of its horses at their listed values, plus the cash it puts in.",
  useOfMoney: "A year of the stable's own costs and one more horse this spring.",
  minUnitsToClose: 50,
  maxUnitsPerMember: 100,
  closesOn: null,
  riskNotes: null,
};

/** Noon in New York on a day of SodaPop's calendar. */
const noonOn = (date: string) => new Date(`${date}T17:00:00Z`);

async function officeOf(stable: Stable): Promise<ManageStableFundDto> {
  const view = (await stable.agent.get(`/api/manage/stables/${stable.stableId}/shares`).expect(200)).body as ManageStableSharesDto;
  return view.current!;
}

const entriesOf = async (stable: Stable, category: StableAccountCategory) =>
  (await officeOf(stable)).entries.filter((entry) => entry.category === category);

/** The stable offers shares in itself, and one member reserves and pays for some. They are not issued yet. */
async function sellShares(stable: Stable, member: Member, units: number, terms: typeof fundTerms): Promise<string> {
  const created = await stable.agent.post(`/api/manage/stables/${stable.stableId}/shares`).send(terms).expect(201);
  const fundId: string = created.body.id;
  await stable.agent.post(`/api/manage/stable-shares/${fundId}/submit`).send({}).expect(200);
  await admin.post(`/api/admin/stable-shares/${fundId}/review`).send({ decision: "approve", securitiesPath: "reg_cf" }).expect(200);
  const view = (await stable.agent.get(`/api/manage/stables/${stable.stableId}/shares`).expect(200)).body as ManageStableSharesDto;
  await member.agent.get(`/api/stables/${view.stable.slug}/shares?invite=${view.current!.inviteCode}`).expect(200);
  const reserved = await member.agent
    .post(`/api/stable-shares/${fundId}/reservations`)
    .send({ units, acknowledgements: [...STABLE_SHARE_ACKNOWLEDGEMENT_KEYS] })
    .expect(201);
  await stable.agent
    .post(`/api/manage/stable-reservations/${reserved.body.id}/fund`)
    .send({ paymentMethod: "ach", paymentReference: null })
    .expect(200);
  return fundId;
}

/** The stable sells shares in itself to one member, and they are issued at the moment given. */
async function issueShares(stable: Stable, member: Member, units: number, terms: typeof fundTerms, issuedAt: Date): Promise<string> {
  const fundId = await sellShares(stable, member, units, terms);
  const principal = (await findUserById(test.ctx.db, stable.id))!;
  await closeStableFund(test.ctx, principal, fundId, { asOf: issuedAt });
  return fundId;
}

/** A horse of 500 shares that closed on the day given, with the stable holding 445 and taking 10% of its purses. */
async function racingHorse(stable: Stable, name: string, closedOn: string | null): Promise<{ id: string; slug: string }> {
  const listing = sampleListing(stable.stableId, { unitsTotal: 500, unitsRetained: 100, minUnitsToClose: 50 }, name);
  const horse = await goLive(stable.agent, admin, { ...listing, raceTerms: { ...listing.raceTerms, managementFeeBps: 1_000 } });
  for (const units of [49, 6]) {
    const buyer = await createVerifiedMember(test, admin, `buyer${units}.${horse.slug}@example.test`, `Buyer of ${units}`);
    const reserved = await buyer.agent.post(`/api/offerings/${horse.id}/reservations`).send({ units, acknowledgements }).expect(201);
    await stable.agent
      .post(`/api/manage/subscriptions/${reserved.body.id}/fund`)
      .send({ paymentMethod: "ach", paymentReference: null })
      .expect(200);
  }
  if (closedOn) {
    const principal = (await findUserById(test.ctx.db, stable.id))!;
    await closeOffering(test.ctx, principal, horse.id, { asOf: noonOn(closedOn) });
  } else {
    await stable.agent.post(`/api/manage/offerings/${horse.id}/close`).send({}).expect(200);
  }
  return horse;
}

/** A horse's payout, declared with the date given. */
const declarePayout = async (stable: Stable, horse: { id: string }, declaredOn: string, memo: string): Promise<string> =>
  (
    await stable.agent
      .post(`/api/manage/offerings/${horse.id}/distributions`)
      .send({ declaredOn, totalCents: dollars(1_000), memo, kind: "earnings" })
      .expect(201)
  ).body.id;

const payPayout = (stable: Stable, distributionId: string) =>
  stable.agent.post(`/api/manage/distributions/${distributionId}/pay`).send({ paymentMethod: "ach", paymentReference: null }).expect(200);

/** A horse's call for $1,000, with the date given. */
const callForMoney = async (stable: Stable, horse: { id: string }, calledOn: string, purpose: string): Promise<string> =>
  (
    await stable.agent
      .post(`/api/manage/offerings/${horse.id}/capital-calls`)
      .send({ calledOn, dueOn: today(), totalCents: dollars(1_000), purpose })
      .expect(201)
  ).body.id;

/** The stable pays its own part of a horse's call, $890, and lets the other owners off theirs. */
async function settleCall(stable: Stable, horse: { id: string }, callId: string): Promise<void> {
  const view = await stable.agent.get(`/api/manage/offerings/${horse.id}`).expect(200);
  const lines: { id: string; userId: string; amountCents: number }[] = view.body.capitalCalls.find((call: { id: string }) => call.id === callId).lines;
  const own = lines.find((line) => line.userId === stable.id)!;
  expect(own.amountCents).toBe(dollars(890));
  await stable.agent
    .post(`/api/manage/capital-calls/${callId}/lines/${own.id}`)
    .send({ action: "paid", paymentMethod: "ach", paymentReference: null })
    .expect(200);
  for (const line of lines.filter((candidate) => candidate.id !== own.id)) {
    await stable.agent.post(`/api/manage/capital-calls/${callId}/lines/${line.id}`).send({ action: "waived" }).expect(200);
  }
}

/** A management fee of $500 the horse pays its stable, with the date given. */
const postManagementFee = async (stable: Stable, horse: { id: string }, entryDate: string, memo: string): Promise<string> =>
  (
    await stable.agent
      .post(`/api/manage/offerings/${horse.id}/ledger`)
      .send({ entryDate, category: "management_fee", amountCents: dollars(500), memo, payee: null, documentUrl: null })
      .expect(201)
  ).body.id;

beforeAll(async () => {
  test = await createTestApp();
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
});

afterAll(async () => {
  await test.close();
});

describe("money between a stable's account and its horses", () => {
  // The horse's offering closed 60 days ago. The stable's own shares were issued 30 days ago.
  const issuedOn = daysFromToday(-30);
  /** A date after the horse's offering closed and before the stable's shares were issued. */
  const earlier = daysFromToday(-45);
  let stable: Stable;
  let mel: Member;
  /** 500 shares, of which the stable holds 445. */
  let horse: { id: string; slug: string };
  let fundId: string;

  const balance = async () => (await officeOf(stable)).balanceCents;

  beforeAll(async () => {
    stable = await createVerifiedStable(test, admin, "account@example.test", "Account Stable");
    mel = await createVerifiedMember(test, admin, "mel@example.test", "Mel Member");
    horse = await racingHorse(stable, "Long Shot", daysFromToday(-60));
    // Mel holds 90 of the stable's 1,000 shares: $9,000 paid in.
    fundId = await issueShares(stable, mel, 90, fundTerms, noonOn(issuedOn));
    expect(await balance()).toBe(dollars(9_000));
  });

  it("works out an owner's part of a horse's money in whole cents", async () => {
    // $34,150 of purses and $34,150 of bills since the shares were issued. Mel's part is 90/1,000 of the stable's
    // 445/500: exactly $2,735.415 of each, which is $2,735.42 to the nearest cent.
    const entry = { entryDate: today(), amountCents: 3_415_000, payee: null, documentUrl: null };
    const since = (await mel.agent.get(`/api/portfolio/stables/${fundId}/statement`).expect(200)).body as StableShareStatementDto;
    const already = since.horses.find((candidate) => candidate.slug === horse.slug)!;
    expect(already).toMatchObject({ pursesSinceCents: 0, myPursesCents: 0, billsSinceCents: 0, myBillsCents: 0 });
    await stable.agent.post(`/api/manage/offerings/${horse.id}/ledger`).send({ ...entry, category: "purse", memo: "Purse money" }).expect(201);
    await stable.agent.post(`/api/manage/offerings/${horse.id}/ledger`).send({ ...entry, category: "training", memo: "A long campaign" }).expect(201);
    const statement = (await mel.agent.get(`/api/portfolio/stables/${fundId}/statement`).expect(200)).body as StableShareStatementDto;
    const part = statement.horses.find((candidate) => candidate.slug === horse.slug)!;
    expect(part.shares).toBeCloseTo(40.05, 6);
    expect(part).toMatchObject({ pursesSinceCents: 3_415_000, myPursesCents: 273_542, billsSinceCents: 3_415_000, myBillsCents: 273_542 });
  });

  it("credits the stable's part of a horse's payout whatever date is typed on it", async () => {
    const before = await balance();
    // Declared now, with a date from before the stable's shares were issued. The stable's line is paid either
    // way, so the money has to reach the account its owners share: 445 of 500 shares, $890.
    await payPayout(stable, await declarePayout(stable, horse, earlier, "Dated before the shares were issued"));
    expect(await balance()).toBe(before + dollars(890));
    // Nothing in the stable's account is dated before its shares were issued: the entry takes the issue day.
    expect((await entriesOf(stable, "horse_payout")).map((entry) => [entry.amountCents, entry.entryDate])).toEqual([[dollars(890), issuedOn]]);

    await payPayout(stable, await declarePayout(stable, horse, today(), "Dated today"));
    expect(await balance()).toBe(before + dollars(1_780));
    expect((await entriesOf(stable, "horse_payout")).map((entry) => [entry.amountCents, entry.entryDate])).toEqual([
      [dollars(890), today()],
      [dollars(890), issuedOn],
    ]);
  });

  it("brings a horse's management fee into the stable's account whatever date is typed on it", async () => {
    const before = await balance();
    const feeId = await postManagementFee(stable, horse, earlier, "Management, dated early");
    expect(await balance()).toBe(before + dollars(500));
    expect((await entriesOf(stable, "horse_fee")).map((entry) => [entry.amountCents, entry.entryDate])).toEqual([[dollars(500), issuedOn]]);

    // Corrected on the horse, corrected here too.
    await stable.agent.post(`/api/manage/ledger/${feeId}/reverse`).send({}).expect(201);
    expect(await balance()).toBe(before);

    // A race result dated before the issue: the stable's cut of the purse comes in as well.
    const recorded = await stable.agent
      .post(`/api/manage/offerings/${horse.id}/races`)
      .send({
        raceDate: earlier,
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
      })
      .expect(201);
    const settlement = recorded.body.settlement as RaceSettlement;
    const cut = -settlement.deductions.find((line) => line.category === "management_fee")!.amountCents;
    expect(cut).toBeGreaterThan(0);
    expect(await balance()).toBe(before + cut);
    for (const entry of await entriesOf(stable, "horse_fee")) expect(entry.entryDate >= issuedOn).toBe(true);
  });

  it("pays the stable's part of a horse's call from its account whatever date is typed on it", async () => {
    const before = await balance();
    await settleCall(stable, horse, await callForMoney(stable, horse, earlier, "Dated before the shares were issued"));
    // The stable's owners pay their part of the bill; the principals do not pay it for them out of their own pocket.
    expect(await balance()).toBe(before - dollars(890));
    expect((await entriesOf(stable, "horse_call")).map((entry) => [entry.amountCents, entry.entryDate])).toEqual([[-dollars(890), today()]]);
  });

  it("writes every owner's line of the stable's payout or call in one statement", async () => {
    const linesWritten = (statements: string[], table: string) => statements.filter((sql) => sql.startsWith(`INSERT INTO ${table} `));
    let payoutId = "";
    const payout = await statementsDuring(test, async () => {
      const declared = await stable.agent
        .post(`/api/manage/stable-shares/${fundId}/payouts`)
        .send({ declaredOn: today(), totalCents: dollars(1_000), memo: "Counted" })
        .expect(201);
      payoutId = declared.body.id;
    });
    expect(linesWritten(payout, "stable_fund_payout_lines")).toHaveLength(1);
    let callId = "";
    const call = await statementsDuring(test, async () => {
      const created = await stable.agent
        .post(`/api/manage/stable-shares/${fundId}/calls`)
        .send({ calledOn: today(), dueOn: today(), totalCents: dollars(1_000), purpose: "Counted" })
        .expect(201);
      callId = created.body.id;
    });
    expect(linesWritten(call, "stable_fund_call_lines")).toHaveLength(1);

    // The lines are what they always were: the principals' and then Mel's, adding up to the total.
    const office = await officeOf(stable);
    const expected = [
      ["Account Stable Owner", 910, dollars(910)],
      ["Mel Member", 90, dollars(90)],
    ];
    expect(office.payouts.find((candidate) => candidate.id === payoutId)!.lines.map((line) => [line.name, line.units, line.amountCents])).toEqual(expected);
    expect(office.calls.find((candidate) => candidate.id === callId)!.lines.map((line) => [line.name, line.units, line.amountCents])).toEqual(expected);
    const ids = await test.ctx.db.query(
      `SELECT id FROM stable_fund_payout_lines WHERE payout_id = $1 UNION ALL SELECT id FROM stable_fund_call_lines WHERE call_id = $2`,
      [payoutId, callId],
    );
    expect(new Set(ids.map((row) => row.id)).size).toBe(4);

    await stable.agent.post(`/api/manage/stable-payouts/${payoutId}/cancel`).send({}).expect(200);
    await stable.agent.post(`/api/manage/stable-calls/${callId}/cancel`).send({}).expect(200);
  });
});

describe("the day a stable's shares are issued", () => {
  it("leaves with the principals what a horse declared earlier that day, and takes in what it declares afterwards", async () => {
    const stable = await createVerifiedStable(test, admin, "issueday@example.test", "Issue Day Stable");
    const horse = await racingHorse(stable, "Same Day", null);
    const omar = await createVerifiedMember(test, admin, "omar@example.test", "Omar Member");
    const fundId = await sellShares(stable, omar, 90, fundTerms);

    // In the morning, before the stable's shares are issued: the horse declares a payout, pays the stable a
    // management fee and calls for money. All three carry today's date.
    const morningPayout = await declarePayout(stable, horse, today(), "Declared before the shares were issued");
    const morningFee = await postManagementFee(stable, horse, today(), "Management, before the shares were issued");
    const morningCall = await callForMoney(stable, horse, today(), "Called before the shares were issued");

    await stable.agent.post(`/api/manage/stable-shares/${fundId}/close`).send({}).expect(200);
    const paidIn = dollars(9_000);
    expect((await officeOf(stable)).balanceCents).toBe(paidIn);

    // Settled after the issue, but made before it: that money was the principals' to receive and to pay when the
    // price of a share was set, so none of it goes through the account the new owners share.
    await payPayout(stable, morningPayout);
    await settleCall(stable, horse, morningCall);
    await stable.agent.post(`/api/manage/ledger/${morningFee}/reverse`).send({}).expect(201);
    let office = await officeOf(stable);
    expect(office.entries.map((entry) => entry.category)).toEqual(["paid_in"]);
    expect(office.balanceCents).toBe(paidIn);

    // The same three things done after the issue, with the same date, all go through the account.
    await payPayout(stable, await declarePayout(stable, horse, today(), "Declared after the shares were issued"));
    await postManagementFee(stable, horse, today(), "Management, after the shares were issued");
    await settleCall(stable, horse, await callForMoney(stable, horse, today(), "Called after the shares were issued"));
    office = await officeOf(stable);
    expect(office.entries.map((entry) => [entry.category, entry.amountCents, entry.entryDate])).toEqual([
      ["horse_call", -dollars(890), today()],
      ["horse_fee", dollars(500), today()],
      ["horse_payout", dollars(890), today()],
      ["paid_in", paidIn, today()],
    ]);
    expect(office.balanceCents).toBe(paidIn + dollars(500));
  });
});

describe("what a horse has spent since a stable's shares were issued", () => {
  it("leaves out the correction of a bill from before they were issued", async () => {
    const stable = await createVerifiedStable(test, admin, "since@example.test", "Since Stable");
    const horse = await racingHorse(stable, "Old Bill", daysFromToday(-30));
    const nell = await createVerifiedMember(test, admin, "nell@example.test", "Nell Member");
    const postBill = async (entryDate: string, amountCents: number, memo: string): Promise<string> =>
      (
        await stable.agent
          .post(`/api/manage/offerings/${horse.id}/ledger`)
          .send({ entryDate, category: "veterinary", amountCents, memo, payee: null, documentUrl: null })
          .expect(201)
      ).body.id;
    const billsSince = async (fundId: string): Promise<number> => {
      const statement = (await nell.agent.get(`/api/portfolio/stables/${fundId}/statement`).expect(200)).body as StableShareStatementDto;
      return statement.horses.find((part) => part.slug === horse.slug)!.billsSinceCents;
    };

    const earlier = await postBill(daysFromToday(-20), dollars(1_000), "The vet, before the stable's shares were issued");
    const fundId = await issueShares(stable, nell, 100, fundTerms, noonOn(daysFromToday(-10)));
    const later = await postBill(daysFromToday(-5), dollars(300), "The vet, after the stable's shares were issued");
    expect(await billsSince(fundId)).toBe(dollars(300));

    // The earlier bill is corrected today. The horse did not get $1,000 back since the shares were issued.
    await stable.agent.post(`/api/manage/ledger/${earlier}/reverse`).send({}).expect(201);
    expect(await billsSince(fundId)).toBe(dollars(300));

    // A bill from after the issue and its correction cancel.
    await stable.agent.post(`/api/manage/ledger/${later}/reverse`).send({}).expect(201);
    expect(await billsSince(fundId)).toBe(0);
  });
});

describe("the stable's fee, a month at a time", () => {
  // Issued on the last day of the month, twelve months before this one: 31 December for a test run in December.
  const thisMonth = today().slice(0, 7);
  const issuedOn = new Date(Date.UTC(Number(thisMonth.slice(0, 4)), Number(thisMonth.slice(5, 7)) - 12, 0)).toISOString().slice(0, 10);
  const issueMonth = issuedOn.slice(0, 7);
  const daysInIssueMonth = Number(issuedOn.slice(8, 10));
  /** One day of the issue month, at $366 a year. */
  const firstFee = Math.floor(36_600 / (12 * daysInIssueMonth));
  let stable: Stable;
  let fundId: string;

  const charge = (month: string) => stable.agent.post(`/api/manage/stable-shares/${fundId}/fees`).send({ month });

  beforeAll(async () => {
    stable = await createVerifiedStable(test, admin, "year@example.test", "Year Stable");
    const nina = await createVerifiedMember(test, admin, "nina@example.test", "Nina Member");
    // 61 shares at $120: $7,320 paid in. At 5% that is $366 a year, $30.50 for a typical month.
    fundId = await issueShares(stable, nina, 61, { ...fundTerms, unitPriceCents: dollars(120) }, noonOn(issuedOn));
  });

  it("offers each month once it has ended, and the first one by the day", async () => {
    const office = await officeOf(stable);
    expect(office.fund.closing).toMatchObject({ paidInCents: dollars(7_320), feeYearlyCents: 36_600, feeMonthlyCents: 3_050 });
    const months = office.feeMonths;
    // The month the shares were issued in and the eleven whole months since. The month still running is not offered.
    expect(months).toHaveLength(12);
    expect(months[0]).toEqual({
      month: issueMonth,
      label: formatFeeMonth(issueMonth),
      amountCents: firstFee,
      charged: false,
      days: { charged: 1, inMonth: daysInIssueMonth },
    });
    for (const month of months.slice(1)) expect(month).toMatchObject({ amountCents: 3_050, charged: false, days: null });
    expect(months.some((month) => month.month === thisMonth)).toBe(false);
    expect(months.at(-1)!.month < thisMonth).toBe(true);
  });

  it("refuses the month still running, and any month the stable had no owners in", async () => {
    const running = await charge(thisMonth).expect(400);
    expect(running.body.error.message).toBe(`${formatFeeMonth(thisMonth)} is not over yet. A month's fee can be charged once the month has ended.`);
    const before = await charge("2020-01").expect(400);
    expect(before.body.error.message).toBe("Pick a month that has ended, starting with the month the shares were issued in.");
    await charge("3000-01").expect(400);
    expect((await officeOf(stable)).balanceCents).toBe(dollars(7_320));
  });

  it("never charges more than the yearly fee, however many months are charged at once", async () => {
    const months = (await officeOf(stable)).feeMonths.map((month) => month.month);
    for (const month of months) await charge(month).expect(201);
    const office = await officeOf(stable);
    const fees = office.entries.filter((entry) => entry.category === "stable_fee");
    const charged = -fees.reduce((sum, entry) => sum + entry.amountCents, 0);
    // One day of the first month and eleven whole months: less than the $366 a full year costs.
    expect(charged).toBe(firstFee + 11 * 3_050);
    expect(charged).toBeLessThanOrEqual(36_600);
    expect(office.balanceCents).toBe(dollars(7_320) - charged);
    expect(office.feeMonths.every((month) => month.charged)).toBe(true);
    // Each fee is dated the last day of its month.
    const first = fees.find((entry) => entry.entryDate === issuedOn)!;
    expect(first.amountCents).toBe(-firstFee);
    expect(first.memo).toBe(
      `The stable's fee for ${formatFeeMonth(issueMonth)}, for 1 of its ${daysInIssueMonth} days from the day the shares were issued: 5% a year of $7,320 paid in`,
    );
    expect(fees.every((entry) => entry.entryDate < today() && entry.entryDate >= issuedOn)).toBe(true);
  });

  it("charges a month once, and again only after the charge is reversed", async () => {
    const already = await charge(issueMonth).expect(409);
    expect(already.body.error.message).toBe(`The fee for ${formatFeeMonth(issueMonth)} is already on the books.`);
    const before = (await officeOf(stable)).balanceCents;
    const first = (await officeOf(stable)).entries.find((entry) => entry.category === "stable_fee" && entry.entryDate === issuedOn)!;
    await stable.agent.post(`/api/manage/stable-entries/${first.id}/reverse`).send({}).expect(200);
    await stable.agent.post(`/api/manage/stable-entries/${first.id}/reverse`).send({}).expect(409);
    expect((await officeOf(stable)).feeMonths[0]).toMatchObject({ month: issueMonth, charged: false, amountCents: firstFee });
    await charge(issueMonth).expect(201);
    expect((await officeOf(stable)).balanceCents).toBe(before);
  });
});
