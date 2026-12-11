/**
 * Sample data for trying SodaPop out.
 *
 * Everything here is fictional: the stables, the people and the horses'
 * records. It is loaded only into an empty database, only when SEED_DEMO is
 * on, and the site shows a "sample data" banner for as long as it is there.
 * The seed drives the same services the API uses, so it doubles as a
 * rehearsal of the whole life of a listing.
 */

import { randomBytes } from "node:crypto";
import {
  costProfileFromTier,
  findJurisdictionPreset,
  purseScheduleFromPreset,
  raceTermsFromPreset,
  dollars,
  RISK_ACKNOWLEDGEMENT_KEYS,
  STABLE_SHARE_ACKNOWLEDGEMENT_KEYS,
  type CostTierId,
  type InsiderRole,
  type LedgerCategory,
  type ListingInput,
  type RaceResultInput,
  type Silks,
  type UpdateKind,
} from "@sodapop/shared";
import { createUser, findUserById, type AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one } from "../db/index.ts";
import { newId } from "../lib/security.ts";
import { resolveOffering } from "../offerings/read.ts";
import { resolveStableFund } from "../offerings/stableShareRead.ts";
import { setState, getState } from "../platform.ts";
import { setStableVerification } from "../services/admin.ts";
import { addLedgerEntry, declareDistribution, markDistributionPaid, recordRace } from "../services/books.ts";
import { closeOffering, windUp } from "../services/closing.ts";
import { addDocument, createListing, createStable, postUpdate, submitListing } from "../services/listings.ts";
import { castRaceBallot, closeDueRaceVotes, openRaceVote } from "../services/raceVotes.ts";
import { reviewOffering } from "../services/review.ts";
import {
  addStableEntry,
  chargeStableFee,
  closeStableFund,
  createStableFund,
  declareStablePayout,
  feeMonthsFor,
  markStablePayoutPaid,
  markStableReservationFunded,
  reserveStableShares,
  reviewStableFund,
  submitStableFund,
} from "../services/stableShares.ts";
import { markFunded, reserveUnits } from "../services/subscriptions.ts";
import { DEMO_ACCOUNTS, DEV_DEMO_PASSWORD } from "./accounts.ts";

export { DEMO_ACCOUNTS };

/** A date `monthsBack` months before the current month, never later than today. */
function dateAt(monthsBack: number, day: number): string {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, Math.min(day, 28)));
  return (date > now ? now : date).toISOString().slice(0, 10);
}

function daysFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

const acknowledgements = [...RISK_ACKNOWLEDGEMENT_KEYS];
const stableAcknowledgements = [...STABLE_SHARE_ACKNOWLEDGEMENT_KEYS];

interface ListingSpec {
  stableId: string;
  jurisdiction: string;
  tier: CostTierId;
  horse: ListingInput["horse"];
  terms: Omit<ListingInput["terms"], "jurisdiction" | "licensedMaxUnitsPerMember"> & {
    licensedMaxUnitsPerMember?: number | null;
  };
  insuredValueCents: number;
  managementMonthlyCents?: number;
  managementFeeBps?: number;
  racingAssumptions: ListingInput["racingAssumptions"];
}

function listingInput(spec: ListingSpec): ListingInput {
  const preset = findJurisdictionPreset(spec.jurisdiction);
  if (!preset) throw new Error(`unknown jurisdiction preset ${spec.jurisdiction}`);
  return {
    stableId: spec.stableId,
    horse: spec.horse,
    terms: { ...spec.terms, licensedMaxUnitsPerMember: spec.terms.licensedMaxUnitsPerMember ?? null, jurisdiction: preset.label },
    costProfile: costProfileFromTier(spec.tier, {
      insuredValueCents: spec.insuredValueCents,
      managementMonthlyCents: spec.managementMonthlyCents ?? 0,
      platformMonthlyCents: 0, // set by the server from the fee schedule
    }),
    raceTerms: { ...raceTermsFromPreset(preset), managementFeeBps: spec.managementFeeBps ?? 0 },
    purseSchedule: purseScheduleFromPreset(preset.pursePreset),
    racingAssumptions: spec.racingAssumptions,
  };
}

