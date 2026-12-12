/**
 * A strip of every market's last price and its change over 24 hours, under
 * the header of each ordinary page where shares trade. Each one opens that
 * market's trading screen. It shows from two markets up: a single market is
 * already the first thing on the front page.
 */

import { Link } from "react-router";
import { usd2 } from "../../lib/format.ts";
import { ChangePercent, marketTicker, useMarkets } from "./common.tsx";

export function TickerStrip() {
  const query = useMarkets();
  const markets = query.data ?? [];
  // While the prices load the strip keeps its height, so the page under it does not move down when they come.
  if (query.isPending) {
    return (
      <div className="border-b border-term-line bg-term-bg print:hidden" aria-hidden>
        <div className="h-9" />
      </div>
    );
  }
  if (markets.length < 2) return null;
  return (
    <nav aria-label="Market prices" className="border-b border-term-line bg-term-bg print:hidden">
      {/* `relative` keeps the words only a screen reader gets inside the strip: out of the flow, past the screen's edge, they would widen the page. */}
      <ul className="relative mx-auto flex max-w-[90rem] items-center gap-1 overflow-x-auto px-2 [scrollbar-width:none] sm:px-3 [&::-webkit-scrollbar]:hidden">
        {markets.map((market) => (
          <li key={market.offeringId} className="shrink-0">
            <Link
              to={`/horses/${market.slug}/trade`}
              className="flex h-9 items-center gap-2 rounded px-2 text-[0.8125rem] whitespace-nowrap hover:bg-term-raised"
            >
              <span className="font-semibold text-ink">{marketTicker(market.slug)}</span>
              {market.stats.lastPriceCents === null ? (
                <>
                  <span className="sr-only">No trades yet</span>
                  <span className="text-ink-faint" aria-hidden>
                    –
                  </span>
                </>
              ) : (
                <span className="figure text-ink-soft">{usd2(market.stats.lastPriceCents)}</span>
              )}
              <ChangePercent stats={market.stats} className="text-[0.8125rem]!" />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
