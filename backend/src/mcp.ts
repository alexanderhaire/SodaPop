/**
 * The public MCP server, so anyone's AI assistant can ask SodaPop about
 * horses directly, with no sign-in. It serves exactly what the public pages
 * serve: approved listings on the public list. Listings by invitation,
 * listings still in review, members' books and anyone's personal details are
 * never reachable here, and nothing in it buys, sells or moves money.
 *
 * Acting for one member, signed in, is the member server's job (memberMcp.ts);
 * it offers these same tools, through registerHorseTools, as that member sees them.
 *
 * Transport: MCP Streamable HTTP in stateless mode, at POST /mcp.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { type Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import {
  BREEDS,
  describeLicences,
  HORSE_SEXES,
  HORSE_STATUSES,
  licencesNeededFor,
  OFFERING_STATUSES,
  ordinal,
  purseDollarBreakdown,
  raceOptionHeading,
  raceOptionSummary,
  raceVoteOutcome,
  UPDATE_KINDS,
  type BoardItemDto,
  type OfferingDetailDto,
  type OfferingSummaryDto,
} from "@sodapop/shared";
import type { AppContext } from "./context.ts";
import { HttpError } from "./lib/errors.ts";
import { siteOrigin } from "./lib/origin.ts";
import { publicHorse, publicHorses, racePayout, yearOfRacing } from "./publicData.ts";
import { listBoard, type BoardKind } from "./services/board.ts";

export const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const INSTRUCTIONS = [
  "SodaPop lists shares in racehorses, sold by the stables that race them, with every purse and every bill on the record.",
  "These tools return facts about horses on SodaPop's public list. They do not give advice on whether to buy, and they cannot reserve, buy or sell shares.",
  "Owning part of a racehorse is speculative: most racehorses earn less than they cost to keep, shares are hard to sell, and an owner can lose everything put in.",
  "Money figures are US dollars. Estimates of a year's racing are illustrations from the stable's own assumptions, not promises.",
].join(" ");

export function dollars(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = Math.trunc(abs / 100).toLocaleString("en-US");
  return `${sign}$${whole}.${String(abs % 100).padStart(2, "0")}`;
}

function percent(bps: number): string {
  return `${(bps / 100).toFixed(2).replace(/\.?0+$/, "")}%`;
}

function describe(offering: OfferingSummaryDto): string {
  const { horse } = offering;
  const age = new Date().getUTCFullYear() - horse.foaledYear;
  const colour = horse.color ? `${horse.color.toLowerCase()} ` : "";
  return `${age}-year-old ${colour}${HORSE_SEXES[horse.sex].toLowerCase()} (${BREEDS[horse.breed]})`;
}

function summary(origin: string, offering: OfferingSummaryDto) {
  const { horse, progress } = offering;
  return {
    name: horse.name,
    slug: horse.slug,
    page: `${origin}/horses/${horse.slug}`,
    stable: offering.stable.name,
    listing: OFFERING_STATUSES[offering.status],
    horseStatus: HORSE_STATUSES[horse.status],
    description: describe(offering),
    trainer: horse.trainerName,
    record: { ...horse.record, earnings: dollars(horse.record.earningsCents) },
    pricePerShare: dollars(offering.unitPriceCents),
    sharesInHorse: offering.unitsTotal,
    sharesAvailable: offering.status === "live" ? progress.unitsAvailable : 0,
    owners: progress.ownersCount,
    monthlyCostOfWholeHorse: dollars(offering.monthlyCostCents),
    reservationsClose: offering.status === "live" ? offering.closesOn : null,
  };
}

function detail(origin: string, offering: OfferingDetailDto) {
  const { terms, raceTerms } = offering;
  // A higher limit for licensed owners applies only where SodaPop knows which licences the horse needs.
  const needed = licencesNeededFor(terms.jurisdiction, offering.horse.breed);
  const licensed =
    needed && terms.maxUnitsPerMember !== null && terms.licensedMaxUnitsPerMember !== null
      ? { units: terms.licensedMaxUnitsPerMember, needed }
      : null;
  const year = yearOfRacing(offering);
  const perShare = (cents: number) => dollars(Math.round(cents / terms.unitsTotal));
  return {
    ...summary(origin, offering),
    breeding: [offering.horse.sire, offering.horse.dam && `out of ${offering.horse.dam}`, offering.horse.damSire && `by ${offering.horse.damSire}`]
      .filter(Boolean)
      .join(" "),
    trainedAt: offering.horse.trainerBase,
    story: offering.horse.story,
    deal: {
      valueOfWholeHorse: dollars(terms.valuationCents),
      howTheValueWasSet: terms.valuationBasis,
      sharesKeptByStable: terms.unitsRetained,
      fewestSharesToClose: terms.minUnitsToClose,
      mostSharesOneMemberMayHold: terms.maxUnitsPerMember,
      mostSharesALicensedOwnerMayHold: licensed?.units ?? null,
      licencesNeededToHoldMore: licensed ? describeLicences(licensed.needed) : null,
      billsPaid: terms.structure === "prepaid" ? `${terms.reserveMonths} months paid up front` : "paid as they come, by capital calls",
      setupCosts: dollars(terms.setupCostsCents),
      placementFee: percent(terms.placementFeeBps),
      stablesPartOfAGainOnSale: percent(terms.saleCarryBps),
      racingIn: terms.jurisdiction,
      whatOwnersGet: terms.perks,
      risksParticularToThisHorse: terms.riskNotes,
    },
    whereEachPurseDollarGoesOnAWin: purseDollarBreakdown(raceTerms, 1).map((slice) => ({ to: slice.label, share: percent(slice.bps) })),
    aYearOfRacing: {
      note: "An illustration from the stable's own assumptions, not a promise. Most racehorses earn less than they cost to keep.",
      starts: year.starts,
      expectedPurseMoneyAfterRaceDayCosts: dollars(year.expectedNetPurseCents),
      costOfKeepingTheHorse: dollars(year.upkeepCents),
      expectedResult: dollars(year.expectedNetCents),
      expectedResultPerShare: perShare(year.expectedNetCents),
    },
    valueOfAShare: valueOfAShare(offering),
    races: offering.races.map((race) => ({
      date: race.raceDate,
      track: race.track,
      race: race.raceName,
      finish: race.finishPosition === null ? "did not finish" : `${ordinal(race.finishPosition)} of ${race.fieldSize}`,
      purseMoneyEarned: dollars(race.grossPurseCents),
      afterRaceDayCosts: dollars(race.netCents),
    })),
    insiders: offering.insiders.map((insider) => ({
      who: insider.label,
      people: insider.people,
      sharesPaidFor: insider.units,
      sharesReserved: insider.unitsReserved,
      partOfTheHorse: `${insider.percent}%`,
      since: insider.since,
    })),
    votesOnTheNextRace: offering.raceVotes.map((vote) => {
      const winner = vote.result ? vote.options.find((option) => option.id === vote.result?.optionId) : undefined;
      return {
        status: vote.status === "open" ? "owners are voting" : vote.status === "closed" ? "counted" : "called off by the stable",
        opened: vote.openedAt,
        closes: vote.closesAt,
        races: vote.options.map((option) => ({
          race: `${raceOptionHeading(option)}: ${raceOptionSummary(option)}`,
          trainersPick: option.isTrainerPick,
          sharesVotedForIt: option.units,
        })),
        turnout: `${vote.peopleVoted} of ${vote.peopleEligible} owners, with ${vote.sharesVoted} of ${vote.sharesEligible} shares`,
        result: winner && vote.result ? `${raceOptionHeading(winner)}. ${raceVoteOutcome(vote.result.decidedBy, winner.isTrainerPick)}` : null,
        stableStoppedItBecause: vote.stopped?.reason ?? null,
      };
    }),
    updates: offering.updates.map((update) => ({
      postedAt: update.createdAt,
      kind: UPDATE_KINDS[update.kind],
      title: update.title,
      body: update.body,
    })),
  };
}

/**
 * The estimated value of a share on the horse's books, where SodaPop shows it:
 * to owners, and to everyone while the horse's shares trade.
 */
