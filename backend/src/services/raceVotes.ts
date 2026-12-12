/**
 * Owners' votes on a horse's next race.
 *
 * The stable opens a vote on a shortlist of races and marks the trainer's
 * pick. Owners on the roll (shares held when the vote opened, the stable's
 * own excluded) vote until it closes, and may change their vote until then.
 * The count is never shown before the close, to anyone. At the close SodaPop
 * counts it and posts the result as news, for everyone at once. The stable
 * can call a vote off, or keep the horse out of the chosen race, only by
 * posting its reason for everyone.
 *
 * Every function takes an optional clock, so the demo data and the tests can
 * set the time. Without one, news is stamped by the database like any other
 * post, so following the board in posting order never misses a result.
 */

import {
  claimRule,
  ENTRY_IS_NOT_A_START,
  formatRaceDay,
  formatVoteClose,
  HORSE_STATUSES_FOR_RACE_VOTES,
  raceOptionHeading,
  raceOptionSummary,
  raceVoteOutcome,
  raceVoteTimingProblems,
  tallyRaceVote,
  type RaceBallotInput,
  type RaceOptionFacts,
  type RaceVoteDecision,
  type RaceVoteDto,
  type RaceVoteInput,
  type RaceVoteOptionDto,
  type RaceVoteStopInput,
  type UpdateKind,
} from "@sodapop/shared";
import type { AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one, type Db, type Queryable, type Row } from "../db/index.ts";
import { audit } from "../lib/audit.ts";
import { calendarTimeZone, iso, isoRequired, today } from "../lib/dates.ts";
import { badRequest, conflict, forbidden, HttpError, notFound } from "../lib/errors.ts";
import { newId } from "../lib/security.ts";
import { insertNews } from "./board.ts";
import { lockManagedOffering, requireStatus } from "./common.ts";
import { reopenSoon } from "./market.ts";

/** How many votes the horse's page shows, newest first. */
const VOTES_SHOWN = 5;

function optionFacts(row: Row): RaceOptionFacts & { id: string; isTrainerPick: boolean } {
  return {
    id: row.id,
    raceDate: row.race_date,
    track: row.track,
    raceNumber: row.race_number,
    raceName: row.race_name,
    raceClass: row.race_class,
    surface: row.surface,
    distance: row.distance,
    purseCents: Number(row.purse_cents),
    claimingPriceCents: row.claiming_price_cents === null ? null : Number(row.claiming_price_cents),
    isTrainerPick: row.is_trainer_pick,
  };
}

async function postNews(
  tx: Queryable,
  news: { offeringId: string; authorUserId: string | null; kind: UpdateKind; title: string; body: string; at: Date | null },
): Promise<void> {
  await insertNews(tx, {
    id: newId(),
    offeringId: news.offeringId,
    authorUserId: news.authorUserId,
    kind: news.kind,
    title: news.title.slice(0, 140),
    body: news.body,
    visibility: "public",
    at: news.at,
  });
}

// --- opening a vote ---------------------------------------------------------------

