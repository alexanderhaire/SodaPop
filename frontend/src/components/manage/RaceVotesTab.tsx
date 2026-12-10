/**
 * Owners' votes on the next race. The stable lists the races the horse is
 * eligible for and fit to run in, marks the trainer's pick and opens the
 * vote; owners vote with their shares until it closes. Nobody sees the count
 * before then, the stable included, and SodaPop posts the result for
 * everyone at the same moment. The stable can still stop, but only by
 * posting its reason for everyone.
 */

import { useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  claimRule,
  formatRaceDay,
  RACE_CLASSES,
  RACE_VOTE_LIMITS,
  raceVoteInputSchema,
  raceVoteStopSchema,
  raceVoteTimingProblems,
  SURFACES,
  type RaceClass,
  type RaceVoteDto,
  type RaceVoteInput,
  type Surface,
} from "@sodapop/shared";
import { api, fieldErrors } from "../../lib/api.ts";
import { calendarDayStart, calendarZoneLabel, calendarZoneName, count, formatDateTime, plural, usd0 } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { CalledOff, RaceOptionDetails, raceName, RaceVoteResult, turnout, winnerOf } from "../raceVotes.tsx";
import { Button, Checkbox, MoneyField, Notice, NumberField, optionsFrom, SelectField, TextAreaField, TextField } from "../ui.tsx";
import { bookToday, check, ConfirmDialog, DateField, Panel, useFormErrors, type TabProps } from "./shared.tsx";

interface RaceRow {
  key: number;
  raceDate: string;
  track: string;
  raceNumber: number | null;
  raceName: string;
  raceClass: RaceClass;
  surface: Surface;
  distance: string;
  purseCents: number | null;
  claimingPriceCents: number | null;
  conditions: string;
}

function blankRow(key: number, like?: RaceRow): RaceRow {
  return {
    key,
    raceDate: "",
    track: like?.track ?? "",
    raceNumber: null,
    raceName: "",
    raceClass: like?.raceClass ?? "allowance",
    surface: like?.surface ?? "dirt",
    distance: like?.distance ?? "",
    purseCents: null,
    claimingPriceCents: null,
    conditions: "",
  };
}

function toOption(row: RaceRow) {
  return {
    raceDate: row.raceDate,
    track: row.track,
    raceNumber: row.raceNumber,
    raceName: row.raceName || null,
    raceClass: row.raceClass,
    surface: row.surface,
    distance: row.distance,
    purseCents: row.purseCents,
    claimingPriceCents: claimRule(row.raceClass) === "none" ? null : row.claimingPriceCents,
    conditions: row.conditions || null,
  };
}