function valueOfAShare(offering: OfferingDetailDto) {
  const value = offering.value;
  const last = value?.points.at(-1);
  if (!value || !last) return null;
  const first = value.points[0]!;
  return {
    estimate: dollars(last.perShareCents),
    asOf: value.through,
    aShareCost: dollars(value.offeringPriceCents),
    whenTheOfferingClosed: dollars(first.perShareCents),
    horseCountedAt: dollars(last.horseCents),
    horsesAccount: dollars(last.cashCents),
    note: "An estimate from the books: the horse at its last price tag (the offering's valuation, or the claiming price of a claiming race it ran in) plus its account, divided by the shares. It is not a price anyone has paid or will pay.",
  };
}

function newsItem(origin: string, item: BoardItemDto) {
  return {
    id: item.id,
    postedAt: item.postedAt,
    horse: item.horse.name,
    slug: item.horse.slug,
    stable: item.stable.name,
    kind: UPDATE_KINDS[item.kind],
    title: item.title,
    body: item.body,
    page: `${origin}/horses/${item.horse.slug}`,
  };
}

const NEWS_KINDS = Object.keys(UPDATE_KINDS).filter((kind) => kind !== "owners_note") as [BoardKind, ...BoardKind[]];

function yearInWords(netCents: number, shares: number): string {
  const perShare = dollars(Math.abs(Math.round(netCents / shares)));
  return netCents < 0 ? `a shortfall of ${perShare} a share, met from the reserve or by capital calls` : `${perShare} a share to the good`;
}

