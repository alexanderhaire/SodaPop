/**
 * The front page where shares trade: the markets. The busiest market leads
 * with its price and its chart, every market is listed under it with the
 * day's figures, then the horses whose shares a stable is selling for the
 * first time, and the way in for programs and assistants.
 */

import { useQueries, useQuery } from "@tanstack/react-query";
import { ArrowRight, CandlestickChart, KeyRound, PlugZap, TerminalSquare } from "lucide-react";
import { Link, Navigate } from "react-router";
import type { MarketCandlesDto, MarketSummaryDto, OfferingSummaryDto, StableDto } from "@sodapop/shared";
import { ProgressBar } from "../components/horse.tsx";
import { useTitle } from "../components/Layout.tsx";
import { SilksIcon } from "../components/Silks.tsx";
import { MarketList, useMarkets } from "../components/trade/AppChrome.tsx";
import { Change, direction, lastMarketSlug, marketTicker, REQUEST_TIMEOUT_MS, useWideScreen } from "../components/trade/common.tsx";
import { MarketHero } from "../components/trade/MarketHero.tsx";
import { cx, ErrorNotice, PageLoading, Spinner, TableScroll } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { count, daysUntil, percentOfHorse, usd, usd2 } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";

const price = (cents: number | null) => (cents === null ? "–" : usd2(cents));

// --- a market's last month, as a line ------------------------------------------------------------------

/** How many of a market's latest days with a trade the small line covers. */
const SPARK_DAYS = 30;
const SPARK_WIDTH = 112;
const SPARK_HEIGHT = 32;

