import { describe, expect, it } from "vitest";
import {
  claimRule,
  formatVoteClose,
  raceOptionHeading,
  raceOptionSummary,
  raceVoteInputSchema,
  raceVoteOutcome,
  raceVoteTimingProblems,
  tallyRaceVote,
  type RaceOptionFacts,
} from "../src/index.ts";

const options = ["a", "b", "c"];

describe("counting a race vote", () => {
  it("weights each ballot by the shares behind it", () => {
    const tally = tallyRaceVote(options, "a", [
      { optionId: "b", units: 40 },
      { optionId: "a", units: 25 },
      { optionId: "c", units: 10 },
      { optionId: "a", units: 10 },
    ]);
    expect(tally).toEqual({
      totals: [
        { optionId: "a", units: 35 },
        { optionId: "b", units: 40 },
        { optionId: "c", units: 10 },
      ],
      unitsVoted: 85,
      winnerId: "b",
      decidedBy: "votes",
    });
  });

  it("gives a tie to the trainer's pick, or to the race listed first when the pick is not tied", () => {
    expect(tallyRaceVote(options, "c", [{ optionId: "a", units: 5 }, { optionId: "c", units: 5 }])).toMatchObject({
      winnerId: "c",
      decidedBy: "tie",
    });
    expect(tallyRaceVote(options, "a", [{ optionId: "c", units: 5 }, { optionId: "b", units: 5 }])).toMatchObject({
      winnerId: "b",
      decidedBy: "tie",
    });
  });

  it("lets the trainer's pick stand when nobody votes", () => {
    expect(tallyRaceVote(options, "b", [])).toMatchObject({ winnerId: "b", decidedBy: "no_votes", unitsVoted: 0 });
  });

  it("refuses ballots it cannot count", () => {
    expect(() => tallyRaceVote(options, "z", [])).toThrow(/trainer's pick/);
    expect(() => tallyRaceVote(options, "a", [{ optionId: "z", units: 1 }])).toThrow(/not on this vote/);
    expect(() => tallyRaceVote(options, "a", [{ optionId: "a", units: 0 }])).toThrow(/whole number/);
    expect(() => tallyRaceVote(options, "a", [{ optionId: "a", units: 1.5 }])).toThrow(/whole number/);
  });

  it("explains how the result came about", () => {
    expect(raceVoteOutcome("votes", false)).toBe("Owners chose a different race from the trainer's pick.");
    expect(raceVoteOutcome("votes", true)).toBe("Owners chose the trainer's pick.");
    expect(raceVoteOutcome("tie", true)).toMatch(/tied, so the trainer's pick stands/);
    expect(raceVoteOutcome("tie", false)).toMatch(/the one listed first stands/);
    expect(raceVoteOutcome("no_votes", true)).toMatch(/No owner voted/);
  });
});

describe("when a vote can run", () => {
  const now = new Date("2026-12-09T15:00:00Z");
  const races = [{ raceDate: "2026-12-19" }, { raceDate: "2026-12-20" }];
  const NEW_YORK = "America/New_York";

  it("accepts a vote that closes in good time before the first race", () => {
    expect(raceVoteTimingProblems({ closesAt: "2026-12-12T22:00:00Z", options: races }, now, NEW_YORK)).toEqual([]);
  });

  it("counts race days on SodaPop's calendar, not in UTC", () => {
    // 9 pm Eastern on the 18th is already the 19th in UTC, but not in New York.
    expect(raceVoteTimingProblems({ closesAt: "2026-12-19T02:00:00Z", options: races }, now, NEW_YORK)).toEqual([]);
    expect(raceVoteTimingProblems({ closesAt: "2026-12-19T05:00:00Z", options: races }, now, NEW_YORK)[0]?.message).toBe(
      "Close the vote before the first race day begins: midnight, New York time",
    );
    // On a calendar kept in Los Angeles the day begins three hours later.
    expect(raceVoteTimingProblems({ closesAt: "2026-12-19T07:59:00Z", options: races }, now, "America/Los_Angeles")).toEqual([]);
    // At 8 pm Eastern on the 9th it is still the 9th in New York, so a race on the 10th is after today.
    const evening = new Date("2026-12-10T01:00:00Z");
    const tomorrow = raceVoteTimingProblems({ closesAt: "2026-12-10T04:00:00Z", options: [{ raceDate: "2026-12-10" }] }, evening, NEW_YORK);
    expect(tomorrow.filter((problem) => problem.path[0] === "options")).toEqual([]);
  });

  it("gives owners at least 12 hours, at most 14 days, and closes before the first race day", () => {
    const problem = (closesAt: string, list = races) => raceVoteTimingProblems({ closesAt, options: list }, now, NEW_YORK)[0]?.message;
    expect(problem("2026-12-10T01:00:00Z")).toMatch(/at least 12 hours/);
    expect(problem("2026-12-24T16:00:00Z", [{ raceDate: "2027-01-10" }, { raceDate: "2027-01-11" }])).toMatch(/within 14 days/);
    expect(problem("2026-12-19T05:00:00Z")).toMatch(/before the first race day begins/);
    expect(problem("not a time")).toMatch(/Pick when the vote closes/);
  });

  it("only lists races between tomorrow and 90 days out", () => {
    const problems = raceVoteTimingProblems(
      { closesAt: "2026-12-12T22:00:00Z", options: [{ raceDate: "2026-12-09" }, { raceDate: "2027-03-20" }] },
      now,
      NEW_YORK,
    );
    expect(problems).toEqual([
      { path: ["options", 0, "raceDate"], message: "Pick a race after today" },
      { path: ["options", 1, "raceDate"], message: "Pick a race in the next 90 days" },
    ]);
  });
});

describe("the stable's list of races", () => {
  const race = (overrides: Record<string, unknown> = {}) => ({
    raceDate: "2026-12-19",
    track: "Turfway Park",
    raceNumber: 7,
    raceClass: "allowance",
    surface: "synthetic",
    distance: "6 1/2 furlongs",
    purseCents: 4_600_000,
    ...overrides,
  });
  const vote = (overrides: Record<string, unknown> = {}) => ({
    options: [race(), race({ raceDate: "2026-12-20", raceNumber: 3, raceClass: "claiming", claimingPriceCents: 4_000_000 })],
    trainerPick: 0,
    closesAt: "2026-12-12T22:00:00Z",
    eligibleAndFit: true,
    ...overrides,
  });
  const issues = (input: unknown) => {
    const result = raceVoteInputSchema.safeParse(input);
    return result.success ? [] : result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  };

  it("needs a claiming price exactly where a horse can be claimed", () => {
    expect(claimRule("claiming")).toBe("required");
    expect(claimRule("maiden_claiming")).toBe("required");
    expect(claimRule("allowance_optional_claiming")).toBe("optional");
    expect(claimRule("stakes")).toBe("none");
    expect(issues(vote())).toEqual([]);
    expect(issues(vote({ options: [race(), race({ raceDate: "2026-12-20", raceClass: "claiming" })] }))).toEqual([
      "options.1.claimingPriceCents: Enter the claiming price: owners need to see it",
    ]);
    expect(issues(vote({ options: [race({ claimingPriceCents: 100 }), race({ raceDate: "2026-12-20" })] }))).toEqual([
      "options.0.claimingPriceCents: A horse cannot be claimed in this kind of race",
    ]);
    expect(issues(vote({ options: [race({ raceClass: "allowance_optional_claiming" }), race({ raceDate: "2026-12-20" })] }))).toEqual([]);
  });

  it("wants two to six different races, a trainer's pick among them and the stable's word", () => {
    expect(issues(vote({ options: [race()] }))).toEqual(["options: List at least 2 races"]);
    expect(issues(vote({ options: Array.from({ length: 7 }, (_, index) => race({ raceNumber: index + 1 })) }))).toEqual([
      "options: List at most 6 races",
    ]);
    expect(issues(vote({ options: [race(), race({ track: "TURFWAY PARK" })] }))).toEqual(["options.1: This race is on the list twice"]);
    expect(issues(vote({ trainerPick: 2 }))).toEqual(["trainerPick: Mark one of the races as the trainer's pick"]);
    expect(issues(vote({ eligibleAndFit: false }))).toEqual(["eligibleAndFit: Confirm the horse is eligible for each race and fit to run"]);
    expect(issues(vote({ closesAt: "next Friday" }))).toEqual(["closesAt: Pick when the vote closes"]);
  });

  it("says when a vote closes in SodaPop's time zone, and names the zone", () => {
    expect(formatVoteClose("2026-12-12T22:00:00.000Z", "America/New_York")).toBe("Dec 12, 2026, 5:00 PM EST");
    expect(formatVoteClose("2026-07-01T16:00:00.000Z", "America/New_York")).toBe("Jul 1, 2026, 12:00 PM EDT");
  });

  it("describes a race in a line", () => {
    const facts: RaceOptionFacts = {
      raceDate: "2026-12-20",
      track: "Turfway Park",
      raceNumber: 3,
      raceName: null,
      raceClass: "claiming",
      surface: "synthetic",
      distance: "6 furlongs",
      purseCents: 3_400_000,
      claimingPriceCents: 4_000_000,
    };
    expect(raceOptionHeading(facts)).toBe("Turfway Park, Sun, Dec 20, 2026, race 3");
    expect(raceOptionSummary(facts)).toBe("Claiming, 6 furlongs on synthetic, purse $34,000, can be claimed for $40,000");
    expect(raceOptionSummary({ ...facts, raceName: "Holiday Cup", raceClass: "stakes", claimingPriceCents: null })).toBe(
      "Holiday Cup (stakes), 6 furlongs on synthetic, purse $34,000",
    );
  });
});
