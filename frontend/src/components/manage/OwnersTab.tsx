/**
 * Who owns the horse: every holder of shares, the stable included.
 */

import { Download } from "lucide-react";
import { count, formatDate, pct, percentOfHorse, plural } from "../../lib/format.ts";
import { Badge, LinkButton, Notice, Stat, TableScroll, TD, TD_NUM, TH, TH_NUM } from "../ui.tsx";
import { ReservationHistory } from "./ReservationsTab.tsx";
import { Panel, StackedList, WideOnly, type TabProps } from "./shared.tsx";

export function OwnersTab({ data }: TabProps) {
  const { offering, holders, subscriptions } = data;
  const threshold = offering.compliance.licensingThresholdBps;
  const members = holders.filter((holder) => !holder.isStable);
  const memberUnits = members.reduce((sum, holder) => sum + holder.units, 0);
  const stableUnits = holders.filter((holder) => holder.isStable).reduce((sum, holder) => sum + holder.units, 0);
  const needLicence = members.filter((holder) => holder.needsRacingLicence);
  const ended = offering.status === "wound_up";
  const allUnits = holders.reduce((sum, holder) => sum + holder.units, 0);

  return (
    <div className="space-y-8">
      <Panel
        title="Owners"
        intro={
          ended
            ? `Everyone who held shares in ${offering.horse.name} when the partnership ended.`
            : `Everyone who holds shares in ${offering.horse.name}, the stable included. Purses, bills, payouts and calls for more money are all split by these shares.`
        }
        action={
          holders.length > 0 && (
            <LinkButton to={`/api/manage/offerings/${offering.id}/owners.csv`} variant="secondary">
              <Download className="size-4" aria-hidden /> Download the list (CSV)
            </LinkButton>
          )
        }
      >
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-3">
          <Stat label="Owners" value={count(holders.length)} hint={`${plural(members.length, "member")} and the stable`} />
          <Stat
            label="Held by members"
            value={plural(memberUnits, "share")}
            hint={`${percentOfHorse((memberUnits / offering.unitsTotal) * 100)} of the horse`}
          />
          <Stat
            label="Held by the stable"
            value={plural(stableUnits, "share")}
            hint={`${percentOfHorse((stableUnits / offering.unitsTotal) * 100)} of the horse`}
          />
        </div>
      </Panel>

      {threshold !== null ? (
        <Notice tone={needLicence.length > 0 && !ended ? "warning" : "info"} title="Racing licences">
          In {offering.terms.jurisdiction}, an owner with {pct(threshold)} of a horse or more needs an owner's licence from the racing
          commission before the horse runs.{" "}
          {needLicence.length > 0
            ? `${plural(needLicence.length, "member is", "members are")} at or above that and marked below. Check that each licence is in place.`
            : "No member is at or above that."}
        </Notice>
      ) : (
        <Notice tone="info" title="Racing licences">
          SodaPop has no licensing threshold on record for this listing. Check with your racing commission how large a share needs an owner's
          licence.
        </Notice>
      )}

      <StackedList>
        {holders.map((holder) => (
          <li key={holder.userId} className="py-3.5">
            <div className="flex items-baseline justify-between gap-4">
              <p className="min-w-0 font-semibold">{holder.fullName}</p>
              <p className="figure shrink-0">
                {count(holder.units)} <span className="text-ink-faint">({percentOfHorse(holder.percent)})</span>
              </p>
            </div>
            <a href={`mailto:${holder.email}`} className="text-xs break-all text-ink-faint underline-offset-2 hover:underline">
              {holder.email}
            </a>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <p className="text-sm text-ink-soft">Owner since {formatDate(holder.acquiredAt)}</p>
              {holder.isStable && <Badge tone="ink">The stable</Badge>}
              {holder.needsRacingLicence && !holder.isStable && <Badge tone="gold">Needs a racing licence</Badge>}
            </div>
          </li>
        ))}
        <li className="flex items-baseline justify-between gap-4 py-3.5 font-semibold">
          <span>All shares</span>
          <span className="figure">
            {count(allUnits)} <span className="font-normal text-ink-faint">of {count(offering.unitsTotal)}</span>
          </span>
        </li>
      </StackedList>
      <WideOnly>
        <TableScroll>
          <table className="w-full min-w-[620px] border-collapse">
            <thead>
              <tr>
                <th className={TH}>Owner</th>
                <th className={TH_NUM}>Shares</th>
                <th className={TH_NUM}>Part of the horse</th>
                <th className={TH}>Owner since</th>
                <th className={TH}>Notes</th>
              </tr>
            </thead>
            <tbody>
              {holders.map((holder) => (
                <tr key={holder.userId}>
                  <td className={TD}>
                    <p className="font-semibold">{holder.fullName}</p>
                    <a href={`mailto:${holder.email}`} className="text-xs text-ink-faint underline-offset-2 hover:underline">
                      {holder.email}
                    </a>
                  </td>
                  <td className={TD_NUM}>{count(holder.units)}</td>
                  <td className={TD_NUM}>{percentOfHorse(holder.percent)}</td>
                  <td className={`${TD} whitespace-nowrap`}>{formatDate(holder.acquiredAt)}</td>
                  <td className={TD}>
                    <div className="flex flex-wrap gap-1.5">
                      {holder.isStable && <Badge tone="ink">The stable</Badge>}
                      {holder.needsRacingLicence && !holder.isStable && <Badge tone="gold">Needs a racing licence</Badge>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className={`${TD} font-semibold`}>All shares</td>
                <td className={`${TD_NUM} font-semibold`}>{count(allUnits)}</td>
                <td className={TD_NUM}>of {count(offering.unitsTotal)}</td>
                <td className={TD} colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </TableScroll>
      </WideOnly>

      {subscriptions.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold text-ink-soft hover:text-ink">
            How members' shares were paid for ({count(subscriptions.length)})
          </summary>
          <div className="mt-4">
            <ReservationHistory offering={offering} subscriptions={subscriptions} />
          </div>
        </details>
      )}
    </div>
  );
}
