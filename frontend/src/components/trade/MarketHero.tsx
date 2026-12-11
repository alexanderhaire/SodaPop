/**
 * A horse's market at a glance, for the front page and the top of a horse's
 * page: the pair's name, the last price and the change over 24 hours, the
 * day's range and volume, the best price on each side, the candles, and the
 * way into the trading screen.
 */

import { lazy, Suspense, type ReactNode } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import type { MarketCandlesDto, MarketDto, MarketStatsDto } from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { count, usd2 } from "../../lib/format.ts";
import { cx, ErrorNotice, Spinner } from "../ui.tsx";
import { Change, marketTicker, REQUEST_TIMEOUT_MS } from "./common.tsx";

// The chart is the trading screen's own, loaded when a page first shows one.
const CandleChart = lazy(() => import("./PriceChart.tsx").then((module) => ({ default: module.CandleChart })));

/** The span of one candle here: six hours, as the trading screen opens on. */
const INTERVAL = "6h";

const NO_POINTS: readonly never[] = [];
const VOLUME_ONLY = ["volume"] as const;

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs whitespace-nowrap text-ink-faint">{label}</dt>
      <dd className="figure mt-0.5 text-[0.9375rem] whitespace-nowrap text-ink">{children}</dd>
    </div>
  );
}

const price = (cents: number | null | undefined) => (cents === null || cents === undefined ? "–" : usd2(cents));

/** What the summary shows of a market: the list of markets has it for every horse. */
export interface MarketGlance {
  state: "open" | "paused";
  stats: MarketStatsDto;
  bestBidCents: number | null;
  bestAskCents: number | null;
  bookValuePerShareCents: number | null;
}

/** The same from a horse's whole market, which lists its orders by price. */
export function glanceOf(market: MarketDto): MarketGlance {
  return {
    state: market.state === "paused" ? "paused" : "open",
    stats: market.stats,
    bestBidCents: market.bids[0]?.priceCents ?? null,
    bestAskCents: market.asks[0]?.priceCents ?? null,
    bookValuePerShareCents: market.bookValuePerShareCents,
  };
}

export function MarketHero({
  slug,
  horseName,
  stableName,
  market,
  invite = null,
  as: Heading = "h2",
  className,
}: {
  slug: string;
  horseName: string;
  stableName: string;
  /** The horse's market, open or paused. */
  market: MarketGlance;
  /** The code of an invitation link, when the horse is listed by invitation. */
  invite?: string | null;
  /** The level of the heading that names the pair. */
  as?: "h1" | "h2";
  className?: string;
}) {
  const inviteQuery = invite ? `invite=${encodeURIComponent(invite)}` : "";
  const candles = useQuery({
    queryKey: ["candles", slug, invite, INTERVAL],
    queryFn: ({ signal }) =>
      api.get<MarketCandlesDto>(`/offerings/${slug}/market/candles?interval=${INTERVAL}${inviteQuery ? `&${inviteQuery}` : ""}`, {
        signal,
        timeoutMs: REQUEST_TIMEOUT_MS,
      }),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const { stats } = market;
  const tradeLink = `/horses/${slug}/trade${inviteQuery ? `?${inviteQuery}` : ""}`;
  const ticker = marketTicker(slug);

  return (
    <section
      aria-label={`${horseName}: the market in its shares`}
      className={cx("overflow-hidden rounded-xl border border-term-line bg-term-panel", className)}
    >
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 px-4 pt-4 sm:px-6 sm:pt-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Heading className="text-xl leading-tight font-semibold tracking-normal text-ink [overflow-wrap:anywhere]">{ticker}</Heading>
            <span
              className={cx(
                "rounded-full border px-2 py-0.5 text-[0.7rem] font-semibold",
                market.state === "paused" ? "border-term-book/50 text-term-book-text" : "border-term-buy/50 text-term-buy-text",
              )}
            >
              {market.state === "paused" ? "Paused" : "Trading"}
            </span>
          </div>
          <p className="mt-0.5 text-sm text-ink-faint [overflow-wrap:anywhere]">
            {horseName} · {stableName}
          </p>
          <p className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="figure text-4xl leading-none font-semibold text-ink sm:text-[2.75rem]">
              {stats.lastPriceCents === null ? (
                <>
                  <span className="sr-only">No trades yet</span>
                  <span aria-hidden>–</span>
                </>
              ) : (
                <>
                  <span className="sr-only">Last price </span>
                  {usd2(stats.lastPriceCents)}
                </>
              )}
            </span>
            <span className="text-[0.9375rem]">
              <Change stats={stats} /> <span className="text-ink-faint">in 24 hours</span>
            </span>
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2.5 sm:w-auto">
          <Link
            to={tradeLink}
            className="press inline-flex h-11 flex-1 items-center justify-center rounded-lg bg-term-buy px-6 text-[0.9375rem] font-semibold text-term-bg hover:brightness-110 sm:flex-none"
          >
            Buy
          </Link>
          <Link
            to={tradeLink}
            className="press inline-flex h-11 flex-1 items-center justify-center rounded-lg bg-term-sell-text px-6 text-[0.9375rem] font-semibold text-term-bg hover:brightness-110 sm:flex-none"
          >
            Sell
          </Link>
          <Link
            to={tradeLink}
            className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-term-line px-4 text-[0.9375rem] font-semibold text-ink hover:bg-term-raised sm:w-auto"
          >
            Open the trading screen <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-term-line px-4 py-3 sm:grid-cols-4 sm:px-6 lg:grid-cols-7">
        <Figure label="Best bid">
          <span className={market.bestBidCents === null ? undefined : "text-term-buy-text"}>{price(market.bestBidCents)}</span>
        </Figure>
        <Figure label="Best ask">
          <span className={market.bestAskCents === null ? undefined : "text-term-sell-text"}>{price(market.bestAskCents)}</span>
        </Figure>
        <Figure label="24h high">{price(stats.high24hCents)}</Figure>
        <Figure label="24h low">{price(stats.low24hCents)}</Figure>
        <Figure label="24h volume">{usd2(stats.volume24hCents)}</Figure>
        <Figure label="24h shares">{count(stats.volume24hUnits)}</Figure>
        <Figure label="Book value">
          <span className="text-term-book-text">{price(market.bookValuePerShareCents)}</span>
        </Figure>
      </dl>

      <div className="h-[21rem] border-t border-term-line bg-term-bg [--chart-surface:var(--color-term-bg)] sm:h-[24rem]">
        {candles.data ? (
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center">
                <Spinner label="Loading the chart" />
              </div>
            }
          >
            <CandleChart
              candles={candles.data.candles}
              interval={candles.data.interval}
              bookPoints={NO_POINTS}
              lastPriceCents={stats.lastPriceCents}
              horseName={horseName}
              indicators={VOLUME_ONLY}
            />
          </Suspense>
        ) : candles.error ? (
          <div className="flex h-full items-center justify-center px-4">
            <ErrorNotice error={candles.error} />
          </div>
        ) : (
          <div className="flex h-full items-center justify-center">
            <Spinner label="Loading the chart" />
          </div>
        )}
      </div>
    </section>
  );
}
