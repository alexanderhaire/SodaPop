/**
 * The arithmetic of racing, shown as statements. Everything here is computed
 * in the browser by the same engine the server uses to settle real races.
 */

import type { ReactNode } from "react";
import {
  annualCostEstimate,
  breakEven,
  monthlyCostBreakdown,
  ordinal,
  priceOffering,
  projectYear,
  settleRace,
  settlementDollarBreakdown,
  type CostProfile,
  type OfferingTerms,
  type PurseDollarSlice,
  type PurseSchedule,
  type RaceTerms,
  type RacingAssumptions,
  type SourceRef,
  type StablingMode,
} from "@sodapop/shared";
import { pct, percentOfHorse, plural, usd, usd0, usd2 } from "../lib/format.ts";
import { Receipt, ReceiptLine, ReceiptRule, ReceiptTotal } from "./Receipt.tsx";
import { cx } from "./ui.tsx";

/** Run an engine function, returning null instead of throwing while a form is half filled in. */
export function attempt<T>(compute: () => T): T | null {
  try {
    return compute();
  } catch {
    return null;
  }
}

// --- one race ----------------------------------------------------------------------

export function PurseSlip({
  schedule,
  terms,
  purseCents,
  fieldSize,
  finishPosition,
  title,
  subtitle,
  shareUnits,
  unitsTotal,
  torn,
  className,
}: {
  schedule: PurseSchedule;
  terms: RaceTerms;
  purseCents: number;
  fieldSize: number;
  finishPosition: number | null;
  title?: string;
  subtitle?: ReactNode;
  /** Show what an owner of this many shares would see of the net. */
  shareUnits?: number;
  unitsTotal?: number;
  torn?: boolean;
  className?: string;
}) {
  const settlement = attempt(() => settleRace({ purseCents, schedule, finishPosition, fieldSize, terms }));
  if (!settlement) {
    return (
      <Receipt title={title} torn={torn} className={className}>
        <p className="text-sm text-ink-faint">Enter a purse, a field size and a finishing position to see the split.</p>
      </Receipt>
    );
  }
  const finishText = finishPosition === null ? "did not finish" : `${ordinal(finishPosition)} of ${fieldSize}`;
  const yourShare =
    shareUnits && unitsTotal ? Math.round((settlement.netToOperatingCents * shareUnits) / unitsTotal) : null;

  return (
    <Receipt title={title ?? "Horsemen's bookkeeper"} subtitle={subtitle ?? `Purse ${usd(purseCents)} · finished ${finishText}`} torn={torn} className={className}>
      <ReceiptLine
        label="Purse money earned"
        detail={
          purseCents > 0 && settlement.grossPurseCents > 0
            ? `${pct(Math.round((settlement.grossPurseCents * 10_000) / purseCents))} of the purse for ${finishPosition ? ordinal(finishPosition) : "this finish"}`
            : "Nothing for this finish"
        }
        amountCents={settlement.grossPurseCents}
        strong
      />
      <ReceiptRule />
      {settlement.deductions.map((line) => (
        <ReceiptLine key={line.key} label={line.label} detail={line.detail} amountCents={line.amountCents} />
      ))}
      <ReceiptTotal
        label="To the horse's account"
        amountCents={settlement.netToOperatingCents}
        tone={settlement.netToOperatingCents >= 0 ? "turf" : "cherry"}
        detail={
          settlement.takeRateBps !== null
            ? `${pct(10_000 - Math.min(settlement.takeRateBps, 10_000))} of the money earned reaches the owners' account.`
            : "A run that earns nothing still costs the mount fee and race-day charges."
        }
      />
      {yourShare !== null && shareUnits && unitsTotal && (
        <div className="mt-3 flex items-baseline justify-between gap-4 rounded bg-turf-soft px-3 py-2 text-sm">
          <span>
            Your {plural(shareUnits, "share")} ({percentOfHorse((shareUnits / unitsTotal) * 100)})
          </span>
          <span className={cx("figure font-medium", yourShare < 0 && "text-cherry-deep")}>{usd2(yourShare)}</span>
        </div>
      )}
    </Receipt>
  );
}

/**
 * Each slice's colour follows who is paid, whatever the finish. The values are in styles.css, one set for
 * the screen and one for paper, each checked with the chart palette validator.
 */
