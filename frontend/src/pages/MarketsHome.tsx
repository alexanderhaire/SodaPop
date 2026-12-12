/**
 * The front page where shares trade: the markets, laid out as a brokerage's
 * app lays out its home. The busiest market leads with its price in large
 * figures and its line over the range chosen; beside it, a card lists every
 * market with a small line of its day, then the horses whose shares a stable
 * is selling for the first time. Choosing a market in the card puts it in the
 * lead. Under the lead come the way in for programs and assistants and the
 * risks. On a phone the card follows the lead, and its markets open their
 * trading screens.
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownWideNarrow, ArrowRight, ArrowUpNarrowWide, KeyRound } from "lucide-react";
import { Link, Navigate } from "react-router";
import type { MarketSummaryDto, OfferingSummaryDto, StableDto } from "@sodapop/shared";
import { ProgressBar } from "../components/horse.tsx";
import { useTitle } from "../components/Layout.tsx";
import { SilksIcon } from "../components/Silks.tsx";
import { lastMarketSlug, marketTicker, Stat, StatePill, useMarkets, useRemembered, useWideScreen } from "../components/trade/common.tsx";
import { ChoiceMenu } from "../components/trade/controls.tsx";
import { PriceAndChart, useDayLines, useRangeCandles, type ChartData } from "../components/trade/LineChart.tsx";
import { MarketRow, Silks } from "../components/trade/MarketRows.tsx";
import { ErrorNotice, PageLoading, Spinner } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { count, daysUntil, plural, usd, usd2 } from "../lib/format.ts";
import type { ChartRange } from "../lib/priceLine.ts";
import { sortChoice, sortRows, type SortKey, type SortOrder } from "../lib/sorting.ts";
import { useSession } from "../lib/session.tsx";

const price = (cents: number | null) => (cents === null ? "–" : usd2(cents));

// --- the market in the lead ----------------------------------------------------------------------------

function Lead({
  market,
  stable,
  busiest,
  range,
  onRange,
}: {
  market: MarketSummaryDto;
  stable: StableDto | undefined;
  busiest: boolean;
  range: ChartRange;
  onRange: (range: ChartRange) => void;
}) {
  const candles = useRangeCandles(market.slug, null, range);
  const chart: ChartData = {
    candles: candles.data,
    loading: candles.isPlaceholderData,
    error: candles.error,
    retry: candles.refetch,
  };
  const { stats } = market;
  const tradeLink = `/horses/${market.slug}/trade`;
  const trade = (
    <>
      Trade {market.horseName} <ArrowRight className="size-4 shrink-0" aria-hidden />
    </>
  );
  return (
    <section aria-labelledby="lead-heading" className="mt-6 lg:mt-7">
      <p className="mb-2.5 min-h-[1.125rem] text-[0.8125rem] font-semibold tracking-wide text-ink-faint">
        {busiest && "Most traded in the past day"}
      </p>
      <div className="flex items-center gap-3.5">
        <Silks stable={stable} className="h-11" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2
              id="lead-heading"
              className="text-[1.75rem] leading-tight font-bold tracking-tight text-ink [overflow-wrap:anywhere] sm:text-[1.875rem]"
            >
              {market.horseName}
            </h2>
            <StatePill state={market.state} />
          </div>
          <p className="mt-0.5 text-[0.84375rem] text-ink-faint [overflow-wrap:anywhere]">
            {marketTicker(market.slug)} · {market.stableName}
          </p>
        </div>
        <Link
          to={tradeLink}
          className="ml-auto hidden h-10 shrink-0 items-center gap-2 rounded-full border border-rule px-4 text-sm font-bold whitespace-nowrap text-ink hover:border-ink-faint hover:bg-term-panel sm:inline-flex"
        >
          {trade}
        </Link>
      </div>

      <div className="mt-4.5">
        <PriceAndChart
          lastCents={stats.lastPriceCents}
          dayAgoCents={stats.priceDayAgoCents}
          bookValueCents={market.bookValuePerShareCents}
          chart={chart}
          range={range}
          onRange={onRange}
          label={`${market.horseName}’s price`}
          chartClassName="h-[17.5rem]"
        />
      </div>

      <dl className="grid grid-cols-2 gap-x-3 gap-y-4 border-b border-term-line py-4 sm:grid-cols-4 xl:grid-cols-7">
        <Stat label="Best bid" tone={market.bestBidCents === null ? undefined : "text-term-buy-text"}>
          {price(market.bestBidCents)}
        </Stat>
        <Stat label="Best ask" tone={market.bestAskCents === null ? undefined : "text-term-sell-text"}>
          {price(market.bestAskCents)}
        </Stat>
        <Stat label="24h high">{price(stats.high24hCents)}</Stat>
        <Stat label="24h low">{price(stats.low24hCents)}</Stat>
        <Stat label="24h volume">{usd2(stats.volume24hCents)}</Stat>
        <Stat label="24h shares">{count(stats.volume24hUnits)}</Stat>
        <Stat label="Book value" tone={market.bookValuePerShareCents === null ? undefined : "text-term-book-text"}>
          {price(market.bookValuePerShareCents)}
        </Stat>
      </dl>

      <Link
        to={tradeLink}
        className="press mt-4 flex h-11 items-center justify-center gap-2 rounded-full bg-ink px-5 text-[0.9375rem] font-bold text-term-bg hover:brightness-90 sm:hidden"
      >
        {trade}
      </Link>
    </section>
  );
}

// --- every market, and the new listings, in a card ----------------------------------------------------

function ListingRow({ offering }: { offering: OfferingSummaryDto }) {
  const { horse, stable, progress } = offering;
  const taken = progress.unitsReserved + progress.unitsFunded;
  const closesIn = offering.closesOn ? daysUntil(offering.closesOn) : null;
  return (
    <li>
      <Link
        to={`/horses/${horse.slug}`}
        className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-2.5 -outline-offset-2 hover:bg-term-panel"
      >
        <SilksIcon silks={stable.silks} className="row-span-3 h-[1.9375rem] w-auto self-start" />
        <span className="min-w-0">
          <span className="block truncate text-[0.90625rem] font-semibold text-ink">{horse.name}</span>
          <span className="block truncate text-[0.78125rem] text-ink-faint">{stable.name}</span>
        </span>
        <span className="text-right leading-tight">
          <span className="figure block text-[0.90625rem] font-semibold text-ink">{usd(offering.unitPriceCents)}</span>
          <span className="block text-[0.71875rem] text-ink-faint">a share</span>
        </span>
        <ProgressBar taken={taken} funded={progress.unitsFunded} total={progress.unitsOffered} className="col-span-2 h-1 ring-0" />
        <span className="col-span-2 text-xs text-ink-faint">
          {count(taken)} of {count(progress.unitsOffered)} shares taken
          {closesIn !== null && closesIn >= 0 && ` · ${closesIn === 0 ? "closes today" : `${plural(closesIn, "day")} left`}`}
        </span>
      </Link>
    </li>
  );
}

/** The orders the markets in the card can be put in. They come busiest first. */
const CARD_SORTS = ["volume", "change", "price", "marketCap", "trades", "shares", "vsBook", "spread", "name", "stable"] as const satisfies readonly SortKey[];
type CardSort = (typeof CARD_SORTS)[number];
const ORDERS = ["desc", "asc"] as const satisfies readonly SortOrder[];
/** The figures counted over the past day, as the line and the change beside each market are. */
const PAST_DAY: ReadonlySet<SortKey> = new Set(["volume", "change", "trades", "shares"]);

