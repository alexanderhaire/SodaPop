/** Step three of the listing form: who is paid when the horse runs, and how often it is expected to. */

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  BENCHMARKS,
  findJurisdictionPreset,
  JURISDICTION_PRESETS,
  ordinal,
  PURSE_PRESETS,
  purseScheduleFromPreset,
  purseTable,
  type PursePresetId,
} from "@sodapop/shared";
import { pct, usd0 } from "../../lib/format.ts";
import { attempt, PurseDollarBar, PurseSlip, raceDollarSlices, SourceLink, SourceList, YearOutlookSlip } from "../economics.tsx";
import { Button, MoneyField, Notice, NumberField, PercentField, Segmented, SelectField, TextField } from "../ui.tsx";
import {
  applyJurisdiction,
  jurisdictionOf,
  newRowId,
  pursePresetIdOf,
  type AssumptionsDraft,
  type RaceTermsDraft,
} from "./listingDraft.ts";
import { FormSection, Pair, StepColumns, type StepProps } from "./StepLayout.tsx";

const MAX_JOCKEY_PLACES = 6;
const MIN_JOCKEY_PLACES = 3;
const MAX_ROWS = 8;

type Through = "1" | "2" | "3" | "4" | "5" | "all";
const THROUGH_OPTIONS: { value: Through; label: string }[] = [
  { value: "1", label: "On wins only" },
  { value: "2", label: "On 1st and 2nd" },
  { value: "3", label: "On 1st, 2nd and 3rd" },
  { value: "4", label: "On 1st to 4th" },
  { value: "5", label: "On 1st to 5th" },
  { value: "all", label: "On all purse money" },
];
const throughValue = (position: number | null): Through =>
  position === null || position > 5 ? "all" : (String(Math.max(position, 1)) as Through);
const throughPosition = (value: Through): number | null => (value === "all" ? null : Number(value));

type FinishChoice = "1" | "2" | "3" | "last";

