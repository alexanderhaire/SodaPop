/**
 * Race results. Recording one posts the purse money and everything taken out
 * of it to the ledger in a single step; voiding one reverses those entries.
 */

import { useId, useState, type ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  LEDGER_CATEGORIES,
  LEDGER_CATEGORY_KEYS,
  LEDGER_GROUP_LABELS,
  isClaimingRace,
  ordinal,
  RACE_CLASSES,
  raceResultInputSchema,
  settleRace,
  SURFACES,
  type LedgerCategory,
  type OfferingDetailDto,
  type RaceClass,
  type RaceDto,
  type RaceResultInput,
  type RaceSettlement,
  type Surface,
} from "@sodapop/shared";
import { api, fieldErrors } from "../../lib/api.ts";
import { count, formatDate, pct, recordLine, usd, usd2 } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { RaceTable } from "../books.tsx";
import { attempt } from "../economics.tsx";
import { FinishBadge } from "../horse.tsx";
import { Receipt, ReceiptLine, ReceiptRule, ReceiptTotal } from "../Receipt.tsx";
import {
  Button,
  Checkbox,
  cx,
  Dialog,
  EmptyState,
  ErrorNotice,
  MoneyField,
  NumberField,
  optionsFrom,
  Segmented,
  SelectField,
  Stat,
  TextAreaField,
  TextField,
} from "../ui.tsx";
import {
  bookStart,
  bookToday,
  check,
  ConfirmDialog,
  DateField,
  DialogActions,
  GroupedSelectField,
  Panel,
  StackedList,
  SummaryRow,
  useArrivalAction,
  useFormErrors,
  WideOnly,
  type TabProps,
} from "./shared.tsx";

type Mode = "terms" | "statement";

/** One deduction typed in from the track's statement. */
interface Line {
  key: string;
  label: string;
  category: LedgerCategory;
  amountCents: number | null;
}

// A deduction is always money out. Payouts to owners are not a race cost.
const DEDUCTION_GROUPS = (["race_costs", "upkeep", "administration"] as const).map((group) => ({
  label: LEDGER_GROUP_LABELS[group],
  options: LEDGER_CATEGORY_KEYS.filter((key) => LEDGER_CATEGORIES[key].group === group && LEDGER_CATEGORIES[key].direction === "out").map(
    (key) => ({ value: key, label: LEDGER_CATEGORIES[key].label }),
  ),
}));

const SURFACE_OPTIONS: { value: Surface | "none"; label: string }[] = [...optionsFrom(SURFACES), { value: "none", label: "Not recorded" }];

function finishText(position: number | null, fieldSize: number, tied: number): string {
  if (position === null) return "did not finish";
  return `${ordinal(position)} of ${fieldSize}${tied > 1 ? `, in a dead heat of ${tied}` : ""}`;
}

function SettlementSlip({
  subtitle,
  grossCents,
  grossDetail,
  lines,
  footer,
}: {
  subtitle: ReactNode;
  grossCents: number;
  grossDetail: string;
  lines: { key: string; label: string; detail: string; amountCents: number }[];
  footer?: ReactNode;
}) {
  const net = lines.reduce((sum, line) => sum + line.amountCents, grossCents);
  return (
    <Receipt title="What goes on the ledger" subtitle={subtitle} torn={false} footer={footer}>
      <ReceiptLine label="Purse money earned" detail={grossDetail} amountCents={grossCents} strong />
      <ReceiptRule />
      {lines.length === 0 && <p className="text-sm text-ink-faint">Nothing taken out.</p>}
      {lines.map((line) => (
        <ReceiptLine key={line.key} label={line.label} detail={line.detail} amountCents={line.amountCents} />
      ))}
      <ReceiptTotal
        label="To the horse's account"
        amountCents={net}
        tone={net >= 0 ? "turf" : "cherry"}
        detail={net < 0 ? "A run that earns little still costs the riding fee and the race-day charges." : undefined}
      />
    </Receipt>
  );
}

