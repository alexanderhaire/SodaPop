/**
 * Owners' votes on a horse's next race, as the horse's page and the stable
 * office show them. The stable puts forward the races; owners vote with their
 * shares; nobody sees the count until the vote closes; the result goes to
 * everyone at the same moment.
 */

import { useState } from "react";
import { Lock, TriangleAlert } from "lucide-react";
import { Link } from "react-router";
import {
  ENTRY_IS_NOT_A_START,
  formatRaceDay,
  RACE_CLASSES,
  raceVoteOutcome,
  SURFACES,
  type OfferingDetailDto,
  type RaceVoteDto,
  type RaceVoteOptionDto,
} from "@sodapop/shared";
import { api } from "../lib/api.ts";
import { count, formatDate, formatDateTime, plural, usd0 } from "../lib/format.ts";
import { useSave } from "../lib/session.tsx";
import { Badge, Button, cx, ErrorNotice, Notice } from "./ui.tsx";

/** "Turfway Park, race 7" */
export function raceName(option: RaceVoteOptionDto): string {
  return `${option.track}${option.raceNumber ? `, race ${option.raceNumber}` : ""}`;
}

/** "Your 40 shares count as 40 votes." */
export function sharesAsVotes(units: number): string {
  return units === 1 ? "Your 1 share counts as 1 vote." : `Your ${count(units)} shares count as ${count(units)} votes.`;
}

export function turnout(vote: RaceVoteDto): string {
  const voted = vote.status === "open" ? "have voted" : "voted";
  return `${count(vote.peopleVoted)} of ${plural(vote.peopleEligible, "owner")} ${voted}, with ${count(vote.sharesVoted)} of ${plural(vote.sharesEligible, "share")}.`;
}

export function winnerOf(vote: RaceVoteDto): RaceVoteOptionDto | undefined {
  return vote.result ? vote.options.find((option) => option.id === vote.result?.optionId) : undefined;
}

/** One race on a vote: where and when, what kind, the purse, and whether the horse could be claimed in it. */
export function RaceOptionDetails({ option, horseName }: { option: RaceVoteOptionDto; horseName: string }) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="font-semibold text-ink">{raceName(option)}</p>
        {option.isTrainerPick && <Badge tone="turf">Trainer's pick</Badge>}
      </div>
      <p className="text-sm text-ink-soft">{formatRaceDay(option.raceDate)}</p>
      <p className="mt-1 text-sm text-ink-soft">
        {[option.raceName, RACE_CLASSES[option.raceClass], option.distance, SURFACES[option.surface].toLowerCase()].filter(Boolean).join(" · ")}
      </p>
      <p className="mt-1 text-sm">
        <span className="text-ink-faint">Purse </span>
        <span className="figure font-semibold text-ink">{usd0(option.purseCents)}</span>
      </p>
      {option.claimingPriceCents !== null && (
        <p className="mt-2 flex items-start gap-1.5 text-sm leading-snug text-ink">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
          <span>
            Anyone licensed to claim a horse can buy {horseName} for {usd0(option.claimingPriceCents)} in this race.
          </span>
        </p>
      )}
      {option.conditions && <p className="mt-2 text-sm leading-snug text-ink-faint">{option.conditions}</p>}
    </div>
  );
}

/** The count for one race, once the vote has closed. */
function CountBar({ option, vote, chosen }: { option: RaceVoteOptionDto; vote: RaceVoteDto; chosen: boolean }) {
  const units = option.units ?? 0;
  const part = vote.sharesVoted > 0 ? units / vote.sharesVoted : 0;
  return (
    <div className="mt-3">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className={cx("figure", chosen ? "font-semibold text-ink" : "text-ink-soft")}>{plural(units, "share")}</span>
        <span className="figure text-ink-faint">{Math.round(part * 100)}%</span>
      </div>
      <div className="mt-1 h-2 rounded-full bg-paper-deep" aria-hidden>
        <div className={cx("h-2 rounded-full", chosen ? "bg-turf" : "bg-ink-faint/45")} style={{ width: `${part * 100}%` }} />
      </div>
    </div>
  );
}

