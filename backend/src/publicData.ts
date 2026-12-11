/**
 * What SodaPop publishes about horses, for programs and assistants: the same
 * horses, under the same rules, as the public pages. Used by the data API
 * (/data/v1) and the MCP server (/mcp). Listings by invitation, listings not
 * yet approved, and anything about members never come through here. A horse's
 * books and the value of its shares do only where its shares trade, as they
 * do on its page: a buyer sees what a seller sees.
 */

import {
  projectYear,
  settleRace,
  type OfferingDetailDto,
  type OfferingSummaryDto,
  type RaceSettlement,
  type YearProjection,
} from "@sodapop/shared";
import type { AppContext } from "./context.ts";
import type { Row } from "./db/index.ts";
import { HttpError } from "./lib/errors.ts";
import { buildOfferingDetail, listPublicOfferings, requireVisibleOffering } from "./offerings/read.ts";
import { practiceMarketOn } from "./services/market.ts";

export type Which = "open" | "all";

/** Horses on the public list: with shares on offer now, or every one including those racing and wound up. */
export async function publicHorses(ctx: AppContext, which: Which = "open"): Promise<OfferingSummaryDto[]> {
  const all = await listPublicOfferings(ctx.db);
  return which === "all" ? all : all.filter((offering) => offering.status === "live");
}

/** One horse from the public list, or null when there is none by that slug that the public may see. */
export async function publicHorse(ctx: AppContext, slug: string): Promise<OfferingDetailDto | null> {
  try {
    const row = await publicHorseRow(ctx, slug);
    if (!row) return null;
    return await buildOfferingDetail(ctx.db, row, null, { invited: false, practiceMarket: await practiceMarketOn(ctx.db, ctx.config) });
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}

/**
 * The same horse as the database keeps it, for the parts built from the row, such as its market. Null when there
 * is none by that slug that the public may see.
 */
export async function publicHorseRow(ctx: AppContext, slug: string): Promise<Row | null> {
  try {
    const row = await requireVisibleOffering(ctx.db, { slug: slug.trim().toLowerCase() }, null);
    return row.audience === "public" ? row : null;
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}

/** A year of racing on the stable's own assumptions. An illustration, not a promise. */
export function yearOfRacing(offering: OfferingDetailDto): YearProjection {
  return projectYear({
    assumptions: offering.racingAssumptions,
    schedule: offering.purseSchedule,
    terms: offering.raceTerms,
    costProfile: offering.costProfile,
  });
}

export interface RacePayout {
  purseCents: number;
  finishPosition: number;
  fieldSize: number;
  settlement: RaceSettlement;
  sharesInHorse: number;
  /** Net to the horse's account divided by its shares, rounded to the cent. Owners are paid only when the stable declares a payout. */
  perShareCents: number;
}

/** What one race would bring into the horse's account, line by line. Returns a reason instead when the race could not happen. */
export function racePayout(
  offering: OfferingDetailDto,
  race: { purseCents: number; finishPosition: number; fieldSize?: number | undefined },
): RacePayout | { problem: string } {
  const fieldSize = race.fieldSize ?? offering.racingAssumptions.fieldSize;
  if (race.finishPosition > fieldSize) {
    return { problem: `A horse cannot finish ${race.finishPosition} in a field of ${fieldSize}.` };
  }
  const settlement = settleRace({
    purseCents: race.purseCents,
    schedule: offering.purseSchedule,
    finishPosition: race.finishPosition,
    fieldSize,
    terms: offering.raceTerms,
  });
  const sharesInHorse = offering.terms.unitsTotal;
  return {
    purseCents: race.purseCents,
    finishPosition: race.finishPosition,
    fieldSize,
    settlement,
    sharesInHorse,
    perShareCents: Math.round(settlement.netToOperatingCents / sharesInHorse),
  };
}