/** The closing price of each of a market's latest days with a trade, as a small line. */
function Sparkline({ closes, horseName }: { closes: readonly number[]; horseName: string }) {
  if (closes.length < 2) return <span className="text-ink-faint">–</span>;
  const first = closes[0]!;
  const last = closes[closes.length - 1]!;
  const low = Math.min(...closes);
  const high = Math.max(...closes);
  const span = high - low || 1;
  const inset = 2;
  const points = closes
    .map((close, index) => {
      const x = inset + (index / (closes.length - 1)) * (SPARK_WIDTH - inset * 2);
      const y = inset + (1 - (close - low) / span) * (SPARK_HEIGHT - inset * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const way = direction(last - first);
  const words = `${horseName}: from ${usd2(first)} to ${usd2(last)} over its last ${closes.length} days with a trade, between ${usd2(low)} and ${usd2(high)}`;
  return (
    <svg
      viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
      width={SPARK_WIDTH}
      height={SPARK_HEIGHT}
      role="img"
      aria-label={words}
      className={cx(
        "inline-block overflow-visible",
        way === "up" && "text-term-buy",
        way === "down" && "text-term-sell-text",
        way === "flat" && "text-ink-soft",
      )}
    >
      <title>{words}</title>
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** Each market's daily closes, fetched alongside the list and kept with the trading screen's own daily candles. */
function useDailyCloses(markets: readonly MarketSummaryDto[]): ReadonlyMap<string, readonly number[]> {
  const results = useQueries({
    queries: markets.map((market) => ({
      queryKey: ["candles", market.slug, null, "1d"],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<MarketCandlesDto>(`/offerings/${market.slug}/market/candles?interval=1d`, { signal, timeoutMs: REQUEST_TIMEOUT_MS }),
      staleTime: 60_000,
      refetchInterval: 120_000,
    })),
  });
  const closes = new Map<string, readonly number[]>();
  markets.forEach((market, index) => {
    const candles = results[index]?.data?.candles;
    if (candles) closes.set(market.slug, candles.slice(-SPARK_DAYS).map((candle) => candle.closeCents));
  });
  return closes;
}

// --- every market, as a table on a wide screen ----------------------------------------------------------

const TH = "px-3 py-2.5 text-xs font-semibold whitespace-nowrap text-ink-faint first:pl-5 last:pr-5";
const TD = "px-3 py-3 align-middle whitespace-nowrap first:pl-5 last:pr-5";
/** Two columns wait for a screen with room for them, so the table fits a small laptop without scrolling. */
const ROOMY = "hidden xl:table-cell";

function MarketTable({
  markets,
  stables,
  closes,
}: {
  markets: readonly MarketSummaryDto[];
  stables: ReadonlyMap<string, StableDto>;
  closes: ReadonlyMap<string, readonly number[]>;
}) {
  return (
    <TableScroll label="All markets">
      <table className="w-full min-w-[52rem] border-collapse text-[0.9375rem]">
        <thead>
          <tr className="border-b border-term-line text-left">
            <th scope="col" className={TH}>
              Market
            </th>
            <th scope="col" className={cx(TH, "text-right")}>
              Last price
            </th>
            <th scope="col" className={cx(TH, "text-right")}>
              24h change
            </th>
            <th scope="col" className={cx(TH, ROOMY, "text-right")}>
              24h low and high
            </th>
            <th scope="col" className={cx(TH, "text-right")}>
              24h volume
            </th>
            <th scope="col" className={cx(TH, "text-right")}>
              Bid and ask
            </th>
            <th scope="col" className={cx(TH, ROOMY, "text-right")}>
              Book value
            </th>
            <th scope="col" className={cx(TH, "text-right")}>
              Last {SPARK_DAYS} days
            </th>
            <th scope="col" className={TH}>
              <span className="sr-only">Trade</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {markets.map((market) => {
            const stable = stables.get(market.slug);
            const { stats } = market;
            return (
              <tr key={market.offeringId} className="border-b border-term-line last:border-b-0 hover:bg-term-raised/40">
                <th scope="row" className={cx(TD, "text-left font-normal")}>
                  <Link to={`/horses/${market.slug}/trade`} className="group flex items-center gap-3">
                    {stable ? (
                      <SilksIcon silks={stable.silks} className="h-9 w-auto shrink-0" />
                    ) : (
                      <span className="block h-9 w-8 shrink-0" aria-hidden />
                    )}
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="font-semibold text-ink group-hover:underline">{marketTicker(market.slug)}</span>
                        {market.state === "paused" && (
                          <span className="rounded bg-term-raised px-1 text-xs leading-[1.125rem] font-semibold text-ink-soft">Paused</span>
                        )}
                      </span>
                      <span className="block text-[0.8125rem] text-ink-faint">
                        {market.horseName} · {market.stableName}
                      </span>
                    </span>
                  </Link>
                </th>
                <td className={cx(TD, "figure text-right font-semibold text-ink")}>
                  {stats.lastPriceCents === null ? (
                    <>
                      <span className="sr-only">No trades yet</span>
                      <span aria-hidden>–</span>
                    </>
                  ) : (
                    usd2(stats.lastPriceCents)
                  )}
                </td>
                <td className={cx(TD, "text-right")}>
                  <Change stats={stats} />
                </td>
                <td className={cx(TD, ROOMY, "figure text-right text-ink-soft")}>
                  {stats.low24hCents === null || stats.high24hCents === null ? (
                    "–"
                  ) : (
                    <>
                      {usd2(stats.low24hCents)} <span className="text-ink-faint">to</span> {usd2(stats.high24hCents)}
                    </>
                  )}
                </td>
                <td className={cx(TD, "figure text-right text-ink-soft")}>
                  {usd2(stats.volume24hCents)}
                  <span className="block text-[0.8125rem] text-ink-faint">
                    {count(stats.volume24hUnits)} {stats.volume24hUnits === 1 ? "share" : "shares"}
                  </span>
                </td>
                <td className={cx(TD, "figure text-right")}>
                  <span className={market.bestBidCents === null ? "text-ink-faint" : "text-term-buy-text"}>{price(market.bestBidCents)}</span>
                  <span className="sr-only"> bid, </span>
                  <span className={cx("block", market.bestAskCents === null ? "text-ink-faint" : "text-term-sell-text")}>
                    {price(market.bestAskCents)}
                  </span>
                  <span className="sr-only"> ask</span>
                </td>
                <td className={cx(TD, ROOMY, "figure text-right text-term-book-text")}>{price(market.bookValuePerShareCents)}</td>
                <td className={cx(TD, "text-right")}>
                  <Sparkline closes={closes.get(market.slug) ?? []} horseName={market.horseName} />
                </td>
                <td className={cx(TD, "text-right")}>
                  <Link
                    to={`/horses/${market.slug}/trade`}
                    aria-label={`Trade ${market.horseName}`}
                    className="press inline-flex h-9 items-center rounded-lg bg-ink px-4 text-sm font-semibold text-term-bg hover:brightness-90"
                  >
                    Trade
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

// --- shares a stable is selling for the first time ------------------------------------------------------

function Listings({ offerings }: { offerings: readonly OfferingSummaryDto[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {offerings.map((offering) => {
        const { horse, stable, progress } = offering;
        const taken = progress.unitsReserved + progress.unitsFunded;
        const closesIn = offering.closesOn ? daysUntil(offering.closesOn) : null;
        return (
          <li key={offering.id}>
            <Link
              to={`/horses/${horse.slug}`}
              className="group flex h-full flex-col gap-3 rounded-xl border border-term-line bg-term-panel p-4 hover:bg-term-raised/60 sm:p-5"
            >
              <span className="flex items-center gap-3">
                <SilksIcon silks={stable.silks} className="h-10 w-auto shrink-0" />
                <span className="min-w-0">
                  <span className="block font-semibold text-ink group-hover:underline [overflow-wrap:anywhere]">{horse.name}</span>
                  <span className="block text-[0.8125rem] text-ink-faint [overflow-wrap:anywhere]">{stable.name}</span>
                </span>
                <span className="ml-auto shrink-0 text-right">
                  <span className="figure block text-lg font-semibold text-ink">{usd(offering.unitPriceCents)}</span>
                  <span className="block text-[0.8125rem] text-ink-faint">a share</span>
                </span>
              </span>
              <ProgressBar taken={taken} funded={progress.unitsFunded} total={progress.unitsOffered} />
              <span className="flex justify-between gap-3 text-[0.8125rem] text-ink-faint">
                <span>
                  {count(taken)} of {count(progress.unitsOffered)} shares taken · {percentOfHorse(100 / offering.unitsTotal)} of the horse
                  each
                </span>
                {closesIn !== null && closesIn >= 0 && (
                  <span className="shrink-0">{closesIn === 0 ? "closes today" : `${closesIn} days left`}</span>
                )}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

// --- programs and assistants ------------------------------------------------------------------------------

function ProgramsBand({ signedIn }: { signedIn: boolean }) {
  const points = [
    {
      icon: TerminalSquare,
      title: "Trading API",
      body: "Place and cancel orders, and read your shares and orders, from a program of your own.",
    },
    {
      icon: CandlestickChart,
      title: "Market data API",
      body: "Prices, the order book, trades and candles for every market, with no sign-in.",
    },
    {
      icon: PlugZap,
      title: "MCP for assistants",
      body: "Connect Claude or another assistant, and let it read the market and trade for you.",
    },
  ];
  return (
    <section aria-labelledby="programs-heading" className="rounded-xl border border-term-line bg-term-panel p-5 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="max-w-2xl">
          <h2 id="programs-heading" className="text-xl font-semibold tracking-normal text-ink">
            Trade from a program or an assistant
          </h2>
          <p className="mt-1.5 text-[0.9375rem] leading-relaxed text-ink-soft">
            Everything on these screens is open to code. Make a key in your account settings and connect in a minute.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link
            to="/developers"
            className="press inline-flex h-10 items-center gap-1.5 rounded-lg bg-ink px-4 text-sm font-semibold text-term-bg hover:brightness-90"
          >
            Read the API guide <ArrowRight className="size-4" aria-hidden />
          </Link>
          <Link
            to={signedIn ? "/account#programs" : "/login?next=%2Faccount%23programs"}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-term-line px-4 text-sm font-semibold text-ink hover:bg-term-raised"
          >
            <KeyRound className="size-4" aria-hidden /> Make a key
          </Link>
        </div>
      </div>
      <ul className="mt-5 grid gap-4 border-t border-term-line pt-5 sm:grid-cols-3">
        {points.map((point) => (
          <li key={point.title} className="flex gap-3">
            <point.icon className="mt-0.5 size-5 shrink-0 text-term-buy-text" aria-hidden />
            <span>
              <span className="block text-[0.9375rem] font-semibold text-ink">{point.title}</span>
              <span className="mt-0.5 block text-sm leading-relaxed text-ink-soft">{point.body}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// --- the page ---------------------------------------------------------------------------------------------

const SECTION_HEADING = "text-xl font-semibold tracking-normal text-ink";

export function MarketsHome() {
  useTitle(null);
  const { user } = useSession();
  const wide = useWideScreen();
  const marketsQuery = useMarkets();
  const offerings = useQuery({ queryKey: ["offerings"], queryFn: () => api.get<OfferingSummaryDto[]>("/offerings") });
  const markets = marketsQuery.data ?? [];
  const closes = useDailyCloses(wide ? markets : []);

  const stables = new Map<string, StableDto>();
  for (const offering of offerings.data ?? []) stables.set(offering.horse.slug, offering.stable);
  const listings = (offerings.data ?? []).filter((offering) => offering.status === "live");
  // The busiest market leads: the list comes busiest first.
  const lead = markets[0];

  return (
    <div className="mx-auto w-full max-w-[90rem] px-4 pt-6 pb-20 sm:px-5 sm:pt-8">
      <h1 className="text-3xl leading-tight font-semibold tracking-normal text-ink sm:text-4xl">Markets</h1>
      <p className="mt-1.5 max-w-2xl text-[0.9375rem] leading-relaxed text-ink-soft">
        Shares in racehorses, traded between members. This is a practice market on sample data: no money changes hands.
      </p>

      {marketsQuery.isPending ? (
        <div className="mt-8 flex h-64 items-center justify-center rounded-xl border border-term-line bg-term-panel">
          <Spinner label="Loading the markets" />
        </div>
      ) : marketsQuery.error && !marketsQuery.data ? (
        <ErrorNotice error={marketsQuery.error} className="mt-8" />
      ) : !lead ? (
        <p className="mt-8 rounded-xl border border-term-line bg-term-panel px-5 py-8 text-[0.9375rem] text-ink-soft">
          No horse&rsquo;s shares trade here right now. Shares start trading once a stable has sold them and the horse is racing
          for its owners.
        </p>
      ) : (
        <>
          <MarketHero
            className="mt-6"
            slug={lead.slug}
            horseName={lead.horseName}
            stableName={lead.stableName}
            market={lead}
          />

          <section aria-labelledby="all-markets-heading" className="mt-10">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
              <h2 id="all-markets-heading" className={SECTION_HEADING}>
                All markets
              </h2>
              <p className="text-sm text-ink-faint">
                {count(markets.length)} {markets.length === 1 ? "horse" : "horses"} · busiest first · prices in US dollars a share
              </p>
            </div>
            <div className="mt-4 overflow-hidden rounded-xl border border-term-line bg-term-panel">
              {wide ? <MarketTable markets={markets} stables={stables} closes={closes} /> : <MarketList />}
            </div>
          </section>
        </>
      )}

      {listings.length > 0 && (
        <section aria-labelledby="listings-heading" className="mt-10">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
            <h2 id="listings-heading" className={SECTION_HEADING}>
              New listings
            </h2>
            <Link to="/horses" className="inline-flex items-center gap-1 text-sm font-semibold text-ink-soft hover:text-ink">
              Every horse <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-faint">
            Shares a stable is selling for the first time, at the price on its listing. They trade here once the sale has closed.
          </p>
          <div className="mt-4">
            <Listings offerings={listings} />
          </div>
        </section>
      )}

      <div className="mt-10">
        <ProgramsBand signedIn={user !== null} />
      </div>

      <p className="mt-8 max-w-3xl text-sm leading-relaxed text-ink-faint">
        Owning part of a racehorse is speculative: most racehorses earn less than they cost to keep.{" "}
        <Link to="/risks" className="font-semibold text-ink-soft underline underline-offset-2 hover:text-ink">
          Read the risks
        </Link>{" "}
        and{" "}
        <Link to="/economics" className="font-semibold text-ink-soft underline underline-offset-2 hover:text-ink">
          how the money works
        </Link>
        , or see{" "}
        <Link to="/about" className="font-semibold text-ink-soft underline underline-offset-2 hover:text-ink">
          what SodaPop is
        </Link>
        .
      </p>
    </div>
  );
}

/** The Trade link: the market opened last in this browser if it still trades, or else the busiest one. */
export function TradeRedirect() {
  const { ready, platform } = useSession();
  const markets = useMarkets(ready && platform.practiceMarket);
  if (!ready) return <PageLoading />;
  if (!platform.practiceMarket) return <Navigate to="/horses" replace />;
  if (markets.isPending) return <PageLoading />;
  const list = markets.data ?? [];
  const last = lastMarketSlug();
  const slug = list.find((market) => market.slug === last)?.slug ?? list[0]?.slug;
  return <Navigate to={slug ? `/horses/${slug}/trade` : "/"} replace />;
}