export async function openRaceVote(
  ctx: AppContext,
  user: AuthUser,
  offeringId: string,
  input: RaceVoteInput,
  clock?: Date,
): Promise<{ id: string }> {
  const now = clock ?? new Date();
  const problems = raceVoteTimingProblems(input, now, calendarTimeZone());
  if (problems.length > 0) {
    const fields: Record<string, string> = {};
    for (const problem of problems) fields[problem.path.join(".")] ??= problem.message;
    throw new HttpError(400, "validation_failed", "Please check the highlighted fields.", fields);
  }
  input.options.forEach((option) => {
    // The schema checks this too; repeated here because the service is also called directly.
    if (claimRule(option.raceClass) === "required" && option.claimingPriceCents === null) {
      throw badRequest("Every claiming race needs its claiming price.");
    }
  });

  return ctx.db.tx(async (tx) => {
    const offering = await lockManagedOffering(tx, user, offeringId);
    requireStatus(offering, ["active"], "Owners can vote on races once the offering has closed.");
    if (!HORSE_STATUSES_FOR_RACE_VOTES.includes(offering.horse_status)) {
      throw conflict(`${offering.horse_name} is not marked as racing or in training, so there is no race to vote on.`);
    }
    const open = await one(tx, `SELECT id FROM race_votes WHERE offering_id = $1 AND status = 'open'`, [offeringId]);
    if (open) {
      throw conflict(`Owners are already voting on ${offering.horse_name}'s next race. Wait for it to close, or call it off.`);
    }
    const roll = await tx.query(
      `SELECT user_id, units FROM holdings WHERE offering_id = $1 AND units > 0 AND NOT is_stable ORDER BY user_id`,
      [offeringId],
    );
    if (roll.length === 0) throw conflict("Nobody but the stable owns shares in this horse, so there is nobody to vote.");
    const sharesEligible = roll.reduce((sum, row) => sum + Number(row.units), 0);

    const voteId = newId();
    await tx.query(
      `INSERT INTO race_votes (id, offering_id, note, opened_by_user_id, opened_at, closes_at, shares_eligible, people_eligible)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [voteId, offeringId, input.note, user.id, now, new Date(input.closesAt), sharesEligible, roll.length],
    );
    for (const [position, option] of input.options.entries()) {
      await tx.query(
        `INSERT INTO race_vote_options
           (id, vote_id, position, is_trainer_pick, race_date, track, race_number, race_name, race_class, surface,
            distance, purse_cents, claiming_price_cents, conditions)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          newId(),
          voteId,
          position,
          position === input.trainerPick,
          option.raceDate,
          option.track,
          option.raceNumber,
          option.raceName,
          option.raceClass,
          option.surface,
          option.distance,
          option.purseCents,
          option.claimingPriceCents,
          option.conditions,
        ],
      );
    }
    for (const row of roll) {
      await tx.query(`INSERT INTO race_vote_rolls (vote_id, user_id, units) VALUES ($1, $2, $3)`, [voteId, row.user_id, row.units]);
    }

    const horse = offering.horse_name as string;
    const lines = [
      `${offering.stable_name} has put forward ${input.options.length} races ${horse} is eligible for and fit to run in. Owners vote until ${formatVoteClose(input.closesAt, ctx.config.timeZone)}.`,
      "",
      ...input.options.map(
        (option, index) =>
          `${index + 1}. ${raceOptionHeading(option)}: ${raceOptionSummary(option)}.${index === input.trainerPick ? " The trainer's pick." : ""}`,
      ),
    ];
    if (input.note) lines.push("", input.note);
    lines.push(
      "",
      "Each share an owner held when the vote opened is one vote. The stable's own shares do not vote. Nobody sees the count until the vote closes, the stable included, and the result will be posted here for everyone at the same moment.",
    );
    await postNews(tx, {
      offeringId,
      authorUserId: user.id,
      kind: "race_entry",
      title: `Owners are choosing ${horse}'s next race`,
      body: lines.join("\n"),
      at: clock ?? null,
    });
    await audit(tx, {
      actorUserId: user.id,
      action: "race_vote.open",
      entity: "race_vote",
      entityId: voteId,
      detail: { offeringId, races: input.options.length, closesAt: input.closesAt, sharesEligible, peopleEligible: roll.length },
    });
    return { id: voteId };
  });
}

// --- voting -----------------------------------------------------------------------

