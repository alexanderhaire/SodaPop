/**
 * The sample data runs every service end to end, so it is checked like any
 * other set of books: everything must add up.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { OfferingDetailDto, OfferingSummaryDto, PortfolioDto, StatementDto } from "@sodapop/shared";
import { DEMO_ACCOUNTS, seedDemo } from "../src/seed/demo.ts";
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

  it("shows open, racing and wound-up horses, and keeps the unreviewed one back", async () => {
    const list = await request(test.app).get("/api/offerings").expect(200);
    const byName = new Map<string, OfferingSummaryDto>(list.body.map((o: OfferingSummaryDto) => [o.horse.name, o]));
    expect([...byName.keys()].sort()).toEqual(["Cream Soda", "Iron Comet", "Soda Pop", "Thunder Bolt"]);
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
    expect(offerings).toHaveLength(2);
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
    expect(portfolio.holdings.map((h) => h.offering.horse.name).sort()).toEqual(["Cream Soda", "Iron Comet", "Soda Pop"]);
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

  it("lets the sample stable into its office and nobody else's", async () => {
    const stable = await signIn(test.app, DEMO_ACCOUNTS.stable, DEMO_PASSWORD);
    const mine = await stable.get("/api/manage/offerings").expect(200);
    expect(mine.body.map((o: OfferingSummaryDto) => o.horse.name).sort()).toEqual(["Cream Soda", "Soda Pop", "Thunder Bolt"]);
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
