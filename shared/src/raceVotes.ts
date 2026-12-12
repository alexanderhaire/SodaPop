/**
 * Owners' votes on which race a horse runs in next.
 *
 * The stable puts forward two to six races the horse is eligible for and fit
 * to run in, and marks the trainer's pick. Owners vote with their shares: one
 * share, one vote, counted as held when the vote opened. The stable's own
 * shares do not vote, because the stable chose the list.
 *
 * Nobody sees the count before the vote closes, the stable included. When it
 * closes, the result is posted for everyone at the same moment, like any
 * other news that could change what a share is worth.
 *
 * A tie goes to the trainer's pick if it is one of the tied races, otherwise
 * to the tied race listed first. If nobody votes, the trainer's pick stands.
 * The stable can still keep the horse out of the chosen race for its welfare,
 * but it has to say why, in public.
 */

import { RACE_CLASSES, SURFACES, type HorseStatus, type RaceClass, type Surface } from "./domain.ts";
import { addCalendarDays, dateIn, startOfDayIn, timeZoneLabel } from "./calendar.ts";
import { formatUsd } from "./money.ts";

export const RACE_VOTE_LIMITS = {
  minOptions: 2,
  maxOptions: 6,
  /** Owners always get at least this long to vote. */
  minHoursOpen: 12,
  maxDaysOpen: 14,
  /** How far ahead a race on the list can be. */
  maxDaysAhead: 90,
} as const;

/** A vote can only be opened for a horse that could run. */
export const HORSE_STATUSES_FOR_RACE_VOTES: readonly HorseStatus[] = ["unraced", "in_training", "racing"];

export type RaceVoteStatus = "open" | "closed" | "called_off";
export type RaceVoteDecision = "votes" | "tie" | "no_votes";

export type ClaimRule = "required" | "optional" | "none";

/**
 * Whether a race of this kind has a claiming price. In a claiming race anyone
 * licensed to claim can buy the horse for that price. In an allowance
 * optional claiming race the horse runs for a price only if entered for one.
 */
export function claimRule(raceClass: RaceClass): ClaimRule {
  if (raceClass === "claiming" || raceClass === "maiden_claiming") return "required";
  if (raceClass === "allowance_optional_claiming") return "optional";
  return "none";
}

export interface RaceVoteTally {
  /** Shares voted for each race, in the order the races were listed. */
  totals: { optionId: string; units: number }[];
  unitsVoted: number;
  winnerId: string;
  decidedBy: RaceVoteDecision;
}

/** Count a closed vote. Each ballot carries the shares its owner held when the vote opened. */
export function tallyRaceVote(
  optionIds: readonly string[],
  trainerPickId: string,
  ballots: readonly { optionId: string; units: number }[],
): RaceVoteTally {
  if (!optionIds.includes(trainerPickId)) throw new Error("The trainer's pick must be one of the races on the vote");
  const byOption = new Map(optionIds.map((id) => [id, 0]));
  for (const ballot of ballots) {
    const current = byOption.get(ballot.optionId);
    if (current === undefined) throw new Error(`A ballot is for a race that is not on this vote: ${ballot.optionId}`);
    if (!Number.isInteger(ballot.units) || ballot.units <= 0) throw new Error("A ballot must carry a whole number of shares");
    byOption.set(ballot.optionId, current + ballot.units);
  }
  const totals = optionIds.map((optionId) => ({ optionId, units: byOption.get(optionId) ?? 0 }));
  const unitsVoted = totals.reduce((sum, total) => sum + total.units, 0);
  if (unitsVoted === 0) return { totals, unitsVoted, winnerId: trainerPickId, decidedBy: "no_votes" };

  const most = Math.max(...totals.map((total) => total.units));
  const leaders = totals.filter((total) => total.units === most).map((total) => total.optionId);
  if (leaders.length === 1) return { totals, unitsVoted, winnerId: leaders[0] as string, decidedBy: "votes" };
  const winnerId = leaders.includes(trainerPickId) ? trainerPickId : (leaders[0] as string);
  return { totals, unitsVoted, winnerId, decidedBy: "tie" };
}

export interface FieldProblem {
  path: (string | number)[];
  message: string;
}

/**
 * Problems with when a vote closes and when its races are, measured from
 * `now`. Race days are days on SodaPop's calendar, in `timeZone`; the vote
 * must close before the first race day on the list begins.
 */
