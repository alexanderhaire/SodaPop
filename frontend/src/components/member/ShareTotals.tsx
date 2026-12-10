/**
 * The horse's books by category with one owner's share beside each figure,
 * grouped the way a year-end statement would be. Both columns carry a
 * subtotal for every group, so each column can be read down on its own.
 */

import { Fragment } from "react";
import { LEDGER_CATEGORIES, LEDGER_GROUP_LABELS, type LedgerGroup, type StatementLineDto } from "@sodapop/shared";
import { usd2 } from "../../lib/format.ts";
import { cx, TableScroll } from "../ui.tsx";

const GROUP_ORDER: LedgerGroup[] = ["racing_income", "race_costs", "upkeep", "administration", "capital"];

const NUM = "figure py-1.5 pl-3 text-right whitespace-nowrap sm:pl-4";
const HEAD = "pb-2 text-xs font-semibold tracking-wide text-ink-faint uppercase";

export function ShareTotals({ lines, shareLabel }: { lines: StatementLineDto[]; shareLabel: string }) {
  const groups = GROUP_ORDER.map((group) => ({
    group,
    lines: lines.filter((line) => LEDGER_CATEGORIES[line.category].group === group && line.totalCents !== 0),
  })).filter((entry) => entry.lines.length > 0);

  if (groups.length === 0) return <p className="text-ink-soft">Nothing has been posted yet.</p>;

  return (
    <TableScroll label="Totals by kind, with your share">
      {/* No minimum width: the two figures stay on screen on a phone and the category wraps instead. */}
      <table className="w-full max-w-2xl border-collapse text-sm">
        <thead>
          <tr>
            <th scope="col" className={cx(HEAD, "text-left")}>
              Category
            </th>
            <th scope="col" className={cx(HEAD, "pl-3 text-right whitespace-nowrap sm:w-36 sm:pl-4")}>
              The horse
            </th>
            <th scope="col" className={cx(HEAD, "pl-3 text-right whitespace-nowrap sm:w-32 sm:pl-4")}>
              {shareLabel}
            </th>
          </tr>
        </thead>
        <tbody>
          {groups.map(({ group, lines: groupLines }) => {
            const total = groupLines.reduce((sum, line) => sum + line.totalCents, 0);
            const share = groupLines.reduce((sum, line) => sum + line.shareCents, 0);
            return (
              <Fragment key={group}>
                <tr className="border-b border-ink/70">
                  <th scope="row" className="eyebrow pt-5 pb-1 text-left text-ink-faint">
                    {LEDGER_GROUP_LABELS[group]}
                  </th>
                  <td className={cx(NUM, "pt-5 pb-1 font-medium", total < 0 && "text-cherry-deep")}>{usd2(total)}</td>
                  <td className={cx(NUM, "pt-5 pb-1 font-medium", share < 0 && "text-cherry-deep")}>{usd2(share)}</td>
                </tr>
                {groupLines.map((line) => (
                  <tr key={line.category} className="border-b border-rule-soft">
                    <th scope="row" className="py-1.5 text-left font-normal">
                      {LEDGER_CATEGORIES[line.category].label}
                    </th>
                    <td className={cx(NUM, line.totalCents < 0 && "text-cherry-deep")}>{usd2(line.totalCents)}</td>
                    <td className={cx(NUM, "text-ink-soft", line.shareCents < 0 && "text-cherry-deep")}>{usd2(line.shareCents)}</td>
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}
