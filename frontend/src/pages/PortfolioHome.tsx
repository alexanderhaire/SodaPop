/**
 * A member's front page where shares trade: their portfolio, as a brokerage's
 * app opens on the account. What their shares are worth at the last prices, in
 * large figures, with the change over the range chosen and a line of that
 * value over the past day, week, month or all time. The line is drawn for the
 * shares they hold now, at each moment's prices. Beside it, a card lists the
 * shares they hold, the horses they watch and the other markets, each with a
 * small line of its day. On a phone the card follows the line.
 */

import { useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import type { MarketCandlesDto, MarketSummaryDto, OfferingSummaryDto, PortfolioDto, PortfolioHoldingDto, StableDto } from "@sodapop/shared";
import { useTitle } from "../components/Layout.tsx";
import { REQUEST_TIMEOUT_MS, Stat, useMarkets, useWatchlist } from "../components/trade/common.tsx";
import { PriceAndChart, useDayLines, useMinuteClock, type ChartData } from "../components/trade/LineChart.tsx";
import { CardHeading, MarketRow, Silks } from "../components/trade/MarketRows.tsx";
import { cx, ErrorNotice, Spinner } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { count, plural, usd2 } from "../lib/format.ts";
import { portfolioLine } from "../lib/portfolioLine.ts";
import { chartRange, priceLine, type ChartRange, type PriceLine } from "../lib/priceLine.ts";

/**
 * What a share counts for: the last trade; where it has never traded, its value on the books; while the stable is
 * still selling the shares, the price on the listing.
 */
function shareValue(holding: PortfolioHoldingDto, market: MarketSummaryDto | undefined): number | null {
  const listed = holding.offering.status === "live" ? holding.offering.unitPriceCents : null;
  return market?.stats.lastPriceCents ?? holding.lastTradePriceCents ?? holding.bookValuePerShareCents ?? listed;
}

/** A holding in a horse whose shares do not trade here, such as one that has stopped racing. */
function HeldRow({ holding }: { holding: PortfolioHoldingDto }) {
  const value = shareValue(holding, undefined);
  return (
    <li>
      <Link
        to={`/portfolio/${holding.offering.id}`}
        className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-3 py-2.5 pr-4 pl-4 -outline-offset-2 hover:bg-term-panel"
      >
        <Silks stable={holding.offering.stable} className="h-[1.9375rem]" />
        <span className="min-w-0">
          <span className="block truncate text-[0.90625rem] font-semibold text-ink">{holding.offering.horse.name}</span>
          <span className="block truncate text-[0.78125rem] text-ink-faint">{plural(holding.units, "share")}</span>
        </span>
        <span className="figure text-right text-[0.90625rem] font-semibold text-ink">{value === null ? "–" : usd2(value)}</span>
      </Link>
    </li>
  );
}

function SideCard({
  held,
  markets,
  stables,
}: {
  held: readonly PortfolioHoldingDto[];
  markets: readonly MarketSummaryDto[];
  stables: ReadonlyMap<string, StableDto>;
}) {
  const watchlist = useWatchlist();
  const lines = useDayLines(markets);
  const marketOf = new Map(markets.map((market) => [market.slug, market]));
  const heldSlugs = new Set(held.map((holding) => holding.offering.horse.slug));
  const watched = markets.filter((market) => watchlist.watching(market.slug));
  const others = markets.filter((market) => !heldSlugs.has(market.slug) && !watchlist.watching(market.slug));
  const row = (market: MarketSummaryDto, subtitle?: string) => (
    <MarketRow
      key={market.offeringId}
      market={market}
      stable={stables.get(market.slug)}
      line={lines.get(market.slug) ?? null}
      subtitle={subtitle}
    />
  );
  return (
    <div className="rounded-[0.875rem] border border-rule bg-term-bg">
      <CardHeading id="held-heading" title="Your shares" note="Past day" />
      {held.length === 0 ? (
        <p className="px-4 pb-3 text-sm text-ink-soft">You own no shares yet.</p>
      ) : (
        <ul aria-labelledby="held-heading">
          {held.map((holding) => {
            const market = marketOf.get(holding.offering.horse.slug);
            return market ? row(market, plural(holding.units, "share")) : <HeldRow key={holding.offering.id} holding={holding} />;
          })}
        </ul>
      )}

      <CardHeading id="watch-heading" title="Watchlist" className="mt-2 border-t border-term-line" />
      {watched.length === 0 ? (
        <p className="px-4 pb-3 text-sm text-ink-soft">Star a horse on its trading screen to follow it here.</p>
      ) : (
        <ul aria-labelledby="watch-heading">{watched.map((market) => row(market))}</ul>
      )}

      {others.length > 0 && (
        <>
          <CardHeading id="more-heading" title="More markets" note="Busiest first" className="mt-2 border-t border-term-line" />
          <ul aria-labelledby="more-heading">{others.map((market) => row(market))}</ul>
        </>
      )}

      <Link
        to="/horses"
        className="mt-2 flex items-center justify-between rounded-b-[0.875rem] border-t border-term-line px-4 py-3.5 text-sm font-semibold text-ink -outline-offset-2 hover:bg-term-panel"
      >
        Compare every horse <ArrowRight className="size-4" aria-hidden />
      </Link>
    </div>
  );
}

export function PortfolioHome() {
  useTitle(null);
  const portfolio = useQuery({ queryKey: ["portfolio"], queryFn: () => api.get<PortfolioDto>("/portfolio"), refetchInterval: 30_000 });
  const marketsQuery = useMarkets();
  const offerings = useQuery({ queryKey: ["offerings"], queryFn: () => api.get<OfferingSummaryDto[]>("/offerings") });
  const [range, setRange] = useState<ChartRange>("1d");
  const now = useMinuteClock();

  const markets = marketsQuery.data ?? [];
  const marketOf = new Map(markets.map((market) => [market.slug, market]));
  const held = (portfolio.data?.holdings ?? []).filter((holding) => holding.units > 0);
  const traded = held.filter((holding) => marketOf.has(holding.offering.horse.slug));
  const { interval } = chartRange(range);

  // The candles each horse held is drawn from, for the range chosen: the same ones its trading screen draws.
  const candles = useQueries({
    queries: traded.map((holding) => ({
      queryKey: ["candles", holding.offering.horse.slug, null, interval],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<MarketCandlesDto>(`/offerings/${holding.offering.horse.slug}/market/candles?interval=${interval}`, {
          signal,
          timeoutMs: REQUEST_TIMEOUT_MS,
        }),
      refetchInterval: 30_000,
    })),
  });

  // The line, once every horse's candles for the range have come. While another range's load, the last line stays.
  const ready = portfolio.isSuccess && marketsQuery.isSuccess && candles.every((query) => query.data?.interval === interval);
  const drawn: { line: PriceLine | null; range: ChartRange } | null = ready
    ? {
        range,
        line: portfolioLine(
          held.map((holding) => {
            const market = marketOf.get(holding.offering.horse.slug);
            const data = candles[traded.indexOf(holding)]?.data;
            const last = shareValue(holding, market);
            return {
              units: holding.units,
              line: data
                ? priceLine(data.candles, range, {
                    now,
                    lastCents: market?.stats.lastPriceCents ?? null,
                    dayAgoCents: market?.stats.priceDayAgoCents ?? null,
                  })
                : null,
              fallbackCents: last,
            };
          }),
        ),
      }
    : null;
  const kept = useRef<typeof drawn>(null);
  if (drawn) kept.current = drawn;
  const shown = drawn ?? kept.current;

  const valueNow = held.reduce((sum, holding) => sum + holding.units * (shareValue(holding, marketOf.get(holding.offering.horse.slug)) ?? 0), 0);
  const unitsHeld = held.reduce((sum, holding) => sum + holding.units, 0);
  const booked = held.some((holding) => holding.bookValuePerShareCents !== null)
    ? held.reduce((sum, holding) => sum + holding.units * (holding.bookValuePerShareCents ?? 0), 0)
    : null;
  const failed = candles.find((query) => query.error && !query.data)?.error;
  const chart: ChartData = {
    candles: undefined,
    loading: !drawn,
    error: failed ?? null,
    retry: async () => Promise.all(candles.map((query) => query.refetch())),
  };

  const stables = new Map<string, StableDto>();
  for (const offering of offerings.data ?? []) stables.set(offering.horse.slug, offering.stable);
  for (const holding of held) stables.set(holding.offering.horse.slug, holding.offering.stable);
  const loading = portfolio.isPending || marketsQuery.isPending;
  const orders = portfolio.data?.orders ?? [];

  return (
    <div className="mx-auto w-full max-w-[86rem] px-4 pt-6 pb-20 sm:px-6 lg:px-8 lg:pt-7">
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-x-10 xl:grid-cols-[minmax(0,1fr)_22.5rem] xl:gap-x-14">
        <section aria-labelledby="portfolio-heading" className="min-w-0 lg:col-start-1">
          <h1 id="portfolio-heading" className="text-2xl leading-tight font-bold tracking-tight text-ink">
            Your portfolio
          </h1>
          <p className="mt-1 max-w-2xl text-[0.90625rem] leading-relaxed text-ink-soft">
            Your shares at their last price. This is a practice market on sample data: no money changes hands.
          </p>

          {loading ? (
            <div className="mt-6 flex h-[33rem] items-center justify-center lg:mt-7">
              <Spinner label="Loading your portfolio" />
            </div>
          ) : portfolio.error && !portfolio.data ? (
            <ErrorNotice error={portfolio.error} className="mt-8" />
          ) : (
            <>
              <div className="mt-6 lg:mt-7">
                <PriceAndChart
                  lastCents={valueNow}
                  dayAgoCents={null}
                  bookValueCents={null}
                  chart={chart}
                  line={shown ? { line: shown.line, range: shown.range } : { line: null, range: null }}
                  range={range}
                  onRange={setRange}
                  label="What your shares are worth"
                  figureWords="Your shares are worth"
                  emptyWords="None of your horses has traded yet, so there is no line to draw."
                  chartClassName="h-[17.5rem] sm:h-[20rem]"
                  instead={
                    held.length === 0 ? (
                      <div className="flex flex-1 flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-term-line px-6 text-center">
                        <p className="max-w-sm text-[0.9375rem] text-ink-soft">
                          You own no shares yet. Buy shares in a horse, and what they are worth shows here as a line.
                        </p>
                        <Link
                          to="/markets"
                          className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-sm font-bold text-term-bg hover:brightness-90"
                        >
                          See the markets <ArrowRight className="size-4" aria-hidden />
                        </Link>
                      </div>
                    ) : undefined
                  }
                />
              </div>

              <dl className="grid grid-cols-2 gap-x-3 gap-y-4 border-b border-term-line py-4 sm:grid-cols-5">
                <Stat label="Horses">{count(held.length)}</Stat>
                <Stat label="Shares">{count(unitsHeld)}</Stat>
                <Stat label="On the books" tone={booked === null ? undefined : "text-term-book-text"}>
                  {booked === null ? "–" : usd2(booked)}
                </Stat>
                <Stat label="Paid out to you">{usd2(portfolio.data?.totals.distributionsPaidCents ?? 0)}</Stat>
                <Stat label="Open orders">{count(orders.length)}</Stat>
              </dl>

              <div className="flex flex-wrap gap-2.5 py-4">
                <Link
                  to="/portfolio"
                  className="inline-flex h-10 items-center gap-2 rounded-full border border-rule px-4 text-sm font-bold whitespace-nowrap text-ink hover:border-ink-faint hover:bg-term-panel"
                >
                  Statements and payouts <ArrowRight className="size-4" aria-hidden />
                </Link>
                <Link
                  to="/orders"
                  className="inline-flex h-10 items-center gap-2 rounded-full border border-rule px-4 text-sm font-bold whitespace-nowrap text-ink hover:border-ink-faint hover:bg-term-panel"
                >
                  Your orders <ArrowRight className="size-4" aria-hidden />
                </Link>
              </div>
              <p className="text-[0.8125rem] leading-relaxed text-ink-faint">
                The line is drawn for the shares you hold now, at each moment&rsquo;s last price. A horse that has never traded counts
                at its value on the books, and one still on sale at the price on its listing.
              </p>
            </>
          )}
        </section>

        <aside
          aria-label="Your shares, your watchlist and the markets"
          className={cx("mt-10 lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1 lg:mt-0 lg:self-start")}
        >
          {loading ? (
            <div className="h-[33rem] rounded-[0.875rem] border border-rule" />
          ) : (
            <SideCard held={held} markets={markets} stables={stables} />
          )}
        </aside>
      </div>
    </div>
  );
}