const SLICE_COLORS: Record<PurseDollarSlice["key"], string> = {
  owners: "var(--color-slice-owners)",
  jockey: "var(--color-slice-jockey)",
  trainer: "var(--color-slice-trainer)",
  barn_staff: "var(--color-slice-barn)",
  track_funds: "var(--color-slice-track)",
  manager: "var(--color-slice-manager)",
};
/** The figure written on each slice: white or ink, whichever reads best on that colour, set beside the colours. */
const ON_SLICE: Record<PurseDollarSlice["key"], string> = {
  owners: "var(--color-on-slice-owners)",
  jockey: "var(--color-on-slice-jockey)",
  trainer: "var(--color-on-slice-trainer)",
  barn_staff: "var(--color-on-slice-barn)",
  track_funds: "var(--color-on-slice-track)",
  manager: "var(--color-on-slice-manager)",
};

/**
 * The bar's slices for one race, from its settlement: the figures on its receipt, flat charges included. Null when
 * the race earned nothing or cost more than it earned, or while a form is half filled in.
 */
export function raceDollarSlices(input: Parameters<typeof settleRace>[0]): PurseDollarSlice[] | null {
  return attempt(() => settlementDollarBreakdown(settleRace(input)));
}

/** Where each dollar of purse money goes, as one bar. */
export function PurseDollarBar({ slices: all }: { slices: readonly PurseDollarSlice[] | null }) {
  const slices = all?.filter((slice) => slice.bps > 0) ?? [];
  if (slices.length === 0) return null;
  return (
    <figure>
      <div className="flex h-11 gap-0.5 overflow-hidden rounded-md" role="img" aria-label={slices.map((s) => `${s.label} ${pct(s.bps)}`).join(", ")}>
        {slices.map((slice) => (
          <div
            key={slice.key}
            className="flex min-w-0.5 basis-0 items-center justify-center overflow-hidden"
            style={{ flexGrow: slice.bps, backgroundColor: SLICE_COLORS[slice.key] }}
            title={`${slice.label}: ${pct(slice.bps)}`}
          >
            {slice.bps >= 700 && (
              <span className="figure px-1 text-sm font-semibold" style={{ color: ON_SLICE[slice.key] }}>
                {pct(slice.bps)}
              </span>
            )}
          </div>
        ))}
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        {slices.map((slice) => (
          <span key={slice.key} className="inline-flex items-center gap-2">
            <span className="size-3 rounded-sm" style={{ backgroundColor: SLICE_COLORS[slice.key] }} aria-hidden />
            {slice.label} <span className="figure text-ink-faint">{pct(slice.bps)}</span>
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

// --- one month ---------------------------------------------------------------------

export function MonthlyCostSlip({
  profile,
  mode,
  title,
  subtitle,
  torn,
  className,
  shareUnits,
  unitsTotal,
}: {
  profile: CostProfile;
  mode: StablingMode;
  title?: string;
  subtitle?: ReactNode;
  torn?: boolean;
  className?: string;
  shareUnits?: number;
  unitsTotal?: number;
}) {
  const breakdown = attempt(() => monthlyCostBreakdown(profile, mode));
  if (!breakdown) return null;
  const yourShare = shareUnits && unitsTotal ? Math.round((breakdown.totalCents * shareUnits) / unitsTotal) : null;
  return (
    <Receipt
      title={title ?? (mode === "training" ? "A month in training" : "A month at the farm")}
      subtitle={subtitle ?? (mode === "training" ? "At the track, in full work" : "Resting or recovering, out of training")}
      torn={torn}
      className={className}
    >
      {breakdown.lines.map((line) => (
        <ReceiptLine key={line.key} label={line.label} detail={line.detail} amountCents={-line.amountCents} />
      ))}
      <ReceiptTotal label="The month's bills" amountCents={-breakdown.totalCents} />
      {yourShare !== null && shareUnits && unitsTotal && (
        <div className="mt-3 flex items-baseline justify-between gap-4 rounded bg-paper-deep px-3 py-2 text-sm">
          <span>
            Share of {plural(shareUnits, "share")} ({percentOfHorse((shareUnits / unitsTotal) * 100)})
          </span>
          <span className="figure font-medium">{usd2(-yourShare)}</span>
        </div>
      )}
    </Receipt>
  );
}

// --- one share ---------------------------------------------------------------------

export function SharePriceSlip({ terms, torn, className }: { terms: OfferingTerms; torn?: boolean; className?: string }) {
  const pricing = attempt(() => priceOffering(terms));
  if (!pricing) {
    return (
      <Receipt title="What one share pays for" torn={torn} className={className}>
        <p className="text-sm text-ink-faint">Fill in the valuation, the number of shares and the costs to see the price.</p>
      </Receipt>
    );
  }
  const { perUnit } = pricing;
  return (
    <Receipt
      title="What one share pays for"
      subtitle={`One of ${terms.unitsTotal.toLocaleString("en-US")} shares: ${percentOfHorse(pricing.percentPerUnit)} of the horse`}
      torn={torn}
      className={className}
    >
      <ReceiptLine
        label="The horse"
        detail={`${usd(terms.valuationCents)} valuation ÷ ${terms.unitsTotal.toLocaleString("en-US")} shares`}
        amountCents={perUnit.horseCents}
      />
      <ReceiptLine
        label="Operating reserve"
        detail={
          terms.reserveMonths > 0
            ? `${plural(terms.reserveMonths, "month")} of running costs at ${usd0(terms.monthlyCostCents)} a month, paid up front`
            : "No reserve: running costs are billed as they fall due"
        }
        amountCents={perUnit.reserveCents}
      />
      {perUnit.setupCents > 0 && (
        <ReceiptLine label="Setup costs" detail="Legal work, filings, pre-sale vet exam" amountCents={perUnit.setupCents} />
      )}
      {perUnit.placementFeeCents > 0 && (
        <ReceiptLine label="SodaPop placement fee" detail={`${pct(terms.placementFeeBps)} of the share price`} amountCents={perUnit.placementFeeCents} />
      )}
      <ReceiptTotal label="Price of one share" amountCents={pricing.unitPriceCents} />
    </Receipt>
  );
}

// --- one year ----------------------------------------------------------------------

export function YearOutlookSlip({
  assumptions,
  schedule,
  terms,
  costProfile,
  torn,
  className,
  shareUnits,
  unitsTotal,
}: {
  assumptions: RacingAssumptions;
  schedule: PurseSchedule;
  terms: RaceTerms;
  costProfile: CostProfile;
  torn?: boolean;
  className?: string;
  shareUnits?: number;
  unitsTotal?: number;
}) {
  const input = { assumptions, schedule, terms, costProfile };
  const projection = attempt(() => projectYear(input));
  const even = attempt(() => breakEven(input));
  const annual = attempt(() => annualCostEstimate(costProfile));
  if (!projection || !annual) return null;
  const winRate = assumptions.finishRatesBps[0] ?? 0;
  const yourShare = shareUnits && unitsTotal ? Math.round((projection.expectedNetCents * shareUnits) / unitsTotal) : null;

  return (
    <Receipt
      title="A year on these assumptions"
      subtitle={`${assumptions.startsPerYear} starts, ${usd0(assumptions.averagePurseCents)} average purse, fields of ${assumptions.fieldSize}, winning ${pct(winRate)} of the time`}
      torn={torn}
      className={className}
      footer="An illustration of the arithmetic, not a forecast. One injury or one good afternoon changes everything."
    >
      <ReceiptLine label="Purse money earned" detail="Averaged over the finish rates assumed" amountCents={projection.expectedGrossPurseCents} />
      <ReceiptLine label="Jockey, trainer, track and race-day costs" amountCents={-projection.expectedRaceDeductionsCents} />
      <ReceiptLine
        label="Upkeep"
        detail={`${annual.trainingMonths} months in training, ${annual.layupMonths} at the farm`}
        amountCents={-projection.upkeepCents}
      />
      <ReceiptTotal
        label="Left for the owners"
        amountCents={projection.expectedNetCents}
        tone={projection.expectedNetCents >= 0 ? "turf" : "cherry"}
        detail={
          even === null
            ? undefined
            : even.grossPurseCents === 0
              ? "On these figures the horse covers its costs without earning anything."
              : `To cover its own bills the horse would need to earn about ${usd0(even.grossPurseCents)} in purses, ${usd0(even.grossPerStartCents)} a start.`
        }
      />
      {yourShare !== null && shareUnits && unitsTotal && (
        <div className="mt-3 flex items-baseline justify-between gap-4 rounded bg-paper-deep px-3 py-2 text-sm">
          <span>
            Share of {plural(shareUnits, "share")} ({percentOfHorse((shareUnits / unitsTotal) * 100)})
          </span>
          <span className={cx("figure font-medium", yourShare < 0 && "text-cherry-deep")}>{usd2(yourShare)}</span>
        </div>
      )}
    </Receipt>
  );
}

// --- sources -------------------------------------------------------------------------

export function SourceLink({ source, className }: { source: SourceRef; className?: string }) {
  return (
    <a
      href={source.url}
      target="_blank"
      rel="noreferrer noopener"
      className={cx("underline decoration-rule decoration-1 underline-offset-2 hover:decoration-ink", className)}
    >
      {source.label} ({source.asOf})
    </a>
  );
}

export function SourceList({ sources, className }: { sources: readonly SourceRef[]; className?: string }) {
  if (sources.length === 0) return null;
  return (
    <ul className={cx("space-y-2 text-sm text-ink-faint", className)}>
      {sources.map((source) => (
        <li key={source.url}>
          <SourceLink source={source} />
        </li>
      ))}
    </ul>
  );
}