/** "2026-12-12T18:00" in the browser's time zone, for a datetime-local field. */
function localInput(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function RaceVotesTab({ data, notify }: TabProps) {
  const { offering, holders } = data;
  const horse = offering.horse.name;
  const open = offering.raceVotes.find((vote) => vote.status === "open");
  const owners = holders.filter((holder) => !holder.isStable && holder.units > 0);
  const ownerShares = owners.reduce((sum, holder) => sum + holder.units, 0);
  const past = offering.raceVotes.filter((vote) => vote.status !== "open");

  return (
    <div className="space-y-12">
      {open ? (
        <OpenVote vote={open} horse={horse} stableName={offering.stable.name} notify={notify} />
      ) : (
        <NewVote data={data} notify={notify} owners={owners.length} ownerShares={ownerShares} />
      )}

      {past.length > 0 && (
        <section>
          <h2 className="text-2xl leading-tight font-semibold">Earlier votes</h2>
          <ol className="mt-6 space-y-10">
            {past.map((vote) => (
              <li key={vote.id} className="border-l-2 border-rule pl-5">
                <p className="mb-3 text-sm text-ink-faint">
                  Opened {formatDateTime(vote.openedAt)}
                  {vote.status === "closed" && vote.closedAt ? `, counted ${formatDateTime(vote.closedAt)}` : ""}
                </p>
                {vote.status === "closed" ? (
                  <>
                    <RaceVoteResult vote={vote} horseName={horse} stableName={offering.stable.name} />
                    <KeepOut vote={vote} horse={horse} notify={notify} />
                  </>
                ) : (
                  <CalledOff vote={vote} stableName={offering.stable.name} />
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

// --- a vote in progress ------------------------------------------------------------

function OpenVote({
  vote,
  horse,
  stableName,
  notify,
}: {
  vote: RaceVoteDto;
  horse: string;
  stableName: string;
  notify: TabProps["notify"];
}) {
  return (
    <Panel
      title="Owners are voting"
      intro={
        <>
          Voting closes <strong className="font-semibold text-ink">{formatDateTime(vote.closesAt)}</strong>. {turnout(vote)} Nobody
          sees the count until then, you included. SodaPop counts it at the close and posts the result for everyone at the same
          moment.
        </>
      }
      action={<StopButton vote={vote} horse={horse} notify={notify} mode="call_off" />}
    >
      <ul className="grid gap-3 sm:grid-cols-2">
        {vote.options.map((option) => (
          <li key={option.id} className="rounded-md border border-rule bg-card p-4">
            <RaceOptionDetails option={option} horseName={horse} />
          </li>
        ))}
      </ul>
      {vote.note && (
        <blockquote className="mt-5 border-l-2 border-turf/50 pl-4">
          <p className="text-sm font-semibold text-ink-faint">Your note to owners, from {stableName}</p>
          <p className="prose-plain mt-1">{vote.note}</p>
        </blockquote>
      )}
    </Panel>
  );
}

/** After a vote: keep the horse out of the race owners chose, for its welfare, saying why in public. */
function KeepOut({ vote, horse, notify }: { vote: RaceVoteDto; horse: string; notify: TabProps["notify"] }) {
  const winner = winnerOf(vote);
  if (!winner || vote.stopped || winner.raceDate < bookToday()) return null;
  return (
    <div className="mt-4">
      <StopButton vote={vote} horse={horse} notify={notify} mode="keep_out" />
    </div>
  );
}

function StopButton({
  vote,
  horse,
  notify,
  mode,
}: {
  vote: RaceVoteDto;
  horse: string;
  notify: TabProps["notify"];
  mode: "call_off" | "keep_out";
}) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  const save = useSave((input: { reason: string }) => api.post(`/manage/race-votes/${vote.id}/stop`, input));
  const winner = winnerOf(vote);
  const callOff = mode === "call_off";

  function confirm() {
    const checked = check(raceVoteStopSchema, { reason });
    if (checked.fields) {
      setError(checked.fields.reason);
      return;
    }
    save.mutate(checked.value, {
      onSuccess: () => {
        setAsking(false);
        notify(callOff ? "The vote is called off, and your reason is posted for everyone." : "Your reason is posted for everyone.");
      },
    });
  }

  return (
    <>
      <Button variant="secondary" onClick={() => setAsking(true)}>
        {callOff ? "Call off the vote" : `Keep ${horse} out of this race`}
      </Button>
      {asking && (
        <ConfirmDialog
          open
          onClose={() => setAsking(false)}
          title={callOff ? "Call off the vote?" : `Keep ${horse} out of the race owners chose?`}
          confirmLabel={callOff ? "Call it off and post the reason" : "Post the reason"}
          busy={save.isPending}
          error={save.error}
          danger
          onConfirm={confirm}
        >
          <p>
            {callOff
              ? "Do this only if the horse cannot run in any of these races, for example because it is hurt or a race was cancelled. Votes already cast are not counted, and the count is never published."
              : `Owners chose ${winner ? `${raceName(winner)}, ${formatRaceDay(winner.raceDate)}` : "this race"}. Keep ${horse} out of it only if the horse is not fit to run or cannot get in.`}
          </p>
          <TextAreaField
            label="Your reason, for everyone"
            value={reason}
            onChange={(value) => {
              setReason(value);
              setError(undefined);
            }}
            rows={4}
            maxLength={2000}
            error={error ?? fieldErrors(save.error).reason}
            hint="It is posted on the horse's page and the news board as you write it, and cannot be edited."
          />
        </ConfirmDialog>
      )}
    </>
  );
}

// --- opening a vote ------------------------------------------------------------------

function NewVote({
  data,
  notify,
  owners,
  ownerShares,
}: {
  data: TabProps["data"];
  notify: TabProps["notify"];
  owners: number;
  ownerShares: number;
}) {
  const { offering } = data;
  const horse = offering.horse.name;
  const nextKey = useRef(2);
  const [rows, setRows] = useState<RaceRow[]>([blankRow(0), blankRow(1)]);
  const [trainerPick, setTrainerPick] = useState(0);
  const [closesAt, setClosesAt] = useState("");
  const [note, setNote] = useState("");
  const [eligibleAndFit, setEligibleAndFit] = useState(false);
  const [ready, setReady] = useState<RaceVoteInput | null>(null);
  const save = useSave((input: RaceVoteInput) => api.post<{ id: string }>(`/manage/offerings/${offering.id}/race-votes`, input));
  const { errors, setErrors, forget } = useFormErrors(save);
  const shown = { ...errors, ...fieldErrors(save.error) };
  const invited = offering.compliance.audience === "invited";
  const where = invited ? "the horse's page" : "the horse's page and the news board";
  const canRun = offering.horse.status === "racing" || offering.horse.status === "in_training" || offering.horse.status === "unraced";

  const now = new Date();
  const earliest = localInput(new Date(now.getTime() + RACE_VOTE_LIMITS.minHoursOpen * 3_600_000));
  // The vote must close before the first race day begins on SodaPop's calendar.
  const firstRaceDay = rows
    .map((row) => row.raceDate)
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
    .sort()[0];
  const cutoff = firstRaceDay ? calendarDayStart(firstRaceDay) : null;
  const latest = localInput(
    new Date(Math.min(now.getTime() + RACE_VOTE_LIMITS.maxDaysOpen * 86_400_000, cutoff ? cutoff.getTime() - 60_000 : Infinity)),
  );

  function change<Key extends keyof RaceRow>(index: number, key: Key) {
    return (value: RaceRow[Key]) => {
      setRows((current) => current.map((row, at) => (at === index ? { ...row, [key]: value } : row)));
      forget((field) => field === `options.${index}.${String(key)}` || field === `options.${index}`);
    };
  }

  function review() {
    const input = {
      options: rows.map(toOption),
      trainerPick,
      closesAt: closesAt ? new Date(closesAt).toISOString() : "",
      note: note || null,
      eligibleAndFit,
    };
    const checked = check(raceVoteInputSchema, input);
    const fields: Record<string, string> = { ...(checked.fields ?? {}) };
    if (checked.value || !fields.closesAt) {
      for (const problem of raceVoteTimingProblems({ closesAt: input.closesAt, options: input.options }, new Date(), calendarZoneName())) {
        fields[problem.path.join(".")] ??= problem.message;
      }
    }
    if (Object.keys(fields).length > 0 || !checked.value) {
      setErrors(fields);
      return;
    }
    setErrors({});
    save.reset();
    setReady(checked.value);
  }

  if (offering.status !== "active") {
    return <Panel title="Race votes" intro="Owners can vote on races once the offering has closed." />;
  }
  if (!canRun) {
    return (
      <Panel title="Race votes">
        <Notice tone="info">
          {horse} is not marked as racing or in training, so there is no race to vote on. Change the horse's status on the Horse tab
          when it is back in work.
        </Notice>
      </Panel>
    );
  }
  if (owners === 0) {
    return (
      <Panel title="Race votes">
        <Notice tone="info">Nobody but the stable owns shares in {horse}, so there is nobody to vote.</Notice>
      </Panel>
    );
  }

  return (
    <Panel
      title="Let owners choose the next race"
      intro={
        <>
          List the races {horse} is eligible for and fit to run in, two to six of them, and mark the trainer's pick. Owners vote with
          their shares; the stable's own shares do not vote. Nobody sees the count until the vote closes, you included. The trainer's
          pick wins a tie, and stands if nobody votes.
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          review();
        }}
        noValidate
        className="space-y-5"
      >
        {shown.options && <Notice tone="danger">{shown.options}</Notice>}
        <ol className="space-y-5">
          {rows.map((row, index) => {
            const rule = claimRule(row.raceClass);
            const error = (field: string) => shown[`options.${index}.${field}`];
            return (
              <li key={row.key} className="sheet p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-lg font-semibold">Race {index + 1}</h3>
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
                      <input
                        type="radio"
                        name="trainer-pick"
                        checked={trainerPick === index}
                        onChange={() => {
                          setTrainerPick(index);
                          forget((field) => field === "trainerPick");
                        }}
                        className="size-4 accent-turf"
                      />
                      Trainer's pick
                    </label>
                    {rows.length > RACE_VOTE_LIMITS.minOptions && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setRows((current) => current.filter((_, at) => at !== index));
                          setTrainerPick((pick) => (pick === index ? 0 : pick > index ? pick - 1 : pick));
                          setErrors({});
                          // The server's messages name rows by position: after a removal they would point at the wrong race.
                          save.reset();
                        }}
                      >
                        <Trash2 className="size-4" aria-hidden /> Remove
                      </Button>
                    )}
                  </div>
                </div>
                {shown[`options.${index}`] && <p className="mt-2 text-sm font-medium text-cherry-deep">{shown[`options.${index}`]}</p>}
                <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <DateField label="Race day" value={row.raceDate} onChange={change(index, "raceDate")} min={bookToday()} error={error("raceDate")} />
                  <TextField label="Track" value={row.track} onChange={change(index, "track")} maxLength={80} error={error("track")} placeholder="Turfway Park" />
                  <NumberField label="Race number" optional value={row.raceNumber} onChange={change(index, "raceNumber")} error={error("raceNumber")} />
                  <SelectField label="Kind of race" value={row.raceClass} onChange={change(index, "raceClass")} options={optionsFrom(RACE_CLASSES)} error={error("raceClass")} />
                  <SelectField label="Surface" value={row.surface} onChange={change(index, "surface")} options={optionsFrom(SURFACES)} error={error("surface")} />
                  <TextField label="Distance" value={row.distance} onChange={change(index, "distance")} maxLength={40} error={error("distance")} placeholder="6 furlongs" />
                  <MoneyField label="Purse" value={row.purseCents} onChange={change(index, "purseCents")} error={error("purseCents")} />
                  {rule !== "none" && (
                    <MoneyField
                      label="Claiming price"
                      optional={rule === "optional"}
                      value={row.claimingPriceCents}
                      onChange={change(index, "claimingPriceCents")}
                      error={error("claimingPriceCents")}
                      hint={
                        rule === "optional"
                          ? `Only if ${horse} would run for a price. Anyone licensed to claim could then buy the horse for it.`
                          : "Anyone licensed to claim can buy the horse for this in the race. Owners will see it."
                      }
                    />
                  )}
                  <TextField label="Race name" optional value={row.raceName} onChange={change(index, "raceName")} maxLength={160} error={error("raceName")} placeholder="For a stakes race" />
                  <TextAreaField
                    label="Conditions"
                    optional
                    value={row.conditions}
                    onChange={change(index, "conditions")}
                    rows={2}
                    maxLength={600}
                    error={error("conditions")}
                    className="sm:col-span-2 lg:col-span-3"
                    hint="From the condition book: who the race is for, and the weights."
                  />
                </div>
              </li>
            );
          })}
        </ol>
        {rows.length < RACE_VOTE_LIMITS.maxOptions && (
          <Button
            variant="secondary"
            onClick={() => {
              setRows((current) => [...current, blankRow(nextKey.current++, current[current.length - 1])]);
              forget((field) => field === "options");
            }}
          >
            <Plus className="size-4" aria-hidden /> Add another race
          </Button>
        )}

        <div className="sheet grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
          <TextField
            type="datetime-local"
            label="Voting closes"
            value={closesAt}
            onChange={(value) => {
              setClosesAt(value);
              forget((field) => field === "closesAt");
            }}
            min={earliest}
            max={latest}
            error={shown.closesAt}
            hint={`In your time zone. It must close before the first race day begins: midnight, ${calendarZoneLabel()}${
              cutoff ? `, which is ${formatDateTime(cutoff.toISOString())} your time` : ""
            }. Entries usually close two or three days before a race, so close the vote before then. Owners get at least ${RACE_VOTE_LIMITS.minHoursOpen} hours.`}
          />
          <TextAreaField
            label="A note to owners"
            optional
            value={note}
            onChange={(value) => {
              setNote(value);
              forget((field) => field === "note");
            }}
            rows={4}
            maxLength={2000}
            error={shown.note}
            hint="Why the trainer picked a race, what travel would cost, anything owners should weigh."
          />
          <div className="sm:col-span-2">
            <Checkbox
              checked={eligibleAndFit}
              onChange={(value) => {
                setEligibleAndFit(value);
                forget((field) => field === "eligibleAndFit");
              }}
            >
              {horse} is eligible for each of these races and, as far as the trainer knows today, fit to run in them.
            </Checkbox>
            {shown.eligibleAndFit && <p className="mt-1.5 text-sm font-medium text-cherry-deep">{shown.eligibleAndFit}</p>}
            {shown.trainerPick && <p className="mt-1.5 text-sm font-medium text-cherry-deep">{shown.trainerPick}</p>}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink-faint">
            {plural(owners, "owner")} holding {plural(ownerShares, "share")} can vote.
          </p>
          <Button type="submit">Review and open the vote</Button>
        </div>
      </form>

      {ready && (
        <ConfirmDialog
          open
          onClose={() => setReady(null)}
          title="Open the vote?"
          confirmLabel="Open the vote"
          backLabel="Keep editing"
          busy={save.isPending}
          error={save.error}
          onConfirm={() =>
            save.mutate(ready, {
              onSuccess: () => {
                setReady(null);
                notify(`The vote is open until ${formatDateTime(ready.closesAt)}, and posted on ${where}.`);
              },
            })
          }
        >
          <ul className="space-y-1 rounded-md bg-paper px-4 py-3 text-sm">
            {ready.options.map((option, index) => (
              <li key={`${option.raceDate}-${index}`}>
                <span className="font-semibold text-ink">
                  {option.track}, {formatRaceDay(option.raceDate)}
                </span>{" "}
                · {RACE_CLASSES[option.raceClass]} · {usd0(option.purseCents)}
                {option.claimingPriceCents !== null && ` · can be claimed for ${usd0(option.claimingPriceCents)}`}
                {index === ready.trainerPick && " · trainer's pick"}
              </li>
            ))}
          </ul>
          <p>
            It is posted on {where} now, for everyone. {plural(owners, "owner")} holding {count(ownerShares)} shares can vote until{" "}
            {formatDateTime(ready.closesAt)}.
          </p>
          <p>
            The list cannot be changed once the vote is open. If you must, call the vote off and open another: the reason is posted
            for everyone.
          </p>
        </ConfirmDialog>
      )}
    </Panel>
  );
}
