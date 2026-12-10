/**
 * Owners' votes on a horse's next race: the stable puts forward the races,
 * owners vote with their shares, nobody sees the count before the close, and
 * the result goes to everyone at the same moment. The stable can still stop,
 * but only by saying why in public.
 */

import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RaceVoteDto, UpdateDto } from "@sodapop/shared";
import { closeDueRaceVotes } from "../src/services/raceVotes.ts";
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
  type Agent,
  type TestApp,
} from "./helpers.ts";

const DAY = 86_400_000;
const day = daysFromToday;
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

let test: TestApp;
let admin: Agent;
let stable: Awaited<ReturnType<typeof createVerifiedStable>>;
let horse: { id: string; slug: string };
let stillSelling: { id: string; slug: string };
let alice: Awaited<ReturnType<typeof createVerifiedMember>>;
let bob: Awaited<ReturnType<typeof createVerifiedMember>>;
let carol: Awaited<ReturnType<typeof createVerifiedMember>>;
let dave: Awaited<ReturnType<typeof createVerifiedMember>>;

function race(overrides: Record<string, unknown> = {}) {
  return {
    raceDate: day(6),
    track: "Test Downs",
    raceNumber: 5,
    raceName: null,
    raceClass: "allowance",
    surface: "dirt",
    distance: "6 furlongs",
    purseCents: 4_000_000,
    claimingPriceCents: null,
    conditions: null,
    ...overrides,
  };
}

function voteInput(overrides: Record<string, unknown> = {}) {
  return {
    options: [
      race(),
      race({ raceDate: day(7), raceNumber: 3, raceClass: "claiming", purseCents: 2_500_000, claimingPriceCents: 3_000_000 }),
      race({ raceDate: day(9), track: "Other Park", raceNumber: 6, surface: "turf", distance: "1 mile" }),
    ],
    trainerPick: 0,
    closesAt: inHours(48),
    note: "The trainer likes the allowance: the claiming race is easier, but he could be bought.",
    eligibleAndFit: true,
    ...overrides,
  };
}

const openVote = (input: unknown, offeringId = horse.id) =>
  stable.agent.post(`/api/manage/offerings/${offeringId}/race-votes`).send(input as object);

async function page(agent?: Agent) {
  const response = await (agent ?? request(test.app)).get(`/api/offerings/${horse.slug}`).expect(200);
  return response.body as { raceVotes: RaceVoteDto[]; updates: UpdateDto[] };
}

async function latestVote(agent?: Agent): Promise<RaceVoteDto> {
  const { raceVotes } = await page(agent);
  return raceVotes[0] as RaceVoteDto;
}

/** Let the open vote's closing time pass, then count it as the server's timer would. */
async function closeNow(): Promise<number> {
  await test.ctx.db.query(
    `UPDATE race_votes SET opened_at = opened_at - interval '3 days', closes_at = now() - interval '1 second' WHERE status = 'open'`,
  );
  return closeDueRaceVotes(test.ctx.db);
}

const ballot = (agent: Agent, voteId: string, optionId: string) =>
  agent.post(`/api/race-votes/${voteId}/ballot`).send({ optionId });

async function buyShares(member: { agent: Agent }, offeringId: string, units: number) {
  const reserved = await member.agent.post(`/api/offerings/${offeringId}/reservations`).send({ units, acknowledgements }).expect(201);
  await stable.agent
    .post(`/api/manage/subscriptions/${reserved.body.id}/fund`)
    .send({ paymentMethod: "ach", paymentReference: null })
    .expect(200);
}

beforeAll(async () => {
  test = await createTestApp();
  admin = await signIn(test.app, ADMIN.email, ADMIN.password);
  stable = await createVerifiedStable(test, admin, "ballots@example.test", "Ballot Box Stable");
  horse = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Show Of Hands"));
  stillSelling = await goLive(stable.agent, admin, sampleListing(stable.stableId, { minUnitsToClose: 1 }, "Still Selling"));
  alice = await createVerifiedMember(test, admin, "alice@example.test", "Alice Example");
  bob = await createVerifiedMember(test, admin, "bob@example.test", "Bob Example");
  carol = await createVerifiedMember(test, admin, "carol@example.test", "Carol Example");
  dave = await createVerifiedMember(test, admin, "dave@example.test", "Dave Example");
  await buyShares(alice, horse.id, 30);
  await buyShares(bob, horse.id, 20);
  await buyShares(carol, horse.id, 10);
  await stable.agent.post(`/api/manage/offerings/${horse.id}/close`).send({}).expect(200);
}, 60_000);