export async function castRaceBallot(
  ctx: AppContext,
  user: AuthUser,
  voteId: string,
  input: RaceBallotInput,
  clock?: Date,
): Promise<void> {
  const now = clock ?? new Date();
  await ctx.db.tx(async (tx) => {
    // Locking the vote row keeps a ballot and the count from passing each other.
    const vote = await one(
      tx,
      `SELECT v.id, v.offering_id, v.status, v.closes_at, o.status AS offering_status
         FROM race_votes v JOIN offerings o ON o.id = v.offering_id
        WHERE v.id = $1
          FOR UPDATE OF v`,
      [voteId],
    );
    if (!vote) throw notFound("That vote");
    if (vote.offering_status !== "active") throw conflict("This horse's co-ownership has ended, so its vote is closed.");
    const roll = await one(tx, `SELECT units FROM race_vote_rolls WHERE vote_id = $1 AND user_id = $2`, [voteId, user.id]);
    if (!roll) throw forbidden("Only owners who held shares when this vote opened can vote in it.");
    if (vote.status !== "open" || new Date(vote.closes_at) <= now) throw conflict("This vote has closed.");
    const option = await one(tx, `SELECT id FROM race_vote_options WHERE id = $1 AND vote_id = $2`, [input.optionId, voteId]);
    if (!option) throw badRequest("Pick one of the races on this vote.", { optionId: "Pick one of the races on this vote" });
    await tx.query(
      `INSERT INTO race_vote_ballots (vote_id, user_id, option_id, cast_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (vote_id, user_id) DO UPDATE SET option_id = EXCLUDED.option_id, cast_at = EXCLUDED.cast_at`,
      [voteId, user.id, input.optionId, now],
    );
    // The choice itself is kept out of the audit log: ballots stay secret.
    await audit(tx, { actorUserId: user.id, action: "race_vote.ballot", entity: "race_vote", entityId: voteId });
  });
}

// --- closing and counting ------------------------------------------------------------

/** Count every vote whose closing time has passed and post each result. Returns how many closed. */
export async function closeDueRaceVotes(db: Db, clock?: Date): Promise<number> {
  const now = clock ?? new Date();
  const due = await db.query(`SELECT id FROM race_votes WHERE status = 'open' AND closes_at <= $1 ORDER BY closes_at, id`, [now]);
  let closed = 0;
  for (const { id } of due) {
    const didClose = await db.tx(async (tx) => {
      // The horse first, then the vote: the order the stable's stop takes, so the two cannot deadlock.
      const found = await one(tx, `SELECT offering_id FROM race_votes WHERE id = $1`, [id]);
      if (!found) return false;
      const offering = await one(tx, `SELECT id, status FROM offerings WHERE id = $1 FOR UPDATE`, [found.offering_id]);
      const vote = await one(
        tx,
        `SELECT v.*, h.name AS horse_name
           FROM race_votes v
           JOIN offerings o ON o.id = v.offering_id
           JOIN horses h ON h.id = o.horse_id
          WHERE v.id = $1
            FOR UPDATE OF v`,
        [id],
      );
      // Closed by another worker since the list was read.
      if (!offering || !vote || vote.status !== "open") return false;
      if (offering.status !== "active") {
        // The co-ownership ended while owners were voting: nothing to enter, so nothing is counted or posted.
        await tx.query(`UPDATE race_votes SET status = 'called_off', stop_reason = $2, stopped_at = $3 WHERE id = $1`, [
          id,
          "The co-ownership ended before the vote closed, so the votes were not counted.",
          now,
        ]);
        return false;
      }
      const options = (await tx.query(`SELECT * FROM race_vote_options WHERE vote_id = $1 ORDER BY position`, [id])).map(optionFacts);
      const ballots = await tx.query(
        `SELECT b.option_id, r.units
           FROM race_vote_ballots b
           JOIN race_vote_rolls r ON r.vote_id = b.vote_id AND r.user_id = b.user_id
          WHERE b.vote_id = $1`,
        [id],
      );
      const pick = options.find((option) => option.isTrainerPick);
      if (!pick) throw new Error(`race vote ${id} has no trainer's pick`);
      const tally = tallyRaceVote(
        options.map((option) => option.id),
        pick.id,
        ballots.map((ballot) => ({ optionId: ballot.option_id, units: Number(ballot.units) })),
      );
      await tx.query(
        `UPDATE race_votes SET status = 'closed', closed_at = $2, winner_option_id = $3, decided_by = $4 WHERE id = $1`,
        [id, now, tally.winnerId, tally.decidedBy],
      );

      const winner = options.find((option) => option.id === tally.winnerId) as (typeof options)[number];
      const horse = vote.horse_name as string;
      const unitsFor = new Map(tally.totals.map((total) => [total.optionId, total.units]));
      const lines = [
        `Owners chose ${raceOptionHeading(winner)}: ${raceOptionSummary(winner)}.`,
        raceVoteOutcome(tally.decidedBy, winner.isTrainerPick),
        "",
        "The count, in shares:",
        ...options.map(
          (option) =>
            `${raceOptionHeading(option)}${option.isTrainerPick ? " (the trainer's pick)" : ""}: ${unitsFor.get(option.id) ?? 0}`,
        ),
        "",
        `${ballots.length} of ${vote.people_eligible} owners voted, with ${tally.unitsVoted} of ${vote.shares_eligible} shares.`,
        "",
        `The stable will now enter ${horse}. ${ENTRY_IS_NOT_A_START}`,
      ];
      // Posted by SodaPop, which made the count, not by the stable.
      await postNews(tx, {
        offeringId: vote.offering_id,
        authorUserId: null,
        kind: "race_entry",
        title: `Owners chose ${horse}'s next race: ${winner.track}, ${formatRaceDay(winner.raceDate)}`,
        body: lines.join("\n"),
        at: clock ?? null,
      });
      await audit(tx, {
        actorUserId: null,
        action: "race_vote.close",
        entity: "race_vote",
        entityId: id,
        detail: { winnerOptionId: tally.winnerId, decidedBy: tally.decidedBy, unitsVoted: tally.unitsVoted, totals: tally.totals },
      });
      return true;
    });
    if (didClose) closed += 1;
  }
  return closed;
}

