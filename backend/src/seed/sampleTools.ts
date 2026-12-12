/**
 * The steps the sample data is made of, shared by the first load (demo.ts)
 * and by the horses added to it later (moreHorses.ts): each one drives the
 * same service the API uses.
 */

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
  type SecuritiesPath,
  type UpdateKind,
} from "@sodapop/shared";
import type { AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import type { Db, Queryable } from "../db/index.ts";
import { addLedgerEntry } from "../services/books.ts";
import { postUpdate, submitListing } from "../services/listings.ts";
import { reviewOffering } from "../services/review.ts";
import { markFunded, reserveUnits } from "../services/subscriptions.ts";

/** A date `monthsBack` months before the current month, never later than today. */
export function dateAt(monthsBack: number, day: number): string {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, Math.min(day, 28)));
  return (date > now ? now : date).toISOString().slice(0, 10);
}

export function daysFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

export const acknowledgements = [...RISK_ACKNOWLEDGEMENT_KEYS];
export const stableAcknowledgements = [...STABLE_SHARE_ACKNOWLEDGEMENT_KEYS];

export interface ListingSpec {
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

export function listingInput(spec: ListingSpec): ListingInput {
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

/** One bill on a horse's books, on a day of some month. */
export interface SampleBill {
  category: LedgerCategory;
  day: number;
  amount: number;
  memo: string;
  payee: string;
}

/** A race result with the usual details filled in. */
export const race = (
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

export const sampleDocument = (title: string, kind: "registration" | "vet_exam" | "operating_agreement" | "insurance") =>
  ({ kind, title, url: "/images/sample-document.pdf", visibility: kind === "registration" ? "public" : "owners" }) as const;

/** The steps that need the database: `admin` reviews what the stables submit. */
export function sampleSteps(ctx: AppContext, admin: AuthUser) {
  const { db } = ctx;

  const goLive = async (
    manager: AuthUser,
    offeringId: string,
    review: { securitiesPath: SecuritiesPath; licensingThresholdBps: number | null },
  ) => {
    await submitListing(ctx, manager, offeringId);
    await reviewOffering(ctx, admin, offeringId, {
      decision: "approve",
      notes: null,
      securitiesPath: review.securitiesPath,
      investorEligibility: review.securitiesPath.startsWith("reg_d") ? "accredited_only" : "all",
      licensingThresholdBps: review.licensingThresholdBps,
    });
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

  const monthlyBills = async (manager: AuthUser, offeringId: string, monthsBack: number, bills: readonly SampleBill[]) => {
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

  const backdate = async (offeringId: string, wentLiveMonthsBack: number) => {
    await db.query(`UPDATE offerings SET went_live_at = $2, submitted_at = $2, reviewed_at = $2 WHERE id = $1`, [
      offeringId,
      new Date(`${dateAt(wentLiveMonthsBack, 3)}T15:00:00Z`),
    ]);
    const fundedAt = new Date(`${dateAt(wentLiveMonthsBack, 16)}T15:00:00Z`);
    await db.query(`UPDATE subscriptions SET created_at = $2, funded_at = $3 WHERE offering_id = $1 AND status = 'funded'`, [
      offeringId,
      new Date(`${dateAt(wentLiveMonthsBack, 9)}T15:00:00Z`),
      fundedAt,
    ]);
    // The shares paid for are held from the payment, not from the moment the sample was loaded.
    await db.query(`UPDATE holdings SET acquired_at = $2 WHERE offering_id = $1`, [offeringId, fundedAt]);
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

  return { goLive, buy, monthlyBills, backdate, update };
}

/**
 * The database inside a transaction, for code that starts its own, as placing
 * an order or recording a race does: that becomes a savepoint, so a refused
 * step undoes only its own writes, as it would on its own.
 */
export function joined(kind: Db["kind"], tx: Queryable): Db {
  let savepoints = 0;
  return {
    kind,
    query: tx.query.bind(tx),
    exec: tx.exec.bind(tx),
    async tx<T>(fn: (inner: Queryable) => Promise<T>): Promise<T> {
      savepoints += 1;
      const name = `seed_step_${savepoints}`;
      await tx.query(`SAVEPOINT ${name}`);
      try {
        const result = await fn(tx);
        await tx.query(`RELEASE SAVEPOINT ${name}`);
        return result;
      } catch (error) {
        await tx.query(`ROLLBACK TO SAVEPOINT ${name}`);
        throw error;
      }
    },
    async close() {
      // The transaction ends with the step that began it.
    },
  };
}
