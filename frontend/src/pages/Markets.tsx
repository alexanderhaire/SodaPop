/**
 * Every horse whose shares trade on the practice market, with a search and a
 * watchlist kept in the browser. Each one opens its trading screen.
 */

import { useTitle } from "../components/Layout.tsx";
import { MarketList, TradeAppFrame } from "../components/trade/AppChrome.tsx";

export function Markets() {
  useTitle("Markets");
  return (
    <TradeAppFrame title="Markets" active="markets">
      <div className="mx-auto w-full max-w-3xl lg:px-6 lg:py-10">
        {/* On a phone the bar along the top shows the title, so the heading is for screen readers only. */}
        <h1 className="sr-only font-sans tracking-normal lg:not-sr-only lg:mb-5 lg:text-2xl lg:font-semibold">Markets</h1>
        <div className="lg:overflow-hidden lg:rounded-xl lg:border lg:border-term-line lg:bg-term-panel">
          <MarketList headClassName="sticky top-14 z-10 bg-term-bg lg:static lg:bg-term-panel" />
        </div>
        <p className="px-4 pt-4 text-[0.8125rem] text-ink-faint lg:px-0">Practice market on sample data.</p>
      </div>
    </TradeAppFrame>
  );
}