export async function seedDemo(ctx: AppContext): Promise<boolean> {
  const { db } = ctx;
  if ((await getState(db, "demo_data")) !== null) return false;
  if (await one(db, "SELECT 1 FROM offerings LIMIT 1")) return false;

  const password = ctx.config.demoPassword ?? (ctx.config.env === "production" ? null : DEV_DEMO_PASSWORD);
  if (!password) throw new Error("SEED_DEMO is on in production, so DEMO_PASSWORD must be set for the sample accounts");

  // --- people ------------------------------------------------------------------
  const person = (email: string, fullName: string, extra: Partial<Parameters<typeof createUser>[1]> = {}) =>
    createUser(db, { email, password, fullName, kycStatus: "verified", country: "US", ...extra });
  // The members who trade in the practice market on their own (sampleTraders.ts) are never signed in as: each gets a
  // password nobody knows, so a visitor cannot place orders for them that they would then move.
  const sampleTrader = (email: string, fullName: string, extra: Partial<Parameters<typeof createUser>[1]> = {}) =>
    person(email, fullName, { ...extra, password: randomBytes(24).toString("base64url") });

  let admin: AuthUser;
  const existingAdmin = await one(db, "SELECT id FROM users WHERE role = 'admin' ORDER BY created_at LIMIT 1");
  if (existingAdmin) {
    admin = (await findUserById(db, existingAdmin.id))!;
  } else {
    admin = await person(DEMO_ACCOUNTS.admin, "Avery Stone (SodaPop)", { role: "admin" });
  }
  const dana = await person(DEMO_ACCOUNTS.stable, "Dana Whitlock", { region: "KY" });
  const luis = await person(DEMO_ACCOUNTS.secondStable, "Luis Ortega", { region: "NY" });
  const sam = await person(DEMO_ACCOUNTS.member, "Sam Rivera", { region: "OH", accreditationStatus: "self_certified" });
  const ana = await sampleTrader("ana@sodapop.test", "Ana Kowalczyk", { region: "IL", accreditationStatus: "verified" });
  const marcus = await sampleTrader("marcus@sodapop.test", "Marcus Bell", { region: "TN", accreditationStatus: "self_certified" });
  const priya = await sampleTrader("priya@sodapop.test", "Priya Nair", { region: "NJ" });
  await person("jo@sodapop.test", "Jo Lindqvist", { region: "MN", kycStatus: "not_started" });
  // Soda Pop's trainer, who owns a few shares in him and said so when he reserved.
  const reed = await sampleTrader("reed@sodapop.test", "Reed Holloway", { region: "KY" });

  // --- stables -----------------------------------------------------------------
  const cherryFizzSilks: Silks = {
    body: "#B3202A",
    bodyPattern: "sash",
    bodyAccent: "#F4EBDD",
    sleeves: "#F4EBDD",
    sleevePattern: "hoops",
    sleeveAccent: "#B3202A",
    cap: "#B3202A",
    capPattern: "plain",
    capAccent: "#F4EBDD",
  };
  const rootBeerSilks: Silks = {
    body: "#1F4D3A",
    bodyPattern: "diamonds",
    bodyAccent: "#E0B049",
    sleeves: "#1F4D3A",
    sleevePattern: "armlet",
    sleeveAccent: "#E0B049",
    cap: "#E0B049",
    capPattern: "quarters",
    capAccent: "#1F4D3A",
  };
  const cherryFizz = await createStable(ctx, dana, {
    name: "Cherry Fizz Racing",
    location: "Lexington, Kentucky",
    about:
      "A small family stable that claims and develops honest, hard-knocking horses and shares them with people who want to see how the game really works. (Sample stable for demonstration.)",
    licenseInfo: "Sample: licensed owner, Kentucky and California",
    silks: cherryFizzSilks,
  });
  const rootBeer = await createStable(ctx, luis, {
    name: "Root Beer Stables",
    location: "Elmont, New York",
    about: "New York-breds bought at the yearling sales and raced on the NYRA circuit. (Sample stable for demonstration.)",
    licenseInfo: "Sample: licensed owner, New York",
    silks: rootBeerSilks,
  });
  for (const stable of [cherryFizz, rootBeer]) {
    await setStableVerification(ctx, admin, stable.id, {
      verificationStatus: "verified",
      name: stable.name,
      licenseInfo: stable.licenseInfo,
    });
  }

  const sampleDocument = (title: string, kind: "registration" | "vet_exam" | "operating_agreement" | "insurance") =>
    ({ kind, title, url: "/images/sample-document.pdf", visibility: kind === "registration" ? "public" : "owners" }) as const;

  const goLive = async (
    manager: AuthUser,
    offeringId: string,
    review: { securitiesPath: "reg_cf" | "reg_d_506c" | "reg_d_506b"; licensingThresholdBps: number | null },
  ) => {
    await submitListing(ctx, manager, offeringId);
    await reviewOffering(ctx, admin, offeringId, {
      decision: "approve",
      notes: null,
      securitiesPath: review.securitiesPath,
      investorEligibility: review.securitiesPath === "reg_cf" ? "all" : "accredited_only",
      licensingThresholdBps: review.licensingThresholdBps,
    });
  };

  /** What happens when a signed-in member opens the invitation link the stable sent them. */
  const openInvitation = async (member: AuthUser, offeringId: string) => {
    const offering = await one(db, "SELECT invite_code FROM offerings WHERE id = $1", [offeringId]);
    await resolveOffering(db, { id: offeringId }, member, offering?.invite_code);
  };

  const buy = async (
    member: AuthUser,
    manager: AuthUser,
    offeringId: string,
    units: number,
    pay = true,
    insiderRole: InsiderRole | null = null,
  ) => {
    const reservation = await reserveUnits(ctx, member, offeringId, { units, acknowledgements, insiderRole });
    if (pay) await markFunded(ctx, manager, reservation.id, { paymentMethod: "ach", paymentReference: "Sample payment" });
    return reservation.id;
  };

  const monthlyBills = async (
    manager: AuthUser,
    offeringId: string,
    monthsBack: number,
    bills: { category: LedgerCategory; day: number; amount: number; memo: string; payee: string }[],
  ) => {
    for (const bill of bills) {
      await addLedgerEntry(ctx, manager, offeringId, {
        entryDate: dateAt(monthsBack, bill.day),
        category: bill.category,
        amountCents: dollars(bill.amount),
        memo: bill.memo,
        payee: bill.payee,
        documentUrl: null,
      });
    }
  };

  const race = (
    input: Partial<RaceResultInput> & Pick<RaceResultInput, "raceDate" | "track" | "purseCents" | "fieldSize" | "finishPosition">,
  ): RaceResultInput => ({
    raceName: null,
    raceClass: "allowance",
    surface: "dirt",
    distance: "6 furlongs",
    deadHeatCount: 1,
    jockeyName: null,
    claimingPriceCents: null,
    notes: null,
    ...input,
  });

  const backdate = async (offeringId: string, wentLiveMonthsBack: number) => {
    await db.query(`UPDATE offerings SET went_live_at = $2, submitted_at = $2, reviewed_at = $2 WHERE id = $1`, [
      offeringId,
      new Date(`${dateAt(wentLiveMonthsBack, 3)}T15:00:00Z`),
    ]);
    await db.query(`UPDATE subscriptions SET created_at = $2, funded_at = $3 WHERE offering_id = $1 AND status = 'funded'`, [
      offeringId,
      new Date(`${dateAt(wentLiveMonthsBack, 9)}T15:00:00Z`),
      new Date(`${dateAt(wentLiveMonthsBack, 16)}T15:00:00Z`),
    ]);
  };

  const update = async (
    manager: AuthUser,
    offeringId: string,
    when: string,
    kind: UpdateKind,
    title: string,
    body: string,
    visibility: "public" | "owners" = "public",
  ) => {
    const { id } = await postUpdate(ctx, manager, offeringId, { kind, title, body, visibility });
    await db.query(`UPDATE updates SET created_at = $2 WHERE id = $1`, [id, new Date(`${when}T16:30:00Z`)]);
  };

  // --- 1. Soda Pop: closed five months ago and racing ----------------------------
  const sodaPop = await createListing(
    ctx,
    dana,
    listingInput({
      stableId: cherryFizz.id,
      jurisdiction: "us-ky",
      tier: "mid",
      insuredValueCents: dollars(40_000),
      managementFeeBps: 500,
      horse: {
        name: "Soda Pop",
        breed: "thoroughbred",
        sex: "gelding",
        color: "Bay",
        foaledYear: new Date().getUTCFullYear() - 4,
        sire: "Fizzy Logic",
        dam: "Sweet Syrup",
        damSire: "Old Parlor",
        registrationNumber: null,
        trainerName: "Reed Holloway",
        trainerBase: "The Thoroughbred Center, Lexington, Kentucky",
        status: "racing",
        story:
          "Soda Pop is the horse this site is named after: a big, cheerful bay gelding who tries every time. We claimed him for $32,000 last winter, gave him sixty days off, and he came back a better horse. He is a sprinter who likes to sit just off the pace, and he has been running in allowance company in Kentucky. This is sample data for demonstration.",
        photoUrl: "/images/soda-pop-portrait.jpg",
        priorStarts: 11,
        priorWins: 2,
        priorSeconds: 2,
        priorThirds: 1,
        priorEarningsCents: dollars(71_480),
      },
      terms: {
        structure: "prepaid",
        valuationCents: dollars(40_000),
        valuationBasis:
          "Claimed for $32,000 eleven months ago. Since then he has won an allowance race and earned $41,000; two independent bloodstock agents put him between $38,000 and $45,000.",
        acquisitionCostCents: dollars(32_000),
        acquisitionNote: "Claimed at Turfway Park",
        unitsTotal: 1_000,
        unitsRetained: 300,
        reserveMonths: 12,
        setupCostsCents: dollars(2_500),
        minUnitsToClose: 200,
        maxUnitsPerMember: null,
        closesOn: null,
        saleCarryBps: 1_000,
        perks: "Morning workouts by arrangement, paddock and winner's circle access on race days, a monthly owners' call.",
        riskNotes:
          "He is a claiming-level horse running in allowance company and may have to drop back into claiming races, where he can be bought by another owner.",
      },
      racingAssumptions: {
        startsPerYear: 8,
        averagePurseCents: dollars(46_000),
        fieldSize: 8,
        finishRatesBps: [1_600, 1_500, 1_400, 1_200, 1_000],
      },
    }),
  );
  await addDocument(ctx, dana, sodaPop.id, sampleDocument("Jockey Club registration (sample)", "registration"));
  await addDocument(ctx, dana, sodaPop.id, sampleDocument("Pre-offering veterinary examination (sample)", "vet_exam"));
  await addDocument(ctx, dana, sodaPop.id, sampleDocument("Co-ownership agreement (sample)", "operating_agreement"));
  await goLive(dana, sodaPop.id, { securitiesPath: "reg_cf", licensingThresholdBps: 500 });
  await buy(sam, dana, sodaPop.id, 40);
  await buy(ana, dana, sodaPop.id, 120);
  await buy(marcus, dana, sodaPop.id, 60);
  await buy(priya, dana, sodaPop.id, 30);
  await buy(reed, dana, sodaPop.id, 25, true, "trainer");
  await backdate(sodaPop.id, 6);
  await closeOffering(ctx, dana, sodaPop.id, { asOf: new Date(`${dateAt(5, 1)}T14:00:00Z`) });

  await monthlyBills(dana, sodaPop.id, 5, [
    {
      category: "professional_fees",
      day: 3,
      amount: 1_850,
      memo: "Co-ownership agreement and entity filing",
      payee: "Bluegrass Equine Law (sample)",
    },
    {
      category: "veterinary",
      day: 4,
      amount: 600,
      memo: "Pre-offering veterinary examination and X-rays",
      payee: "Dr. P. Amara, DVM (sample)",
    },
  ]);
  for (const monthsBack of [5, 4, 3, 2, 1]) {
    const resting = monthsBack === 2;
    await monthlyBills(dana, sodaPop.id, monthsBack, [
      { category: "insurance", day: 1, amount: 200, memo: "Mortality insurance, monthly instalment", payee: "Paddock Mutual (sample)" },
      { category: "platform_fee", day: 1, amount: 75, memo: "SodaPop servicing fee", payee: "SodaPop" },
      { category: "farrier", day: 12, amount: 150, memo: "Shoeing", payee: "T. Brandt, farrier (sample)" },
      {
        category: "veterinary",
        day: 20,
        amount: resting ? 240 : 410,
        memo: resting ? "Routine care at the farm" : "Routine care, joint maintenance",
        payee: "Dr. P. Amara, DVM (sample)",
      },
      ...(resting
        ? ([
            { category: "training", day: 28, amount: 1_000, memo: "Training, 10 days at $100", payee: "Reed Holloway Racing (sample)" },
            { category: "boarding_layup", day: 28, amount: 1_000, memo: "Farm turnout, 20 days at $50", payee: "Stonewall Farm (sample)" },
            { category: "transport", day: 9, amount: 280, memo: "Van to and from the farm", payee: "Bluegrass Horse Transport (sample)" },
          ] as const)
        : ([
            { category: "training", day: 28, amount: 3_050, memo: "Training, day rate $100", payee: "Reed Holloway Racing (sample)" },
            { category: "transport", day: 24, amount: 180, memo: "Van to the races", payee: "Bluegrass Horse Transport (sample)" },
          ] as const)),
      { category: "supplies", day: 26, amount: 140, memo: "Supplements and tack", payee: "Reed Holloway Racing (sample)" },
      { category: "professional_fees", day: 15, amount: 100, memo: "Bookkeeping", payee: "Stride Accounting (sample)" },
    ]);
  }

  // The records below are made in the order things happened. What goes through a
  // stable's account is decided by when a record is made, not by the date typed
  // on it, so everything that happened before Cherry Fizz issued shares in itself
  // is recorded before it does: Soda Pop's first race, and the whole of Cream
  // Soda's partnership, which was over by then.
  await recordRace(
    ctx,
    dana,
    sodaPop.id,
    race({
      raceDate: dateAt(5, 25),
      track: "Ellis Park",
      raceClass: "allowance_optional_claiming",
      purseCents: dollars(52_000),
      fieldSize: 9,
      finishPosition: 3,
      jockeyName: "C. Marlow (sample)",
    }),
  );

  // --- 2. Cream Soda: bought, raced, claimed away, wound up ------------------------
  const creamSoda = await createListing(
    ctx,
    dana,
    listingInput({
      stableId: cherryFizz.id,
      jurisdiction: "us-ky",
      tier: "regional",
      insuredValueCents: dollars(20_000),
      horse: {
        name: "Cream Soda",
        breed: "thoroughbred",
        sex: "mare",
        color: "Chestnut",
        foaledYear: new Date().getUTCFullYear() - 5,
        sire: "Vanilla Sky High",
        dam: "Float Away",
        damSire: "Parlor Trick",
        registrationNumber: null,
        trainerName: "Reed Holloway",
        trainerBase: "Turfway Park, Florence, Kentucky",
        status: "racing",
        story:
          "A hard-trying chestnut mare who ran in $16,000 to $20,000 claiming races on the synthetic at Turfway. This partnership shows what usually happens: she earned some cheques, cost more than she made, and was claimed by another stable. Every dollar is on the record. Sample data for demonstration.",
        photoUrl: null,
        priorStarts: 19,
        priorWins: 3,
        priorSeconds: 4,
        priorThirds: 3,
        priorEarningsCents: dollars(58_900),
      },
      terms: {
        structure: "prepaid",
        valuationCents: dollars(20_000),
        valuationBasis: "Claimed for $20,000 three weeks before the offering opened; valued at her claiming price.",
        acquisitionCostCents: dollars(20_000),
        acquisitionNote: "Claimed at Turfway Park",
        unitsTotal: 500,
        unitsRetained: 250,
        reserveMonths: 6,
        setupCostsCents: dollars(1_000),
        minUnitsToClose: 100,
        maxUnitsPerMember: null,
        closesOn: null,
        saleCarryBps: 0,
        perks: "Race-day access and a share of the winner's circle photo if she gets there.",
        riskNotes: "She will run in claiming races and can be claimed at any start.",
      },
      racingAssumptions: {
        startsPerYear: 9,
        averagePurseCents: dollars(21_000),
        fieldSize: 9,
        finishRatesBps: [1_400, 1_500, 1_400, 1_200, 1_100],
      },
    }),
  );
  await goLive(dana, creamSoda.id, { securitiesPath: "reg_cf", licensingThresholdBps: 500 });
  await buy(sam, dana, creamSoda.id, 20);
  await buy(ana, dana, creamSoda.id, 60);
  await buy(marcus, dana, creamSoda.id, 50);
  await buy(priya, dana, creamSoda.id, 50);
  await backdate(creamSoda.id, 11);
  await closeOffering(ctx, dana, creamSoda.id, { asOf: new Date(`${dateAt(10, 1)}T14:00:00Z`) });
  await monthlyBills(dana, creamSoda.id, 10, [
    { category: "professional_fees", day: 4, amount: 900, memo: "Co-ownership agreement", payee: "Bluegrass Equine Law (sample)" },
  ]);
  for (const monthsBack of [10, 9, 8, 7, 6]) {
    await monthlyBills(dana, creamSoda.id, monthsBack, [
      { category: "insurance", day: 1, amount: 100, memo: "Mortality insurance, monthly instalment", payee: "Paddock Mutual (sample)" },
      { category: "platform_fee", day: 1, amount: 75, memo: "SodaPop servicing fee", payee: "SodaPop" },
      { category: "farrier", day: 11, amount: 140, memo: "Shoeing", payee: "T. Brandt, farrier (sample)" },
      { category: "veterinary", day: 19, amount: 330, memo: "Routine care", payee: "Dr. P. Amara, DVM (sample)" },
      {
        category: "training",
        day: 28,
        amount: monthsBack === 6 ? 1_400 : 2_130,
        memo: monthsBack === 6 ? "Training to the day she was claimed, day rate $70" : "Training, day rate $70",
        payee: "Reed Holloway Racing (sample)",
      },
      { category: "supplies", day: 25, amount: 90, memo: "Supplements", payee: "Reed Holloway Racing (sample)" },
    ]);
  }
  const claiming = { raceClass: "claiming" as const, surface: "synthetic" as const, distance: "1 mile" };
  await recordRace(
    ctx,
    dana,
    creamSoda.id,
    race({ ...claiming, raceDate: dateAt(9, 14), track: "Turfway Park", purseCents: dollars(22_000), fieldSize: 10, finishPosition: 5 }),
  );
  await recordRace(
    ctx,
    dana,
    creamSoda.id,
    race({ ...claiming, raceDate: dateAt(8, 18), track: "Turfway Park", purseCents: dollars(21_000), fieldSize: 9, finishPosition: 2 }),
  );
  await recordRace(
    ctx,
    dana,
    creamSoda.id,
    race({
      ...claiming,
      raceDate: dateAt(7, 23),
      track: "Churchill Downs",
      surface: "dirt",
      purseCents: dollars(24_000),
      fieldSize: 11,
      finishPosition: 7,
    }),
  );
  await recordRace(
    ctx,
    dana,
    creamSoda.id,
    race({
      ...claiming,
      raceDate: dateAt(6, 20),
      track: "Churchill Downs",
      surface: "dirt",
      purseCents: dollars(24_000),
      fieldSize: 9,
      finishPosition: 4,
      notes: "Claimed out of the race for $16,000.",
    }),
  );
  await addLedgerEntry(ctx, dana, creamSoda.id, {
    entryDate: dateAt(6, 20),
    category: "sale_proceeds",
    amountCents: dollars(16_000),
    memo: "Claimed for $16,000 at Churchill Downs",
    payee: "Horsemen's bookkeeper",
    documentUrl: null,
  });
  await addLedgerEntry(ctx, dana, creamSoda.id, {
    entryDate: dateAt(6, 24),
    category: "aftercare",
    amountCents: dollars(250),
    memo: "Donation to an accredited aftercare organisation in her name",
    payee: "Second Stride (sample)",
    documentUrl: null,
  });
  await addLedgerEntry(ctx, dana, creamSoda.id, {
    entryDate: dateAt(6, 26),
    category: "professional_fees",
    amountCents: dollars(350),
    memo: "Final accounts and tax statements",
    payee: "Stride Accounting (sample)",
    documentUrl: null,
  });
  const creamSodaBalance = await one(db, `SELECT SUM(amount_cents) AS balance FROM ledger_entries WHERE offering_id = $1`, [creamSoda.id]);
  const finalDistribution = await declareDistribution(ctx, dana, creamSoda.id, {
    declaredOn: dateAt(5, 6),
    totalCents: Number(creamSodaBalance!.balance),
    memo: "Everything left after she was claimed: the claim price plus the unspent reserve",
    kind: "final",
  });
  await markDistributionPaid(ctx, dana, finalDistribution.id, null, { paymentMethod: "ach", paymentReference: "Sample payout" });
  await windUp(ctx, dana, creamSoda.id, {
    reason: "claimed",
    note: "Cream Soda was claimed for $16,000 out of her fourth start for the partnership. The claim price and the unspent reserve were paid out to owners in full and the co-ownership is closed.",
    effectiveOn: dateAt(6, 20),
  });
  await update(
    dana,
    creamSoda.id,
    dateAt(8, 19),
    "race_result",
    "Second at Turfway",
    "She ran her race and just got run down late. Second money is on the ledger.",
  );
  await update(
    dana,
    creamSoda.id,
    dateAt(6, 21),
    "general",
    "Cream Soda has been claimed",
    "She was claimed for $16,000 yesterday. That is the risk of running where she belongs. The claim price is in the operating account; once the last bills are in I will pay out everything that is left and close the partnership.",
  );
  await update(
    dana,
    creamSoda.id,
    dateAt(5, 7),
    "financial",
    "Final distribution paid",
    "The final accounts are attached to the ledger. Owners put in more than they got back on this one, and the statement shows exactly where it went. Thank you for being part of it.",
  );

  // --- Cherry Fizz sells shares in itself ------------------------------------------
  // A fund of its horses: a share of the stable is a share of its part of each
  // one. Sold by invitation, under Regulation D, to accredited members Dana
  // already knew from Soda Pop. It closed a month after Soda Pop did, so his
  // management fees and the stable's part of his payouts recorded from here on
  // go through the stable's own account.
  const cherryFizzShares = await createStableFund(ctx, dana, cherryFizz.id, {
    unitsTotal: 1_000,
    unitsRetained: 600,
    unitPriceCents: dollars(120),
    feeBps: 200,
    priceBasis:
      "The stable's 725 shares of Soda Pop at his $40,000 valuation ($29,000), Thunder Bolt at her $30,000 purchase price, and $61,000 of the stable's own cash, horse van and tack: $120,000 in all, or $120 a share.",
    useOfMoney:
      "The stable's part of Thunder Bolt's bills as she comes to the races, and claiming one or two more horses this year. The money stays in the stable's account, which owners can read on SodaPop.",
    minUnitsToClose: 100,
    maxUnitsPerMember: 40,
    closesOn: null,
    riskNotes:
      "The stable has two horses racing or in training. If one is injured or claimed, a large part of what a share is worth goes with it. The stable can buy and sell horses without asking its owners.",
  });
  await submitStableFund(ctx, dana, cherryFizzShares.id);
  await reviewStableFund(ctx, admin, cherryFizzShares.id, {
    decision: "approve",
    notes:
      "Private offering to accredited members the stable already knows. Counsel's structure: the stable manages and is the largest owner of each horse.",
    securitiesPath: "reg_d_506b",
  });
  const fundInvite = await one(db, "SELECT invite_code FROM stable_funds WHERE id = $1", [cherryFizzShares.id]);
  for (const [member, units] of [
    [ana, 40],
    [marcus, 35],
    [sam, 30],
  ] as const) {
    await resolveStableFund(db, cherryFizz.slug, member, fundInvite!.invite_code);
    const reservation = await reserveStableShares(ctx, member, cherryFizzShares.id, { units, acknowledgements: stableAcknowledgements });
    await markStableReservationFunded(ctx, dana, reservation.id, { paymentMethod: "ach", paymentReference: "Sample payment" });
  }
  await closeStableFund(ctx, dana, cherryFizzShares.id, { asOf: new Date(`${dateAt(4, 1)}T14:00:00Z`) });
  await db.query(
    `UPDATE stable_funds SET created_at = $2, submitted_at = $2, reviewed_at = $3, went_live_at = $3, closes_on = $4 WHERE id = $1`,
    [cherryFizzShares.id, new Date(`${dateAt(5, 6)}T15:00:00Z`), new Date(`${dateAt(5, 9)}T15:00:00Z`), dateAt(4, 1)],
  );
  await db.query(`UPDATE stable_fund_invites SET accepted_at = $2 WHERE fund_id = $1`, [
    cherryFizzShares.id,
    new Date(`${dateAt(5, 10)}T15:00:00Z`),
  ]);
  await db.query(`UPDATE stable_fund_reservations SET created_at = $2, funded_at = $3 WHERE fund_id = $1`, [
    cherryFizzShares.id,
    new Date(`${dateAt(5, 12)}T15:00:00Z`),
    new Date(`${dateAt(5, 20)}T15:00:00Z`),
  ]);

  await recordRace(
    ctx,
    dana,
    sodaPop.id,
    race({
      raceDate: dateAt(4, 22),
      track: "Ellis Park",
      raceClass: "allowance",
      purseCents: dollars(55_000),
      fieldSize: 8,
      finishPosition: 6,
      jockeyName: "C. Marlow (sample)",
      notes: "Broke slowly and was wide throughout.",
    }),
  );
  await recordRace(
    ctx,
    dana,
    sodaPop.id,
    race({
      raceDate: dateAt(3, 19),
      track: "Churchill Downs",
      raceClass: "allowance_optional_claiming",
      purseCents: dollars(48_000),
      fieldSize: 8,
      finishPosition: 1,
      jockeyName: "C. Marlow (sample)",
      notes: "Sat second, took over at the eighth pole, won by a length and a quarter.",
    }),
  );
  await recordRace(
    ctx,
    dana,
    sodaPop.id,
    race({
      raceDate: dateAt(1, 14),
      track: "Churchill Downs",
      raceClass: "allowance",
      purseCents: dollars(60_000),
      fieldSize: 10,
      finishPosition: 5,
      jockeyName: "C. Marlow (sample)",
    }),
  );
  const sodaPopDistribution = await declareDistribution(ctx, dana, sodaPop.id, {
    declaredOn: dateAt(2, 5),
    totalCents: dollars(6_000),
    memo: "Part of the Churchill Downs win, after topping the reserve back up",
    kind: "earnings",
  });
  await markDistributionPaid(ctx, dana, sodaPopDistribution.id, null, { paymentMethod: "ach", paymentReference: "Sample payout" });

  // The stable's own account: its fee each month, its own costs, and part of
  // Soda Pop's payout passed on to everyone who owns the stable.
  await addStableEntry(ctx, dana, cherryFizzShares.id, {
    entryDate: dateAt(3, 28),
    category: "stable_cost",
    amountCents: dollars(450),
    memo: "Accounts for the stable's owners, first quarter (Stride Accounting, sample)",
  });
  const stablePayout = await declareStablePayout(ctx, dana, cherryFizzShares.id, {
    declaredOn: dateAt(2, 12),
    totalCents: dollars(1_000),
    memo: "Part of the stable's share of Soda Pop's payout after his Churchill Downs win",
  });
  await markStablePayoutPaid(ctx, dana, stablePayout.id, null, { paymentMethod: "ach", paymentReference: "Sample payout" });
  const feeMonths = await feeMonthsFor(db, (await one(db, "SELECT * FROM stable_funds WHERE id = $1", [cherryFizzShares.id]))!);
  // The fee for every month that has ended is on the books. This month's can be charged once it is over.
  for (const { month } of feeMonths) await chargeStableFee(ctx, dana, cherryFizzShares.id, month);

  await update(
    dana,
    sodaPop.id,
    dateAt(5, 2),
    "general",
    "Welcome to the Soda Pop partnership",
    "The offering has closed and the operating account is funded. Thank you all. He goes back to the track this month; I will post every workout, every vet visit and every bill here.",
  );
  await update(
    dana,
    sodaPop.id,
    dateAt(5, 26),
    "race_result",
    "Third at Ellis Park",
    "A good return. He was a little fresh early, settled on the turn and stayed on for third. The purse and every deduction are on the ledger.",
  );
  await update(
    dana,
    sodaPop.id,
    dateAt(3, 20),
    "race_result",
    "Winner at Churchill Downs!",
    "Everything went right. He broke sharply, sat second and wore down the leader inside the final furlong. After the jockey, the trainer, the barn and my management fee, most of the purse reached the operating account. I am proposing a distribution once the reserve is back to twelve months.",
  );
  await update(
    dana,
    sodaPop.id,
    dateAt(2, 9),
    "health",
    "Three weeks at the farm",
    "He came out of the win a touch body-sore, nothing on the X-rays. The vet and Reed both want to give him three weeks of turnout. Costs are lower this month as a result.",
  );
  await update(
    dana,
    sodaPop.id,
    dateAt(2, 12),
    "owners_note",
    "Visiting him at the farm",
    "Stonewall Farm is happy to have owners visit on Saturday mornings while he is turned out. Reply to this note and I will set it up.",
    "owners",
  );
  await update(
    dana,
    sodaPop.id,
    dateAt(1, 15),
    "race_result",
    "Fifth at Churchill Downs",
    "A tougher field and he needed the run after the break. He galloped out well. We will look for an easier spot next time.",
  );

  // Owners chose his last race, and passed over the trainer's pick to do it. He ran fifth.
  const optionIds = async (voteId: string) =>
    (await db.query(`SELECT id FROM race_vote_options WHERE vote_id = $1 ORDER BY position`, [voteId])).map((row) => row.id as string);
  const at = (date: string, time: string) => new Date(`${date}T${time}:00Z`);
  const churchillVote = await openRaceVote(
    ctx,
    dana,
    sodaPop.id,
    {
      options: [
        {
          raceDate: dateAt(1, 14),
          track: "Churchill Downs",
          raceNumber: 8,
          raceName: null,
          raceClass: "allowance",
          surface: "dirt",
          distance: "6 furlongs",
          purseCents: dollars(60_000),
          claimingPriceCents: null,
          conditions: "For three-year-olds and upward which have never won two races other than maiden, claiming or starter.",
        },
        {
          raceDate: dateAt(1, 16),
          track: "Churchill Downs",
          raceNumber: 4,
          raceName: null,
          raceClass: "allowance_optional_claiming",
          surface: "dirt",
          distance: "6 furlongs",
          purseCents: dollars(48_000),
          claimingPriceCents: dollars(50_000),
          conditions: null,
        },
      ],
      trainerPick: 1,
      closesAt: at(dateAt(1, 7), "22:00").toISOString(),
      note: "Reed's pick is the optional claiming race. The field is easier, and if he were claimed, $50,000 is more than he is valued at. The allowance pays more, but the field will be stronger.",
      eligibleAndFit: true,
    },
    at(dateAt(1, 3), "15:00"),
  );
  const [churchillAllowance, churchillOptional] = await optionIds(churchillVote.id);
  await castRaceBallot(ctx, ana, churchillVote.id, { optionId: churchillAllowance! }, at(dateAt(1, 4), "09:10"));
  await castRaceBallot(ctx, reed, churchillVote.id, { optionId: churchillOptional! }, at(dateAt(1, 4), "11:45"));
  await castRaceBallot(ctx, marcus, churchillVote.id, { optionId: churchillOptional! }, at(dateAt(1, 5), "19:30"));
  await castRaceBallot(ctx, sam, churchillVote.id, { optionId: churchillAllowance! }, at(dateAt(1, 6), "12:05"));
  await closeDueRaceVotes(db, at(dateAt(1, 7), "22:00"));

  // Owners are choosing his next race now. The count stays sealed until the vote closes.
  const opened = new Date(Date.now() - 26 * 3_600_000);
  const nextVote = await openRaceVote(
    ctx,
    dana,
    sodaPop.id,
    {
      options: [
        {
          raceDate: daysFromNow(10),
          track: "Turfway Park",
          raceNumber: 7,
          raceName: null,
          raceClass: "allowance",
          surface: "synthetic",
          distance: "6 1/2 furlongs",
          purseCents: dollars(46_000),
          claimingPriceCents: null,
          conditions: "For three-year-olds and upward which have never won two races other than maiden, claiming or starter.",
        },
        {
          raceDate: daysFromNow(11),
          track: "Turfway Park",
          raceNumber: 3,
          raceName: null,
          raceClass: "claiming",
          surface: "synthetic",
          distance: "6 furlongs",
          purseCents: dollars(34_000),
          claimingPriceCents: dollars(40_000),
          conditions: null,
        },
        {
          raceDate: daysFromNow(18),
          track: "Fair Grounds",
          raceNumber: 6,
          raceName: null,
          raceClass: "allowance",
          surface: "dirt",
          distance: "6 furlongs",
          purseCents: dollars(52_000),
          claimingPriceCents: null,
          conditions: null,
        },
      ],
      trainerPick: 0,
      closesAt: `${daysFromNow(3)}T22:00:00.000Z`,
      note: "Reed's pick is the Turfway allowance: he has trained well on the synthetic track and the trip suits him. The claiming race is the easiest of the three, but anyone licensed to claim could buy him for $40,000. Fair Grounds pays the most, but it means a van ride to New Orleans and about $1,400 in shipping and stabling, paid from the reserve.",
      eligibleAndFit: true,
    },
    opened,
  );
  const [turfwayAllowance, , fairGrounds] = await optionIds(nextVote.id);
  const hoursAfter = (hours: number) => new Date(opened.getTime() + hours * 3_600_000);
  await castRaceBallot(ctx, ana, nextVote.id, { optionId: turfwayAllowance! }, hoursAfter(2));
  await castRaceBallot(ctx, marcus, nextVote.id, { optionId: fairGrounds! }, hoursAfter(5));
  await castRaceBallot(ctx, priya, nextVote.id, { optionId: turfwayAllowance! }, hoursAfter(20));

  // --- 3. Iron Comet: open, partly reserved ------------------------------------------
  const ironComet = await createListing(
    ctx,
    luis,
    listingInput({
      stableId: rootBeer.id,
      jurisdiction: "us-ny",
      tier: "major",
      insuredValueCents: dollars(85_000),
      managementMonthlyCents: dollars(250),
      horse: {
        name: "Iron Comet",
        breed: "thoroughbred",
        sex: "colt",
        color: "Dark bay",
        foaledYear: new Date().getUTCFullYear() - 3,
        sire: "Meteor Shower",
        dam: "Cast Iron Lady",
        damSire: "Forge Ahead",
        registrationNumber: null,
        trainerName: "Imani Okafor",
        trainerBase: "Belmont Park, Elmont, New York",
        status: "racing",
        story:
          "A New York-bred colt bought for $70,000 as a yearling. He broke his maiden at Aqueduct at the second attempt and has trained forwardly since. As a state-bred he is eligible for New York-bred races and awards, which carry bigger purses than open company at the same level. Sample data for demonstration.",
        photoUrl: null,
        priorStarts: 4,
        priorWins: 1,
        priorSeconds: 1,
        priorThirds: 0,
        priorEarningsCents: dollars(62_300),
      },
      terms: {
        structure: "prepaid",
        valuationCents: dollars(85_000),
        valuationBasis:
          "Purchased for $70,000 as a yearling. Now a winner at three with $62,300 earned in four starts; valued by an independent appraiser at $85,000.",
        acquisitionCostCents: dollars(70_000),
        acquisitionNote: "Yearling sale purchase",
        unitsTotal: 1_000,
        unitsRetained: 400,
        reserveMonths: 12,
        setupCostsCents: dollars(4_000),
        minUnitsToClose: 300,
        maxUnitsPerMember: 29,
        // Owners with a checked New York licence and HISA registration may hold up to 15%.
        licensedMaxUnitsPerMember: 150,
        closesOn: daysFromNow(45),
        saleCarryBps: 1_500,
        perks: "Saratoga and Belmont paddock access for owners, quarterly owners' breakfast at the barn.",
        riskNotes: "He is lightly raced and unproven beyond state-bred company. New York day rates are among the highest in the country.",
      },
      racingAssumptions: {
        startsPerYear: 6,
        averagePurseCents: dollars(80_000),
        fieldSize: 8,
        finishRatesBps: [1_500, 1_500, 1_400, 1_300, 1_100],
      },
    }),
  );
  await addDocument(ctx, luis, ironComet.id, sampleDocument("Jockey Club registration (sample)", "registration"));
  await addDocument(ctx, luis, ironComet.id, sampleDocument("Mortality insurance binder (sample)", "insurance"));
  await goLive(luis, ironComet.id, { securitiesPath: "reg_cf", licensingThresholdBps: 300 });
  await buy(sam, luis, ironComet.id, 20);
  await buy(ana, luis, ironComet.id, 29);
  await buy(marcus, luis, ironComet.id, 25, false);
  await buy(priya, luis, ironComet.id, 10, false);
  await update(
    luis,
    ironComet.id,
    daysFromNow(-6),
    "training",
    "Half-mile breeze in 48 and change",
    "He worked in company on the training track this morning and finished well in hand. Imani is pointing him at a state-bred allowance next month.",
  );

  // --- 4. Thunder Bolt: newly listed, accredited investors only -------------------------
  const thunderBolt = await createListing(
    ctx,
    dana,
    listingInput({
      stableId: cherryFizz.id,
      jurisdiction: "us-ca",
      tier: "major",
      insuredValueCents: dollars(30_000),
      horse: {
        name: "Thunder Bolt",
        breed: "thoroughbred",
        sex: "filly",
        color: "Grey",
        foaledYear: new Date().getUTCFullYear() - 2,
        sire: "Storm Cellar",
        dam: "Bolt From The Blue",
        damSire: "Clear Skies",
        registrationNumber: null,
        trainerName: "Gabriela Ruiz",
        trainerBase: "San Luis Rey Downs, Bonsall, California",
        status: "in_training",
        story:
          "An unraced two-year-old grey filly, quick in the mornings and still learning her job. Buying into a horse who has never run is the riskiest way to own one: she may be very good, or she may never make the races. Shares are sold in larger pieces with running costs billed as they fall due. Sample data for demonstration.",
        photoUrl: null,
        priorStarts: 0,
        priorWins: 0,
        priorSeconds: 0,
        priorThirds: 0,
        priorEarningsCents: 0,
      },
      terms: {
        structure: "pay_as_you_go",
        valuationCents: dollars(30_000),
        valuationBasis: "Bought for $30,000 at a two-year-olds in training sale this spring and valued at her purchase price.",
        acquisitionCostCents: dollars(30_000),
        acquisitionNote: "Two-year-olds in training sale",
        unitsTotal: 100,
        unitsRetained: 40,
        reserveMonths: 3,
        setupCostsCents: dollars(1_500),
        minUnitsToClose: 20,
        maxUnitsPerMember: 4,
        closesOn: daysFromNow(60),
        saleCarryBps: 1_000,
        perks: "Morning visits at San Luis Rey Downs by arrangement.",
        riskNotes:
          "She has never raced. Running costs are billed quarterly to owners after the first three months, so owning her means paying in more money as she goes.",
      },
      racingAssumptions: {
        startsPerYear: 5,
        averagePurseCents: dollars(55_000),
        fieldSize: 8,
        finishRatesBps: [1_250, 1_250, 1_250, 1_250, 1_250],
      },
    }),
  );
  await goLive(dana, thunderBolt.id, { securitiesPath: "reg_d_506c", licensingThresholdBps: 500 });

  // --- 5. Ginger Snap: waiting for SodaPop's review ---------------------------------------
  const gingerSnap = await createListing(
    ctx,
    luis,
    listingInput({
      stableId: rootBeer.id,
      jurisdiction: "us-other",
      tier: "regional",
      insuredValueCents: dollars(12_500),
      horse: {
        name: "Ginger Snap",
        breed: "thoroughbred",
        sex: "mare",
        color: "Chestnut",
        foaledYear: new Date().getUTCFullYear() - 5,
        sire: "Snap Decision",
        dam: "Ginger Beer",
        damSire: "Old Fashioned",
        registrationNumber: null,
        trainerName: "Imani Okafor",
        trainerBase: "Finger Lakes, Farmington, New York",
        status: "racing",
        story:
          "A consistent mare who runs every three weeks at Finger Lakes and usually brings home a cheque. Small purses, small bills, plenty of starts. Sample data for demonstration.",
        photoUrl: null,
        priorStarts: 31,
        priorWins: 6,
        priorSeconds: 7,
        priorThirds: 5,
        priorEarningsCents: dollars(96_700),
      },
      terms: {
        structure: "prepaid",
        valuationCents: dollars(12_500),
        valuationBasis: "She runs for a $12,500 claiming tag and is valued at that price.",
        acquisitionCostCents: dollars(10_000),
        acquisitionNote: "Claimed at Finger Lakes",
        unitsTotal: 250,
        unitsRetained: 100,
        reserveMonths: 8,
        setupCostsCents: dollars(800),
        minUnitsToClose: 60,
        maxUnitsPerMember: 12,
        closesOn: null,
        saleCarryBps: 0,
        perks: null,
        riskNotes: "She runs in claiming races and can be claimed at any start.",
      },
      racingAssumptions: {
        startsPerYear: 12,
        averagePurseCents: dollars(16_000),
        fieldSize: 7,
        finishRatesBps: [1_900, 2_200, 1_600, 1_300, 1_000],
      },
    }),
  );
  await submitListing(ctx, luis, gingerSnap.id);

  // --- 6. Birch Beer: by invitation, for people the stable already knows -----------------
  const birchBeer = await createListing(ctx, luis, {
    ...listingInput({
      stableId: rootBeer.id,
      jurisdiction: "us-ny",
      tier: "mid",
      insuredValueCents: dollars(25_000),
      horse: {
        name: "Birch Beer",
        breed: "thoroughbred",
        sex: "gelding",
        color: "Bay",
        foaledYear: new Date().getUTCFullYear() - 4,
        sire: "Silver Birch",
        dam: "Small Batch",
        damSire: "Copper Kettle",
        registrationNumber: null,
        trainerName: "Imani Okafor",
        trainerBase: "Aqueduct, Ozone Park, New York",
        status: "racing",
        story:
          "A four-year-old gelding claimed for $25,000 at Aqueduct for a group of the stable's long-standing clients. Luis is not putting him on the public list: the shares are for people the stable already knows, who get the link from him directly. Sample data for demonstration.",
        photoUrl: null,
        priorStarts: 12,
        priorWins: 2,
        priorSeconds: 3,
        priorThirds: 1,
        priorEarningsCents: dollars(88_400),
      },
      terms: {
        structure: "prepaid",
        valuationCents: dollars(25_000),
        valuationBasis: "Claimed for $25,000 at Aqueduct three weeks ago, and valued at the claiming price.",
        acquisitionCostCents: dollars(25_000),
        acquisitionNote: "Claimed at Aqueduct",
        unitsTotal: 100,
        unitsRetained: 40,
        reserveMonths: 9,
        setupCostsCents: dollars(1_500),
        minUnitsToClose: 30,
        maxUnitsPerMember: 10,
        closesOn: daysFromNow(30),
        saleCarryBps: 0,
        perks: "Morning visits to the barn at Aqueduct by arrangement with the trainer.",
        riskNotes: "He runs in claiming races and can be claimed at any start, which ends the partnership at the claiming price.",
      },
      racingAssumptions: {
        startsPerYear: 9,
        averagePurseCents: dollars(42_000),
        fieldSize: 8,
        finishRatesBps: [1_600, 1_700, 1_400, 1_300, 1_100],
      },
    }),
    audience: "invited",
  });
  await addDocument(ctx, luis, birchBeer.id, sampleDocument("Jockey Club registration (sample)", "registration"));
  await goLive(luis, birchBeer.id, { securitiesPath: "reg_d_506b", licensingThresholdBps: 300 });
  // Ana opened the link and has paid for her shares. Sam has opened it and not decided yet.
  await openInvitation(ana, birchBeer.id);
  await buy(ana, luis, birchBeer.id, 10);
  await openInvitation(sam, birchBeer.id);

  // --- Root Beer Stables asks to sell shares in itself ------------------------------
  // Waiting for SodaPop to review it and choose how the shares may be offered.
  const rootBeerShares = await createStableFund(ctx, luis, rootBeer.id, {
    unitsTotal: 1_000,
    unitsRetained: 600,
    unitPriceCents: dollars(90),
    feeBps: 150,
    priceBasis:
      "The stable's 400 shares of Iron Comet at his $85,000 valuation ($34,000), its 40 shares of Birch Beer at his $25,000 claiming price ($10,000), and $46,000 of cash kept for claiming: $90,000 in all, or $90 a share.",
    useOfMoney: "Claiming two New York-breds at Aqueduct this winter, and the stable's part of their bills for their first year.",
    minUnitsToClose: 150,
    maxUnitsPerMember: 30,
    closesOn: daysFromNow(60),
    riskNotes:
      "New York day rates are among the highest in the country, so the stable's part of its horses' bills is large for the size of its string.",
  });
  await submitStableFund(ctx, luis, rootBeerShares.id);

  // --- owner's licences ---------------------------------------------------------------
  // Ana's New York owner's licence and HISA registration are checked, so she may hold
  // up to 150 shares of Iron Comet. Marcus has sent his New York licence to be checked.
  // Sam is working through the Kentucky steps and has asked SodaPop for help.
  const licence = (
    userId: string,
    authority: string,
    fields: { status: string; stepsDone: string[]; help?: boolean; number?: string; expiresOn?: string; checked?: boolean },
  ) =>
    db.query(
      `INSERT INTO owner_licences
         (id, user_id, authority, status, steps_done, help_requested, licence_number, expires_on,
          submitted_at, reviewed_at, reviewed_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
               CASE WHEN $7::text IS NULL THEN NULL ELSE now() END,
               CASE WHEN $9 THEN now() ELSE NULL END,
               CASE WHEN $9 THEN $10::uuid ELSE NULL END)`,
      [
        newId(),
        userId,
        authority,
        fields.status,
        JSON.stringify(fields.stepsDone),
        fields.help ?? false,
        fields.number ?? null,
        fields.expiresOn ?? null,
        fields.checked ?? false,
        admin.id,
      ],
    );
  await licence(ana.id, "us-ny", {
    status: "verified",
    stepsDone: ["form", "documents", "fingerprints", "pay"],
    number: "NY-OWN-204518",
    expiresOn: daysFromNow(240),
    checked: true,
  });
  await licence(ana.id, "hisa", { status: "verified", stepsDone: ["account", "register"], number: "HISA-77310", checked: true });
  await licence(marcus.id, "us-ny", {
    status: "submitted",
    stepsDone: ["form", "documents", "fingerprints", "pay"],
    number: "NY-OWN-311907",
    expiresOn: daysFromNow(330),
  });
  await licence(sam.id, "us-ky", { status: "in_progress", stepsDone: ["form"], help: true });

  await setState(db, "demo_data", true);
  return true;
}
