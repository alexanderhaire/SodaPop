/**
 * A market as a row in a list beside a chart, as a brokerage's app lists its
 * shares: the horse's colours and name, a line under the name, a small line of
 * its day, its price and its change. Shared by the markets page and a member's
 * portfolio.
 */

import type { ReactNode } from "react";
import { Link } from "react-router";
import type { MarketSummaryDto, StableDto } from "@sodapop/shared";
import { usd2 } from "../../lib/format.ts";
import type { PriceLine } from "../../lib/priceLine.ts";
import { SilksIcon } from "../Silks.tsx";
import { cx } from "../ui.tsx";
import { ChangePercent, dayChange } from "./common.tsx";
import { Sparkline } from "./LineChart.tsx";

/** A horse's racing colours, or the room they take while the stables load. */
export function Silks({ stable, className }: { stable: StableDto | undefined; className: string }) {
  return stable ? (
    <SilksIcon silks={stable.silks} className={cx("w-auto shrink-0", className)} />
  ) : (
    <span className={cx("block aspect-[120/132] shrink-0", className)} aria-hidden />
  );
}

export function MarketRow({
  market,
  stable,
  line,
  chosen = false,
  onChoose,
  subtitle,
}: {
  market: MarketSummaryDto;
  stable: StableDto | undefined;
  line: PriceLine | null;
  chosen?: boolean;
  /** Puts the market in the lead; without it, the row opens the market's trading screen. */
  onChoose?: () => void;
  /** The line under the name: the stable unless something else is given, such as the shares a member holds. */
  subtitle?: ReactNode;
}) {
  const change = dayChange(market.stats);
  const body = (
    <>
      <Silks stable={stable} className="h-[1.9375rem]" />
      <span className="min-w-0">
        <span className="block truncate text-[0.90625rem] font-semibold text-ink">{market.horseName}</span>
        <span className="block truncate text-[0.78125rem] text-ink-faint">
          {market.state === "paused" ? "Paused · " : ""}
          {subtitle ?? market.stableName}
        </span>
      </span>
      <Sparkline line={line} />
      <span className="text-right">
        <span className="figure block text-[0.90625rem] font-semibold text-ink">
          {market.stats.lastPriceCents === null ? (
            <>
              <span className="sr-only">No trades yet</span>
              <span aria-hidden>–</span>
            </>
          ) : (
            usd2(market.stats.lastPriceCents)
          )}
        </span>
        <ChangePercent stats={market.stats} className="block text-[0.78125rem]! font-semibold" />
      </span>
    </>
  );
  const rowClass = cx(
    "grid w-full grid-cols-[1.75rem_minmax(0,1fr)_4rem_4.875rem] items-center gap-3 border-l-2 py-2.5 pr-4 pl-3.5 text-left -outline-offset-2 hover:bg-term-panel",
    chosen ? cx("bg-term-panel", change && change.cents < 0 ? "border-term-sell-text" : "border-term-buy-text") : "border-transparent",
  );
  return (
    <li>
      {onChoose ? (
        <button type="button" aria-pressed={chosen} onClick={onChoose} className={cx(rowClass, "cursor-pointer")}>
          {body}
        </button>
      ) : (
        <Link to={`/horses/${market.slug}/trade`} className={rowClass}>
          {body}
        </Link>
      )}
    </li>
  );
}

/** A list's heading in a card, with a note at its right such as the span its figures cover. */
export function CardHeading({ id, title, note, className }: { id?: string; title: string; note?: ReactNode; className?: string }) {
  return (
    <div className={cx("flex items-baseline justify-between gap-3 px-4 pt-4.5 pb-2", className)}>
      <h2 id={id} className="text-base font-bold tracking-normal text-ink">
        {title}
      </h2>
      {note && <span className="text-xs text-ink-faint">{note}</span>}
    </div>
  );
}