afterAll(async () => {
  await test.close();
});

describe("opening a vote", () => {
  it("waits until the offering has closed, and only the stable can open one", async () => {
    await openVote(voteInput(), stillSelling.id).expect(409);
    await alice.agent.post(`/api/manage/offerings/${horse.id}/race-votes`).send(voteInput()).expect(404);
    await request(test.app).post(`/api/manage/offerings/${horse.id}/race-votes`).send(voteInput()).expect(401);
  });

  it("checks the list of races and the closing time", async () => {
    const fields = async (input: unknown) => (await openVote(input).expect(400)).body.error.fields as Record<string, string>;

    expect(Object.keys(await fields(voteInput({ options: [race()] })))).toContain("options");
    expect((await fields(voteInput({ options: [race({ raceClass: "claiming" }), race({ raceDate: day(8) })] })))["options.0.claimingPriceCents"]).toMatch(
      /claiming price/,
    );
    expect((await fields(voteInput({ options: [race({ claimingPriceCents: 1_000_000 }), race({ raceDate: day(8) })] })))["options.0.claimingPriceCents"]).toMatch(
      /cannot be claimed/,
    );
    expect((await fields(voteInput({ options: [race(), race()] })))["options.1"]).toMatch(/twice/);
    expect((await fields(voteInput({ trainerPick: 3 }))).trainerPick).toMatch(/trainer's pick/);
    expect((await fields(voteInput({ eligibleAndFit: false }))).eligibleAndFit).toMatch(/eligible/);
    expect((await fields(voteInput({ closesAt: inHours(2) }))).closesAt).toMatch(/at least 12 hours/);
    expect((await fields(voteInput({ closesAt: inHours(24 * 20) }))).closesAt).toMatch(/within 14 days/);
    expect((await fields(voteInput({ closesAt: `${day(6)}T12:00:00Z` }))).closesAt).toMatch(/before the first race day begins: midnight, New York time/);
    expect((await fields(voteInput({ options: [race({ raceDate: day(-1) }), race({ raceDate: day(8) })] })))["options.0.raceDate"]).toMatch(/after today/);
    expect((await fields(voteInput({ options: [race({ raceDate: day(120) }), race({ raceDate: day(8) })] })))["options.0.raceDate"]).toMatch(/90 days/);
  });

  it("opens a vote for the owners, posts it for everyone, and allows only one at a time", async () => {
    await openVote(voteInput()).expect(201);
    await openVote(voteInput()).expect(409);

    const vote = await latestVote();
    expect(vote.status).toBe("open");
    expect(vote.options.map((option) => option.raceClass)).toEqual(["allowance", "claiming", "allowance"]);
    expect(vote.options.map((option) => option.isTrainerPick)).toEqual([true, false, false]);
    expect(vote.options[1]?.claimingPriceCents).toBe(3_000_000);
    expect(vote.note).toMatch(/trainer likes the allowance/);
    // The stable's own shares do not vote: only the 60 its members bought.
    expect(vote).toMatchObject({ sharesEligible: 60, peopleEligible: 3, sharesVoted: 0, peopleVoted: 0, result: null, stopped: null, ballot: null });

    const news = (await page()).updates[0] as UpdateDto;
    expect(news).toMatchObject({ kind: "race_entry", visibility: "public", authorName: "Ballot Box Stable" });
    expect(news.title).toBe("Owners are choosing Show Of Hands's next race");
    expect(news.body).toMatch(/1\. Test Downs, .*race 5: Allowance, 6 furlongs on dirt, purse \$40,000\. The trainer's pick\./);
    expect(news.body).toMatch(/can be claimed for \$30,000/);
    const board = await request(test.app).get(`/api/board?horse=${horse.slug}`).expect(200);
    expect(board.body.items[0].title).toBe(news.title);
  });
});

describe("voting", () => {
  it("lets only owners on the roll vote, and only for a race on the list", async () => {
    const vote = await latestVote();
    const [first] = vote.options;
    await ballot(dave.agent, vote.id, first!.id).expect(403);
    await ballot(stable.agent, vote.id, first!.id).expect(403);
    await request(test.app).post(`/api/race-votes/${vote.id}/ballot`).send({ optionId: first!.id }).expect(401);
    await ballot(alice.agent, vote.id, "00000000-0000-4000-8000-000000000000").expect(400);
    await ballot(alice.agent, "00000000-0000-4000-8000-000000000000", first!.id).expect(404);
  });

  it("keeps the count sealed from everyone, the stable included, while showing who has turned out", async () => {
    const vote = await latestVote();
    const [allowance, claiming] = vote.options;
    await ballot(alice.agent, vote.id, claiming!.id).expect(200);
    // Owners can change their minds until the close.
    await ballot(alice.agent, vote.id, allowance!.id).expect(200);
    await ballot(bob.agent, vote.id, claiming!.id).expect(200);
    await ballot(carol.agent, vote.id, claiming!.id).expect(200);

    const mine = await latestVote(alice.agent);
    expect(mine.ballot).toEqual({ units: 30, optionId: allowance!.id });
    for (const seen of [await latestVote(), mine, await latestVote(stable.agent), (await stable.agent.get(`/api/manage/offerings/${horse.id}`).expect(200)).body.offering.raceVotes[0]]) {
      expect(seen.options.map((option: { units: number | null }) => option.units)).toEqual([null, null, null]);
      expect(seen.result).toBeNull();
      expect(seen).toMatchObject({ peopleVoted: 3, sharesVoted: 60 });
    }
    expect((await latestVote()).ballot).toBeNull();

    // The choices stay out of the audit log too.
    const logged = await test.ctx.db.query(`SELECT detail FROM audit_log WHERE action = 'race_vote.ballot'`);
    expect(logged).toHaveLength(4);
    expect(logged.every((row) => row.detail === null)).toBe(true);
  });
});

describe("the count", () => {
  it("counts at the close, gives a tie to the trainer's pick, and posts the result as SodaPop", async () => {
    const vote = await latestVote();
    expect(await closeNow()).toBe(1);
    expect(await closeDueRaceVotes(test.ctx.db)).toBe(0);

    const counted = await latestVote();
    expect(counted.status).toBe("closed");
    expect(counted.options.map((option) => option.units)).toEqual([30, 30, 0]);
    expect(counted.result).toEqual({ optionId: vote.options[0]!.id, decidedBy: "tie" });

    const news = (await page()).updates[0] as UpdateDto;
    expect(news.authorName).toBe("SodaPop");
    expect(news.title).toMatch(/^Owners chose Show Of Hands's next race: Test Downs, /);
    expect(news.body).toMatch(/The vote was tied, so the trainer's pick stands\./);
    expect(news.body).toMatch(/3 of 3 owners voted, with 60 of 60 shares\./);
    expect(news.body).toMatch(/Entering does not promise a start/);

    await ballot(alice.agent, vote.id, vote.options[1]!.id).expect(409);
    const [closing] = await test.ctx.db.query(`SELECT actor_user_id, detail FROM audit_log WHERE action = 'race_vote.close'`);
    expect(closing?.actor_user_id).toBeNull();
    expect(closing?.detail.decidedBy).toBe("tie");
  });

  it("lets the stable keep the horse out of the chosen race, but only by saying why in public", async () => {
    const vote = await latestVote();
    await alice.agent.post(`/api/manage/race-votes/${vote.id}/stop`).send({ reason: "I would rather he ran." }).expect(404);
    await stable.agent.post(`/api/manage/race-votes/${vote.id}/stop`).send({ reason: "Sore" }).expect(400);
    const stopped = await stable.agent
      .post(`/api/manage/race-votes/${vote.id}/stop`)
      .send({ reason: "He came back from a gallop with heat in his near fore. The vet wants a scan before he runs again." })
      .expect(200);
    expect(stopped.body).toEqual({ outcome: "declined" });
    await stable.agent.post(`/api/manage/race-votes/${vote.id}/stop`).send({ reason: "Saying it all over again." }).expect(409);

    const after = await latestVote();
    expect(after.status).toBe("closed");
    expect(after.stopped?.reason).toMatch(/heat in his near fore/);
    const news = (await page()).updates[0] as UpdateDto;
    expect(news.title).toBe("Show Of Hands will not run in the race owners chose");
    expect(news.body).toMatch(/Ballot Box Stable is keeping Show Of Hands out of it\. The reason it gave:\n\nHe came back/);
  });

  it("goes with the owners over the trainer's pick, and with the pick when nobody votes", async () => {
    await openVote(voteInput()).expect(201);
    const chosen = await latestVote();
    await ballot(bob.agent, chosen.id, chosen.options[2]!.id).expect(200);
    await closeNow();
    expect((await latestVote()).result).toEqual({ optionId: chosen.options[2]!.id, decidedBy: "votes" });
    expect((await page()).updates[0]?.body).toMatch(/Owners chose a different race from the trainer's pick\./);

    await openVote(voteInput({ trainerPick: 1 })).expect(201);
    const quiet = await latestVote();
    await closeNow();
    expect((await latestVote()).result).toEqual({ optionId: quiet.options[1]!.id, decidedBy: "no_votes" });
    expect((await page()).updates[0]?.body).toMatch(/No owner voted, so the trainer's pick stands\./);
  });

  it("can call off an open vote, and then never shows its count", async () => {
    await openVote(voteInput()).expect(201);
    const vote = await latestVote();
    await ballot(carol.agent, vote.id, vote.options[0]!.id).expect(200);
    const stopped = await stable.agent
      .post(`/api/manage/race-votes/${vote.id}/stop`)
      .send({ reason: "The racing office cancelled the meeting after the storm. A new vote will follow." })
      .expect(200);
    expect(stopped.body).toEqual({ outcome: "called_off" });

    const after = await latestVote();
    expect(after.status).toBe("called_off");
    expect(after.result).toBeNull();
    expect(after.options.map((option) => option.units)).toEqual([null, null, null]);
    expect(after.stopped?.reason).toMatch(/cancelled the meeting/);
    expect((await page()).updates[0]?.title).toBe("The vote on Show Of Hands's next race was called off");
    await ballot(carol.agent, vote.id, vote.options[1]!.id).expect(409);
    expect(await closeDueRaceVotes(test.ctx.db)).toBe(0);
    // With that vote off, the stable can open another.
    await openVote(voteInput()).expect(201);
  });

  it("will not wind up a horse while owners vote, and never counts a vote on one that has ended", async () => {
    const vote = await latestVote();
    expect(vote.status).toBe("open");
    const blocked = await stable.agent
      .post(`/api/manage/offerings/${horse.id}/wind-up`)
      .send({ reason: "sold", note: "Sold privately to another stable.", effectiveOn: day(0) })
      .expect(409);
    expect(blocked.body.error.message).toMatch(/voting on this horse's next race/);

    // A vote opened before that rule could still be open on a horse that has since been wound up.
    await test.ctx.db.query(`UPDATE offerings SET status = 'wound_up' WHERE id = $1`, [horse.id]);
    const newsBefore = (await page()).updates[0]?.title;
    await ballot(carol.agent, vote.id, vote.options[0]!.id).expect(409);
    expect(await closeDueRaceVotes(test.ctx.db, new Date(Date.now() + 3 * DAY))).toBe(0);
    const after = await latestVote();
    expect(after.status).toBe("called_off");
    expect(after.result).toBeNull();
    // Nothing is posted telling owners the stable will enter a horse it no longer runs.
    expect((await page()).updates[0]?.title).toBe(newsBefore);
  });
});
