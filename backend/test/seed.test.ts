/**
 * The sample data runs every service end to end, so it is checked like any
 * other set of books: everything must add up.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import {
  dollars,
  type ManageStableSharesDto,
  type OfferingDetailDto,
  type OfferingSummaryDto,
  type PortfolioDto,
  type StableDto,
  type StableFundDto,
  type StableShareStatementDto,
  type StatementDto,
} from "@sodapop/shared";
import { findOfferingRow } from "../src/offerings/read.ts";
import { DEMO_ACCOUNTS, seedDemo } from "../src/seed/demo.ts";
import { lockOffering } from "../src/services/common.ts";
import { bookValuePerShare, loadValueHistory } from "../src/services/value.ts";
import { ADMIN, createTestApp, signIn, type TestApp } from "./helpers.ts";

const DEMO_PASSWORD = "sodapop-demo-2026";
let test: TestApp;

beforeAll(async () => {
  test = await createTestApp();
  expect(await seedDemo(test.ctx)).toBe(true);
}, 60_000);
afterAll(async () => {
  await test.close();
});

describe("sample data", () => {
  it("loads once and marks the site as a demo", async () => {
    expect(await seedDemo(test.ctx)).toBe(false);
    const session = await request(test.app).get("/api/session").expect(200);
    expect(session.body.platform.demoMode).toBe(true);
    // The test app had its own administrator, so the sample one was not created or offered.
    expect(session.body.platform.demoLogins.map((login: { email: string }) => login.email)).toEqual([
      DEMO_ACCOUNTS.member,
      DEMO_ACCOUNTS.stable,
      DEMO_ACCOUNTS.secondStable,
    ]);
    expect(session.body.platform.demoPassword).toBe(DEMO_PASSWORD);
  });

  it("dates the insiders' shares from when they were paid for or kept, not from when the sample was loaded", async () => {
    const sodaPop = (await request(test.app).get("/api/offerings/soda-pop").expect(200)).body as OfferingDetailDto;
    const since = (kind: string) => sodaPop.insiders.find((insider) => insider.kind === kind)?.since;
    expect(sodaPop.closedAt).not.toBeNull();
    expect(since("stable")).toBe(sodaPop.closedAt);
    // The trainer paid for shares while the offering was open.
    expect(since("trainer")! < sodaPop.closedAt!).toBe(true);
  });

  it("shows open, racing and wound-up horses, and keeps the unreviewed one back", async () => {
    const list = await request(test.app).get("/api/offerings").expect(200);
    const byName = new Map<string, OfferingSummaryDto>(list.body.map((o: OfferingSummaryDto) => [o.horse.name, o]));
    expect([...byName.keys()].sort()).toEqual([
      "Cherry Cola",
      "Cream Soda",
      "Iron Comet",
      "Lemon Lime",
      "Root Beer Float",
      "Sarsaparilla",
      "Soda Pop",
      "Thunder Bolt",
    ]);
    expect(byName.get("Soda Pop")!.status).toBe("active");
    expect(byName.get("Cream Soda")!.status).toBe("wound_up");
    expect(byName.get("Cream Soda")!.horse.status).toBe("claimed");
    expect(byName.get("Iron Comet")!.status).toBe("live");
    expect(byName.get("Iron Comet")!.progress).toMatchObject({ unitsOffered: 600, unitsReserved: 35, unitsFunded: 49, unitsAvailable: 516 });
    expect(byName.get("Thunder Bolt")!.compliance.investorEligibility).toBe("accredited_only");
    await request(test.app).get("/api/offerings/ginger-snap").expect(404);
    // Birch Beer is offered by invitation, so it is on no public page.
    await request(test.app).get("/api/offerings/birch-beer").expect(404);

    const admin = await signIn(test.app, ADMIN.email, ADMIN.password);
    const overview = await admin.get("/api/admin/overview").expect(200);
    expect(overview.body.reviewQueue.map((o: OfferingSummaryDto) => o.horse.name)).toEqual(["Ginger Snap"]);
  });

  it("keeps every horse's books in balance", async () => {
    const offerings = await test.ctx.db.query(
      `SELECT o.id, o.status, o.units_total, h.name FROM offerings o JOIN horses h ON h.id = o.horse_id WHERE o.status IN ('active', 'wound_up')`,
    );
    // Soda Pop and the four horses added after him are racing; Cream Soda is wound up.
    expect(offerings).toHaveLength(6);
    for (const offering of offerings) {
      const [ledger] = await test.ctx.db.query(`SELECT COALESCE(SUM(amount_cents), 0) AS balance, COUNT(*) AS entries FROM ledger_entries WHERE offering_id = $1`, [offering.id]);
      const balance = Number(ledger!.balance);
      expect(Number(ledger!.entries)).toBeGreaterThan(20);
      if (offering.status === "wound_up") expect(balance).toBe(0);
      else expect(balance).toBeGreaterThan(0);

      // Every share is held by someone.
      const [held] = await test.ctx.db.query(`SELECT SUM(units) AS units FROM holdings WHERE offering_id = $1`, [offering.id]);
      expect(Number(held!.units)).toBe(Number(offering.units_total));

      // Each distribution's payments add up to what was declared, and to what left the account.
      const distributions = await test.ctx.db.query(
        `SELECT d.id, d.total_cents,
                (SELECT SUM(amount_cents) FROM distribution_lines l WHERE l.distribution_id = d.id) AS lines,
                (SELECT SUM(amount_cents) FROM ledger_entries e WHERE e.distribution_id = d.id) AS posted
           FROM distributions d WHERE d.offering_id = $1`,
        [offering.id],
      );
      expect(distributions.length).toBeGreaterThan(0);
      for (const distribution of distributions) {
        expect(Number(distribution.lines)).toBe(Number(distribution.total_cents));
        expect(Number(distribution.posted)).toBe(-Number(distribution.total_cents));
      }

      // Each race's ledger lines add up to the net shown for the race.
      const races = await test.ctx.db.query(
        `SELECT r.id, r.gross_purse_cents - r.deductions_cents AS net_cents,
                (SELECT COALESCE(SUM(amount_cents), 0) FROM ledger_entries e WHERE e.race_id = r.id) AS posted
           FROM races r WHERE r.offering_id = $1`,
        [offering.id],
      );
      expect(races).toHaveLength(4);
      for (const race of races) expect(Number(race.posted)).toBe(Number(race.net_cents));
    }
  });

  it("values a share today the same from the books' totals as from the whole history", async () => {
    const offerings = await test.ctx.db.query(`SELECT o.id, o.status, h.name FROM offerings o JOIN horses h ON h.id = o.horse_id ORDER BY h.name`);
    const valued: string[] = [];
    for (const offering of offerings) {
      const row = (await findOfferingRow(test.ctx.db, { id: offering.id }))!;
      const history = await loadValueHistory(test.ctx.db, row);
      const today = await bookValuePerShare(test.ctx.db, row);
      expect(today, offering.name).toBe(history?.points.at(-1)?.perShareCents ?? null);
      // The row as an order or a trade reads it, under its lock, gives the same.
      expect(await test.ctx.db.tx(async (tx) => bookValuePerShare(tx, await lockOffering(tx, offering.id))), offering.name).toBe(today);
      if (today !== null) valued.push(`${offering.name}: ${offering.status}`);
    }
    // One horse racing and one whose books have closed, so both ways of finding the last day are covered.
    expect(valued).toEqual(expect.arrayContaining(["Soda Pop: active", "Cream Soda: wound_up"]));
    const sodaPop = (await findOfferingRow(test.ctx.db, { slug: "soda-pop" }))!;
    expect(await bookValuePerShare(test.ctx.db, sodaPop)).toBeGreaterThan(5_000);
  });

  it("has owners choosing Soda Pop's next race, with the last vote counted and this one sealed", async () => {
    const member = await signIn(test.app, DEMO_ACCOUNTS.member, DEMO_PASSWORD);
    const sodaPop = (await member.get("/api/offerings/soda-pop").expect(200)).body as OfferingDetailDto;
    const [open, last] = sodaPop.raceVotes;
    expect(open).toMatchObject({ status: "open", sharesEligible: 275, peopleEligible: 5, sharesVoted: 210, peopleVoted: 3, result: null });
    expect(open!.options.map((option) => option.units)).toEqual([null, null, null]);
    expect(open!.options.filter((option) => option.claimingPriceCents !== null)).toHaveLength(1);
    // The sample member has not voted yet, so the demo can.
    expect(open!.ballot).toEqual({ units: 40, optionId: null });
    // Last time owners passed over the trainer's pick.
    expect(last!.status).toBe("closed");
    expect(last!.options.map((option) => option.units)).toEqual([160, 85]);
    const winner = last!.options.find((option) => option.id === last!.result?.optionId);
    expect(winner).toMatchObject({ raceClass: "allowance", isTrainerPick: false });
    expect(last!.result?.decidedBy).toBe("votes");
    // The result is on the board, posted by SodaPop, before the race it chose.
    const result = sodaPop.updates.find((update) => update.title.startsWith("Owners chose Soda Pop's next race"));
    expect(result?.authorName).toBe("SodaPop");
    const board = await request(test.app).get("/api/board?horse=soda-pop&kind=race_entry").expect(200);
    expect(board.body.items.map((item: { title: string }) => item.title)).toEqual([
      "Owners are choosing Soda Pop's next race",
      result?.title,
      "Owners are choosing Soda Pop's next race",
    ]);
  });

  it("gives the sample member a portfolio that reconciles to the statements", async () => {
    const member = await signIn(test.app, DEMO_ACCOUNTS.member, DEMO_PASSWORD);
    const portfolio: PortfolioDto = (await member.get("/api/portfolio").expect(200)).body;
    expect(portfolio.holdings.map((h) => h.offering.horse.name).sort()).toEqual([
      "Cherry Cola",
      "Cream Soda",
      "Iron Comet",
      "Lemon Lime",
      "Root Beer Float",
      "Sarsaparilla",
      "Soda Pop",
    ]);
    // They opened one stable's invitation link and have not reserved yet.
    expect(portfolio.invitations.map((offering) => offering.horse.name)).toEqual(["Birch Beer"]);
    expect(portfolio.invitations[0]!.compliance).toMatchObject({ audience: "invited", securitiesPath: "reg_d_506b" });
    const invited = (await member.get("/api/offerings/birch-beer").expect(200)).body;
    expect(invited.viewer).toMatchObject({ invited: true, unitsOwned: 0, unitsReserved: 0 });
    expect(invited.progress).toMatchObject({ unitsOffered: 60, unitsFunded: 10 });
    expect(portfolio.totals.distributionsPaidCents).toBeGreaterThan(0);

    for (const holding of portfolio.holdings) {
      if (holding.offering.status === "live") continue;
      const statement: StatementDto = (await member.get(`/api/portfolio/${holding.offering.id}/statement`).expect(200)).body;
      expect(statement.units).toBe(holding.units);
      expect(statement.shareOfBalanceCents).toBe(holding.shareOfBalanceCents);
      const paid = statement.distributions.filter((d) => d.status === "paid").reduce((sum, d) => sum + d.amountCents, 0);
      expect(paid).toBe(holding.distributionsPaidCents);
      const lineTotal = statement.lines.reduce((sum, line) => sum + line.totalCents, 0);
      expect(lineTotal).toBe(statement.balanceCents);
    }

    // The wound-up horse lost money for its owners, and the numbers say so.
    const creamSoda = portfolio.holdings.find((h) => h.offering.horse.name === "Cream Soda")!;
    expect(creamSoda.shareOfBalanceCents).toBe(0);
    expect(creamSoda.distributionsPaidCents).toBeGreaterThan(0);
    expect(creamSoda.distributionsPaidCents).toBeLessThan(creamSoda.paidInCents);
  });

  it("has three members owning part of Cherry Fizz's horses through the stable", async () => {
    // Only the stable's owners, the stable and SodaPop see its shares once they are issued.
    await request(test.app).get("/api/stables/cherry-fizz-racing/shares").expect(404);
    const member = await signIn(test.app, DEMO_ACCOUNTS.member, DEMO_PASSWORD);
    const fund: StableFundDto = (await member.get("/api/stables/cherry-fizz-racing/shares").expect(200)).body;
    expect(fund).toMatchObject({ status: "active", members: 3, unitsFunded: 105, securitiesPath: "reg_d_506b" });
    expect(fund.closing).toMatchObject({
      unitsSold: 105,
      unitsKeptByPrincipals: 895,
      paidInCents: dollars(12_600),
      feeMonthlyCents: dollars(21),
    });
    // Soda Pop sold 275 of his 1,000 shares, so the stable kept 725. Thunder Bolt is still on sale. Most of Cherry
    // Cola's and Sarsaparilla's shares were sold: the stable kept 235 of 1,300 and 210 of 1,000.
    expect(fund.horses.map((horse) => [horse.name, horse.stableUnits, horse.stableUnitsSettled])).toEqual([
      ["Cherry Cola", 235, true],
      ["Sarsaparilla", 210, true],
      ["Soda Pop", 725, true],
      ["Thunder Bolt", 80, false],
    ]);
    expect(fund.viewer).toMatchObject({ unitsHeld: 30, canReserve: false });

    // The stable's account adds up. Its horses' management fees and the stable's part of each
    // payout came in through it, and the stable passed some of that on to its owners: $2 a share
    // on its 235 of Cherry Cola, $4 a share on its 210 of Sarsaparilla, $6 a share on its 725 of Soda Pop.
    const statement: StableShareStatementDto = (await member.get(`/api/portfolio/stables/${fund.id}/statement`).expect(200)).body;
    expect(statement.entries.reduce((sum, entry) => sum + entry.amountCents, 0)).toBe(statement.balanceCents);
    const byCategory = (category: string) => statement.entries.filter((entry) => entry.category === category);
    expect(
      byCategory("horse_payout")
        .map((entry) => entry.amountCents)
        .sort((a, b) => a - b),
    ).toEqual([dollars(470), dollars(840), dollars(4_350)]);
    expect(byCategory("horse_fee").length).toBeGreaterThan(0);
    for (const entry of byCategory("horse_fee")) expect(entry.amountCents).toBeGreaterThan(0);
    expect(byCategory("stable_fee")).toHaveLength(4);
    expect(statement.payouts.map((payout) => [payout.amountCents, payout.status])).toEqual([[dollars(30), "paid"]]);
    expect(statement.horses.find((horse) => horse.name === "Soda Pop")!.shares).toBeCloseTo(21.75);

    const portfolio: PortfolioDto = (await member.get("/api/portfolio").expect(200)).body;
    expect(portfolio.stableShares.map((holding) => [holding.stable.name, holding.unitsHeld])).toEqual([["Cherry Fizz Racing", 30]]);

    // Thunder Bolt's limit counts what he owns of her through the stable: 30 of 1,000 shares of 80.
    const thunderBolt: OfferingDetailDto = (await member.get("/api/offerings/thunder-bolt").expect(200)).body;
    expect(thunderBolt.viewer.throughStable).toMatchObject({ stableName: "Cherry Fizz Racing", stableUnits: 30, room: 1 });
    expect(thunderBolt.viewer.throughStable!.shares).toBeCloseTo(2.4);
    // Owners of the stable have no vote on Soda Pop's races: the stable's part votes for nobody.
    const sodaPop: OfferingDetailDto = (await member.get("/api/offerings/soda-pop").expect(200)).body;
    expect(sodaPop.raceVotes.find((vote) => vote.status === "open")).toMatchObject({ sharesEligible: 275 });

    // The stable's fee is on the books for every month that has ended; this month's is not offered until it is over.
    // Another stable's offering waits for SodaPop.
    const stable = await signIn(test.app, DEMO_ACCOUNTS.stable, DEMO_PASSWORD);
    const cherryFizz = ((await stable.get("/api/my/stables").expect(200)).body as StableDto[]).find(
      (candidate) => candidate.slug === "cherry-fizz-racing",
    )!;
    const office: ManageStableSharesDto = (await stable.get(`/api/manage/stables/${cherryFizz.id}/shares`).expect(200)).body;
    expect(office.current!.balanceCents).toBe(statement.balanceCents);
    expect(office.current!.owners.map((owner) => owner.units)).toEqual([895, 40, 35, 30]);
    const feeMonths = office.current!.feeMonths;
    expect(feeMonths.length).toBeGreaterThanOrEqual(3);
    // $12,600 paid in at 2% a year is $252: $21 for each whole month, and the shares were issued on the first of one.
    for (const month of feeMonths) expect(month).toMatchObject({ charged: true, amountCents: 2_100, days: null });
    const admin = await signIn(test.app, ADMIN.email, ADMIN.password);
    const overview = await admin.get("/api/admin/overview").expect(200);
    expect(overview.body.stableFundsToReview.map((item: { stable: StableDto }) => item.stable.name)).toEqual(["Root Beer Stables"]);
  });

  it("lets the sample stable into its office and nobody else's", async () => {
    const stable = await signIn(test.app, DEMO_ACCOUNTS.stable, DEMO_PASSWORD);
    const mine = await stable.get("/api/manage/offerings").expect(200);
    expect(mine.body.map((o: OfferingSummaryDto) => o.horse.name).sort()).toEqual([
      "Cherry Cola",
      "Cream Soda",
      "Sarsaparilla",
      "Soda Pop",
      "Thunder Bolt",
    ]);
    const ironComet = (await request(test.app).get("/api/offerings/iron-comet").expect(200)).body;
    await stable.get(`/api/manage/offerings/${ironComet.id}`).expect(403);

    const sodaPop = mine.body.find((o: OfferingSummaryDto) => o.horse.name === "Soda Pop");
    const office = await stable.get(`/api/manage/offerings/${sodaPop.id}`).expect(200);
    // Four members, the trainer (who declared it) and the stable.
    expect(office.body.holders).toHaveLength(6);
    expect(office.body.holders.find((holder: { fullName: string }) => holder.fullName === "Reed Holloway").insiderRole).toBe("trainer");
    expect(office.body.offering.horse.record).toMatchObject({ starts: 15, wins: 3 });
    expect(office.body.offering.books.balanceCents).toBeGreaterThan(0);
  });
});