function RecordResult({ offering, onClose, onDone }: { offering: OfferingDetailDto; onClose: () => void; onDone: (message: string) => void }) {
  const today = bookToday();
  const start = bookStart(offering);
  const last = offering.races[0];
  const listId = useId();

  const [raceDate, setRaceDate] = useState(today);
  const [track, setTrack] = useState("");
  const [raceName, setRaceName] = useState("");
  const [raceClass, setRaceClass] = useState<RaceClass>(last?.raceClass ?? "allowance");
  const [surface, setSurface] = useState<Surface | "none">(last?.surface ?? "dirt");
  const [distance, setDistance] = useState("");
  const [purseCents, setPurseCents] = useState<number | null>(null);
  const [fieldSize, setFieldSize] = useState<number | null>(offering.racingAssumptions.fieldSize);
  const [finish, setFinish] = useState("");
  const [tied, setTied] = useState(false);
  const [tiedCount, setTiedCount] = useState<number | null>(2);
  const [jockeyName, setJockeyName] = useState("");
  const [claimingPriceCents, setClaimingPriceCents] = useState<number | null>(null);
  const [notes, setNotes] = useState("");
  const [mode, setMode] = useState<Mode>("terms");
  const [grossCents, setGrossCents] = useState<number | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [added, setAdded] = useState(0);

  const save = useSave((input: RaceResultInput) =>
    api.post<{ id: string; settlement: RaceSettlement }>(`/manage/offerings/${offering.id}/races`, input),
  );
  const { errors, setErrors, edit, forget } = useFormErrors(save);
  const aboutLines = (key: string) => key.startsWith("deductions");

  const finishChosen = finish !== "";
  const finishPosition = finish === "" || finish === "dnf" ? null : Number(finish);
  const heat = tied && finishPosition !== null ? (tiedCount ?? 1) : 1;
  const places = Math.min(Math.max(fieldSize ?? 12, 1), 30);

  // What the listing's own terms make of this result.
  const byTerms =
    purseCents !== null && fieldSize !== null && finishChosen
      ? attempt(() =>
          settleRace({
            purseCents,
            schedule: offering.purseSchedule,
            finishPosition,
            fieldSize,
            deadHeatCount: heat,
            terms: offering.raceTerms,
          }),
        )
      : null;

  const statementGross = grossCents ?? byTerms?.grossPurseCents ?? null;
  const subtitle =
    purseCents !== null && fieldSize !== null && finishChosen
      ? `Purse ${usd(purseCents)} · ${finishText(finishPosition, fieldSize, heat)}`
      : "Fill in the purse, the starters and the finish";

  function fillFromTerms() {
    if (!byTerms) return;
    forget((key) => aboutLines(key) || key === "grossPurseCents");
    setGrossCents(byTerms.grossPurseCents);
    setLines(byTerms.deductions.map((line) => ({ key: line.key, label: line.label, category: line.category, amountCents: -line.amountCents })));
  }

  function chooseMode(next: Mode) {
    setMode(next);
    if (next === "statement" && lines.length === 0 && grossCents === null) fillFromTerms();
  }

  // Messages on the lines are numbered by position, so any change to the lines drops them all.
  function changeLine(key: string, change: Partial<Line>) {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...change } : line)));
    forget(aboutLines);
  }

  function addLine() {
    setLines((current) => [...current, { key: `extra-${added + 1}`, label: "", category: "race_day", amountCents: null }]);
    setAdded(added + 1);
    forget(aboutLines);
  }

  function removeLine(key: string) {
    setLines((current) => current.filter((line) => line.key !== key));
    forget(aboutLines);
  }

  function submit() {
    const problems: Record<string, string> = {};
    if (!finishChosen) problems.finishPosition = "Choose where the horse finished";
    if (offering.races.some((race) => race.raceDate === raceDate)) {
      problems.raceDate = "A result is already recorded for this date. Void it first if it needs correcting.";
    } else if (raceDate > today) {
      problems.raceDate = "Use today's date or earlier";
    } else if (start && raceDate < start) {
      problems.raceDate = `The books open on ${formatDate(start)}, the day the offering closed`;
    }
    if (tied && finishPosition !== null) {
      if (tiedCount === null || tiedCount < 2) problems.deadHeatCount = "A dead heat has at least 2 horses";
      else if (fieldSize !== null && finishPosition + tiedCount - 1 > fieldSize) problems.deadHeatCount = "More horses tied than the field allows";
    }

    // Lines left empty are dropped, so the ones sent line up with the ones on screen.
    const kept = lines.filter((line) => line.label.trim() !== "" || (line.amountCents ?? 0) > 0);
    if (mode === "statement") setLines(kept);

    const checked = check(raceResultInputSchema, {
      raceDate,
      track,
      raceName,
      raceClass,
      surface: surface === "none" ? null : surface,
      distance,
      purseCents,
      fieldSize,
      finishPosition,
      deadHeatCount: heat,
      jockeyName,
      claimingPriceCents: isClaimingRace(raceClass) ? claimingPriceCents : null,
      notes,
      ...(mode === "statement"
        ? {
            grossPurseCents: grossCents,
            deductions: kept.map((line) => ({ key: line.key, category: line.category, label: line.label, amountCents: line.amountCents ?? 0 })),
          }
        : {}),
    });
    if (checked.fields || Object.keys(problems).length > 0) {
      setErrors({ ...checked.fields, ...problems });
      return;
    }
    setErrors({});
    const input = checked.value;
    save.mutate(input, {
      onSuccess: (result) => {
        const net = result.settlement.netToOperatingCents;
        onDone(
          `Result recorded: ${finishText(input.finishPosition, input.fieldSize, input.deadHeatCount)} at ${input.track}. ` +
            (net >= 0 ? `${usd2(net)} went into the account.` : `The start cost the account ${usd2(-net)}.`),
        );
      },
    });
  }

  const shown = { ...errors, ...fieldErrors(save.error) };
  const tracks = [...new Set(offering.races.map((race) => race.track))];
  const jockeys = [...new Set(offering.races.flatMap((race) => (race.jockeyName ? [race.jockeyName] : [])))];
  const finishOptions = [
    { value: "", label: "Choose" },
    ...Array.from({ length: places }, (_, index) => ({ value: String(index + 1), label: ordinal(index + 1) })),
    { value: "dnf", label: "Did not finish" },
  ];

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      noValidate
    >
      <h3 className="text-lg font-semibold">The race</h3>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <DateField
          label="Race date"
          value={raceDate}
          onChange={edit(setRaceDate, "raceDate", "date")}
          min={start}
          max={today}
          error={shown.raceDate ?? shown.date}
          hint="One result a day. The entries are dated the day of the race."
        />
        <TextField label="Track" value={track} onChange={edit(setTrack, "track")} maxLength={80} error={shown.track} list={`${listId}-tracks`} placeholder="Oaklawn Park" />
        <TextField label="Race name" optional value={raceName} onChange={edit(setRaceName, "raceName")} maxLength={160} error={shown.raceName} />
        <SelectField label="Kind of race" value={raceClass} onChange={edit(setRaceClass, "raceClass")} options={optionsFrom(RACE_CLASSES)} error={shown.raceClass} />
        <SelectField label="Surface" value={surface} onChange={edit(setSurface, "surface")} options={SURFACE_OPTIONS} error={shown.surface} />
        <TextField label="Distance" optional value={distance} onChange={edit(setDistance, "distance")} maxLength={40} error={shown.distance} placeholder="6 furlongs" />
        <MoneyField
          label="Purse"
          value={purseCents}
          onChange={edit(setPurseCents, "purseCents")}
          error={shown.purseCents}
          hint="The whole prize money for the race, before it is split between the finishers."
        />
        <NumberField label="Starters" value={fieldSize} onChange={edit(setFieldSize, "fieldSize", "finishPosition", "deadHeatCount")} error={shown.fieldSize} suffix="horses" hint="How many horses ran." />
        <SelectField label="Finished" value={finish} onChange={edit(setFinish, "finishPosition", "deadHeatCount")} options={finishOptions} error={shown.finishPosition} />
        <TextField label="Jockey" optional value={jockeyName} onChange={edit(setJockeyName, "jockeyName")} maxLength={80} error={shown.jockeyName} list={`${listId}-jockeys`} />
        {isClaimingRace(raceClass) && (
          <MoneyField
            label="Claiming price"
            optional
            value={claimingPriceCents}
            onChange={edit(setClaimingPriceCents, "claimingPriceCents")}
            error={shown.claimingPriceCents}
            hint="The price the horse ran for, if it was entered to be claimed. Its value on the books follows the last such price."
          />
        )}
        {finishPosition !== null && (
          <div className="sm:col-span-2">
            <Checkbox checked={tied} onChange={edit(setTied, "deadHeatCount")}>
              It was a dead heat: the horse tied for this place, and the purse money for the tied places is pooled and shared.
            </Checkbox>
            {tied && (
              <NumberField
                label="Horses in the dead heat, counting this one"
                value={tiedCount}
                onChange={edit(setTiedCount, "deadHeatCount")}
                error={shown.deadHeatCount}
                className="mt-3 max-w-xs"
              />
            )}
          </div>
        )}
        <TextAreaField
          label="Notes"
          optional
          rows={2}
          value={notes}
          onChange={edit(setNotes, "notes")}
          maxLength={2000}
          error={shown.notes}
          className="sm:col-span-2"
          hint="Owners see this next to the result."
        />
      </div>
      <datalist id={`${listId}-tracks`}>
        {tracks.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <datalist id={`${listId}-jockeys`}>
        {jockeys.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      <h3 className="mt-8 text-lg font-semibold">The money</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">
        The horsemen's bookkeeper is the office at the track that holds purse money and pays it out. If you have its statement for this race,
        enter its figures and they go on the ledger as they stand. If not, SodaPop works the split out from the terms in the listing.
      </p>
      <div className="mt-3">
        <Segmented
          label="Where the figures come from"
          value={mode}
          onChange={chooseMode}
          options={[
            { value: "terms", label: "Work it out from the listing" },
            { value: "statement", label: "Enter the track's statement" },
          ]}
        />
      </div>

      {mode === "statement" && (
        <div className="mt-4 space-y-4">
          <MoneyField
            label="Purse money credited to the horse"
            value={grossCents}
            onChange={edit(setGrossCents, "grossPurseCents")}
            error={shown.grossPurseCents}
            className="max-w-xs"
            hint={
              byTerms
                ? `By the listing's purse split this finish earns ${usd2(byTerms.grossPurseCents)}. Leave empty to use that.`
                : "Leave empty to use the listing's purse split."
            }
          />
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <p className="text-sm font-semibold">Taken out, line by line</p>
              {byTerms && (
                <button type="button" onClick={fillFromTerms} className="cursor-pointer text-sm font-semibold text-turf hover:underline">
                  Start again from the listing's figures
                </button>
              )}
            </div>
            <ul className="mt-2 space-y-3">
              {lines.map((line, index) => (
                <li key={line.key} className="grid gap-3 rounded-md border border-rule bg-paper/60 p-3 sm:grid-cols-[1fr_12rem_8.5rem_auto] sm:items-start">
                  <TextField
                    label="What it is"
                    value={line.label}
                    onChange={(label) => changeLine(line.key, { label })}
                    maxLength={120}
                    error={shown[`deductions.${index}.label`]}
                  />
                  <GroupedSelectField
                    label="Category"
                    value={line.category}
                    onChange={(category) => changeLine(line.key, { category })}
                    groups={DEDUCTION_GROUPS}
                    error={shown[`deductions.${index}.category`]}
                  />
                  <MoneyField
                    label="Amount"
                    value={line.amountCents}
                    onChange={(amountCents) => changeLine(line.key, { amountCents })}
                    error={shown[`deductions.${index}.amountCents`]}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="justify-self-start sm:mt-7"
                    onClick={() => removeLine(line.key)}
                    aria-label={`Remove the line ${line.label || index + 1}`}
                  >
                    <Trash2 className="size-4" aria-hidden /> <span className="sm:sr-only">Remove</span>
                  </Button>
                </li>
              ))}
            </ul>
            {lines.length < 20 && (
              <Button variant="secondary" size="sm" className="mt-3" onClick={addLine}>
                <Plus className="size-4" aria-hidden /> Add a line
              </Button>
            )}
            {shown.deductions && <p className="mt-2 text-sm font-medium text-cherry-deep">{shown.deductions}</p>}
          </div>
        </div>
      )}

      <div className="mt-5">
        {mode === "terms" ? (
          byTerms ? (
            <SettlementSlip
              subtitle={subtitle}
              grossCents={byTerms.grossPurseCents}
              grossDetail={
                purseCents !== null && purseCents > 0 && byTerms.grossPurseCents > 0
                  ? `${pct(Math.round((byTerms.grossPurseCents * 10_000) / purseCents))} of the purse for this finish`
                  : "Nothing for this finish"
              }
              lines={byTerms.deductions}
              footer="Each line becomes its own ledger entry, dated the day of the race."
            />
          ) : (
            <p className="rounded-md border border-dashed border-rule px-4 py-6 text-center text-sm text-ink-soft">
              Enter the purse, the number of starters and the finish to see what goes on the ledger.
            </p>
          )
        ) : statementGross !== null ? (
          <SettlementSlip
            subtitle={subtitle}
            grossCents={statementGross}
            grossDetail={grossCents === null ? "By the listing's purse split" : "From the track's statement"}
            lines={lines
              .filter((line) => (line.amountCents ?? 0) > 0)
              .map((line) => ({
                key: line.key,
                label: line.label || "Unnamed line",
                detail: LEDGER_CATEGORIES[line.category].label,
                amountCents: -(line.amountCents ?? 0),
              }))}
            footer="Each line becomes its own ledger entry, dated the day of the race."
          />
        ) : (
          <p className="rounded-md border border-dashed border-rule px-4 py-6 text-center text-sm text-ink-soft">
            Enter the purse money credited to the horse to see what goes on the ledger.
          </p>
        )}
      </div>

      <p className="mt-4 text-sm leading-relaxed text-ink-faint">
        A result cannot be edited once recorded. To correct one, void it and record it again; owners can see both.
      </p>
      <ErrorNotice error={save.error} className="mt-4" />
      <DialogActions>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" busy={save.isPending}>
          Record the result
        </Button>
      </DialogActions>
    </form>
  );
}