export function RaceDayStep({ draft, setDraft, errors, math }: StepProps) {
  const [finish, setFinish] = useState<FinishChoice>("1");
  const preset = jurisdictionOf(draft);
  const terms = draft.raceTerms;
  const setTerms = (patch: Partial<RaceTermsDraft>) =>
    setDraft((current) => ({ ...current, raceTerms: { ...current.raceTerms, ...patch } }));
  const setAssumptions = (patch: Partial<AssumptionsDraft>) =>
    setDraft((current) => ({ ...current, assumptions: { ...current.assumptions, ...patch } }));

  // --- where the horse races ---------------------------------------------------------
  const customJurisdiction = draft.jurisdictionLabel !== "" && !preset;
  const jurisdictionOptions = [
    ...(draft.jurisdictionId === "" && !customJurisdiction ? [{ value: "", label: "Choose…" }] : []),
    ...(customJurisdiction ? [{ value: "", label: draft.jurisdictionLabel }] : []),
    ...JURISDICTION_PRESETS.map((candidate) => ({ value: candidate.id, label: `${candidate.label} (${candidate.tracks})` })),
  ];

  // --- the purse split -----------------------------------------------------------------
  const pursePresetId = pursePresetIdOf(draft.purseSchedule);
  const purseOptions = [
    ...(pursePresetId === null ? [{ value: "", label: draft.purseSchedule.label || "As saved" }] : []),
    ...(Object.keys(PURSE_PRESETS) as PursePresetId[]).map((id) => ({ value: id as string, label: PURSE_PRESETS[id].label })),
  ];
  const { assumptions } = math;
  const split = attempt(() => purseTable(assumptions.averagePurseCents, draft.purseSchedule, assumptions.fieldSize));
  const finishPosition = finish === "last" ? assumptions.fieldSize : Math.min(Number(finish), assumptions.fieldSize);

  // --- finish rates --------------------------------------------------------------------
  const ratesTotal = draft.assumptions.finishRatesBps.reduce<number>((sum, rate) => sum + (rate ?? 0), 0);

  // Rows left empty are not sent, so problems are numbered by the rows that are.
  let sentDeductions = 0;
  let sentFees = 0;

  const benchmarks = BENCHMARKS.filter((entry) => ["starts", "no_win", "average_earnings"].includes(entry.key));

  return (
    <StepColumns
      aside={
        <>
          <Segmented
            label="Finishing position to show"
            value={finish}
            onChange={setFinish}
            options={[
              { value: "1", label: "1st" },
              { value: "2", label: "2nd" },
              { value: "3", label: "3rd" },
              { value: "last", label: "Last" },
            ]}
          />
          <PurseSlip
            schedule={draft.purseSchedule}
            terms={math.raceTerms}
            purseCents={assumptions.averagePurseCents}
            fieldSize={assumptions.fieldSize}
            finishPosition={finishPosition}
          />
          {finish !== "last" && (
            <PurseDollarBar
              slices={raceDollarSlices({
                purseCents: assumptions.averagePurseCents,
                schedule: draft.purseSchedule,
                finishPosition,
                fieldSize: assumptions.fieldSize,
                terms: math.raceTerms,
              })}
            />
          )}
          <YearOutlookSlip assumptions={assumptions} schedule={draft.purseSchedule} terms={math.raceTerms} costProfile={math.costProfile} />
        </>
      }
    >
      <FormSection
        title="Where the horse races"
        intro="Each racing state has its own customs for who is paid from a purse. Choosing one fills in its usual terms below. Every figure can then be changed to match your own agreements."
      >
        <SelectField
          label="Racing in"
          value={draft.jurisdictionId}
          onChange={(id) => {
            const chosen = findJurisdictionPreset(id);
            if (chosen) setDraft((current) => applyJurisdiction(current, chosen));
          }}
          options={jurisdictionOptions}
          error={errors["terms.jurisdiction"]}
          hint="Choosing a different place replaces the race-day terms and the purse split below."
        />
        {preset && (
          <>
            <Notice tone="info" title="Owner licensing">
              {preset.licensing}
            </Notice>
            <details className="rounded-md border border-rule px-4 py-3 text-sm">
              <summary className="cursor-pointer font-semibold">What is a published rule and what is an estimate</summary>
              <ul className="mt-3 list-disc space-y-1.5 pl-5 leading-relaxed text-ink-soft">
                {preset.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
              <SourceList sources={preset.sources} className="mt-3" />
            </details>
          </>
        )}
      </FormSection>

      <FormSection
        title="How the track divides the purse"
        intro="The purse is the prize money for a race. The track's condition book says what share goes to each finishing position."
      >
        <SelectField
          label="Purse split"
          value={pursePresetId ?? ""}
          onChange={(id) => {
            if (id in PURSE_PRESETS) {
              setDraft((current) => ({ ...current, purseSchedule: purseScheduleFromPreset(id as PursePresetId) }));
            }
          }}
          options={purseOptions}
          error={errors["purseSchedule.placeBps"]}
          hint={draft.purseSchedule.note}
        />
        {split && assumptions.averagePurseCents > 0 && (
          <div>
            <p className="mb-2 text-sm text-ink-faint">
              A {usd0(assumptions.averagePurseCents)} purse with {assumptions.fieldSize} starters pays:
            </p>
            <ol className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
              {split.map((row) => (
                <li key={row.position} className="whitespace-nowrap">
                  <span className="text-ink-faint">{ordinal(row.position)}</span>{" "}
                  <span className="figure font-medium">{usd0(row.amountCents)}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
        {pursePresetId && <SourceList sources={PURSE_PRESETS[pursePresetId].sources} />}
      </FormSection>

      <FormSection
        title="The jockey"
        intro="A jockey is paid a share of what the horse earns when it finishes near the front, and a flat mount fee otherwise."
      >
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3">
          {terms.jockeyBpsByPosition.map((bps, index) => (
            <PercentField
              // Positions never reorder, so the index is a stable identity here.
              key={index}
              label={`Share for ${ordinal(index + 1)}`}
              value={bps}
              onChange={(value) =>
                setTerms({ jockeyBpsByPosition: terms.jockeyBpsByPosition.map((old, at) => (at === index ? value : old)) })
              }
              error={errors[`raceTerms.jockeyBpsByPosition.${index}`]}
            />
          ))}
        </div>
        <div className="flex flex-wrap gap-3">
          {terms.jockeyBpsByPosition.length < MAX_JOCKEY_PLACES && (
            <Button variant="ghost" size="sm" onClick={() => setTerms({ jockeyBpsByPosition: [...terms.jockeyBpsByPosition, null] })}>
              <Plus className="size-4" aria-hidden /> Add {ordinal(terms.jockeyBpsByPosition.length + 1)} place
            </Button>
          )}
          {terms.jockeyBpsByPosition.length > MIN_JOCKEY_PLACES && (
            <Button variant="ghost" size="sm" onClick={() => setTerms({ jockeyBpsByPosition: terms.jockeyBpsByPosition.slice(0, -1) })}>
              <Trash2 className="size-4" aria-hidden /> Remove {ordinal(terms.jockeyBpsByPosition.length)} place
            </Button>
          )}
        </div>
        <MoneyField
          label="Mount fee"
          value={terms.jockeyMountFeeCents}
          onChange={(jockeyMountFeeCents) => setTerms({ jockeyMountFeeCents })}
          error={errors["raceTerms.jockeyMountFeeCents"]}
          className="sm:max-w-xs"
          hint="Paid for every ride whenever it is more than the jockey's share, including when the horse earns nothing."
        />
      </FormSection>

      <FormSection title="The trainer and the barn" intro="On top of the day rate, a trainer takes a share of purse money. Many barns also pay their grooms a small bonus when the horse wins.">
        <Pair>
          <PercentField
            label="Trainer's share of purse money"
            value={terms.trainerBps}
            onChange={(trainerBps) => setTerms({ trainerBps })}
            error={errors["raceTerms.trainerBps"]}
          />
          <SelectField
            label="Paid"
            value={throughValue(terms.trainerThroughPosition)}
            onChange={(value) => setTerms({ trainerThroughPosition: throughPosition(value) })}
            options={THROUGH_OPTIONS}
            error={errors["raceTerms.trainerThroughPosition"]}
          />
        </Pair>
        <Pair>
          <PercentField
            label="Barn staff bonus"
            value={terms.barnStaffBps}
            onChange={(barnStaffBps) => setTerms({ barnStaffBps })}
            error={errors["raceTerms.barnStaffBps"]}
            hint="Use 0 if your barn does not pay one."
          />
          <SelectField
            label="Paid"
            value={throughValue(terms.barnStaffThroughPosition)}
            onChange={(value) => setTerms({ barnStaffThroughPosition: throughPosition(value) })}
            options={THROUGH_OPTIONS}
            error={errors["raceTerms.barnStaffThroughPosition"]}
          />
        </Pair>
      </FormSection>

      <FormSection
        title="Taken out by the track"
        intro="The horsemen's bookkeeper is the track office that holds purse money. In some states it withholds a percentage for the horsemen's association, aftercare or a jockey fund before paying the owner."
      >
        {terms.bookkeeperDeductions.length === 0 && <p className="text-sm text-ink-faint">Nothing is withheld.</p>}
        {terms.bookkeeperDeductions.map((row) => {
          const sent = row.label.trim() !== "" || (row.bps ?? 0) > 0;
          const at = sent ? sentDeductions++ : -1;
          const change = (patch: Partial<typeof row>) =>
            setTerms({ bookkeeperDeductions: terms.bookkeeperDeductions.map((old) => (old.id === row.id ? { ...old, ...patch } : old)) });
          return (
            <div key={row.id} className="grid items-start gap-x-4 gap-y-3 sm:grid-cols-[minmax(0,1fr)_9rem_auto]">
              <TextField
                label="What it is for"
                value={row.label}
                onChange={(label) => change({ label })}
                error={errors[`raceTerms.bookkeeperDeductions.${at}.label`] ?? errors[`raceTerms.bookkeeperDeductions.${at}.key`]}
                maxLength={80}
              />
              <PercentField
                label="Of purse money"
                value={row.bps}
                onChange={(bps) => change({ bps })}
                error={errors[`raceTerms.bookkeeperDeductions.${at}.bps`]}
              />
              <Button
                variant="ghost"
                size="sm"
                className="sm:mt-7"
                aria-label={`Remove ${row.label || "this deduction"}`}
                onClick={() => setTerms({ bookkeeperDeductions: terms.bookkeeperDeductions.filter((old) => old.id !== row.id) })}
              >
                <Trash2 className="size-4" aria-hidden /> <span className="sm:sr-only">Remove</span>
              </Button>
            </div>
          );
        })}
        {errors["raceTerms.bookkeeperDeductions"] && (
          <p className="text-sm font-medium text-cherry-deep" role="alert">
            {errors["raceTerms.bookkeeperDeductions"]}.
          </p>
        )}
        {terms.bookkeeperDeductions.length < MAX_ROWS && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setTerms({ bookkeeperDeductions: [...terms.bookkeeperDeductions, { id: newRowId(), key: "", label: "", bps: null }] })}
          >
            <Plus className="size-4" aria-hidden /> Add a deduction
          </Button>
        )}
      </FormSection>

      <FormSection title="Charged every start" intro="Flat costs each time the horse runs, whatever the result: a lead pony to the gate, race-day charges, an aftercare contribution.">
        {terms.perStartFees.length === 0 && <p className="text-sm text-ink-faint">No per-start charges.</p>}
        {terms.perStartFees.map((row) => {
          const sent = row.label.trim() !== "" || (row.cents ?? 0) > 0;
          const at = sent ? sentFees++ : -1;
          const change = (patch: Partial<typeof row>) =>
            setTerms({ perStartFees: terms.perStartFees.map((old) => (old.id === row.id ? { ...old, ...patch } : old)) });
          return (
            <div key={row.id} className="grid items-start gap-x-4 gap-y-3 sm:grid-cols-[minmax(0,1fr)_9rem_auto]">
              <TextField
                label="What it is for"
                value={row.label}
                onChange={(label) => change({ label })}
                error={errors[`raceTerms.perStartFees.${at}.label`] ?? errors[`raceTerms.perStartFees.${at}.key`]}
                maxLength={80}
              />
              <MoneyField label="Per start" value={row.cents} onChange={(cents) => change({ cents })} error={errors[`raceTerms.perStartFees.${at}.cents`]} />
              <Button
                variant="ghost"
                size="sm"
                className="sm:mt-7"
                aria-label={`Remove ${row.label || "this charge"}`}
                onClick={() => setTerms({ perStartFees: terms.perStartFees.filter((old) => old.id !== row.id) })}
              >
                <Trash2 className="size-4" aria-hidden /> <span className="sm:sr-only">Remove</span>
              </Button>
            </div>
          );
        })}
        {terms.perStartFees.length < MAX_ROWS && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setTerms({ perStartFees: [...terms.perStartFees, { id: newRowId(), key: "", label: "", cents: null }] })}
          >
            <Plus className="size-4" aria-hidden /> Add a charge
          </Button>
        )}
      </FormSection>

      <FormSection
        title="Your share of purse money"
        intro="If the managing stable takes a percentage of what the horse earns, say so here. It is separate from any flat monthly fee, and members see it on every race statement."
      >
        <Pair>
          <PercentField
            label="Management fee on purse money"
            value={terms.managementFeeBps}
            onChange={(managementFeeBps) => setTerms({ managementFeeBps })}
            error={errors["raceTerms.managementFeeBps"]}
            hint="Use 0 for none."
          />
          <SelectField
            label="Worked out on"
            value={terms.managementFeeBasis}
            onChange={(managementFeeBasis) => setTerms({ managementFeeBasis })}
            options={[
              { value: "net_of_race_costs", label: "What is left after race costs" },
              { value: "gross_purse", label: "All purse money earned" },
            ]}
          />
        </Pair>
      </FormSection>

      <FormSection
        title="What you expect in a year"
        intro="Members see these assumptions turned into dollars, next to the national averages. Be sober: the listing is reviewed, and owners will hold you to it."
      >
        <Pair>
          <NumberField
            label="Starts a year"
            value={draft.assumptions.startsPerYear}
            onChange={(startsPerYear) => setAssumptions({ startsPerYear })}
            error={errors["racingAssumptions.startsPerYear"]}
            decimals={1}
            hint="A start is one race run."
          />
          <NumberField
            label="Typical number of starters"
            value={draft.assumptions.fieldSize}
            onChange={(fieldSize) => setAssumptions({ fieldSize })}
            error={errors["racingAssumptions.fieldSize"]}
            hint="How many horses run in the races you will enter."
          />
        </Pair>
        <MoneyField
          label="Typical purse"
          value={draft.assumptions.averagePurseCents}
          onChange={(averagePurseCents) => setAssumptions({ averagePurseCents })}
          error={errors["racingAssumptions.averagePurseCents"]}
          className="sm:max-w-xs"
          hint="The total prize money of the races the horse is likely to contest."
        />
        <div>
          <p className="mb-1 text-sm font-semibold">How often you expect the horse to finish</p>
          <p className="mb-3 text-sm leading-snug text-ink-faint">
            In a field of eight, chance alone puts a horse in each position 12.5% of the time.
          </p>
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-5">
            {draft.assumptions.finishRatesBps.map((rate, index) => (
              <PercentField
                key={index}
                label={ordinal(index + 1)}
                value={rate}
                onChange={(value) =>
                  setAssumptions({ finishRatesBps: draft.assumptions.finishRatesBps.map((old, at) => (at === index ? value : old)) })
                }
                error={errors[`racingAssumptions.finishRatesBps.${index}`]}
              />
            ))}
          </div>
          {errors["racingAssumptions.finishRatesBps"] ? (
            <p className="mt-2 text-sm font-medium text-cherry-deep" role="alert">
              {errors["racingAssumptions.finishRatesBps"]}
            </p>
          ) : (
            <p className="mt-2 text-sm text-ink-faint">
              That leaves <span className="figure">{pct(Math.max(10_000 - ratesTotal, 0))}</span> of starts finishing further back.
            </p>
          )}
        </div>
        <div className="rounded-md border border-rule bg-paper-deep/50 px-4 py-3">
          <p className="text-sm font-semibold">For comparison</p>
          <ul className="mt-2 space-y-2 text-sm leading-relaxed text-ink-soft">
            {benchmarks.map((entry) => (
              <li key={entry.key}>
                <span className="figure font-medium text-ink">{entry.figure}</span> {entry.label}.{" "}
                <SourceLink source={entry.source} className="text-ink-faint" />
              </li>
            ))}
          </ul>
        </div>
      </FormSection>
    </StepColumns>
  );
}