/** The menu of orders for the markets, and a button that turns the list the other way. */
function MarketsSort({
  sortKey,
  order,
  onKey,
  onOrder,
}: {
  sortKey: CardSort;
  order: SortOrder;
  onKey: (key: CardSort) => void;
  onOrder: (order: SortOrder) => void;
}) {
  const choice = sortChoice(sortKey);
  const other = order === "asc" ? "desc" : "asc";
  const Way = order === "asc" ? ArrowUpNarrowWide : ArrowDownWideNarrow;
  return (
    <div role="group" aria-label="Order of the markets" className="flex items-center gap-1">
      <ChoiceMenu<CardSort>
        label={choice.label}
        name="Sort by"
        choices={CARD_SORTS.map((key) => ({ value: key, label: sortChoice(key).label, ...(PAST_DAY.has(key) ? { hint: "Over the past day" } : {}) }))}
        value={sortKey}
        onChoose={(key) => {
          onKey(key);
          onOrder(sortChoice(key).first);
        }}
        align="right"
      />
      <button
        type="button"
        onClick={() => onOrder(other)}
        aria-label={`${choice.words[order]}. Show ${choice.words[other].toLowerCase()}`}
        title={choice.words[order]}
        className="press relative inline-flex size-7 cursor-pointer items-center justify-center rounded-md bg-term-panel text-ink before:absolute before:-inset-1.5 hover:bg-term-raised"
      >
        <Way className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

function MarketsCard({
  markets,
  stables,
  offerings,
  listings,
  chosen,
  onChoose,
}: {
  markets: readonly MarketSummaryDto[];
  stables: ReadonlyMap<string, StableDto>;
  /** Each horse's listing, by its slug: what a market's cap is counted from. */
  offerings: ReadonlyMap<string, OfferingSummaryDto>;
  listings: readonly OfferingSummaryDto[];
  chosen: string | undefined;
  /** On a wide screen, puts a market in the lead beside the card. */
  onChoose?: (slug: string) => void;
}) {
  const lines = useDayLines(markets);
  const [sortKey, setSortKey] = useRemembered<CardSort>("marketsSort", CARD_SORTS, "volume");
  const [order, setOrder] = useRemembered<SortOrder>("marketsOrder", ORDERS, "desc");
  const choice = sortChoice(sortKey);
  const sorted = sortRows(
    markets.map((market) => ({ market, offering: offerings.get(market.slug) })),
    sortKey,
    order,
  ).map((row) => row.market);
  // The menu opens below its chip, over the rows, so the card does not hide what reaches past it; the link at its foot
  // takes the card's corners instead.
  return (
    <div className="rounded-[0.875rem] border border-rule bg-term-bg">
      <div className="flex items-center justify-between gap-3 px-4 pt-3.5 pb-2">
        <h2 className="text-base font-bold tracking-normal text-ink">Trading now</h2>
        {markets.length > 1 ? (
          <MarketsSort sortKey={sortKey} order={order} onKey={setSortKey} onOrder={setOrder} />
        ) : (
          <span className="text-xs text-ink-faint">Past day</span>
        )}
      </div>
      {markets.length === 0 ? (
        <p className="px-4 pb-3 text-sm text-ink-soft">No horse&rsquo;s shares trade here right now.</p>
      ) : (
        <ul aria-label={`Markets, by ${choice.label.toLowerCase()}${PAST_DAY.has(sortKey) ? " over the past day" : ""}, ${choice.words[order].toLowerCase()}`}>
          {sorted.map((market) => (
            <MarketRow
              key={market.offeringId}
              market={market}
              stable={stables.get(market.slug)}
              line={lines.get(market.slug) ?? null}
              chosen={onChoose !== undefined && market.slug === chosen}
              onChoose={onChoose && (() => onChoose(market.slug))}
            />
          ))}
        </ul>
      )}
      {listings.length > 0 && (
        <>
          <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-term-line px-4 pt-4.5 pb-2">
            <h2 className="text-base font-bold tracking-normal text-ink">New listings</h2>
            <span className="text-xs text-ink-faint">Price on the listing</span>
          </div>
          <ul>
            {listings.map((offering) => (
              <ListingRow key={offering.id} offering={offering} />
            ))}
          </ul>
        </>
      )}
      <Link
        to="/horses"
        className="mt-2 flex items-center justify-between rounded-b-[0.8125rem] border-t border-term-line px-4 py-3.5 text-sm font-semibold text-ink -outline-offset-2 hover:bg-term-panel"
      >
        Every horse <ArrowRight className="size-4" aria-hidden />
      </Link>
    </div>
  );
}

// --- programs and assistants ------------------------------------------------------------------------------

function ProgramsBand({ signedIn }: { signedIn: boolean }) {
  const points = [
    { title: "Trading API", body: "Place and cancel orders, and read your shares and orders, from a program of your own." },
    { title: "Market data API", body: "Prices, the order book, trades and candles for every market, with no sign-in." },
    { title: "MCP for assistants", body: "Connect Claude or another assistant, and let it read the market and trade for you." },
  ];
  const pill =
    "inline-flex h-10 items-center gap-2 rounded-full border border-rule px-4 text-sm font-bold whitespace-nowrap text-ink hover:border-ink-faint hover:bg-term-panel";
  return (
    <section aria-labelledby="programs-heading" className="border-b border-term-line py-7">
      <h2 id="programs-heading" className="text-[1.3125rem] font-bold tracking-tight text-ink">
        Trade from a program or an assistant
      </h2>
      <p className="mt-1.5 text-[0.90625rem] leading-relaxed text-ink-soft">
        Everything on these screens is open to code. Make a key in your account settings and connect in a minute.
      </p>
      <ul className="mt-5 grid gap-5 sm:grid-cols-3 sm:gap-6">
        {points.map((point) => (
          <li key={point.title}>
            <span className="block text-[0.90625rem] font-semibold text-ink">{point.title}</span>
            <span className="mt-0.5 block text-[0.84375rem] leading-relaxed text-ink-soft">{point.body}</span>
          </li>
        ))}
      </ul>
      <div className="mt-5 flex flex-wrap gap-2.5">
        <Link to="/developers" className={pill}>
          Read the API guide <ArrowRight className="size-4" aria-hidden />
        </Link>
        <Link to={signedIn ? "/account#programs" : "/login?next=%2Faccount%23programs"} className={pill}>
          <KeyRound className="size-4" aria-hidden /> Make a key
        </Link>
      </div>
    </section>
  );
}

// --- the page ---------------------------------------------------------------------------------------------

export function MarketsHome() {
  useTitle(null);
  const { user } = useSession();
  const wide = useWideScreen();
  const marketsQuery = useMarkets();
  const offerings = useQuery({ queryKey: ["offerings"], queryFn: () => api.get<OfferingSummaryDto[]>("/offerings") });
  const markets = marketsQuery.data ?? [];
  const [chosen, setChosen] = useState<string | null>(null);
  const [range, setRange] = useState<ChartRange>("1d");

  const stables = new Map<string, StableDto>();
  const offeringOf = new Map<string, OfferingSummaryDto>();
  for (const offering of offerings.data ?? []) {
    stables.set(offering.horse.slug, offering.stable);
    offeringOf.set(offering.horse.slug, offering);
  }
  const listings = (offerings.data ?? []).filter((offering) => offering.status === "live");
  // The busiest market leads until another is chosen: the list comes busiest first.
  const lead = markets.find((market) => market.slug === chosen) ?? markets[0];
  // The markets and the stables' colours come together, so neither the lead nor the card changes shape as the other comes.
  const loading = marketsQuery.isPending || offerings.isPending;

  return (
    <div className="mx-auto w-full max-w-[86rem] px-4 pt-6 pb-20 sm:px-6 lg:px-8 lg:pt-7">
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-x-10 xl:grid-cols-[minmax(0,1fr)_22.5rem] xl:gap-x-14">
        <div className="min-w-0 lg:col-start-1">
          <h1 className="text-2xl leading-tight font-bold tracking-tight text-ink">Markets</h1>
          <p className="mt-1 max-w-2xl text-[0.90625rem] leading-relaxed text-ink-soft">
            Shares in racehorses, traded between members. This is a practice market on sample data: no money changes hands.
          </p>

          {loading ? (
            // As tall as the lead it waits for, so nothing below moves when it comes.
            <div className="mt-6 flex h-[52rem] items-center justify-center sm:h-[41.5rem] lg:mt-7 xl:h-[37.8125rem]">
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
            <Lead
              key={lead.slug}
              market={lead}
              stable={stables.get(lead.slug)}
              busiest={lead.slug === markets[0]?.slug}
              range={range}
              onRange={setRange}
            />
          )}
        </div>

        <aside
          aria-label="Markets and new listings"
          className="mt-10 lg:sticky lg:top-24 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0 lg:self-start"
        >
          {loading ? (
            <div className="h-[41.5rem] rounded-[0.875rem] border border-rule" />
          ) : (
            <MarketsCard
              markets={markets}
              stables={stables}
              offerings={offeringOf}
              listings={listings}
              chosen={lead?.slug}
              onChoose={wide ? setChosen : undefined}
            />
          )}
        </aside>

        <div className="min-w-0 lg:col-start-1">
          <div className="mt-6 lg:mt-2">
            <ProgramsBand signedIn={user !== null} />
          </div>
          <p className="mt-6 max-w-3xl text-[0.8125rem] leading-relaxed text-ink-faint">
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
      </div>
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
  return <Navigate to={slug ? `/horses/${slug}/trade` : "/markets"} replace />;
}