/** Close whatever is due before a page is read. A failure here must never stop the page from loading. */
export async function settleDueRaceVotes(ctx: AppContext): Promise<void> {
  try {
    await closeDueRaceVotes(ctx.db);
  } catch (error) {
    console.error("closing due race votes failed", error);
  }
}

// --- the stable's stop ----------------------------------------------------------------

/**
 * Call off an open vote, or keep the horse out of the race owners chose.
 * Either way the reason goes to everyone, and the stop cannot be undone.
 */
export async function stopRaceVote(
  ctx: AppContext,
  user: AuthUser,
  voteId: string,
  input: RaceVoteStopInput,
  clock?: Date,
): Promise<{ outcome: "called_off" | "declined" }> {
  const now = clock ?? new Date();
  const stopped = await ctx.db.tx(async (tx) => {
    const found = await one(tx, `SELECT offering_id FROM race_votes WHERE id = $1`, [voteId]);
    if (!found) throw notFound("That vote");
    const offering = await lockManagedOffering(tx, user, found.offering_id);
    const vote = await one(tx, `SELECT * FROM race_votes WHERE id = $1 FOR UPDATE`, [voteId]);
    if (!vote) throw notFound("That vote");
    if (vote.stop_reason) throw conflict("The stable has already stopped this vote and said why.");
    const horse = offering.horse_name as string;

    if (vote.status === "open") {
      if (new Date(vote.closes_at) <= now) {
        throw conflict("This vote has just closed. Reload the page to see the result.");
      }
      await tx.query(
        `UPDATE race_votes SET status = 'called_off', stop_reason = $2, stopped_at = $3, stopped_by_user_id = $4 WHERE id = $1`,
        [voteId, input.reason, now, user.id],
      );
      await postNews(tx, {
        offeringId: offering.id,
        authorUserId: user.id,
        kind: "race_entry",
        title: `The vote on ${horse}'s next race was called off`,
        body: `${offering.stable_name} called off the vote before it closed. The reason it gave:\n\n${input.reason}\n\nVotes already cast will not be counted or published.`,
        at: clock ?? null,
      });
      await audit(tx, { actorUserId: user.id, action: "race_vote.call_off", entity: "race_vote", entityId: voteId, detail: { offeringId: offering.id } });
      return { outcome: "called_off" as const };
    }

    if (vote.status !== "closed") throw conflict("This vote was called off.");
    const winner = optionFacts(
      (await one(tx, `SELECT * FROM race_vote_options WHERE id = $1`, [vote.winner_option_id])) as Row,
    );
    if (winner.raceDate < today(now)) {
      throw conflict("The race owners chose has already been run. Post what happened as a race result instead.");
    }
    await tx.query(`UPDATE race_votes SET stop_reason = $2, stopped_at = $3, stopped_by_user_id = $4 WHERE id = $1`, [
      voteId,
      input.reason,
      now,
      user.id,
    ]);
    await postNews(tx, {
      offeringId: offering.id,
      authorUserId: user.id,
      kind: "race_entry",
      title: `${horse} will not run in the race owners chose`,
      body: `Owners chose ${raceOptionHeading(winner)}. ${offering.stable_name} is keeping ${horse} out of it. The reason it gave:\n\n${input.reason}`,
      at: clock ?? null,
    });
    await audit(tx, { actorUserId: user.id, action: "race_vote.decline", entity: "race_vote", entityId: voteId, detail: { offeringId: offering.id } });
    return { outcome: "declined" as const, offeringId: offering.id };
  });
  // Insiders could not trade while the race was pending; now it is not.
  if (stopped.outcome === "declined") await reopenSoon(ctx, stopped.offeringId);
  return { outcome: stopped.outcome };
}

