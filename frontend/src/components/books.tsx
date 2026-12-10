/**
 * A horse's books: its race record, its ledger and the statement from the day
 * its offering closed. Shared by the public page, the owner's statement and
 * the stable office.
 */

import { Fragment, useState, type ReactNode } from "react";
import { ChevronDown, FileText } from "lucide-react";
import {
  LEDGER_CATEGORIES,
  LEDGER_GROUP_LABELS,
  RACE_CLASSES,
  SURFACES,
  type CategoryTotalDto,
  type ClosingStatement,
  type LedgerEntryDto,
  type LedgerGroup,
  type RaceDto,
} from "@sodapop/shared";
import { formatDate, plural, usd2 } from "../lib/format.ts";
import { FinishBadge } from "./horse.tsx";
import { Receipt, ReceiptLine, ReceiptRule, ReceiptTotal } from "./Receipt.tsx";
import { cx, TableScroll, TD, TD_NUM, TH, TH_NUM } from "./ui.tsx";

// --- races -----------------------------------------------------------------------

export function RaceTable({ races, action }: { races: RaceDto[]; action?: (race: RaceDto) => ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  const detailed = races.some((race) => race.deductions !== null);
  const columns = 6 + (action ? 1 : 0);

  return (
    <TableScroll label="Races">
      <table className="w-full min-w-[640px] border-collapse">
        <thead>
          <tr>
            <th className={TH}>Date</th>
            <th className={TH}>Race</th>
            <th className={TH}>Finish</th>
            <th className={TH_NUM}>Earned</th>
            <th className={TH_NUM}>Taken out</th>
            <th className={TH_NUM}>To the account</th>
            {action && <th className={TH} />}
          </tr>
        </thead>
        <tbody>
          {races.map((race) => {
            const expanded = open === race.id;
            return (
              <Fragment key={race.id}>
                <tr>
                  <td className={cx(TD, "whitespace-nowrap")}>{formatDate(race.raceDate)}</td>
                  <td className={TD}>
                    <p className="font-semibold">{race.raceName ?? race.track}</p>
                    <p className="text-xs text-ink-faint">
                      {[
                        race.raceName ? race.track : null,
                        RACE_CLASSES[race.raceClass],
                        race.distance,
                        race.surface ? SURFACES[race.surface].toLowerCase() : null,
                        `purse ${usd2(race.purseCents).replace(/\.00$/, "")}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {race.notes && <p className="mt-1 text-xs leading-snug text-ink-soft">{race.notes}</p>}
                  </td>
                  <td className={TD}>
                    <FinishBadge position={race.finishPosition} fieldSize={race.fieldSize} />
                  </td>
                  <td className={TD_NUM}>{usd2(race.grossPurseCents)}</td>
                  <td className={cx(TD_NUM, race.deductionsCents > 0 && "text-cherry-deep")}>
                    {detailed && race.deductions && race.deductions.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setOpen(expanded ? null : race.id)}
                        aria-expanded={expanded}
                        className="inline-flex cursor-pointer items-center gap-1 underline decoration-dotted underline-offset-4"
                        title="Show each deduction"
                      >
                        {usd2(-race.deductionsCents)}
                        <ChevronDown className={cx("size-3.5 transition-transform", expanded && "rotate-180")} aria-hidden />
                      </button>
                    ) : (
                      usd2(-race.deductionsCents)
                    )}
                  </td>
                  <td className={cx(TD_NUM, "font-medium", race.netCents < 0 ? "text-cherry-deep" : "text-turf")}>{usd2(race.netCents)}</td>
                  {action && <td className={cx(TD, "text-right whitespace-nowrap")}>{action(race)}</td>}
                </tr>
                {expanded && race.deductions && (
                  <tr>
                    <td colSpan={columns} className="border-b border-rule-soft bg-paper/70 px-4 py-3">
                      <div className="ml-auto max-w-md space-y-1.5">
                        {race.deductions.map((line) => (
                          <ReceiptLine key={line.key} label={line.label} amountCents={line.amountCents} />
                        ))}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

// --- ledger ----------------------------------------------------------------------

export function LedgerTable({
  entries,
  balanceCents,
  action,
}: {
  entries: LedgerEntryDto[];
  /** Balance after the newest entry. When given, a running balance column is shown. */
  balanceCents?: number;
  action?: (entry: LedgerEntryDto) => ReactNode;
}) {
  // Entries arrive newest first, so the balance after each one is found by walking down from the top.
  let running = balanceCents ?? 0;
  const rows = entries.map((entry) => {
    const after = running;
    running -= entry.amountCents;
    return { entry, after };
  });

  return (
    <TableScroll label="The horse's account">
      <table className="w-full min-w-[620px] border-collapse">
        <thead>
          <tr>
            <th className={TH}>Date</th>
            <th className={TH}>Entry</th>
            <th className={TH_NUM}>Amount</th>
            {balanceCents !== undefined && <th className={TH_NUM}>Balance</th>}
            {action && <th className={TH} />}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ entry, after }) => {
            const undone = entry.reversedByEntryId !== null;
            const isReversal = entry.reversesEntryId !== null;
            return (
              <tr key={entry.id} className={cx((undone || isReversal) && "text-ink-faint")}>
                <td className={cx(TD, "whitespace-nowrap")}>{formatDate(entry.entryDate)}</td>
                <td className={TD}>
                  <p className={cx(undone && "line-through decoration-ink-faint")}>{entry.memo}</p>
                  <p className="text-xs text-ink-faint">
                    {LEDGER_CATEGORIES[entry.category].label}
                    {entry.payee ? ` · ${entry.payee}` : ""}
                    {undone ? " · reversed" : ""}
                  </p>
                  {entry.documentUrl && (
                    <a
                      href={entry.documentUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-turf hover:underline"
                    >
                      <FileText className="size-3.5" aria-hidden /> Receipt
                    </a>
                  )}
                </td>
                <td className={cx(TD_NUM, entry.amountCents < 0 ? "text-cherry-deep" : "text-turf", (undone || isReversal) && "opacity-60")}>
                  {usd2(entry.amountCents)}
                </td>
                {balanceCents !== undefined && <td className={TD_NUM}>{usd2(after)}</td>}
                {action && <td className={cx(TD, "text-right whitespace-nowrap")}>{action(entry)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

const GROUP_ORDER: LedgerGroup[] = ["racing_income", "race_costs", "upkeep", "administration", "capital"];

/** Totals by category, grouped the way a year-end statement would be. */
export function CategoryTotals({
  totals,
  shares,
  className,
}: {
  totals: CategoryTotalDto[];
  /** An owner's share of each total, keyed by category. Adds a second column. */
  shares?: Partial<Record<string, number>>;
  className?: string;
}) {
  const groups = GROUP_ORDER.map((group) => ({
    group,
    lines: totals.filter((total) => LEDGER_CATEGORIES[total.category].group === group && total.totalCents !== 0),
  })).filter((entry) => entry.lines.length > 0);

  if (groups.length === 0) return <p className="text-sm text-ink-faint">Nothing has been posted yet.</p>;

  return (
    <div className={cx("space-y-5", className)}>
      {groups.map(({ group, lines }) => {
        const subtotal = lines.reduce((sum, line) => sum + line.totalCents, 0);
        return (
          <div key={group}>
            <div className="mb-2 flex items-baseline justify-between gap-4 border-b border-ink/70 pb-1">
              <p className="eyebrow text-ink-faint">{LEDGER_GROUP_LABELS[group]}</p>
              <p className={cx("figure text-sm font-medium", subtotal < 0 && "text-cherry-deep")}>{usd2(subtotal)}</p>
            </div>
            <div className="space-y-1.5">
              {lines.map((line) => (
                <div key={line.category} className="flex items-baseline gap-2 text-sm">
                  <span>{LEDGER_CATEGORIES[line.category].label}</span>
                  <span className="leader" aria-hidden />
                  <span className={cx("figure", line.totalCents < 0 && "text-cherry-deep")}>{usd2(line.totalCents)}</span>
                  {shares && (
                    <span className={cx("figure w-28 text-right text-ink-soft", (shares[line.category] ?? 0) < 0 && "text-cherry-deep")}>
                      {usd2(shares[line.category] ?? 0)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// --- closing ---------------------------------------------------------------------

/** Where the money went on the day the offering closed. */
export function ClosingSlip({
  statement,
  unitPriceCents,
  setupCostsCents,
  torn,
  title,
  className,
}: {
  statement: ClosingStatement;
  unitPriceCents: number;
  setupCostsCents: number;
  torn?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <Receipt
      title={title ?? "Closing statement"}
      subtitle={`${plural(statement.unitsSold, "share")} sold at ${usd2(unitPriceCents).replace(/\.00$/, "")}; the stable holds ${statement.unitsHeldBySeller.toLocaleString("en-US")}`}
      torn={torn}
      className={className}
    >
      <ReceiptLine label="Paid in by new owners" amountCents={statement.grossRaisedCents} strong />
      {statement.placementFeeCents > 0 && <ReceiptLine label="SodaPop placement fee" amountCents={-statement.placementFeeCents} />}
      <ReceiptLine
        label="To the stable, for the part of the horse it sold"
        amountCents={-statement.horseEquitySoldCents}
      />
      {setupCostsCents > 0 && (
        <ReceiptLine label="Setup costs, new owners' part" amountCents={-statement.setupFromBuyersCents} />
      )}
      <ReceiptLine label="Into the operating reserve" amountCents={-statement.reserveFromBuyersCents} />
      <ReceiptRule />
      <ReceiptLine
        label="Reserve paid in by the stable"
        detail="For the shares it keeps, at the same rate per share"
        amountCents={statement.reserveFromSellerCents}
      />
      <ReceiptTotal
        label="Operating reserve at closing"
        amountCents={statement.reserveFundedCents}
        tone="turf"
        detail={
          `About ${Math.round(statement.runwayMonths * 10) / 10} months of running costs.` +
          (setupCostsCents > 0
            ? ` A further ${usd2(setupCostsCents).replace(/\.00$/, "")} for setup costs went into the account as well, and is spent on those bills.`
            : "")
        }
      />
    </Receipt>
  );
}