export function raceVoteTimingProblems(
  input: { closesAt: string; options: readonly { raceDate: string }[] },
  now: Date,
  timeZone: string,
): FieldProblem[] {
  const problems: FieldProblem[] = [];
  const today = dateIn(timeZone, now);
  const lastDay = addCalendarDays(today, RACE_VOTE_LIMITS.maxDaysAhead);
  const goodDates: string[] = [];
  input.options.forEach((option, index) => {
    if (option.raceDate <= today) {
      problems.push({ path: ["options", index, "raceDate"], message: "Pick a race after today" });
    } else if (option.raceDate > lastDay) {
      problems.push({
        path: ["options", index, "raceDate"],
        message: `Pick a race in the next ${RACE_VOTE_LIMITS.maxDaysAhead} days`,
      });
    } else {
      goodDates.push(option.raceDate);
    }
  });

  const closesAt = new Date(input.closesAt).getTime();
  const hoursOpen = (closesAt - now.getTime()) / 3_600_000;
  // Measured against the races that are possible, so one wrong date is reported once.
  const firstRace = goodDates.sort()[0];
  if (Number.isNaN(closesAt)) {
    problems.push({ path: ["closesAt"], message: "Pick when the vote closes" });
  } else if (hoursOpen < RACE_VOTE_LIMITS.minHoursOpen) {
    problems.push({ path: ["closesAt"], message: `Give owners at least ${RACE_VOTE_LIMITS.minHoursOpen} hours to vote` });
  } else if (hoursOpen > RACE_VOTE_LIMITS.maxDaysOpen * 24) {
    problems.push({ path: ["closesAt"], message: `Close the vote within ${RACE_VOTE_LIMITS.maxDaysOpen} days` });
  } else if (firstRace && closesAt >= startOfDayIn(timeZone, firstRace).getTime()) {
    problems.push({
      path: ["closesAt"],
      message: `Close the vote before the first race day begins: midnight, ${timeZoneLabel(timeZone)}`,
    });
  }
  return problems;
}

export interface RaceOptionFacts {
  raceDate: string;
  track: string;
  raceNumber: number | null;
  raceName: string | null;
  raceClass: RaceClass;
  surface: Surface;
  distance: string;
  purseCents: number;
  claimingPriceCents: number | null;
}

/** "Sat, Dec 20, 2026" */
export function formatRaceDay(raceDate: string): string {
  return new Date(`${raceDate}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "Turfway Park, Sat, Dec 20, 2026, race 6" */
export function raceOptionHeading(option: RaceOptionFacts): string {
  return `${option.track}, ${formatRaceDay(option.raceDate)}${option.raceNumber ? `, race ${option.raceNumber}` : ""}`;
}

/** "Allowance, 6 1/2 furlongs on synthetic, purse $46,000" and the claiming price, if there is one. */
export function raceOptionSummary(option: RaceOptionFacts): string {
  const kind = option.raceName
    ? `${option.raceName} (${RACE_CLASSES[option.raceClass].toLowerCase()})`
    : RACE_CLASSES[option.raceClass];
  const parts = [kind, `${option.distance} on ${SURFACES[option.surface].toLowerCase()}`, `purse ${formatUsd(option.purseCents, { cents: "never" })}`];
  if (option.claimingPriceCents !== null) {
    parts.push(`can be claimed for ${formatUsd(option.claimingPriceCents, { cents: "never" })}`);
  }
  return parts.join(", ");
}

/**
 * "Dec 12, 2026, 5:00 PM EST": for text that is stored, where the reader's time zone is not known. It is given in
 * SodaPop's time zone, the one its race days and charts are in, and names it.
 */
export function formatVoteClose(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  });
}

/** How the result came about, in a sentence. */
export function raceVoteOutcome(decidedBy: RaceVoteDecision, winnerIsTrainerPick: boolean): string {
  if (decidedBy === "no_votes") return "No owner voted, so the trainer's pick stands.";
  if (decidedBy === "tie") {
    return winnerIsTrainerPick
      ? "The vote was tied, so the trainer's pick stands."
      : "The vote was tied between races the trainer had not picked, so the one listed first stands.";
  }
  return winnerIsTrainerPick ? "Owners chose the trainer's pick." : "Owners chose a different race from the trainer's pick.";
}

/** Shown beside every result: an entry is not a start. */
export const ENTRY_IS_NOT_A_START =
  "Entering does not promise a start. A race can fill up or be called off, and the trainer can scratch a horse that is not right on the day.";
