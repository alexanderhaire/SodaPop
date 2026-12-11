import request from "supertest";
import {
  addCalendarDays,
  costProfileFromTier,
  dateIn,
  DEFAULT_TIME_ZONE,
  dollars,
  findJurisdictionPreset,
  purseScheduleFromPreset,
  raceTermsFromPreset,
  RISK_ACKNOWLEDGEMENT_KEYS,
  type ListingInput,
} from "@sodapop/shared";
import type { Express } from "express";
import { createApp } from "../src/app.ts";
import { ensureAdmin } from "../src/auth.ts";
import { loadConfig, type Config } from "../src/config.ts";
import type { AppContext } from "../src/context.ts";
import { createDb } from "../src/db/index.ts";
import { migrate } from "../src/db/migrate.ts";

export const ADMIN = { email: "admin@example.test", password: "correct-horse-battery" };
export const PASSWORD = "a-long-test-password";

export interface TestApp {
  app: Express;
  ctx: AppContext;
  close(): Promise<void>;
}

/**
 * A fresh application on its own database: in memory by default, or a
 * throwaway database on a real Postgres server when TEST_DATABASE_URL is set
 * (for example postgres://user:password@localhost:5432/postgres).
 */
export async function createTestApp(overrides: Partial<Config> = {}): Promise<TestApp> {
  const config: Config = {
    ...loadConfig({
      NODE_ENV: "test",
      ADMIN_EMAIL: ADMIN.email,
      ADMIN_PASSWORD: ADMIN.password,
      UPLOAD_DIR: `/tmp/sodapop-test-uploads-${process.pid}-${Math.random().toString(36).slice(2)}`,
    }),
    ...overrides,
  };
  const server = process.env.TEST_DATABASE_URL;
  let dropDatabase = async () => {};
  let databaseUrl: string | null = null;
  if (server) {
    const name = `sodapop_test_${process.pid}_${Math.random().toString(36).slice(2, 10)}`;
    const maintenance = await createDb({ databaseUrl: server, dataDir: null });
    await maintenance.exec(`CREATE DATABASE ${name}`);
    await maintenance.close();
    const url = new URL(server);
    url.pathname = `/${name}`;
    databaseUrl = url.toString();
    dropDatabase = async () => {
      const again = await createDb({ databaseUrl: server, dataDir: null });
      await again.exec(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await again.close();
    };
  }
  const db = await createDb({ databaseUrl, dataDir: null });
  await migrate(db);
  const ctx: AppContext = { db, config };
  await ensureAdmin(ctx);
  return {
    app: createApp(ctx),
    ctx,
    async close() {
      await db.close();
      await dropDatabase();
    },
  };
}

export type Agent = ReturnType<typeof request.agent>;

export async function signIn(app: Express, email: string, password: string): Promise<Agent> {
  const agent = request.agent(app);
  await agent.post("/api/auth/login").send({ email, password }).expect(200);
  return agent;
}

export async function signUp(app: Express, email: string, fullName: string): Promise<{ agent: Agent; id: string }> {
  const agent = request.agent(app);
  const response = await agent.post("/api/auth/register").send({ email, password: PASSWORD, fullName }).expect(201);
  return { agent, id: response.body.user.id };
}

export const acknowledgements = [...RISK_ACKNOWLEDGEMENT_KEYS];

export const silks = {
  body: "#B3202A",
  bodyPattern: "sash",
  bodyAccent: "#F4EBDD",
  sleeves: "#F4EBDD",
  sleevePattern: "hoops",
  sleeveAccent: "#B3202A",
  cap: "#B3202A",
  capPattern: "plain",
  capAccent: "#F4EBDD",
} as const;

/** A complete, valid listing. Tests override the parts they care about. */
export function sampleListing(stableId: string, terms: Partial<ListingInput["terms"]> = {}, name = "Test Runner"): ListingInput {
  const preset = findJurisdictionPreset("us-other")!;
  return {
    stableId,
    horse: {
      name,
      breed: "thoroughbred",
      sex: "gelding",
      color: "Bay",
      foaledYear: 2022,
      sire: "Sire",
      dam: "Dam",
      damSire: null,
      registrationNumber: null,
      trainerName: "Terry Trainer",
      trainerBase: "Somewhere Downs",
      status: "racing",
      story: "A horse invented for the test suite, described in enough words to satisfy the minimum length.",
      photoUrl: null,
      priorStarts: 5,
      priorWins: 1,
      priorSeconds: 1,
      priorThirds: 0,
      priorEarningsCents: dollars(30_000),
    },
    terms: {
      structure: "prepaid",
      valuationCents: dollars(60_000),
      valuationBasis: "Claimed for sixty thousand dollars last month.",
      acquisitionCostCents: dollars(60_000),
      acquisitionNote: null,
      unitsTotal: 1_000,
      unitsRetained: 300,
      reserveMonths: 12,
      setupCostsCents: dollars(2_000),
      minUnitsToClose: 100,
      maxUnitsPerMember: 49,
      licensedMaxUnitsPerMember: null,
      closesOn: null,
      saleCarryBps: 0,
      perks: null,
      riskNotes: null,
      jurisdiction: "Test State",
      ...terms,
    },
    costProfile: costProfileFromTier("mid", {
      insuredValueCents: dollars(60_000),
      managementMonthlyCents: 0,
      platformMonthlyCents: 0,
    }),
    raceTerms: raceTermsFromPreset(preset),
    purseSchedule: purseScheduleFromPreset(preset.pursePreset),
    racingAssumptions: { startsPerYear: 6, averagePurseCents: dollars(40_000), fieldSize: 8, finishRatesBps: [1_250, 1_250, 1_250] },
  };
}

/** Today on SodaPop's calendar (New York time unless TIME_ZONE says otherwise), as the server counts it. */
export function today(): string {
  return dateIn(DEFAULT_TIME_ZONE);
}

/** A date this many days from today on SodaPop's calendar. */
export function daysFromToday(days: number): string {
  return addCalendarDays(today(), days);
}

/** Stable owner with a verified stable, ready to list. */
export async function createVerifiedStable(test: TestApp, admin: Agent, email: string, name: string) {
  const owner = await signUp(test.app, email, `${name} Owner`);
  const stable = await owner.agent.post("/api/my/stables").send({ name, location: "Testville", about: null, licenseInfo: null, silks }).expect(201);
  await admin
    .patch(`/api/admin/stables/${stable.body.id}`)
    .send({ verificationStatus: "verified", name, licenseInfo: null })
    .expect(200);
  return { ...owner, stableId: stable.body.id as string };
}

/** Create a listing and take it all the way to live. */
export async function goLive(
  owner: Agent,
  admin: Agent,
  listing: ListingInput,
  review: Record<string, unknown> = {},
): Promise<{ id: string; slug: string }> {
  const created = await owner.post("/api/manage/listings").send(listing).expect(201);
  await owner.post(`/api/manage/listings/${created.body.id}/submit`).send({}).expect(200);
  await admin
    .post(`/api/admin/offerings/${created.body.id}/review`)
    .send({ decision: "approve", securitiesPath: "reg_cf", licensingThresholdBps: 500, ...review })
    .expect(200);
  return created.body;
}

/** A member whose identity SodaPop has verified. */
export async function createVerifiedMember(test: TestApp, admin: Agent, email: string, fullName: string) {
  const member = await signUp(test.app, email, fullName);
  await admin.patch(`/api/admin/users/${member.id}`).send({ kycStatus: "verified" }).expect(200);
  return member;
}

/** The statements the server sends to the database while `action` runs. */
export async function statementsDuring(test: TestApp, action: () => Promise<unknown>): Promise<string[]> {
  const db = test.ctx.db;
  const transaction = db.tx;
  const seen: string[] = [];
  db.tx = ((fn) =>
    transaction.call(db, (tx) =>
      fn({
        query: (sql, params) => {
          seen.push(sql.trim());
          return tx.query(sql, params);
        },
        exec: (sql) => tx.exec(sql),
      }),
    )) as typeof db.tx;
  try {
    await action();
  } finally {
    db.tx = transaction;
  }
  return seen;
}