/** A counted vote: what owners chose, how, and what became of it. */
export function RaceVoteResult({ vote, horseName, stableName }: { vote: RaceVoteDto; horseName: string; stableName: string }) {
  const winner = winnerOf(vote);
  if (!winner || !vote.result) return null;
  return (
    <div className="space-y-4">
      <div>
        <p className="text-lg font-semibold text-ink">
          Owners chose {raceName(winner)}, {formatRaceDay(winner.raceDate)}.
        </p>
        <p className="mt-1 text-ink-soft">
          {raceVoteOutcome(vote.result.decidedBy, winner.isTrainerPick)} {turnout(vote)}
        </p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {vote.options.map((option) => (
          <li key={option.id} className={cx("rounded-md border bg-card p-4", option.id === winner.id ? "border-turf/60" : "border-rule")}>
            <RaceOptionDetails option={option} horseName={horseName} />
            <CountBar option={option} vote={vote} chosen={option.id === winner.id} />
          </li>
        ))}
      </ul>
      {vote.stopped ? (
        <Notice tone="warning" title={`${stableName} is keeping ${horseName} out of this race`}>
          <p className="prose-plain">{vote.stopped.reason}</p>
          <p className="mt-1 text-ink-faint">Posted {formatDateTime(vote.stopped.at)}.</p>
        </Notice>
      ) : (
        <p className="text-sm text-ink-faint">{ENTRY_IS_NOT_A_START}</p>
      )}
    </div>
  );
}

export function CalledOff({ vote, stableName }: { vote: RaceVoteDto; stableName: string }) {
  if (!vote.stopped) return null;
  return (
    <Notice tone="info" title={`${stableName} called this vote off on ${formatDate(vote.stopped.at)}`}>
      <p className="prose-plain">{vote.stopped.reason}</p>
      <p className="mt-1">Votes already cast were not counted, and the count will not be published.</p>
    </Notice>
  );
}

/** One line about an earlier vote. */
function earlierLine(vote: RaceVoteDto): string {
  const winner = winnerOf(vote);
  if (vote.status === "called_off") return "Called off by the stable before it closed.";
  if (!winner) return "Owners are voting.";
  const kept = vote.stopped ? " The stable then kept the horse out of it." : "";
  return `Owners chose ${raceName(winner)}, ${formatRaceDay(winner.raceDate)}.${kept}`;
}