/** The latest vote on the horse's next race, in a sentence, or nothing if there has been none. */
function nextRaceInWords(offering: OfferingDetailDto): string | null {
  const vote = offering.raceVotes[0];
  if (!vote) return null;
  if (vote.status === "open") {
    return `Owners are choosing its next race from ${vote.options.length} the stable put forward, until ${vote.closesAt}. The count stays sealed until then; ${vote.peopleVoted} of ${vote.peopleEligible} owners have voted.`;
  }
  const winner = vote.options.find((option) => option.id === vote.result?.optionId);
  if (vote.status === "closed" && winner && vote.result) {
    const stopped = vote.stopped ? ` The stable then kept it out of that race: ${vote.stopped.reason}` : "";
    return `Owners chose its next race: ${raceOptionHeading(winner)}. ${raceVoteOutcome(vote.result.decidedBy, winner.isTrainerPick)}${stopped}`;
  }
  return `The stable called off the last vote on its next race: ${vote.stopped?.reason ?? "no reason given"}`;
}

/** One answer for every tool: readable text for the model, the same facts as structured data. */
export function answer(data: Record<string, unknown>, text: string) {
  return { content: [{ type: "text" as const, text }], structuredContent: data };
}

export function refusal(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

const NOT_FOUND = "There is no horse with that name on SodaPop's public list. Use list_horses to see the horses and their slugs.";

export function buildMcpServer(ctx: AppContext, origin: string): McpServer {
  const server = new McpServer({ name: "sodapop", title: "SodaPop", version: "2.0.0" }, { instructions: INSTRUCTIONS });
  registerHorseTools(server, ctx, origin, { horse: (slug) => publicHorse(ctx, slug), notFound: NOT_FOUND });
  return server;
}

/** Where get_horse and race_day_payout find a horse: the public list, or what one member may see. */
export interface HorseSource {
  horse(slug: string): Promise<OfferingDetailDto | null>;
  notFound: string;
}

/** The four tools both servers offer: the public list, one horse, the news and a race-day payout. */
export function registerHorseTools(server: McpServer, ctx: AppContext, origin: string, source: HorseSource): void {

  server.registerTool(
    "list_horses",
    {
      title: "List horses",
      description:
        "Horses on SodaPop's public list: those with shares on offer now, and, with which set to all, those already racing for their owners or wound up. Gives each horse's slug for get_horse.",
      inputSchema: { which: z.enum(["open", "all"]).optional().describe("open (the default): shares on offer now. all: every horse on the public list.") },
      annotations: READ_ONLY,
    },
    async ({ which }) => {
      const horses = (await publicHorses(ctx, which ?? "open")).map((offering) => summary(origin, offering));
      const lines = horses.map(
        (horse) =>
          `${horse.name} (${horse.slug}), ${horse.description}, ${horse.stable}. ${horse.listing}. ${horse.pricePerShare} a share, ${horse.sharesAvailable} of ${horse.sharesInHorse} shares available. Keeping the whole horse costs ${horse.monthlyCostOfWholeHorse} a month.`,
      );
      const text = horses.length
        ? lines.join("\n")
        : which === "all"
          ? "No horses are on the public list."
          : "No horse has shares on offer right now. Ask with which set to all to see horses already racing.";
      return answer({ horses }, text);
    },
  );

  server.registerTool(
    "get_horse",
    {
      title: "Get a horse",
      description:
        "Everything SodaPop publishes about one horse on its public list: the horse, the stable, the deal, where purse money goes, an illustration of a year of racing, its races on SodaPop, owners' votes on its next race and the stable's public updates.",
      inputSchema: { slug: z.string().min(1).max(120).describe("The horse's slug, as list_horses gives it, for example soda-pop.") },
      annotations: READ_ONLY,
    },
    async ({ slug }) => {
      const offering = await source.horse(slug);
      if (!offering) return refusal(source.notFound);
      const data = detail(origin, offering);
      const year = yearOfRacing(offering);
      const insiders = data.insiders.length
        ? `Insiders: ${data.insiders
            .map((insider) => `${insider.who}, ${insider.sharesPaidFor} shares paid for${insider.sharesReserved ? ` and ${insider.sharesReserved} reserved` : ""}`)
            .join("; ")}.`
        : "No insider holds shares.";
      const text = [
        `${data.name}: ${data.description}, trained by ${data.trainer}. Listed by ${data.stable}. ${data.listing}.`,
        `Record: ${data.record.starts} starts, ${data.record.wins} wins, ${data.record.seconds} seconds, ${data.record.thirds} thirds, ${data.record.earnings} earned.`,
        `Deal: ${data.pricePerShare} a share; ${data.sharesInHorse} shares in the whole horse, valued at ${data.deal.valueOfWholeHorse}; bills ${data.deal.billsPaid}.`,
        `A year of racing (an illustration, not a promise): ${data.aYearOfRacing.starts} starts, ${data.aYearOfRacing.expectedPurseMoneyAfterRaceDayCosts} expected purse money after race-day costs, against ${data.aYearOfRacing.costOfKeepingTheHorse} to keep the horse: ${yearInWords(year.expectedNetCents, offering.terms.unitsTotal)}.`,
        data.valueOfAShare
          ? `Estimated value of a share on the books, ${data.valueOfAShare.asOf}: ${data.valueOfAShare.estimate} (a share cost ${data.valueOfAShare.aShareCost}). An estimate, not a price anyone has paid.`
          : null,
        insiders,
        nextRaceInWords(offering),
        `Full details: ${data.page}`,
      ]
        .filter(Boolean)
        .join("\n");
      return answer(data, text);
    },
  );

  server.registerTool(
    "get_news",
    {
      title: "Get the news",
      description:
        "News that stables have posted about horses on SodaPop's public list, newest first: works, race entries, results, vet reports and money. Every owner and every visitor sees the same news at the same moment. To follow it, ask again with since set to the newest postedAt you have.",
      inputSchema: {
        horse: z.string().min(1).max(120).optional().describe("Only this horse, by its slug, as list_horses gives it."),
        kind: z.enum(NEWS_KINDS).optional().describe("Only one kind of news."),
        since: z.string().max(40).optional().describe("Only news posted after this moment, as an ISO date and time such as 2026-12-09T14:30:00Z."),
        limit: z.number().int().min(1).max(50).optional().describe("How many items, newest first. Defaults to 20."),
      },
      annotations: READ_ONLY,
    },
    async ({ horse, kind, since, limit }) => {
      let page;
      try {
        page = await listBoard(ctx.db, { horse: horse ?? null, kind: kind ?? null, since: since ?? null, limit: limit ?? 20 });
      } catch (error) {
        if (error instanceof HttpError && error.status === 400) return refusal(error.message);
        throw error;
      }
      const items = page.items.map((item) => newsItem(origin, item));
      const text = items.length
        ? items.map((item) => `${item.postedAt} · ${item.horse} (${item.stable}) · ${item.kind}: ${item.title}\n  ${item.body}`).join("\n")
        : since
          ? "Nothing has been posted since then."
          : "There is no news yet.";
      return answer({ items, more: page.next !== null }, text);
    },
  );

  server.registerTool(
    "race_day_payout",
    {
      title: "Work out a race-day payout",
      description:
        "For a horse on SodaPop's public list: what one race would bring in at a given purse and finish, line by line (jockey, trainer, barn staff, track deductions, per-start fees, the stable's fee), and what that comes to per share. Uses the purse split and costs the stable listed.",
      inputSchema: {
        slug: z.string().min(1).max(120).describe("The horse's slug, as list_horses gives it."),
        purse: z.number().positive().max(50_000_000).describe("The race's total purse in US dollars, for example 40000."),
        finish: z.number().int().min(1).max(30).describe("Finishing position: 1 for a win."),
        fieldSize: z.number().int().min(2).max(30).optional().describe("Number of starters. Defaults to the stable's typical field."),
      },
      annotations: READ_ONLY,
    },
    async ({ slug, purse, finish, fieldSize }) => {
      const offering = await source.horse(slug);
      if (!offering) return refusal(source.notFound);
      const field = fieldSize ?? offering.racingAssumptions.fieldSize;
      if (finish > field) return refusal(`A horse cannot finish ${ordinal(finish)} in a field of ${field}.`);
      const result = racePayout(offering, { purseCents: Math.round(purse * 100), finishPosition: finish, fieldSize: field });
      if ("problem" in result) return refusal(result.problem);
      const { settlement, sharesInHorse: shares } = result;
      const data = {
        horse: offering.horse.name,
        purse: dollars(Math.round(purse * 100)),
        finish: `${ordinal(finish)} of ${field}`,
        purseMoneyEarned: dollars(settlement.grossPurseCents),
        deductions: settlement.deductions.map((line) => ({ item: line.label, howWorkedOut: line.detail, amount: dollars(line.amountCents) })),
        toTheHorsesAccount: dollars(settlement.netToOperatingCents),
        perShare: dollars(result.perShareCents),
        sharesInHorse: shares,
        note: "This money goes into the horse's account, which pays its bills. Owners receive money only when the stable declares a payout from that account.",
      };
      const text = [
        `${data.horse}, ${data.finish} in a ${data.purse} race: ${data.purseMoneyEarned} of purse money.`,
        ...data.deductions.map((line) => `  ${line.item}: ${line.amount} (${line.howWorkedOut})`),
        `To the horse's account: ${data.toTheHorsesAccount}, which is ${data.perShare} for each of the ${shares} shares.`,
        data.note,
      ].join("\n");
      return answer(data, text);
    },
  );
}

export function mcpRoutes(ctx: AppContext): Router {
  const router = express.Router();
  router.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 600,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      skip: () => ctx.config.env === "test",
      message: { jsonrpc: "2.0", error: { code: -32000, message: "Too many requests. Please slow down and try again shortly." }, id: null },
    }),
  );
  router.use(express.json({ limit: "64kb" }));

  router.post("/", async (req, res, next) => {
    try {
      const server = buildMcpServer(ctx, siteOrigin(ctx, req));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      next(error);
    }
  });

  // Stateless: there is no stream to open and no session to end.
  router.all("/", (_req, res) => {
    res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Use POST." }, id: null });
  });

  return router;
}
