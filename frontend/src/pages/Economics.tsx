import { useState, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import {
  annualCostEstimate,
  BENCHMARKS,
  COST_NOTES,
  COST_SOURCES,
  COST_TIER_PRESETS,
  costProfileFromTier,
  DEAL_STRUCTURES,
  DEFAULT_RACING_ASSUMPTIONS,
  findJurisdictionPreset,
  JURISDICTION_PRESETS,
  ordinal,
  PURSE_PRESETS,
  purseScheduleFromPreset,
  purseTable,
  raceTermsFromPreset,
  runningCostBasis,
  type CostTierId,
  type OfferingTerms,
  type PursePresetId,
  type RacingAssumptions,
  type StablingMode,
} from "@sodapop/shared";
import {
  attempt,
  MonthlyCostSlip,
  PurseDollarBar,
  PurseSlip,
  raceDollarSlices,
  SharePriceSlip,
  SourceLink,
  SourceList,
  YearOutlookSlip,
} from "../components/economics.tsx";
import { SaddleCloth } from "../components/horse.tsx";
import { Page, PageHeader, useTitle } from "../components/Layout.tsx";
import {
  cx,
  LinkButton,
  MoneyField,
  NumberField,
  Segmented,
  SelectField,
  TableScroll,
  TD,
  TD_NUM,
  TH,
  TH_NUM,
} from "../components/ui.tsx";
import { finishMovedWords, pct, usd, usd0, usd2 } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";

const STEPS = [
  { id: "purse", label: "The purse" },
  { id: "deductions", label: "Who is paid first" },
  { id: "bills", label: "The monthly bills" },
  { id: "year", label: "A whole year" },
  { id: "share", label: "The price of a share" },
  { id: "ending", label: "How it ends" },
  { id: "words", label: "Words used here" },
];

function Step({
  number,
  id,
  title,
  intro,
  children,
}: {
  number: number;
  id: string;
  title: string;
  intro: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24 border-t border-rule py-14">
      <div className="flex items-start gap-5">
        <SaddleCloth number={number} />
        <div className="max-w-3xl">
          <h2 className="text-3xl leading-tight font-semibold sm:text-4xl">{title}</h2>
          <div className="mt-3 space-y-3 text-lg leading-relaxed text-ink-soft">{intro}</div>
        </div>
      </div>
      <div className="mt-10">{children}</div>
    </section>
  );
}

function Notes({ title, notes }: { title: string; notes: readonly string[] }) {
  return (
    <div>
      <h3 className="text-base font-semibold">{title}</h3>
      <ul className="mt-2 space-y-2 text-[0.95rem] leading-relaxed text-ink-soft">
        {notes.map((note) => (
          <li key={note} className="flex gap-2.5">
            <span className="mt-2.5 size-1 shrink-0 rounded-full bg-ink-faint" aria-hidden />
            <span>{note}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const FORM = {
  average: {
    label: "Average runner",
    rates: DEFAULT_RACING_ASSUMPTIONS.finishRatesBps,
    note: "Finishes first, second, third, fourth and fifth about as often as chance alone would put it there in a field of eight.",
  },
  useful: {
    label: "Useful horse",
    rates: [2_000, 1_700, 1_400, 1_100, 900],
    note: "Wins one race in five and finishes in the first three about half the time. Most horses are not this good.",
  },
  struggling: {
    label: "Struggling",
    rates: [400, 800, 1_000, 1_200, 1_300],
    note: "Wins one race in twenty-five. Just over half of all runners go a whole year without a win.",
  },
} as const;
type FormKey = keyof typeof FORM;

const GLOSSARY: { term: string; meaning: string }[] = [
  { term: "Purse", meaning: "The prize money for one race. It is divided among the finishers; the winner's share is usually 55% to 62%." },
  {
    term: "Condition book",
    meaning: "The track's published schedule of races and rules for a meet, including how each purse is divided.",
  },
  {
    term: "Horsemen's bookkeeper",
    meaning:
      "The track office that keeps an account for every owner. Purse money is paid in there, and the jockey's fee and other charges are taken out before the owner can draw on it.",
  },
  { term: "Mount fee", meaning: "The flat fee a jockey is paid for riding when the horse does not earn enough for a percentage." },
  { term: "Day rate", meaning: "What a trainer charges per day to keep a horse in training: feed, bedding, grooms, exercise riders and the trainer's own work." },
  { term: "Lay-up", meaning: "Time away from the track at a farm, resting or recovering. It costs less per day, and the horse earns nothing." },
  {
    term: "Claiming race",
    meaning:
      "A race in which every runner is for sale at a set price. Another owner can put in a claim before the race and owns the horse once it starts. The old owners keep the purse and receive the claiming price.",
  },
  { term: "Allowance race", meaning: "A race for horses that are not for sale, a step above claiming races. Stakes races are the top level." },
  { term: "Operating reserve", meaning: "Money set aside when shares are sold, kept in the horse's account and used only to pay that horse's bills." },
  { term: "Capital call", meaning: "A request to every owner for more money, in proportion to their shares, when the account cannot cover the bills." },
  { term: "Payout", meaning: "Money sent from the horse's account to its owners, in proportion to their shares. Also called a distribution." },
  { term: "Aftercare", meaning: "Looking after a horse once its racing days are over: retraining, rehoming or retirement at a farm." },
];

export function Economics() {
  useTitle("How the money works");
  const { platform } = useSession();

  // One example horse runs through the whole page, so each step builds on the last.
  const [stateId, setStateId] = useState("us-ky");
  const [pursePresetId, setPursePresetId] = useState<PursePresetId>("churchill");
  const [purseCents, setPurseCents] = useState<number | null>(6_000_000);
  const [fieldSize, setFieldSize] = useState<number | null>(8);
  const [finish, setFinish] = useState("1");

  const [tier, setTier] = useState<CostTierId>("mid");
  const [valueCents, setValueCents] = useState<number | null>(5_000_000);
  const [managementCents, setManagementCents] = useState<number | null>(0);
  const [mode, setMode] = useState<StablingMode>("training");

  const [form, setForm] = useState<FormKey>("average");
  const [starts, setStarts] = useState<number | null>(DEFAULT_RACING_ASSUMPTIONS.startsPerYear);

  const [structure, setStructure] = useState<OfferingTerms["structure"]>("prepaid");
  const [unitsTotal, setUnitsTotal] = useState<number | null>(1_000);
  const [unitsRetained, setUnitsRetained] = useState<number | null>(300);
  const [reserveMonths, setReserveMonths] = useState<number | null>(12);
  const [setupCents, setSetupCents] = useState<number | null>(250_000);

  const jurisdiction = findJurisdictionPreset(stateId) ?? JURISDICTION_PRESETS[0]!;
  const raceTerms = raceTermsFromPreset(jurisdiction);
  const pursePreset = PURSE_PRESETS[pursePresetId];
  const schedule = purseScheduleFromPreset(pursePresetId);
  const field = Math.min(Math.max(fieldSize ?? 2, 2), 20);
  const purse = purseCents ?? 0;
  const finishPosition = finish === "dnf" ? null : Math.min(Number(finish), field);
  const finishMoved = finish === "dnf" ? null : finishMovedWords(Number(finish), field);
  const dollarSlices =
    finishPosition === null ? null : raceDollarSlices({ purseCents: purse, schedule, finishPosition, fieldSize: field, terms: raceTerms });
  const rows = attempt(() => purseTable(purse, schedule, field)) ?? [];
  const paidOut = rows.reduce((sum, row) => sum + row.amountCents, 0);

  const costProfile = costProfileFromTier(tier, {
    insuredValueCents: valueCents ?? 0,
    managementMonthlyCents: managementCents ?? 0,
    platformMonthlyCents: platform.servicingFeeMonthlyCents,
  });
  const annual = attempt(() => annualCostEstimate(costProfile));
  const tierPreset = COST_TIER_PRESETS.find((preset) => preset.id === tier)!;

  const assumptions: RacingAssumptions = {
    startsPerYear: Math.min(Math.max(starts ?? 0, 0), 40),
    averagePurseCents: purse,
    fieldSize: field,
    finishRatesBps: [...FORM[form].rates],
  };
  const basis = attempt(() => runningCostBasis({ costProfile, terms: raceTerms, startsPerYear: assumptions.startsPerYear }));

  const offeringTerms: OfferingTerms = {
    structure,
    valuationCents: valueCents ?? 0,
    unitsTotal: unitsTotal ?? 0,
    unitsRetained: unitsRetained ?? 0,
    reserveMonths: reserveMonths ?? 0,
    monthlyCostCents: basis?.totalMonthlyCents ?? 0,
    setupCostsCents: setupCents ?? 0,
    placementFeeBps: platform.placementFeeBps,
  };

  function chooseState(id: string) {
    setStateId(id);
    const preset = findJurisdictionPreset(id);
    if (preset) setPursePresetId(preset.pursePreset);
  }

  function chooseStructure(next: OfferingTerms["structure"]) {
    setStructure(next);
    setReserveMonths(next === "prepaid" ? 12 : 2);
  }

  const finishOptions = [
    ...Array.from({ length: field }, (_, index) => ({ value: String(index + 1), label: ordinal(index + 1) })),
    { value: "dnf", label: "Did not finish" },
  ];

  return (
    <Page>
      <PageHeader eyebrow="How the money works" title="A racehorse earns on race days and costs money every day.">
        <p>
          This page walks through both sides with one example horse. The numbers are worked out by the same arithmetic
          SodaPop uses to settle real races, so you can change any of them and see what moves.
        </p>
      </PageHeader>

      <nav aria-label="On this page" className="mb-2 flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold">
        {STEPS.map((step, index) => (
          <a key={step.id} href={`#${step.id}`} className="text-turf hover:underline">
            <span className="figure text-ink-faint">{index + 1}</span> {step.label}
          </a>
        ))}
      </nav>

      {/* --- 1. the purse ---------------------------------------------------------- */}
      <Step
        number={1}
        id="purse"
        title="The purse is divided by finishing position"
        intro={
          <p>
            The purse is the prize money for one race. The winner does not take all of it. Each track publishes its own
            split in its condition book, and there is no national rule.
          </p>
        }
      >
        <div className="grid items-start gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="space-y-5">
            <SelectField
              label="Racing in"
              value={stateId}
              onChange={chooseState}
              options={JURISDICTION_PRESETS.map((preset) => ({ value: preset.id, label: `${preset.label} (${preset.tracks})` }))}
              hint="Sets the usual purse split for that state, and the deductions in the next step."
            />
            <SelectField
              label="Purse split"
              value={pursePresetId}
              onChange={setPursePresetId}
              options={(Object.keys(PURSE_PRESETS) as PursePresetId[]).map((id) => ({ value: id, label: PURSE_PRESETS[id].label }))}
            />
            <div className="grid grid-cols-2 gap-4">
              <MoneyField label="Purse" value={purseCents} onChange={setPurseCents} />
              <NumberField label="Starters" value={fieldSize} onChange={setFieldSize} hint="Horses in the race" />
            </div>
            <p className="text-[0.95rem] leading-relaxed text-ink-soft">{pursePreset.note}</p>
            <SourceList sources={pursePreset.sources} />
          </div>

          <div className="sheet p-5 sm:p-6">
            <TableScroll label="Where the purse goes">
              <table className="w-full border-collapse">
                <caption className="pb-3 text-left font-display text-lg font-semibold">
                  A {usd0(purse)} purse, {field} starters
                </caption>
                <thead>
                  <tr>
                    <th className={TH}>Finish</th>
                    <th className={TH_NUM}>Share of the purse</th>
                    <th className={TH_NUM}>Earned</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.position} className={cx(row.position === finishPosition && "bg-gold-soft/50")}>
                      <td className={cx(TD, "pl-2! font-semibold")}>{ordinal(row.position)}</td>
                      <td className={TD_NUM}>{row.amountCents > 0 ? pct(row.shareBps) : "–"}</td>
                      <td className={cx(TD_NUM, "pr-2!")}>{row.amountCents > 0 ? usd2(row.amountCents) : "–"}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td className="px-2 pt-3 text-sm text-ink-faint" colSpan={2}>
                      Paid out in this race
                    </td>
                    <td className="figure px-2 pt-3 text-right text-sm font-medium">
                      {usd2(paidOut)}
                      {purse > 0 && <span className="text-ink-faint"> ({pct(Math.round((paidOut * 10_000) / purse))})</span>}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </TableScroll>
          </div>
        </div>
      </Step>

      {/* --- 2. deductions --------------------------------------------------------- */}
      <Step
        number={2}
        id="deductions"
        title="The jockey, the trainer and the barn are paid before the owners"
        intro={
          <>
            <p>
              Purse money goes to the owners' account at the track, kept by the horsemen's bookkeeper. The jockey's fee
              and any charges set by state law come out there. The trainer then bills a share of the winnings, and by
              custom the barn staff get a bonus when the horse wins.
            </p>
            <p>Pick a finishing position to see what is left for the owners.</p>
          </>
        }
      >
        <div className="grid items-start gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="space-y-6">
            <SelectField
              label="The horse finishes"
              value={finishPosition === null ? "dnf" : String(finishPosition)}
              onChange={setFinish}
              options={finishOptions}
              hint={finishMoved ?? `Racing in ${jurisdiction.label}, for the ${usd0(purse)} purse above.`}
            />
            <Notes title={`${jurisdiction.label}: what is a rule and what is an estimate`} notes={jurisdiction.notes} />
            <div>
              <h3 className="text-base font-semibold">Owning enough to need a licence</h3>
              <p className="mt-2 text-[0.95rem] leading-relaxed text-ink-soft">{jurisdiction.licensing}</p>
            </div>
            <SourceList sources={jurisdiction.sources} />
          </div>
          <div className="space-y-7">
            <PurseSlip schedule={schedule} terms={raceTerms} purseCents={purse} fieldSize={field} finishPosition={finishPosition} />
            {finishPosition !== null && dollarSlices && (
              <div>
                <p className="eyebrow mb-3 text-ink-faint">Of each dollar earned for {ordinal(finishPosition)}</p>
                <PurseDollarBar slices={dollarSlices} />
              </div>
            )}
            <p className="text-sm leading-relaxed text-ink-faint">
              A managing stable may also take a percentage of purses. If it does, the listing says how much and it appears
              as its own line. This example has none.
            </p>
          </div>
        </div>
      </Step>

      {/* --- 3. the bills ---------------------------------------------------------- */}
      <Step
        number={3}
        id="bills"
        title="The bills arrive every month, race or no race"
        intro={
          <p>
            The largest bill is the trainer's day rate. Vet, farrier, transport and insurance come on top. A horse that is
            resting at a farm costs less, and earns nothing.
          </p>
        }
      >
        <div className="grid items-start gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="space-y-5">
            <div>
              <p className="mb-1.5 text-sm font-semibold">Where the horse is trained</p>
              <Segmented
                label="Where the horse is trained"
                value={tier}
                onChange={setTier}
                options={COST_TIER_PRESETS.map((preset) => ({ value: preset.id, label: preset.label }))}
              />
              <p className="mt-2 text-sm leading-snug text-ink-faint">{tierPreset.description}</p>
            </div>
            <MoneyField
              label="What the horse is worth"
              value={valueCents}
              onChange={setValueCents}
              hint="Insurance is charged as a percentage of this. It is also the valuation used for the share price below."
            />
            <MoneyField
              label="Managing stable's monthly fee"
              value={managementCents}
              onChange={setManagementCents}
              hint="Some stables charge for running the partnership. Each listing shows its own."
            />
            <Notes title="Where these figures come from" notes={COST_NOTES} />
            <SourceList sources={COST_SOURCES} />
          </div>
          <div>
            <Segmented
              label="Month shown"
              value={mode}
              onChange={setMode}
              options={[
                { value: "training", label: "In training" },
                { value: "layup", label: "Resting at the farm" },
              ]}
            />
            <div className="mt-5">
              <MonthlyCostSlip profile={costProfile} mode={mode} />
            </div>
            {annual && (
              <p className="mt-6 text-[0.95rem] leading-relaxed text-ink-soft">
                Over a year with {annual.trainingMonths} months in training and {annual.layupMonths} at the farm that comes
                to <strong className="figure font-medium text-ink">{usd0(annual.totalCents)}</strong>, or{" "}
                <span className="figure text-ink">{usd0(annual.averageMonthCents)}</span> a month on average.
                {platform.servicingFeeMonthlyCents > 0 &&
                  ` That includes SodaPop's servicing fee of ${usd(platform.servicingFeeMonthlyCents)} a month per horse.`}
              </p>
            )}
          </div>
        </div>
      </Step>

      {/* --- 4. a year ------------------------------------------------------------- */}
      <Step
        number={4}
        id="year"
        title="Put a year together and most horses fall short"
        intro={
          <p>
            A year's purse earnings depend on how often the horse runs, for how much, and where it finishes. Set those
            three and compare the result with a year of bills.
          </p>
        }
      >
        <div className="grid items-start gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="space-y-5">
            <div>
              <p className="mb-1.5 text-sm font-semibold">How good is the horse?</p>
              <Segmented
                label="How good is the horse?"
                value={form}
                onChange={setForm}
                options={(Object.keys(FORM) as FormKey[]).map((key) => ({ value: key, label: FORM[key].label }))}
              />
              <p className="mt-2 text-sm leading-snug text-ink-faint">{FORM[form].note}</p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <NumberField label="Starts in the year" value={starts} onChange={setStarts} hint="The U.S. average is under six" />
              <MoneyField label="Average purse" value={purseCents} onChange={setPurseCents} hint="The same purse as above" />
            </div>
            <YearOutlookSlip assumptions={assumptions} schedule={schedule} terms={raceTerms} costProfile={costProfile} />
          </div>

          <div>
            <h3 className="text-xl font-semibold">What the whole sport's numbers say</h3>
            <ul className="mt-4 divide-y divide-rule-soft border-y border-rule-soft">
              {BENCHMARKS.map((benchmark) => (
                <li key={benchmark.key} className="grid gap-x-6 gap-y-1 py-4 sm:grid-cols-[12rem_1fr]">
                  <p className="figure text-2xl font-medium tracking-tight">{benchmark.figure}</p>
                  <div>
                    <p className="font-semibold">{benchmark.label}</p>
                    <p className="mt-1 text-sm leading-relaxed text-ink-soft">{benchmark.detail}</p>
                    <p className="mt-1.5 text-xs text-ink-faint">
                      <SourceLink source={benchmark.source} />
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Step>

      {/* --- 5. a share ------------------------------------------------------------ */}
      <Step
        number={5}
        id="share"
        title="The price of a share covers the horse and its first bills"
        intro={
          <p>
            A stable that lists a horse on SodaPop sets a value for the whole horse, how many shares there are, and how
            many it keeps. The price of a share is then worked out, not chosen: a slice of the horse, a slice of the
            reserve that pays the bills, and a slice of the setup costs.
          </p>
        }
      >
        <div className="grid items-start gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="space-y-5">
            <div>
              <p className="mb-1.5 text-sm font-semibold">How the bills are paid</p>
              <Segmented
                label="How the bills are paid"
                value={structure}
                onChange={chooseStructure}
                options={[
                  { value: "prepaid", label: "Prepaid from a reserve" },
                  { value: "pay_as_you_go", label: "Billed as they come" },
                ]}
              />
              <p className="mt-2 text-sm leading-snug text-ink-faint">{DEAL_STRUCTURES[structure].summary}</p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <MoneyField label="Value of the whole horse" value={valueCents} onChange={setValueCents} className="col-span-2" />
              <NumberField label="Shares in total" value={unitsTotal} onChange={setUnitsTotal} />
              <NumberField label="Kept by the stable" value={unitsRetained} onChange={setUnitsRetained} />
              <NumberField
                label="Months of bills in the reserve"
                value={reserveMonths}
                onChange={setReserveMonths}
                decimals={1}
                className="col-span-2 sm:col-span-1"
              />
              <MoneyField label="Setup costs" value={setupCents} onChange={setSetupCents} className="col-span-2 sm:col-span-1" />
            </div>
            {basis && (
              <p className="text-[0.95rem] leading-relaxed text-ink-soft">
                The reserve is sized on an average month of{" "}
                <span className="figure text-ink">{usd0(basis.totalMonthlyCents)}</span>: the upkeep from step 3 plus the
                mount fee and race-day charges for {assumptions.startsPerYear} starts, spread over the year.
              </p>
            )}
          </div>
          <div className="space-y-6">
            <SharePriceSlip terms={offeringTerms} />
            <p className="text-[0.95rem] leading-relaxed text-ink-soft">
              The stable pays into the reserve for the shares it keeps, at the same rate per share as everyone else. The
              reserve sits in the horse's own account and is spent only on that horse. Every entry is on a ledger its
              owners can read.
            </p>
            <p className="text-sm leading-relaxed text-ink-faint">
              {platform.placementFeeBps > 0
                ? `SodaPop takes ${pct(platform.placementFeeBps)} of the money raised as a placement fee; it is shown as its own line.`
                : "SodaPop takes no percentage of the money raised."}{" "}
              Its servicing fee is a flat monthly charge to the horse's account, already counted in the bills above.
            </p>
          </div>
        </div>
      </Step>

      {/* --- 6. the end ------------------------------------------------------------ */}
      <Step
        number={6}
        id="ending"
        title="Every partnership ends, and how it ends matters"
        intro={
          <p>
            A racing career is short: about 16 starts over a little under three seasons for a typical runner. A share is a
            share of one horse, for as long as that horse races for its owners.
          </p>
        }
      >
        <div className="grid gap-6 md:grid-cols-3">
          {[
            {
              title: "The horse is sold",
              body: "The sale price goes into the horse's account. If the listing gives the managing stable a part of any gain over the starting valuation, that comes out first. The rest is paid to the owners by shares.",
            },
            {
              title: "The horse is claimed",
              body: "In a claiming race every runner is for sale at a fixed price. If someone claims the horse, the owners receive that price and any purse from the race, and the partnership ends whether they wanted it to or not.",
            },
            {
              title: "The horse retires",
              body: "There may be nothing to sell. What is left in the account is paid out, after setting money aside for the horse's care. Caring for a retired racehorse costs about $615 a month at an accredited aftercare organisation.",
            },
          ].map((ending) => (
            <div key={ending.title} className="sheet p-5">
              <h3 className="text-xl font-semibold">{ending.title}</h3>
              <p className="mt-2 leading-relaxed text-ink-soft">{ending.body}</p>
            </div>
          ))}
        </div>
        <p className="mt-7 max-w-3xl leading-relaxed text-ink-soft">
          In each case the managing stable posts the last entries, pays out the whole balance as a final payout, and closes
          the books. If the account is short at the end, owners may be asked to cover their part of the last bills.
        </p>
      </Step>

      {/* --- glossary -------------------------------------------------------------- */}
      <section id="words" className="scroll-mt-24 border-t border-rule py-14">
        <h2 className="text-3xl leading-tight font-semibold sm:text-4xl">Words used here</h2>
        <dl className="mt-8 grid gap-x-12 gap-y-6 md:grid-cols-2">
          {GLOSSARY.map((entry) => (
            <div key={entry.term}>
              <dt className="font-display text-lg font-semibold">{entry.term}</dt>
              <dd className="mt-1 leading-relaxed text-ink-soft">{entry.meaning}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="sheet flex flex-wrap items-center justify-between gap-6 p-6 sm:p-8">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-semibold">Now look at a real listing.</h2>
          <p className="mt-2 leading-relaxed text-ink-soft">
            Every horse on SodaPop shows these same statements with its own stable's figures: the split of the purse, the
            monthly bills, and what one share pays for.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <LinkButton to="/horses">
            See the horses <ArrowRight className="size-4" aria-hidden />
          </LinkButton>
          <Link to="/risks" className="inline-flex items-center px-2 font-semibold text-turf hover:underline">
            Read the risks
          </Link>
        </div>
      </section>
    </Page>
  );
}