function VoidResult({ race, onClose, onDone }: { race: RaceDto; onClose: () => void; onDone: (message: string) => void }) {
  const save = useSave((_: void) => api.post(`/manage/races/${race.id}/void`));
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title="Void this result?"
      confirmLabel="Void the result"
      danger
      busy={save.isPending}
      error={save.error}
      onConfirm={() => save.mutate(undefined, { onSuccess: () => onDone(`Result voided: ${race.raceName ?? race.track}, ${formatDate(race.raceDate)}.`) })}
    >
      <div className="space-y-1.5 rounded-md bg-paper px-4 py-3 text-ink">
        <p className="font-semibold">
          {race.raceName ?? race.track}, {formatDate(race.raceDate)}
        </p>
        <p className="text-sm text-ink-soft">Finished {finishText(race.finishPosition, race.fieldSize, race.deadHeatCount)}</p>
        <SummaryRow label="Went to the account" strong>
          {usd2(race.netCents)}
        </SummaryRow>
      </div>
      <p>
        Voiding takes the result off the horse's record and undoes its money. Every ledger entry from this race gets an opposite entry dated
        today: {usd2(race.grossPurseCents)} of purse money comes off the account and {usd2(race.deductionsCents)} of deductions go back on.
      </p>
      <p>
        The account changes by <span className="figure text-ink">{usd2(-race.netCents)}</span>. The original entries and their reversals stay
        on the ledger, where owners can see them. This cannot be undone, but you can record the result again.
      </p>
    </ConfirmDialog>
  );
}

