/**
 * Who owns the stable once its shares are issued, and the terms they own it on.
 */

import { formatFraction } from "@sodapop/shared";
import { calendarDateOf, count, formatDate, plural } from "../../lib/format.ts";
import { Panel, StackedList, WideOnly } from "../manage/shared.tsx";
import { StableHorsesTable, StableRecordFacts, TermsSlip } from "../stableShares.tsx";
import { cx, Stat, TableScroll, TD, TD_NUM, TH, TH_NUM } from "../ui.tsx";
import { offeredUnder, ReservationHistory } from "./Live.tsx";
import { PrincipalMark, TermsText, type FundSectionProps } from "./parts.tsx";

export function StableOwners({ office }: FundSectionProps) {
  const { fund, owners } = office;
  const unitsTotal = fund.terms.unitsTotal;
  const principals = owners.filter((owner) => owner.isPrincipal);
  const members = owners.filter((owner) => !owner.isPrincipal);
  const principalUnits = principals.reduce((sum, owner) => sum + owner.units, 0);
  const memberUnits = members.reduce((sum, owner) => sum + owner.units, 0);
  const part = (units: number) => formatFraction(units / unitsTotal);

  return (
    <div className="space-y-10">
      <Panel
        title="Owners of the stable"
        intro={`Everyone who holds shares in ${fund.stable.name}, the stable's principals first. Payouts and calls for more money are split between them by shares.`}
      >
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-3">
          <Stat label="Shares in the stable" value={count(unitsTotal)} />
          <Stat label="Held by members" value={plural(memberUnits, "share")} hint={`${plural(members.length, "member")}, ${part(memberUnits)}`} />
          <Stat label="Kept by the principals" value={plural(principalUnits, "share")} hint={part(principalUnits)} />
        </div>
      </Panel>

      <StackedList>
        {owners.map((owner) => (
          <li key={owner.userId} className="py-3.5">
            <div className="flex items-baseline justify-between gap-4">
              <p className="min-w-0 font-semibold">
                {owner.name}
                <PrincipalMark principal={owner.isPrincipal} />
              </p>
              <p className="figure shrink-0 font-medium">{count(owner.units)}</p>
            </div>
            <p className="text-xs break-all text-ink-faint">{owner.email}</p>
            <p className="mt-1 text-sm text-ink-soft">
              {part(owner.units)} of the stable, since {formatDate(calendarDateOf(owner.since))}
            </p>
          </li>
        ))}
      </StackedList>
      <WideOnly>
        <TableScroll label="Owners">
          <table className="w-full min-w-[640px] border-collapse">
            <thead>
              <tr>
                <th className={TH}>Owner</th>
                <th className={TH_NUM}>Shares</th>
                <th className={TH_NUM}>Part of the stable</th>
                <th className={TH_NUM}>Owner since</th>
              </tr>
            </thead>
            <tbody>
              {owners.map((owner) => (
                <tr key={owner.userId}>
                  <td className={TD}>
                    <p className="font-semibold">
                      {owner.name}
                      <PrincipalMark principal={owner.isPrincipal} />
                    </p>
                    <p className="text-xs text-ink-faint">{owner.email}</p>
                  </td>
                  <td className={TD_NUM}>{count(owner.units)}</td>
                  <td className={TD_NUM}>{part(owner.units)}</td>
                  <td className={cx(TD_NUM, "text-ink-soft")}>{formatDate(calendarDateOf(owner.since))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      </WideOnly>

      {office.reservations.length > 0 && (
        <details className="group">
          <summary className="cursor-pointer text-sm font-semibold text-ink-soft hover:text-ink">
            How the shares were taken up ({plural(office.reservations.length, "reservation")})
          </summary>
          <div className="mt-4">
            <ReservationHistory office={office} />
          </div>
        </details>
      )}
    </div>
  );
}

/** The terms, the stable's own words on them, and what a share holds: for an offering that is open or closed. */
export function StableTerms({ data, office }: FundSectionProps) {
  const { fund } = office;
  const subtitle =
    fund.status === "active" && fund.closedAt
      ? `Shares issued ${formatDate(calendarDateOf(fund.closedAt))}`
      : fund.wentLiveAt
        ? `Open since ${formatDate(calendarDateOf(fund.wentLiveAt))}`
        : undefined;

  return (
    <div className="space-y-12">
      <Panel title="The terms">
        <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]">
          <TermsSlip terms={fund.terms} closing={fund.closing} subtitle={subtitle} />
          <div className="space-y-6">
            <p className="leading-relaxed text-ink-soft">{offeredUnder(fund)}</p>
            <TermsText priceBasis={fund.terms.priceBasis} useOfMoney={fund.terms.useOfMoney} riskNotes={fund.terms.riskNotes} />
          </div>
        </div>
      </Panel>

      <Panel
        title="What a share holds"
        intro="The stable's part of each horse it has racing or on sale on SodaPop, and its record across every horse it has run here, as its owners and members see them."
      >
        <StableHorsesTable horses={data.horses} fundUnitsTotal={fund.terms.unitsTotal} />
        <StableRecordFacts record={data.record} className="mt-8" />
      </Panel>
    </div>
  );
}