// --- reading ---------------------------------------------------------------------------

/** The horse's most recent votes, as anyone may see them. The count stays hidden until a vote closes. */
export async function loadRaceVotes(db: Queryable, offeringId: string, viewerUserId: string | null): Promise<RaceVoteDto[]> {
  const votes = await db.query(
    `SELECT v.*,
            (SELECT COUNT(*) FROM race_vote_ballots b WHERE b.vote_id = v.id) AS people_voted,
            (SELECT COALESCE(SUM(r.units), 0)
               FROM race_vote_ballots b
               JOIN race_vote_rolls r ON r.vote_id = b.vote_id AND r.user_id = b.user_id
              WHERE b.vote_id = v.id) AS shares_voted
       FROM race_votes v
      WHERE v.offering_id = $1
      ORDER BY v.opened_at DESC, v.id
      LIMIT ${VOTES_SHOWN}`,
    [offeringId],
  );
  if (votes.length === 0) return [];

  const [options, mine] = await Promise.all([
    db.query(
      `SELECT o.*,
              (SELECT COALESCE(SUM(r.units), 0)
                 FROM race_vote_ballots b
                 JOIN race_vote_rolls r ON r.vote_id = b.vote_id AND r.user_id = b.user_id
                WHERE b.option_id = o.id) AS units
         FROM race_vote_options o
         JOIN race_votes v ON v.id = o.vote_id
        WHERE v.offering_id = $1
        ORDER BY o.vote_id, o.position`,
      [offeringId],
    ),
    viewerUserId
      ? db.query(
          `SELECT r.vote_id, r.units, b.option_id
             FROM race_vote_rolls r
             JOIN race_votes v ON v.id = r.vote_id
             LEFT JOIN race_vote_ballots b ON b.vote_id = r.vote_id AND b.user_id = r.user_id
            WHERE v.offering_id = $1 AND r.user_id = $2`,
          [offeringId, viewerUserId],
        )
      : Promise.resolve([] as Row[]),
  ]);
  const myBallot = new Map(mine.map((row) => [row.vote_id as string, row]));

  return votes.map((vote) => {
    // Only a vote that was counted shows its count. A called-off vote never does.
    const counted = vote.status === "closed";
    const voteOptions: RaceVoteOptionDto[] = options
      .filter((row) => row.vote_id === vote.id)
      .map((row) => {
        const { isTrainerPick, ...facts } = optionFacts(row);
        return { ...facts, conditions: row.conditions, isTrainerPick, units: counted ? Number(row.units) : null };
      });
    const ballot = myBallot.get(vote.id);
    return {
      id: vote.id,
      status: vote.status,
      openedAt: isoRequired(vote.opened_at),
      closesAt: isoRequired(vote.closes_at),
      closedAt: iso(vote.closed_at),
      note: vote.note,
      options: voteOptions,
      sharesEligible: vote.shares_eligible,
      peopleEligible: vote.people_eligible,
      sharesVoted: Number(vote.shares_voted),
      peopleVoted: Number(vote.people_voted),
      result: counted ? { optionId: vote.winner_option_id, decidedBy: vote.decided_by as RaceVoteDecision } : null,
      stopped: vote.stop_reason ? { reason: vote.stop_reason, at: isoRequired(vote.stopped_at) } : null,
      ballot: ballot ? { units: ballot.units, optionId: ballot.option_id ?? null } : null,
    };
  });
}