/**
 * The race record as a stacked list, for a phone, where the table's money
 * columns and the Void button would sit off the side of the screen.
 */
function RaceList({ races, action }: { races: RaceDto[]; action?: (race: RaceDto) => ReactNode }) {
  return (
    <StackedList>
      {races.map((race) => (
        <li key={race.id} className="py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm text-ink-faint">{formatDate(race.raceDate)}</p>
              <p className="font-semibold">{race.raceName ?? race.track}</p>
            </div>
            <div className="shrink-0">
              <FinishBadge position={race.finishPosition} fieldSize={race.fieldSize} />
            </div>
          </div>
          <p className="text-xs text-ink-faint">
            {[
              race.raceName ? race.track : null,
              RACE_CLASSES[race.raceClass],
              race.distance,
              race.surface ? SURFACES[race.surface].toLowerCase() : null,
              `purse ${usd(race.purseCents)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {race.notes && <p className="mt-1 text-xs leading-snug text-ink-soft">{race.notes}</p>}
          <div className="mt-2.5 space-y-1">
            <SummaryRow label="Earned">{usd2(race.grossPurseCents)}</SummaryRow>
            <SummaryRow label="Taken out">
              <span className={race.deductionsCents > 0 ? "text-cherry-deep" : undefined}>{usd2(-race.deductionsCents)}</span>
            </SummaryRow>
            <SummaryRow label="To the account" strong>
              <span className={race.netCents < 0 ? "text-cherry-deep" : "text-turf"}>{usd2(race.netCents)}</span>
            </SummaryRow>
          </div>
          {((race.deductions && race.deductions.length > 0) || action) && (
            <div className={cx("mt-3 flex flex-wrap items-start gap-x-4 gap-y-2", !(race.deductions && race.deductions.length > 0) && "justify-end")}>
              {race.deductions && race.deductions.length > 0 && (
                <details className="min-w-0 flex-1 basis-56">
                  <summary className="cursor-pointer py-1 text-sm font-semibold text-turf">Each deduction</summary>
                  <div className="mt-2 space-y-1.5">
                    {race.deductions.map((line) => (
                      <ReceiptLine key={line.key} label={line.label} amountCents={line.amountCents} />
                    ))}
                  </div>
                </details>
              )}
              {action?.(race)}
            </div>
          )}
        </li>
      ))}
    </StackedList>
  );
}

export function RacesTab({ data, notify }: TabProps) {
  const { offering } = data;
  const active = offering.status === "active";
  const arrivedToRecord = useArrivalAction("record");
  const [recording, setRecording] = useState(arrivedToRecord && active);
  const [voiding, setVoiding] = useState<RaceDto | null>(null);

  const { races, horse } = offering;
  const net = races.reduce((sum, race) => sum + race.netCents, 0);
  const done = (message: string) => {
    setRecording(false);
    setVoiding(null);
    notify(message);
  };
  const voidButton = (race: RaceDto, variant: "ghost" | "secondary") => (
    <Button size="sm" variant={variant} onClick={() => setVoiding(race)} aria-label={`Void the result of ${formatDate(race.raceDate)} at ${race.track}`}>
      Void
    </Button>
  );

  return (
    <div className="space-y-8">
      <Panel
        title="Race results"
        intro={
          active
            ? "Record each start once the result is official. The purse is the race's prize money, split between the first finishers. What the horse earned, and everything taken out of it for the jockey, the trainer and the track, goes onto the ledger in one step."
            : "Every start the horse made for its owners, and what each one brought in."
        }
        action={
          active && (
            <Button onClick={() => setRecording(true)}>
              <Plus className="size-4" aria-hidden /> Record a result
            </Button>
          )
        }
      >
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-3">
          <Stat label="Results recorded here" value={count(races.length)} />
          <Stat
            label="Career record"
            value={recordLine(horse.record)}
            hint="Starts, then wins, seconds and thirds, counting the record from before the listing"
          />
          <Stat label="From racing, after deductions" value={usd2(net)} tone={net < 0 ? "cherry" : "turf"} />
        </div>
      </Panel>

      {races.length === 0 ? (
        <EmptyState title="No results yet">
          {active
            ? `When ${horse.name} runs, record the result here. A run that earns nothing still goes on the record, with its riding fee and race-day costs.`
            : `${horse.name} did not start for this partnership.`}
        </EmptyState>
      ) : (
        <>
          <RaceList races={races} action={active ? (race) => voidButton(race, "secondary") : undefined} />
          <WideOnly>
            <RaceTable races={races} action={active ? (race) => voidButton(race, "ghost") : undefined} />
          </WideOnly>
          <p className="text-sm leading-relaxed text-ink-faint">
            <span className="hidden md:inline">Select a figure under "Taken out" to see each deduction. </span>
            {active && "To correct a result, void it and record it again. Voiding reverses its ledger entries; it does not delete them."}
          </p>
        </>
      )}

      <Dialog open={recording} onClose={() => setRecording(false)} title="Record a race result" wide>
        <RecordResult offering={offering} onClose={() => setRecording(false)} onDone={done} />
      </Dialog>
      {voiding && <VoidResult race={voiding} onClose={() => setVoiding(null)} onDone={done} />}
    </div>
  );
}
