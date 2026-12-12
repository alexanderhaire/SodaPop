import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, Download, Lock } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router";
import {
  annualCostEstimate,
  BENCHMARKS,
  BREEDS,
  DEAL_STRUCTURES,
  describeLicences,
  DOCUMENT_KINDS,
  HORSE_STATUSES,
  INVESTOR_ELIGIBILITY,
  licencesNeededFor,
  ordinal,
  priceOffering,
  RISK_ACKNOWLEDGEMENTS,
  runningCostBasis,
  SECURITIES_PATHS,
  UPDATE_KINDS,
  WIND_UP_REASONS,
  type InsiderHoldingDto,
  type OfferingDetailDto,
  type RaceTerms,
  type StablingMode,
} from "@sodapop/shared";
import { CategoryTotals, ClosingSlip, LedgerTable, RaceTable } from "../components/books.tsx";
import {
  attempt,
  MonthlyCostSlip,
  PurseDollarBar,
  PurseSlip,
  raceDollarSlices,
  SharePriceSlip,
  YearOutlookSlip,
} from "../components/economics.tsx";
import { HorseArt, OfferingStatusBadge, StableLine } from "../components/horse.tsx";
import { engineTerms, monthlySpend } from "../lib/offering.ts";
import { Page, useTitle } from "../components/Layout.tsx";
import { NextRace, VotePrompt } from "../components/raceVotes.tsx";
import { MarketBoard, TradePanel, useMarket } from "../components/market.tsx";
import { glanceOf, MarketHero } from "../components/trade/MarketHero.tsx";
import { defaultUnits, ReservePanel } from "../components/ReservePanel.tsx";
import { ValueChart } from "../components/valueChart.tsx";
import {
  Badge,
  cx,
  EmptyState,
  ErrorNotice,
  LinkButton,
  MoneyField,
  Notice,
  NumberField,
  PageLoading,
  Segmented,
  SelectField,
  Stat,
} from "../components/ui.tsx";
import { api, ApiError } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";
import {
  count,
  describeHorse,
  finishesThroughWords,
  finishMovedWords,
  formatDate,
  formatDateTime,
  pct,
  percentOfHorse,
  plural,
  recordLine,
  runway,
  usd,
  usd0,
  usd2,
} from "../lib/format.ts";
import { NotFound } from "./NotFound.tsx";

