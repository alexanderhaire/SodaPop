/**
 * Pieces the stable's office for its own shares uses in more than one place:
 * what each section is given, the split of an amount between the stable's
 * owners, and the owners' lines on a payout or a call for more money.
 */

import type { ReactNode } from "react";
import {
  allocateProRata,
  formatFraction,
  type ManageStableFundDto,
  type ManageStableSharesDto,
  type StableOwnerDto,
  type StablePaymentLineDto,
} from "@sodapop/shared";
import { calendarDateOf, count, plural, usd2 } from "../../lib/format.ts";
import { attempt } from "../economics.tsx";
import { StackedList, WideOnly } from "../manage/shared.tsx";
import { cx, TableScroll, TD, TD_NUM, TH, TH_NUM, useHoldDialogOpen } from "../ui.tsx";

/** What each section of the office is given once the stable has an offering. */
export interface FundSectionProps {
  /** The stable, and what a share in it holds today. */
  data: ManageStableSharesDto;
  /** The offering, as the stable's office sees it. */
  office: ManageStableFundDto;
  /** Show a short confirmation once something has been saved. */
  notify: (message: string) => void;
}

/**
 * Keeps the dialog it is rendered in open while a save is under way, for
 * dialogs that are a confirmation rather than a form of their own.
 */
export function HoldOpen({ saving }: { saving: boolean }) {
  useHoldDialogOpen(saving);
  return null;
}

/** The first date the stable's account accepts: the day its shares were issued, on SodaPop's calendar. */
export function issuedOn(office: ManageStableFundDto): string | undefined {
  return office.fund.closedAt ? calendarDateOf(office.fund.closedAt) : undefined;
}

/** Sum of the lines in one state, such as everything still owed on a call. */
export function sumLines(lines: readonly StablePaymentLineDto[], status: string): number {
  return lines.filter((line) => line.status === status).reduce((sum, line) => sum + line.amountCents, 0);
}

/**
 * Each owner's part of an amount, by shares, keyed by owner. The owners are
 * put in the order the server splits in, so the odd cents land on the same
 * people in the preview as on the payout itself.
 */
export function splitByShares(owners: readonly StableOwnerDto[], totalCents: number | null): Map<string, number> | null {
  if (owners.length === 0 || totalCents === null || !Number.isSafeInteger(totalCents) || totalCents <= 0) return null;
  const ordered = [...owners].sort(
    (a, b) => b.units - a.units || a.since.localeCompare(b.since) || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0),
  );
  const amounts = attempt(() =>
    allocateProRata(
      totalCents,
      ordered.map((owner) => owner.units),
    ),
  );
  if (!amounts) return null;
  return new Map(ordered.map((owner, index) => [owner.userId, amounts[index] ?? 0]));
}

/** The note after the name of the person who holds the principals' shares. */
export function PrincipalMark({ principal }: { principal: boolean }) {
  return principal ? <span className="font-normal text-ink-faint"> (the stable's principals)</span> : null;
}

/** What each owner would pay or receive of an amount, before it is declared. */
export function OwnerSplitTable({
  owners,
  unitsTotal,
  totalCents,
  amountLabel,
}: {
  owners: readonly StableOwnerDto[];
  unitsTotal: number;
  totalCents: number | null;
  amountLabel: string;
}) {
  const amounts = splitByShares(owners, totalCents);
  return (
    <TableScroll label="How it divides among owners">
      <table className="w-full min-w-[320px] border-collapse">
        <thead>
          <tr>
            <th className={TH}>Owner</th>
            <th className={TH_NUM}>Shares</th>
            <th className={TH_NUM}>{amountLabel}</th>
          </tr>
        </thead>
        <tbody>
          {owners.map((owner) => (
            <tr key={owner.userId}>
              <td className={TD}>
                {owner.name}
                <PrincipalMark principal={owner.isPrincipal} />
              </td>
              <td className={TD_NUM}>
                {count(owner.units)} <span className="text-ink-faint">({formatFraction(owner.units / unitsTotal)})</span>
              </td>
              <td className={cx(TD_NUM, "font-medium")}>{amounts ? usd2(amounts.get(owner.userId) ?? 0) : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

/**
 * The owners' lines of a payout or of a call for more money: who, how many
 * shares, how much, where it stands and what can be done. A table on wide
 * screens and a list on a phone, so the buttons stay in reach.
 */
export function StableLines({
  lines,
  stateHeading,
  state,
  actions,
}: {
  lines: readonly StablePaymentLineDto[];
  stateHeading: string;
  state: (line: StablePaymentLineDto) => ReactNode;
  /** The buttons for a line, or nothing once it is settled. */
  actions: (line: StablePaymentLineDto) => ReactNode;
}) {
  return (
    <>
      <StackedList>
        {lines.map((line) => {
          const buttons = actions(line);
          return (
            <li key={line.id} className="py-3.5">
              <div className="flex items-baseline justify-between gap-4">
                <p className="min-w-0 font-medium">
                  {line.name}
                  <PrincipalMark principal={line.isPrincipal} />
                </p>
                <p className="figure shrink-0 font-medium">{usd2(line.amountCents)}</p>
              </div>
              <p className="text-sm text-ink-faint">{plural(line.units, "share")}</p>
              <div className="mt-2">{state(line)}</div>
              {buttons && <div className="mt-3 flex flex-wrap gap-2">{buttons}</div>}
            </li>
          );
        })}
      </StackedList>
      <WideOnly>
        <TableScroll label="Each owner's part">
          <table className="w-full min-w-[600px] border-collapse">
            <thead>
              <tr>
                <th className={TH}>Owner</th>
                <th className={TH_NUM}>Shares</th>
                <th className={TH_NUM}>Amount</th>
                <th className={TH}>{stateHeading}</th>
                <th className={TH}>
                  <span className="sr-only">What you can do</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.id}>
                  <td className={TD}>
                    {line.name}
                    <PrincipalMark principal={line.isPrincipal} />
                  </td>
                  <td className={TD_NUM}>{count(line.units)}</td>
                  <td className={cx(TD_NUM, "font-medium")}>{usd2(line.amountCents)}</td>
                  <td className={TD}>{state(line)}</td>
                  <td className={cx(TD, "text-right whitespace-nowrap")}>
                    <div className="flex justify-end gap-2">{actions(line)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </WideOnly>
    </>
  );
}

/** The stable's own words on the terms: how it set the price, what the money is for, and the risks it points out. */
export function TermsText({ priceBasis, useOfMoney, riskNotes }: { priceBasis: string; useOfMoney: string; riskNotes: string | null }) {
  const parts: { title: string; text: string }[] = [
    { title: "How the price was set", text: priceBasis },
    { title: "What the money is for", text: useOfMoney },
  ];
  if (riskNotes) parts.push({ title: "Risks the stable points out", text: riskNotes });
  return (
    <div className="space-y-6">
      {parts.map((part) => (
        <div key={part.title}>
          <h3 className="text-sm font-semibold tracking-wide text-ink-faint uppercase">{part.title}</h3>
          <p className="mt-1.5 leading-relaxed whitespace-pre-line text-ink-soft">{part.text}</p>
        </div>
      ))}
    </div>
  );
}
