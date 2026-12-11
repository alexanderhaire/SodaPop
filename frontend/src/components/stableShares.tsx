/**
 * Shares in a stable, the way every page shows them: the terms and the fee in
 * percent and dollars, the horses a share is a share of, the stable's record,
 * and its account. Used by the members' page, the owner's statement, the
 * stable office and SodaPop's review desk.
 */

import type { ReactNode } from "react";
import { Link } from "react-router";
import {
  formatShareCount,
  STABLE_ACCOUNT_CATEGORIES,
  STABLE_FUND_STATUSES,
  type StableAccountEntryDto,
  type StableFundClosing,
  type StableFundHorseDto,
  type StableFundStatus,
  type StableFundTermsDto,
  type StableRecordDto,
} from "@sodapop/shared";
import { count, formatDate, pct, percentOfHorse, plural, recordLine, usd, usd0, usd2 } from "../lib/format.ts";
import { OfferingStatusBadge } from "./horse.tsx";
import { Receipt, ReceiptLine, ReceiptRule } from "./Receipt.tsx";
import { Badge, cx, TableScroll, TD, TD_NUM, TH, TH_NUM, type Tone } from "./ui.tsx";

const FUND_TONES: Record<StableFundStatus, Tone> = {
  draft: "neutral",
  in_review: "gold",
  changes_requested: "cherry",
  live: "turf",
  active: "ink",
  withdrawn: "neutral",
};

export function StableFundStatusBadge({ status, className }: { status: StableFundStatus; className?: string }) {
  return (
    <Badge tone={FUND_TONES[status]} className={className}>
      {status === "live" && <span className="size-1.5 rounded-full bg-turf" aria-hidden />}
      {STABLE_FUND_STATUSES[status]}
    </Badge>
  );
}

/** The fee on one share for a year, rounded to the cent. */
export function feePerShareCents(unitPriceCents: number, feeBps: number): number {
  return Math.round((unitPriceCents * feeBps) / 10_000);
}

/**
 * The terms on a slip: what a share costs, how many there are, who keeps the
 * rest, the limits, and the stable's fee in percent and in dollars. Once the
 * offering has closed, the dollars are the real ones.
 */
export function TermsSlip({
  terms,
  closing,
  title = "The terms",
  subtitle,
  className,
}: {
  terms: StableFundTermsDto;
  closing?: StableFundClosing | null;
  title?: string;
  subtitle?: ReactNode;
  className?: string;
}) {
  const perShare = feePerShareCents(terms.unitPriceCents, terms.feeBps);
  return (
    <Receipt title={title} subtitle={subtitle} className={className}>
      <ReceiptLine label="Price of a share" value={usd2(terms.unitPriceCents)} strong />
      <ReceiptLine label="Shares in the stable" value={count(terms.unitsTotal)} />
      <ReceiptLine
        label="Kept by the stable's principals"
        detail="Any of the shares offered that do not sell are theirs too"
        value={count(closing ? closing.unitsKeptByPrincipals : terms.unitsRetained)}
      />
      {closing ? (
        <ReceiptLine label="Bought by members" value={count(closing.unitsSold)} />
      ) : (
        <ReceiptLine label="Offered to members" detail={`${usd(terms.raiseIfSoldCents)} if every one sells`} value={count(terms.unitsOffered)} />
      )}
      {!closing && (
        <>
          <ReceiptLine
            label="Fewest that must sell"
            detail="If fewer are paid for, the offering does not go ahead and payments are returned"
            value={count(terms.minUnitsToClose)}
          />
          <ReceiptLine label="Most one member may hold" value={terms.maxUnitsPerMember === null ? "No limit" : count(terms.maxUnitsPerMember)} />
          {terms.closesOn && <ReceiptLine label="Reservations close" value={formatDate(terms.closesOn)} />}
        </>
      )}
      <ReceiptRule />
      {terms.feeBps === 0 ? (
        <ReceiptLine label="The stable's fee" detail="It charges none" value="None" strong />
      ) : (
        <>
          <ReceiptLine
            label="The stable's fee"
            detail="A share of the money members paid in, each year, whether or not the horses earn anything"
            value={`${pct(terms.feeBps)} a year`}
            strong
          />
          {closing ? (
            <>
              <ReceiptLine
                label="In dollars"
                detail={`${pct(closing.feeBps)} of the ${usd(closing.paidInCents)} members paid in`}
                value={`${usd2(closing.feeYearlyCents)} a year`}
              />
              {/* A plain twelfth, to give an idea. A month can be charged a cent more or less, and the first one by the day. */}
              <ReceiptLine label="Charged each month" value={usd2(closing.feeMonthlyCents)} />
            </>
          ) : (
            <>
              <ReceiptLine
                label="In dollars, if every share offered sells"
                detail={`${pct(terms.feeBps)} of ${usd(terms.raiseIfSoldCents)}`}
                value={`${usd2(terms.feeYearlyIfSoldCents)} a year`}
              />
              {/* A plain twelfth, to give an idea: see the note above. */}
              <ReceiptLine label="Charged each month" value={usd2(terms.feeMonthlyIfSoldCents)} />
            </>
          )}
          <ReceiptLine label="On each share" value={`${usd2(perShare)} a year`} />
        </>
      )}
    </Receipt>
  );
}