function Section({
  id,
  title,
  intro,
  first,
  children,
}: {
  id: string;
  title: string;
  intro?: ReactNode;
  /** The first section in the column has no rule above it. */
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <section id={id} className={cx("scroll-mt-28 pt-10", !first && "border-t border-rule")}>
      <h2 className="text-3xl leading-tight font-semibold">{title}</h2>
      {intro && <div className="mt-3 max-w-2xl text-lg leading-relaxed text-ink-soft">{intro}</div>}
      <div className="mt-7">{children}</div>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-rule-soft py-2.5 text-[0.95rem]">
      <dt className="shrink-0 text-ink-faint">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

/** Shares held by the people closest to the horse, by what they do. Nobody is named. */
function Insiders({ offering }: { offering: OfferingDetailDto }) {
  const { insiders, horse } = offering;
  if (insiders.length === 0) {
    return <p className="text-ink-soft">Nobody who works with {horse.name} holds or has reserved shares.</p>;
  }
  const people = (group: InsiderHoldingDto) => (group.people === 1 ? "1 person" : `${count(group.people)} people`);
  return (
    <ul className="divide-y divide-rule-soft border-y border-rule-soft">
      {insiders.map((group) => (
        <li key={group.kind} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3.5">
          <div className="min-w-0">
            <p className="font-semibold">{group.label}</p>
            <p className="text-sm text-ink-faint">
              {group.kind === "stable"
                ? group.since
                  ? `Has held shares since ${formatDate(group.since)}`
                  : "Keeps them when the offering closes"
                : `${people(group)}${group.since ? `, since ${formatDate(group.since)}` : ""}`}
            </p>
          </div>
          <div className="text-right">
            <p className="figure font-medium">{group.units > 0 ? percentOfHorse(group.percent) : "None paid for yet"}</p>
            <p className="text-sm text-ink-faint">
              {group.units > 0 && plural(group.units, "share")}
              {group.units > 0 && group.unitsReserved > 0 && ", and "}
              {group.unitsReserved > 0 && `${plural(group.unitsReserved, "share")} reserved`}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Who is paid when the horse earns, in words. */
function raceTermsInWords(terms: RaceTerms): { label: string; text: string }[] {
  const through = (position: number | null) => (position === null ? "of all purse money" : `of purse money for ${finishesThroughWords(position)}`);
  const jockeyParts = terms.jockeyBpsByPosition
    .map((bps, index) => ({ bps, position: index + 1 }))
    .filter((part) => part.bps > 0)
    .map((part) => `${pct(part.bps)} for ${ordinal(part.position)}`);
  const lines = [
    {
      label: "Jockey",
      text: `${jockeyParts.length > 0 ? `${jockeyParts.join(", ")}; ` : ""}never less than the ${usd(terms.jockeyMountFeeCents)} mount fee`,
    },
    { label: "Trainer", text: terms.trainerBps > 0 ? `${pct(terms.trainerBps)} ${through(terms.trainerThroughPosition)}` : "No commission" },
  ];
  if (terms.barnStaffBps > 0) lines.push({ label: "Barn staff", text: `${pct(terms.barnStaffBps)} ${through(terms.barnStaffThroughPosition)}` });
  for (const deduction of terms.bookkeeperDeductions) lines.push({ label: deduction.label, text: `${pct(deduction.bps)} of purse money` });
  for (const fee of terms.perStartFees) lines.push({ label: fee.label, text: `${usd(fee.cents)} every start` });
  lines.push({
    label: "Managing stable",
    text:
      terms.managementFeeBps > 0
        ? `${pct(terms.managementFeeBps)} of purse money${terms.managementFeeBasis === "net_of_race_costs" ? " after race costs" : ""}`
        : "No fee on purses",
  });
  return lines;
}

function RaceDay({ offering, units }: { offering: OfferingDetailDto; units: number }) {
  const assumptions = offering.racingAssumptions;
  const [purseCents, setPurseCents] = useState<number | null>(assumptions.averagePurseCents);
  const [fieldSize, setFieldSize] = useState<number | null>(assumptions.fieldSize);
  const [finish, setFinish] = useState("1");
  const field = Math.min(Math.max(fieldSize ?? 2, 1), 30);
  const finishPosition = finish === "dnf" ? null : Math.min(Number(finish), field);
  const finishMoved = finish === "dnf" ? null : finishMovedWords(Number(finish), field);
  const dollarSlices =
    finishPosition === null
      ? null
      : raceDollarSlices({
          purseCents: purseCents ?? 0,
          schedule: offering.purseSchedule,
          finishPosition,
          fieldSize: field,
          terms: offering.raceTerms,
        });
  const options = [
    ...Array.from({ length: field }, (_, index) => ({ value: String(index + 1), label: ordinal(index + 1) })),
    { value: "dnf", label: "Did not finish" },
  ];

  return (
    <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-2">
      <div>
        <div className="grid grid-cols-2 gap-4">
          <MoneyField label="Purse" value={purseCents} onChange={setPurseCents} className="col-span-2" />
          <SelectField
            label="Finishes"
            value={finishPosition === null ? "dnf" : String(finishPosition)}
            onChange={setFinish}
            options={options}
            hint={finishMoved ?? undefined}
          />
          <NumberField label="Starters" value={fieldSize} onChange={setFieldSize} />
        </div>
        <dl className="mt-6">
          {raceTermsInWords(offering.raceTerms).map((line) => (
            <Fact key={line.label} label={line.label}>
              {line.text}
            </Fact>
          ))}
        </dl>
        <p className="mt-4 text-sm leading-relaxed text-ink-faint">
          The split of the purse follows {offering.purseSchedule.label}. The track's bookkeeper has the final word; when a
          statement differs from this estimate, the statement is what goes on the ledger.
        </p>
      </div>
      <div className="space-y-6">
        <PurseSlip
          schedule={offering.purseSchedule}
          terms={offering.raceTerms}
          purseCents={purseCents ?? 0}
          fieldSize={field}
          finishPosition={finishPosition}
          shareUnits={units}
          unitsTotal={offering.unitsTotal}
        />
        {finishPosition !== null && dollarSlices && (
          <div>
            <p className="eyebrow mb-3 text-ink-faint">Of each dollar earned for {ordinal(finishPosition)}</p>
            <PurseDollarBar slices={dollarSlices} />
          </div>
        )}
      </div>
    </div>
  );
}

function Costs({ offering, units }: { offering: OfferingDetailDto; units: number }) {
  const [mode, setMode] = useState<StablingMode>("training");
  const annual = attempt(() => annualCostEstimate(offering.costProfile));
  const basis = attempt(() =>
    runningCostBasis({
      costProfile: offering.costProfile,
      terms: offering.raceTerms,
      startsPerYear: offering.racingAssumptions.startsPerYear,
    }),
  );
  const { terms } = offering;
  return (
    <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-2">
      <div>
        <Segmented
          label="Where the horse is"
          value={mode}
          onChange={setMode}
          options={[
            { value: "training", label: "In training" },
            { value: "layup", label: "Resting at the farm" },
          ]}
        />
        <div className="mt-5">
          <MonthlyCostSlip profile={offering.costProfile} mode={mode} shareUnits={units} unitsTotal={offering.unitsTotal} />
        </div>
      </div>
      <div>
        <dl>
          {annual && (
            <Fact label="A year of upkeep">
              <span className="figure">{usd0(annual.totalCents)}</span>
              <span className="block text-sm text-ink-faint">
                {annual.trainingMonths} months in training, {annual.layupMonths} resting
              </span>
            </Fact>
          )}
          {basis && (
            <>
              <Fact label="Race-day costs">
                <span className="figure">{usd0(basis.raceDayMonthlyCents)}</span> a month
                <span className="block text-sm text-ink-faint">
                  Mount fee and charges for {offering.racingAssumptions.startsPerYear} starts a year, averaged
                </span>
              </Fact>
              <Fact label="An average month, all in">
                <span className="figure font-medium">{usd0(basis.totalMonthlyCents)}</span>
                <span className="block text-sm text-ink-faint">What the horse costs if it earns nothing</span>
              </Fact>
            </>
          )}
          <Fact label="Reserve at closing">
            <span className="figure">{usd0(priceOffering(engineTerms(offering)).reserveTargetCents)}</span>
            <span className="block text-sm text-ink-faint">
              {plural(terms.reserveMonths, "month")} at {usd0(terms.monthlyCostCents)}, paid in by every share
            </span>
          </Fact>
        </dl>
        <p className="mt-4 text-sm leading-relaxed text-ink-soft">
          {terms.structure === "prepaid"
            ? "Bills are paid from the reserve. Owners are not billed month to month. If the reserve runs low, the managing stable can ask every owner for their share of a top-up, or sell the horse."
            : "The reserve is a starting float. After that, each owner is billed their share of the actual bills, usually every month or quarter."}
        </p>
        <p className="mt-3 text-sm leading-relaxed text-ink-faint">
          These are the stable's estimates. A horse that needs surgery, or a long rest, costs more than any average.
        </p>
      </div>
    </div>
  );
}

function Deal({ offering }: { offering: OfferingDetailDto }) {
  const { terms, compliance } = offering;
  const offered = terms.unitsTotal - terms.unitsRetained;
  // A higher limit for licensed owners counts only where SodaPop knows which licences the horse needs.
  const needed = licencesNeededFor(terms.jurisdiction, offering.horse.breed);
  const licensedLimit =
    needed && terms.maxUnitsPerMember !== null && terms.licensedMaxUnitsPerMember !== null
      ? { units: terms.licensedMaxUnitsPerMember, needed }
      : null;
  return (
    <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-2">
      <div>
        <dl>
          <Fact label="Value of the whole horse">
            <span className="figure font-medium">{usd0(terms.valuationCents)}</span>
          </Fact>
          {terms.acquisitionCostCents !== null && (
            <Fact label="What the stable paid">
              <span className="figure">{usd0(terms.acquisitionCostCents)}</span>
              {terms.acquisitionNote && <span className="block text-sm text-ink-faint">{terms.acquisitionNote}</span>}
            </Fact>
          )}
          <Fact label="Shares">
            <span className="figure">{count(terms.unitsTotal)}</span>
            <span className="block text-sm text-ink-faint">
              {count(offered)} offered ({percentOfHorse((offered / terms.unitsTotal) * 100)}); the stable keeps {count(terms.unitsRetained)} (
              {percentOfHorse((terms.unitsRetained / terms.unitsTotal) * 100)})
            </span>
          </Fact>
          <Fact label="Needed to go ahead">
            {terms.minUnitsToClose > 0 ? `${count(terms.minUnitsToClose)} shares sold` : "No minimum"}
            {terms.closesOn && <span className="block text-sm text-ink-faint">Offering closes {formatDate(terms.closesOn)}</span>}
          </Fact>
          <Fact label="Limit for one member">
            {terms.maxUnitsPerMember !== null
              ? `${count(terms.maxUnitsPerMember)} shares (${percentOfHorse((terms.maxUnitsPerMember / terms.unitsTotal) * 100)})`
              : "No limit"}
            {licensedLimit && (
              <span className="block text-sm text-ink-faint">
                {count(licensedLimit.units)} ({percentOfHorse((licensedLimit.units / terms.unitsTotal) * 100)}) for an owner with{" "}
                {describeLicences(licensedLimit.needed)}, checked by SodaPop.{" "}
                <Link to={`/licences?for=${encodeURIComponent(offering.horse.slug)}`} className="font-semibold text-turf hover:underline">
                  How to get licensed
                </Link>
              </span>
            )}
          </Fact>
          <Fact label="If the horse is sold at a gain">
            {terms.saleCarryBps > 0 ? `The stable keeps ${pct(terms.saleCarryBps)} of the gain` : "Shared by all owners, by shares"}
          </Fact>
          <Fact label="Racing in">{terms.jurisdiction}</Fact>
        </dl>

        <h3 className="mt-7 text-lg font-semibold">How the stable arrived at the value</h3>
        <p className="prose-plain mt-2">{terms.valuationBasis}</p>

        <h3 className="mt-7 text-lg font-semibold">{DEAL_STRUCTURES[terms.structure].label}</h3>
        <p className="mt-2 leading-relaxed text-ink-soft">{DEAL_STRUCTURES[terms.structure].summary}</p>

        {terms.perks && (
          <>
            <h3 className="mt-7 text-lg font-semibold">What owners get besides the horse</h3>
            <p className="prose-plain mt-2">{terms.perks}</p>
          </>
        )}
      </div>

      <div className="space-y-6">
        <SharePriceSlip terms={engineTerms(offering)} />
        <div className="rounded-md border border-rule bg-paper-deep/40 p-4 text-sm leading-relaxed">
          <p className="font-semibold">How this offering is made</p>
          <p className="mt-1 text-ink-soft">
            {SECURITIES_PATHS[compliance.securitiesPath]}. {INVESTOR_ELIGIBILITY[compliance.investorEligibility]}.
          </p>
          {compliance.licensingThresholdBps !== null && (
            <p className="mt-2 text-ink-soft">
              In this jurisdiction an owner with {pct(compliance.licensingThresholdBps)} of a horse or more needs a racing licence.
              {terms.maxUnitsPerMember !== null &&
              (terms.maxUnitsPerMember / terms.unitsTotal) * 10_000 < compliance.licensingThresholdBps
                ? licensedLimit
                  ? " The limit for one member keeps members below that, unless SodaPop has checked their licences."
                  : " The limit for one member keeps every member below that."
                : " If you would cross it, the stable will tell you what is needed."}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function Books({ offering, shared }: { offering: OfferingDetailDto; shared: boolean }) {
  const { books, closingStatement, terms, viewer } = offering;
  if (!books) return null;
  // A month with no upkeep bills is no measure: fall back to the listing's estimate, as the office does.
  const spend = monthlySpend(offering);
  const burn = spend.cents;
  const latest = books.entries.slice(0, 12);
  return (
    <Section
      id="books"
      title="The books"
      intro={
        shared
          ? "The horse's operating account, kept since the day the offering closed. While its shares trade, anyone who could buy them sees the same books as its owners."
          : "The horse's operating account, kept since the day the offering closed. Only its owners and the managing stable can see this part of the page."
      }
    >
      <div className="grid gap-x-8 gap-y-6 sm:grid-cols-3">
        <Stat label="In the account" value={usd2(books.balanceCents)} tone={books.balanceCents < 0 ? "cherry" : "turf"} />
        <Stat
          label="Spending a month"
          value={usd0(burn)}
          hint={spend.measured ? "Average of recent months" : "The listing's estimate"}
        />
        <Stat label="That covers" value={runway(books.balanceCents, burn)} hint="At the current rate, with no purse money" />
      </div>

      <div className="mt-10 grid items-start gap-x-10 gap-y-8 lg:grid-cols-2">
        <div>
          <h3 className="mb-4 text-lg font-semibold">Since closing, by category</h3>
          <CategoryTotals totals={books.totalsByCategory} />
        </div>
        {closingStatement && (
          <ClosingSlip statement={closingStatement} unitPriceCents={offering.unitPriceCents} setupCostsCents={terms.setupCostsCents} />
        )}
      </div>

      <div className="mt-10">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
          <h3 className="text-lg font-semibold">Latest entries</h3>
          {viewer.canManage ? (
            <Link to={`/office/horses/${offering.id}`} className="text-sm font-semibold text-turf hover:underline">
              Open the full ledger in the office
            </Link>
          ) : viewer.unitsOwned > 0 ? (
            <Link to={`/portfolio/${offering.id}`} className="text-sm font-semibold text-turf hover:underline">
              See my full statement ({count(books.entries.length)} entries)
            </Link>
          ) : null}
        </div>
        <LedgerTable entries={latest} balanceCents={books.balanceCents} />
      </div>
    </Section>
  );
}

function ClosedPanel({ offering, offReason }: { offering: OfferingDetailDto; offReason: string | null }) {
  const { viewer, progress } = offering;
  return (
    <aside className="sheet overflow-hidden shadow-sheet">
      <div className="border-b border-rule bg-paper/60 px-5 py-4">
        <p className="eyebrow text-ink-faint">{offering.status === "wound_up" ? "Partnership ended" : "Offering closed"}</p>
        <p className="mt-1.5 font-display text-xl leading-snug font-semibold">
          {offering.status === "wound_up"
            ? `${offering.horse.name}'s owners have been paid out.`
            : `${offering.horse.name} races for ${plural(progress.ownersCount, "owner")}.`}
        </p>
      </div>
      <div className="px-5 py-5">
        {viewer.unitsOwned > 0 ? (
          <>
            <p className="leading-relaxed">
              You own <strong>{plural(viewer.unitsOwned, "share")}</strong>, {percentOfHorse((viewer.unitsOwned / offering.unitsTotal) * 100)} of the
              horse.
            </p>
            <LinkButton to={`/portfolio/${offering.id}`} className="mt-4 w-full">
              See my statement
            </LinkButton>
          </>
        ) : viewer.canManage ? (
          <>
            <p className="text-sm leading-relaxed text-ink-soft">Owners, the ledger, race results and payouts are in the stable office.</p>
            <LinkButton to={`/office/horses/${offering.id}`} variant="secondary" className="mt-4 w-full">
              Open the stable office
            </LinkButton>
          </>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-ink-soft">
              Shares were sold at {usd(offering.unitPriceCents)} each and are no longer available. The race record and public updates stay on
              this page.
            </p>
            <LinkButton to="/horses" variant="secondary" className="mt-4 w-full">
              See horses with shares available
            </LinkButton>
          </>
        )}
        {offReason && offering.status === "active" && <p className="mt-4 text-xs leading-relaxed text-ink-faint">{offReason}</p>}
      </div>
    </aside>
  );
}

/** Where the chart will be, while the offering is still open. */
function ValueComing({ offering, practice }: { offering: OfferingDetailDto; practice: boolean }) {
  return (
    <section id="value" className="scroll-mt-28 pt-10">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 rounded-lg border border-dashed border-rule px-5 py-5">
        <div className="max-w-xl">
          <p className="font-semibold">The chart of what a share is worth starts the day this offering closes</p>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            {practice
              ? "From then on it follows the value on the books, day by day, with the price of each practice trade."
              : "From then on, owners see what a share is worth on the books, day by day."}{" "}
            Until then, a share costs {usd(offering.unitPriceCents)}.
          </p>
        </div>
        <LinkButton to="/horses?show=active" variant="secondary" size="sm">
          See horses already racing
        </LinkButton>
      </div>
    </section>
  );
}

const NAV = [
  { id: "horse", label: "The horse" },
  { id: "deal", label: "The deal" },
  { id: "costs", label: "The bills" },
  { id: "race-day", label: "Race day" },
  { id: "year", label: "A year" },
  { id: "record", label: "Record" },
  { id: "news", label: "News" },
  { id: "insiders", label: "Insiders" },
  { id: "paperwork", label: "Paperwork" },
  { id: "risks", label: "Risks" },
];

export function Horse() {
  const { slug = "" } = useParams();
  // A listing by invitation is opened with the code in the stable's link.
  const invite = useSearchParams()[0].get("invite");
  const query = useQuery({
    queryKey: ["offering", slug, invite],
    queryFn: () => api.get<OfferingDetailDto>(`/offerings/${slug}${invite ? `?invite=${encodeURIComponent(invite)}` : ""}`),
  });
  const offering = query.data;
  useTitle(offering?.horse.name);
  const { platform } = useSession();
  const market = useMarket(slug, invite, offering?.status === "active");

  const [units, setUnits] = useState(1);
  const ownedUnits = offering?.viewer.unitsOwned ?? 0;
  useEffect(() => {
    if (offering) setUnits(offering.status === "live" ? defaultUnits(offering) : Math.max(ownedUnits, 1));
    // Reset only when a different horse is opened, not on every refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offering?.id]);

  // An active horse's market panel sits near the top of the page. Drawn after the rest, it would push the page down
  // when it came, so the page waits for it; if the market cannot be had, the page shows without it.
  if (query.isPending || (offering?.status === "active" && market.isPending)) return <PageLoading />;
  if (query.error instanceof ApiError && query.error.status === 404) return <NotFound what="That horse" />;
  if (!offering) {
    return (
      <Page narrow>
        <ErrorNotice error={query.error} />
      </Page>
    );
  }

  const { horse, stable, terms } = offering;
  const live = offering.status === "live";
  const byInvitation = offering.compliance.audience === "invited";
  // The news board carries public listings that are open, racing or wound up.
  const onBoard = !byInvitation && (live || offering.status === "active" || offering.status === "wound_up");
  const shareUnits = live ? units : ownedUnits > 0 ? ownedUnits : undefined;
  const benchmark = BENCHMARKS.find((entry) => entry.key === "average_earnings");
  const hasVotes = offering.raceVotes.length > 0;
  // The practice market, when this horse's shares trade on it.
  const trading = offering.status === "active" && market.data && market.data.state !== "off" ? market.data : null;
  const valueComing = live && !byInvitation;
  const nav = [
    ...(offering.value ? [{ id: "value", label: "Value" }] : []),
    ...(trading ? [{ id: "market", label: "Trading" }] : []),
    ...NAV.flatMap((item) => (item.id === "record" && hasVotes ? [item, { id: "next-race", label: "Next race" }] : [item])),
    ...(offering.books ? [{ id: "books", label: "The books" }] : []),
  ];

  const facts = (
    <dl className="mt-6 max-w-xl">
      {(horse.sire || horse.dam) && (
        <Fact label="Breeding">
          {horse.sire ?? "Unknown sire"} – {horse.dam ?? "unknown dam"}
          {horse.damSire ? `, by ${horse.damSire}` : ""}
        </Fact>
      )}
      <Fact label="Trainer">
        {horse.trainerName}
        <span className="block text-sm text-ink-faint">{horse.trainerBase}</span>
      </Fact>
      <Fact label="Career record">
        <span className="figure">{recordLine(horse.record)}</span>
        <span className="block text-sm text-ink-faint">starts: wins–seconds–thirds</span>
      </Fact>
      <Fact label="Career earnings">
        <span className="figure">{usd0(horse.record.earningsCents)}</span>
      </Fact>
    </dl>
  );

  return (
    <Page className="pt-6 sm:pt-8">
      <Link to="/horses" className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-soft hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> All horses
      </Link>

      {/* --- header ------------------------------------------------------------ */}
      {/* The money comes first: a trading horse's market, or the shares on sale beside the page. The portrait and the
          breeding come under "About". */}
      <header className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="size-16 shrink-0 overflow-hidden rounded-lg border border-term-line sm:size-20">
          <HorseArt horse={horse} stable={stable} eager />
        </div>
        <div className="min-w-0 flex-1 basis-44">
          <div className="flex flex-wrap items-center gap-2">
            <OfferingStatusBadge status={offering.status} />
            <Badge>{HORSE_STATUSES[horse.status]}</Badge>
            {byInvitation && (
              <Badge tone="ink">
                <Lock className="size-3" aria-hidden /> By invitation
              </Badge>
            )}
          </div>
          <h1 className="mt-2 text-3xl leading-tight font-semibold sm:text-4xl">{horse.name}</h1>
          <p className="mt-1 text-[0.9375rem] text-ink-soft">
            <span className="inline-block first-letter:uppercase">{describeHorse(horse)}</span> · trained by {horse.trainerName}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-ink-faint">
          <span>Listed by</span>
          <StableLine stable={stable} className="text-ink" />
        </div>
      </header>
      {trading && (
        <MarketHero
          className="mt-5"
          slug={horse.slug}
          horseName={horse.name}
          stableName={stable.name}
          market={glanceOf(trading)}
          invite={invite}
        />
      )}

      {offering.windUp && (
        <Notice tone="info" className="mt-8" title={`${WIND_UP_REASONS[offering.windUp.reason]}, ${formatDate(offering.windUp.effectiveOn)}`}>
          {offering.windUp.note && <p className="prose-plain">{offering.windUp.note}</p>}
        </Notice>
      )}
      {offering.review?.notes && offering.status === "changes_requested" && (
        <Notice tone="warning" className="mt-8" title="SodaPop asked for changes before this listing can open">
          <p className="prose-plain">{offering.review.notes}</p>
        </Notice>
      )}
      {!live && offering.status !== "active" && offering.status !== "wound_up" && (
        <Notice tone="info" className="mt-8">
          This listing is not public yet. Only you and SodaPop can see it.
        </Notice>
      )}
      {byInvitation &&
        (offering.viewer.canManage ? (
          <Notice tone="info" className="mt-8" title="This horse is offered by invitation">
            It is not on the public list. Only people who open your invitation link can see this page or reserve shares. The link is
            in the <Link to={`/office/horses/${offering.id}`}>stable office</Link>.
          </Notice>
        ) : (
          <Notice tone="info" className="mt-8" title={`${stable.name} invited you to this horse`}>
            It is not on SodaPop's public list. You are seeing it because the stable sent you its link, so please do not pass the link
            on.{" "}
            {offering.viewer.signedIn
              ? live && offering.viewer.unitsOwned + offering.viewer.unitsReserved === 0
                ? "Until you reserve, you will find the horse again under My shares."
                : null
              : "Sign in or create an account from this page and the horse will be kept under My shares, so you will not need the link again."}
          </Notice>
        ))}

      <VotePrompt offering={offering} />

      {/* --- in-page navigation -------------------------------------------------- */}
      <nav aria-label="On this page" className="sticky top-16 z-20 -mx-5 mt-8 border-y border-rule bg-paper/95 px-5 backdrop-blur-sm">
        <ul className="flex gap-1 overflow-x-auto py-2 text-sm font-semibold">
          {nav.map((item) => (
            <li key={item.id}>
              <a href={`#${item.id}`} className="block rounded px-2.5 py-1.5 whitespace-nowrap text-ink-soft hover:bg-paper-deep hover:text-ink">
                {item.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <div className="mt-2 grid items-start gap-x-12 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="order-2 min-w-0 space-y-12 lg:order-1">
          {offering.value ? (
            <Section
              id="value"
              title="Value of a share"
              first
              intro={
                trading
                  ? `What one share of ${horse.name} is worth on the books, day by day since the offering closed, beside what members paid each other for one.`
                  : `What one share of ${horse.name} is worth on the books, day by day since the offering closed. Only its owners and the managing stable can see this.`
              }
            >
              <ValueChart value={offering.value} trades={trading?.days ?? []} horseName={horse.name} />
            </Section>
          ) : valueComing ? (
            <ValueComing offering={offering} practice={platform.practiceMarket} />
          ) : null}

          {trading && (
            <Section
              id="market"
              title="Trading"
              intro={`Members buy and sell shares of ${horse.name} from each other here, at prices they set. It is a practice market on sample data: the accounts are samples and no money changes hands.`}
            >
              <MarketBoard offering={offering} market={trading} />
            </Section>
          )}

          <section id="horse" className={cx("scroll-mt-28 pt-10", (offering.value || valueComing) && "border-t border-rule")}>
            <h2 className="text-3xl leading-tight font-semibold">About {horse.name}</h2>
            <div className="mt-5 grid items-start gap-x-8 gap-y-2 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
              <div className="sheet aspect-[4/5] max-w-[15rem] overflow-hidden">
                <HorseArt horse={horse} stable={stable} />
              </div>
              <div className="[&>dl]:mt-0">{facts}</div>
            </div>
            <p className="prose-plain mt-4 max-w-2xl text-lg">{horse.story}</p>
            <p className="mt-4 text-sm text-ink-faint">
              {BREEDS[horse.breed]}
              {horse.registrationNumber ? ` · Registration ${horse.registrationNumber}` : ""} · Foaled {horse.foaledYear}
            </p>
          </section>

          <Section
            id="deal"
            title="The deal"
            intro={
              <>
                {stable.name} values the whole horse at {usd0(terms.valuationCents)} and is offering{" "}
                {percentOfHorse(((terms.unitsTotal - terms.unitsRetained) / terms.unitsTotal) * 100)} of it. A share costs{" "}
                {usd(offering.unitPriceCents)}.
              </>
            }
          >
            <Deal offering={offering} />
          </Section>

          <Section
            id="costs"
            title="The bills"
            intro={`What ${horse.name} costs to keep, every month, whether or not there is a race.`}
          >
            <Costs offering={offering} units={shareUnits ?? 0} />
          </Section>

          <Section
            id="race-day"
            title="Race day"
            intro="Put in a purse and a finishing position to see what would reach the owners, and who is paid first."
          >
            <RaceDay offering={offering} units={shareUnits ?? 0} />
          </Section>

          <Section
            id="year"
            title="A year, roughly"
            intro="The stable's own assumptions about how often the horse runs, for how much, and how it finishes, turned into dollars."
          >
            <div className="grid items-start gap-x-10 gap-y-6 lg:grid-cols-2">
              <YearOutlookSlip
                assumptions={offering.racingAssumptions}
                schedule={offering.purseSchedule}
                terms={offering.raceTerms}
                costProfile={offering.costProfile}
                shareUnits={shareUnits}
                unitsTotal={offering.unitsTotal}
              />
              <div className="space-y-4 leading-relaxed text-ink-soft">
                <p>
                  This is arithmetic, not a prediction. It assumes the horse stays sound, runs {offering.racingAssumptions.startsPerYear} times and
                  finishes the way the stable hopes.
                </p>
                {benchmark && (
                  <p>
                    For comparison: {benchmark.figure} is the {benchmark.label}, before any deduction, and about half of all
                    runners do not win a race in a year.
                  </p>
                )}
                <p>
                  <Link to="/economics" className="font-semibold text-turf hover:underline">
                    How the money works in racing
                  </Link>
                </p>
              </div>
            </div>
          </Section>

          <Section id="record" title="Race record">
            <div className="mb-6 grid max-w-xl grid-cols-2 gap-x-8 gap-y-4 sm:grid-cols-3">
              <Stat label="Before this listing" value={recordLine(horse.priorRecord)} hint={usd0(horse.priorRecord.earningsCents)} />
              <Stat
                label="For these owners"
                value={recordLine({
                  starts: horse.record.starts - horse.priorRecord.starts,
                  wins: horse.record.wins - horse.priorRecord.wins,
                  seconds: horse.record.seconds - horse.priorRecord.seconds,
                  thirds: horse.record.thirds - horse.priorRecord.thirds,
                })}
                hint={usd0(horse.record.earningsCents - horse.priorRecord.earningsCents)}
              />
            </div>
            {offering.races.length > 0 ? (
              <>
                <RaceTable races={offering.races} />
                {!offering.books && (
                  <p className="mt-3 inline-flex items-center gap-1.5 text-sm text-ink-faint">
                    <Lock className="size-3.5" aria-hidden /> Owners also see each deduction, line by line.
                  </p>
                )}
              </>
            ) : (
              <p className="text-ink-soft">
                {offering.status === "live"
                  ? "Results will be recorded here, with the purse and every deduction, once the offering has closed."
                  : "No races have been recorded yet."}
              </p>
            )}
          </Section>

          {hasVotes && (
            <Section
              id="next-race"
              title="Next race"
              intro={`Owners vote on which race ${horse.name} runs in next, choosing between races ${stable.name} puts forward.`}
            >
              <NextRace offering={offering} />
            </Section>
          )}

          <Section
            id="news"
            title="News"
            intro={
              <>
                What {stable.name} has posted about {horse.name}
                {hasVotes ? ", and the results of owners' votes, which SodaPop posts" : ""}. News about the horse goes to everyone at
                the same moment
                {onBoard && (
                  <>
                    , here and on the{" "}
                    <Link to={`/news?horse=${encodeURIComponent(horse.slug)}`} className="font-semibold text-turf hover:underline">
                      news board
                    </Link>
                  </>
                )}
                .
              </>
            }
          >
            {offering.updates.length === 0 ? (
              <p className="text-ink-soft">No news yet.</p>
            ) : (
              <ol className="space-y-7">
                {offering.updates.map((update) => (
                  <li key={update.id} className="border-l-2 border-rule pl-5">
                    <div className="flex flex-wrap items-center gap-2 text-sm text-ink-faint">
                      <Badge tone={update.kind === "race_result" ? "gold" : "neutral"}>{UPDATE_KINDS[update.kind]}</Badge>
                      <time dateTime={update.createdAt}>{formatDateTime(update.createdAt)}</time>
                      <span>· {update.authorName}</span>
                      {update.visibility === "owners" && (
                        <span className="inline-flex items-center gap-1">
                          <Lock className="size-3.5" aria-hidden /> owners only
                        </span>
                      )}
                    </div>
                    <h3 className="mt-2 text-xl font-semibold">{update.title}</h3>
                    <p className="prose-plain mt-1.5 max-w-2xl">{update.body}</p>
                  </li>
                ))}
              </ol>
            )}
          </Section>

          <Section
            id="insiders"
            title="Insiders"
            intro={
              <>
                People who work with {horse.name} can hear news before it is posted. This is how much of the horse they hold, so you
                can take that into account. Members say whether they work with the horse when they reserve; nobody is named.
              </>
            }
          >
            <Insiders offering={offering} />
          </Section>

          <Section id="paperwork" title="Paperwork">
            {offering.documents.length === 0 ? (
              <p className="text-ink-soft">No documents have been published for this horse.</p>
            ) : (
              <ul className="divide-y divide-rule-soft border-y border-rule-soft">
                {offering.documents.map((document) => (
                  <li key={document.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <p className="font-semibold">{document.title}</p>
                      <p className="text-sm text-ink-faint">
                        {DOCUMENT_KINDS[document.kind]}
                        {document.visibility === "owners" ? " · owners only" : ""}
                      </p>
                    </div>
                    <a
                      href={document.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-sm font-semibold text-turf hover:underline"
                    >
                      <Download className="size-4" aria-hidden /> Open
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {!offering.books && offering.status !== "live" ? null : !offering.books ? (
              <p className="mt-3 inline-flex items-center gap-1.5 text-sm text-ink-faint">
                <Lock className="size-3.5" aria-hidden /> Some documents are shared with owners only.
              </p>
            ) : null}
          </Section>

          <Section id="risks" title="The risks, plainly">
            <ul className="space-y-3">
              {RISK_ACKNOWLEDGEMENTS.map((statement) => (
                <li key={statement.key} className="flex gap-3 leading-relaxed">
                  <span className="mt-2.5 size-1.5 shrink-0 rounded-full bg-cherry" aria-hidden />
                  <span>{statement.plain}</span>
                </li>
              ))}
            </ul>
            {terms.riskNotes && (
              <div className="mt-6 rounded-md border border-cherry/25 bg-cherry-soft/50 p-4">
                <p className="font-semibold">About this horse in particular</p>
                <p className="prose-plain mt-1.5 text-ink">{terms.riskNotes}</p>
              </div>
            )}
            <p className="mt-5">
              <Link to="/risks" className="font-semibold text-turf hover:underline">
                Read the full risk page
              </Link>
            </p>
          </Section>

          {offering.books && <Books offering={offering} shared={Boolean(trading)} />}
        </div>

        <div className={cx("order-1 mt-10 lg:sticky lg:top-32 lg:order-2")}>
          {live ? (
            <ReservePanel offering={offering} units={units} onUnits={setUnits} />
          ) : trading ? (
            <>
              <TradePanel key={offering.id} offering={offering} market={trading} />
              {offering.viewer.canManage && (
                <p className="mt-4 text-sm">
                  <Link to={`/office/horses/${offering.id}`} className="font-semibold text-turf hover:underline">
                    Open the stable office
                  </Link>
                </p>
              )}
            </>
          ) : (
            <ClosedPanel offering={offering} offReason={market.data?.offReason ?? null} />
          )}
        </div>
      </div>

      {query.isSuccess && offering.updates.length === 0 && offering.races.length === 0 && offering.documents.length === 0 && !live && (
        <div className="mt-12">
          <EmptyState title="Nothing has been published for this horse yet" />
        </div>
      )}
    </Page>
  );
}