/** The owner's ballot: pick a race, and change it until the vote closes. */
function Ballot({ vote, horseName }: { vote: RaceVoteDto; horseName: string }) {
  const ballot = vote.ballot;
  const [choice, setChoice] = useState<string | null>(ballot?.optionId ?? null);
  const save = useSave((optionId: string) => api.post(`/race-votes/${vote.id}/ballot`, { optionId }));
  if (!ballot) return null;
  const current = vote.options.find((option) => option.id === ballot.optionId);

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (choice) save.mutate(choice);
      }}
    >
      {current ? (
        <Notice tone="success" title={`You voted for ${raceName(current)}, ${formatRaceDay(current.raceDate)}`}>
          You can change your vote until it closes. Nobody else can see how you voted.
        </Notice>
      ) : (
        <p className="font-semibold text-ink">
          {sharesAsVotes(ballot.units)} Nobody else can see how you vote.
        </p>
      )}
      <fieldset>
        <legend className="sr-only">Your vote</legend>
        <ul className="grid gap-3 sm:grid-cols-2">
          {vote.options.map((option) => (
            <li key={option.id}>
              <label
                className={cx(
                  "flex h-full cursor-pointer gap-3 rounded-md border bg-card p-4",
                  choice === option.id ? "border-turf ring-2 ring-turf/25" : "border-rule hover:border-ink/40",
                )}
              >
                <input
                  type="radio"
                  name={`vote-${vote.id}`}
                  value={option.id}
                  checked={choice === option.id}
                  onChange={() => {
                    setChoice(option.id);
                    save.reset();
                  }}
                  className="mt-1 size-4 shrink-0 accent-turf"
                />
                <RaceOptionDetails option={option} horseName={horseName} />
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <ErrorNotice error={save.error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" busy={save.isPending} disabled={!choice || choice === ballot.optionId}>
          {current ? "Change my vote" : "Vote for this race"}
        </Button>
        <p className="text-sm text-ink-faint">Voting closes {formatDateTime(vote.closesAt)}.</p>
      </div>
    </form>
  );
}

/** The horse's page: the vote now running, or the last result, and the ones before. */
export function NextRace({ offering }: { offering: OfferingDetailDto }) {
  const [latest, ...earlier] = offering.raceVotes;
  if (!latest) return null;
  const horseName = offering.horse.name;
  const stableName = offering.stable.name;
  const { viewer } = offering;

  return (
    <div className="space-y-8">
      {latest.status === "open" && (
        <div className="space-y-5">
          <div className="space-y-2 leading-relaxed text-ink-soft">
            <p>
              Owners are choosing {horseName}'s next race from {plural(latest.options.length, "race")} {stableName} put forward. Voting closes{" "}
              <strong className="font-semibold text-ink">{formatDateTime(latest.closesAt)}</strong>.
            </p>
            <p className="flex items-start gap-1.5">
              <Lock className="mt-1 size-3.5 shrink-0" aria-hidden />
              <span>
                {turnout(latest)} The count stays sealed until the vote closes, for everyone, the stable included.
              </span>
            </p>
          </div>
          {latest.note && (
            <blockquote className="border-l-2 border-turf/50 pl-4">
              <p className="text-sm font-semibold text-ink-faint">From {stableName}</p>
              <p className="prose-plain mt-1">{latest.note}</p>
            </blockquote>
          )}
          {latest.ballot ? (
            <Ballot vote={latest} horseName={horseName} />
          ) : (
            <>
              <ul className="grid gap-3 sm:grid-cols-2">
                {latest.options.map((option) => (
                  <li key={option.id} className="rounded-md border border-rule bg-card p-4">
                    <RaceOptionDetails option={option} horseName={horseName} />
                  </li>
                ))}
              </ul>
              {viewer.canManage ? (
                <Notice tone="info" title="Owners are voting">
                  Nobody sees the count until the vote closes, you included. If {horseName} cannot run, you can call the vote off in the{" "}
                  <Link to={`/office/horses/${offering.id}?tab=votes`} className="font-semibold text-turf hover:underline">
                    stable office
                  </Link>
                  . The reason you give is posted for everyone.
                </Notice>
              ) : viewer.unitsOwned > 0 ? (
                <p className="text-sm text-ink-soft">
                  Only shares held when this vote opened count, so you can vote from the next one.
                </p>
              ) : (
                <p className="text-sm text-ink-soft">
                  Only owners vote, one vote a share; the stable's own shares do not vote. A tie goes to the trainer's pick, and if
                  nobody votes the pick stands. The result is posted for everyone at the same moment.
                </p>
              )}
            </>
          )}
        </div>
      )}
      {latest.status === "closed" && <RaceVoteResult vote={latest} horseName={horseName} stableName={stableName} />}
      {latest.status === "called_off" && <CalledOff vote={latest} stableName={stableName} />}

      {earlier.length > 0 && (
        <div>
          <h3 className="text-lg font-semibold">Earlier votes</h3>
          <ul className="mt-2 divide-y divide-rule-soft border-y border-rule-soft">
            {earlier.map((vote) => (
              <li key={vote.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5 text-sm">
                <span className="text-ink-faint">Opened {formatDate(vote.openedAt)}</span>
                <span className="text-ink-soft">{earlierLine(vote)}</span>
                {vote.status === "closed" && <span className="text-ink-faint">{turnout(vote)}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** For an owner who has not voted yet: a prompt at the top of the page. */
export function VotePrompt({ offering }: { offering: OfferingDetailDto }) {
  const vote = offering.raceVotes[0];
  if (!vote || vote.status !== "open" || !vote.ballot || vote.ballot.optionId !== null) return null;
  return (
    <Notice tone="info" className="mt-8" title={`Owners are choosing ${offering.horse.name}'s next race`}>
      {sharesAsVotes(vote.ballot.units)} Voting closes {formatDateTime(vote.closesAt)}.{" "}
      <a href="#next-race" className="font-semibold text-turf hover:underline">
        See the races and vote
      </a>
    </Notice>
  );
}