/** "725 of 1,000 shares", or "up to 80 of 100" while the horse's own shares are still on sale. */
function stablePart(horse: StableFundHorseDto): string {
  return `${horse.stableUnitsSettled ? "" : "up to "}${count(horse.stableUnits)} of ${count(horse.unitsTotal)}`;
}

/**
 * Each horse the stable keeps part of, how much, its career record, and what it
 * has won and spent on SodaPop. With `ownerUnits`, a last column shows what
 * that many shares in the stable come to in each horse.
 */
export function StableHorsesTable({
  horses,
  fundUnitsTotal,
  ownerUnits,
  ownerLabel = "Your part",
}: {
  horses: StableFundHorseDto[];
  fundUnitsTotal: number;
  ownerUnits?: number;
  ownerLabel?: string;
}) {
  if (horses.length === 0) {
    return <p className="leading-relaxed text-ink-soft">The stable has no horse racing or on sale on SodaPop right now.</p>;
  }
  return (
    <TableScroll label="The stable's horses">
      <table className="w-full min-w-[540px] border-collapse">
        <thead>
          <tr>
            <th className={TH}>Horse</th>
            <th className={TH_NUM}>The stable's shares</th>
            <th className={TH_NUM}>On SodaPop</th>
            {ownerUnits !== undefined && <th className={TH_NUM}>{ownerLabel}</th>}
          </tr>
        </thead>
        <tbody>
          {horses.map((horse) => {
            const ownerShares = ownerUnits !== undefined && fundUnitsTotal > 0 ? (ownerUnits * horse.stableUnits) / fundUnitsTotal : 0;
            return (
              <tr key={horse.offeringId}>
                <td className={TD}>
                  <Link to={`/horses/${horse.slug}`} className="font-semibold hover:underline">
                    {horse.name}
                  </Link>
                  <div className="mt-1">
                    <OfferingStatusBadge status={horse.offeringStatus} />
                  </div>
                  <span className="mt-1 block text-xs text-ink-faint">
                    Career: <span className="figure">{recordLine(horse.record)}</span>
                  </span>
                </td>
                <td className={TD_NUM}>
                  {stablePart(horse)}
                  <span className="block text-xs text-ink-faint">
                    {horse.stableUnitsSettled ? "" : "up to "}
                    {percentOfHorse((horse.stableUnits / horse.unitsTotal) * 100)} of the horse
                  </span>
                </td>
                <td className={TD_NUM}>
                  <span className="text-turf">{usd0(horse.record.pursesCents)}</span> won
                  <span className="block">
                    <span className={cx(horse.record.billsCents > 0 && "text-cherry-deep")}>{usd0(horse.record.billsCents)}</span> in bills
                  </span>
                </td>
                {ownerUnits !== undefined && (
                  <td className={TD_NUM}>
                    {horse.stableUnitsSettled ? "" : "up to "}
                    {formatShareCount(ownerShares)} {ownerShares === 1 ? "share" : "shares"}
                    <span className="block text-xs text-ink-faint">
                      {horse.stableUnitsSettled ? "" : "up to "}
                      {percentOfHorse((ownerShares / horse.unitsTotal) * 100)} of the horse
                    </span>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

/**
 * The stable's record across every horse whose offering closed on SodaPop,
 * ended ones included: starts and results there, and purses and bills.
 */
export function StableRecordFacts({ record, className }: { record: StableRecordDto; className?: string }) {
  const net = record.pursesCents - record.billsCents;
  const facts: { label: string; value: string; tone?: "turf" | "cherry" }[] = [
    { label: "Horses", value: count(record.horses) },
    { label: "Starts: 1st–2nd–3rd", value: recordLine(record) },
    { label: "Purses won", value: usd0(record.pursesCents), tone: "turf" },
    { label: "Bills paid", value: usd0(record.billsCents) },
    { label: "Purses less bills", value: usd0(net), tone: net < 0 ? "cherry" : "turf" },
  ];
  return (
    <dl className={cx("grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 xl:grid-cols-5", className)}>
      {facts.map((fact) => (
        <div key={fact.label}>
          <dt className="text-xs font-semibold tracking-wide text-ink-faint uppercase">{fact.label}</dt>
          <dd
            className={cx(
              "figure mt-1 text-xl font-medium whitespace-nowrap",
              fact.tone === "turf" && "text-turf",
              fact.tone === "cherry" && "text-cherry-deep",
            )}
          >
            {fact.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Every entry in the stable's account, newest first, with the balance after each one. */
export function StableAccountTable({
  entries,
  balanceCents,
  action,
}: {
  entries: StableAccountEntryDto[];
  balanceCents: number;
  action?: (entry: StableAccountEntryDto) => ReactNode;
}) {
  if (entries.length === 0) return <p className="text-ink-soft">Nothing has been posted yet.</p>;
  let running = balanceCents;
  const rows = entries.map((entry) => {
    const after = running;
    running -= entry.amountCents;
    return { entry, after };
  });
  return (
    <TableScroll label="The stable's account">
      <table className="w-full min-w-[620px] border-collapse">
        <thead>
          <tr>
            <th className={TH}>Date</th>
            <th className={TH}>Entry</th>
            <th className={TH_NUM}>Amount</th>
            <th className={TH_NUM}>Balance</th>
            {action && <th className={TH} />}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ entry, after }) => {
            const faded = entry.reversed || entry.reversesEntryId !== null;
            return (
              <tr key={entry.id} className={cx(faded && "text-ink-faint")}>
                <td className={cx(TD, "whitespace-nowrap")}>{formatDate(entry.entryDate)}</td>
                <td className={TD}>
                  <p className={cx(entry.reversed && "line-through decoration-ink-faint")}>{entry.memo}</p>
                  <p className="text-xs text-ink-faint">
                    {STABLE_ACCOUNT_CATEGORIES[entry.category].label}
                    {entry.horseName && entry.horseSlug && (
                      <>
                        {" · "}
                        <Link to={`/horses/${entry.horseSlug}`} className="hover:underline">
                          {entry.horseName}
                        </Link>
                      </>
                    )}
                    {entry.reversed ? " · reversed" : ""}
                  </p>
                </td>
                <td className={cx(TD_NUM, entry.amountCents < 0 ? "text-cherry-deep" : "text-turf", faded && "opacity-60")}>
                  {usd2(entry.amountCents)}
                </td>
                <td className={TD_NUM}>{usd2(after)}</td>
                {action && <td className={cx(TD, "text-right whitespace-nowrap")}>{action(entry)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

/** Totals of the account by category, money in first. */
export function StableAccountTotals({ entries }: { entries: StableAccountEntryDto[] }) {
  const totals = new Map<StableAccountEntryDto["category"], number>();
  for (const entry of entries) totals.set(entry.category, (totals.get(entry.category) ?? 0) + entry.amountCents);
  const lines = [...totals.entries()].filter(([, cents]) => cents !== 0);
  const incoming = lines.filter(([category]) => STABLE_ACCOUNT_CATEGORIES[category].direction === "in");
  const outgoing = lines.filter(([category]) => STABLE_ACCOUNT_CATEGORIES[category].direction === "out");
  return (
    <div className="space-y-2.5">
      {[...incoming, ...outgoing].map(([category, cents]) => (
        <ReceiptLine key={category} label={STABLE_ACCOUNT_CATEGORIES[category].label} detail={STABLE_ACCOUNT_CATEGORIES[category].hint} amountCents={cents} />
      ))}
    </div>
  );
}

/** "30 shares · 3% of the stable" */
export function stakeLine(units: number, unitsTotal: number): string {
  return `${plural(units, "share")} · ${percentOfHorse((units / unitsTotal) * 100)} of the stable`;
}
