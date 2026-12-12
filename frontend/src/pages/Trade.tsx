/**
 * The trading screen for one horse's shares: the price chart, the order book,
 * the latest trades, an order ticket and the member's own orders, on one dark
 * screen that refreshes itself every few seconds.
 *
 * A phone gets its own layout, after the reference screenshots: the market and
 * two tabs (Charts and Trade) stay at the top, Buy and Sell wait at the bottom
 * over a floating bar, and the page scrolls between them. A wide screen gets
 * everything side by side. Only one of the two is ever on the page.
 *
 * Like the practice market it shows, it runs only on sample data.
 */

import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { ArrowRight, BookOpen, ChevronRight, Star, TriangleAlert, X } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router";
import type { MarketCandlesDto, MarketDto, MarketOrderDto, OfferingDetailDto, OrderSide, ValuePoint } from "@sodapop/shared";
import { SiteFrame, useTitle } from "../components/Layout.tsx";
import { SilksIcon } from "../components/Silks.tsx";
import { BottomNav, NAV_CLEARANCE, NAV_TOP, PhoneTopBar } from "../components/trade/AppChrome.tsx";
import { OrderBook, PairBook, TradeFeed } from "../components/trade/Book.tsx";
import {
  FADE,
  FADED,
  marketTicker,
  POLL_MS,
  rememberLastMarket,
  REQUEST_TIMEOUT_MS,
  Stat,
  StatePill,
  TryAgain,
  useExtraWideScreen,
  useRemembered,
  useShortScreen,
  useTerminalPage,
  useWatchlist,
  useWideScreen,
} from "../components/trade/common.tsx";
import { ChoiceMenu, UnderlineTabs } from "../components/trade/controls.tsx";
import { PriceAndChart, useMinuteClock, useRangeCandles, type ChartData } from "../components/trade/LineChart.tsx";
import { MyOrders, OpenOrdersPanel, SharesPanel } from "../components/trade/Orders.tsx";
import {
  CandleChart,
  CandleTableView,
  CHART_VIEWS,
  chartViewShort,
  DEFAULT_INDICATORS,
  DepthChart,
  INDICATORS,
  PHONE_DEFAULT_INDICATORS,
  type ChartView,
  type Indicator,
} from "../components/trade/PriceChart.tsx";
import { suggestedPrice, Ticket, type TicketState } from "../components/trade/Ticket.tsx";
import { cx, ErrorNotice, LinkButton, Notice, Spinner } from "../components/ui.tsx";
import { api, ApiError } from "../lib/api.ts";
import { count, describeHorse, plural, recordLine, usd2 } from "../lib/format.ts";
import { CHART_RANGE_VALUES, chartRange, rangeForInterval, windowCandles, type ChartRange } from "../lib/priceLine.ts";

/** How long the market on screen may go without a fresh answer before the screen says it may be out of date. */
const STALE_MS = 10_000;

/** What a note says about an order that traded since the last look. One share has a price, not an average. */
function fillText(order: MarketOrderDto): string {
  const average =
    order.averagePriceCents === null ? "" : `, at ${usd2(order.averagePriceCents)}${order.unitsFilled === 1 ? "" : " on average"}`;
  const what = `${order.side} ${plural(order.units, "share")} at ${usd2(order.limitPriceCents)}`;
  if (order.status === "filled") return `Your order to ${what} has traded${average}.`;
  if (order.status === "cancelled") return `Your order to ${what} was cancelled after ${order.unitsFilled} traded${average}.`;
  const has = order.unitsFilled === 1 ? "has" : "have";
  return `${order.unitsFilled} of the ${order.units} shares in your order to ${order.side} at ${usd2(order.limitPriceCents)} ${has} traded so far${average}.`;
}

/** Every order of the member's, as the notifications fetch them. */
const MY_ORDERS_KEY = ["my-orders", "all"] as const;

/**
 * One line for each waiting order that traded since the last look, while the screen is open. The market lists the
 * member's waiting orders but only their ten latest finished ones, so a waiting order that drops off the list is
 * looked up among all their orders.
 */
function useFillNotes(orders: readonly MarketOrderDto[] | undefined, horse: string) {
  const queryClient = useQueryClient();
  // For each order last seen, in this horse: the shares traded, and whether it was waiting.
  const seen = useRef<{ horse: string; orders: Map<string, { unitsFilled: number; open: boolean }> } | null>(null);
  const [notes, setNotes] = useState<{ key: string; text: string }[]>([]);
  useEffect(() => {
    if (!orders) {
      seen.current = null;
      return;
    }
    const before = seen.current?.horse === horse ? seen.current.orders : null;
    const now = new Map(orders.map((order) => [order.id, { unitsFilled: order.unitsFilled, open: order.status === "open" }]));
    seen.current = { horse, orders: now };
    // Orders placed from the ticket report there; only orders already seen waiting count here.
    if (!before) return;
    const note = (traded: readonly MarketOrderDto[], filledBefore: (id: string) => number | undefined) => {
      const fresh = traded.flatMap((order) => {
        const was = filledBefore(order.id);
        return was === undefined || order.unitsFilled <= was ? [] : [{ key: `${order.id}:${order.unitsFilled}`, text: fillText(order) }];
      });
      if (fresh.length > 0) {
        setNotes((current) => [...current, ...fresh.filter((next) => !current.some((shown) => shown.key === next.key))].slice(-3));
      }
    };
    note(orders, (id) => before.get(id)?.unitsFilled);
    const gone = new Map([...before].filter(([id, order]) => order.open && !now.has(id)).map(([id, order]) => [id, order.unitsFilled]));
    if (gone.size > 0) {
      queryClient
        .fetchQuery({
          queryKey: MY_ORDERS_KEY,
          queryFn: ({ signal }) => api.get<MarketOrderDto[]>("/orders?which=all", { signal, timeoutMs: REQUEST_TIMEOUT_MS }),
          staleTime: 0,
        })
        .then((all) => note(all, (id) => gone.get(id)))
        .catch(() => {});
    }
  }, [orders, horse, queryClient]);
  // Each note goes after a while, or when dismissed.
  useEffect(() => {
    if (notes.length === 0) return;
    const timer = window.setTimeout(() => setNotes((current) => current.slice(1)), 12_000);
    return () => window.clearTimeout(timer);
  }, [notes]);
  const dismiss = (key: string) => setNotes((current) => current.filter((note) => note.key !== key));
  return { notes, dismiss };
}

type FillNotes = ReturnType<typeof useFillNotes>;

/** The notes about orders that traded, floating over the page. */
function FillNoteList({ fills, className, style }: { fills: FillNotes; className?: string; style?: CSSProperties }) {
  return (
    <div role="status" aria-live="polite" className={cx("fixed z-40 flex flex-col gap-2", className)} style={style}>
      {fills.notes.map((note) => (
        <div
          key={note.key}
          className="flex items-start gap-2 rounded-lg border border-term-buy/50 bg-term-raised px-3 py-2.5 text-sm shadow-xl"
        >
          <p className="flex-1 leading-snug">{note.text}</p>
          <button
            type="button"
            onClick={() => fills.dismiss(note.key)}
            className="-m-1.5 grid size-8 shrink-0 cursor-pointer place-items-center rounded text-ink-faint hover:text-ink"
            aria-label="Dismiss"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}

// --- when the market cannot be reached -------------------------------------------------------------

/**
 * Whether the market on screen may be out of date: its last poll failed, or no fresh answer has come for a while (a
 * request that hangs fails only when it times out, and a phone without signal may not even ask). Time the page spends
 * out of sight does not count, so coming back to it does not flash the warning while the next poll is on its way. It
 * looks at the query once a second, so the screen draws again only when the answer changes, not on every poll.
 */
function useStale(queryKey: QueryKey): boolean {
  const queryClient = useQueryClient();
  const [stale, setStale] = useState(false);
  useEffect(() => {
    let visibleSince = Date.now();
    const check = () => {
      const state = queryClient.getQueryState(queryKey);
      if (!state || state.dataUpdatedAt === 0) return setStale(false);
      const late = document.visibilityState === "visible" && Date.now() - Math.max(state.dataUpdatedAt, visibleSince) > STALE_MS;
      setStale(state.status === "error" || late);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") visibleSince = Date.now();
      check();
    };
    check();
    const timer = window.setInterval(check, 1_000);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [queryClient, queryKey]);
  return stale;
}

/** Says so while the market on screen may be out of date. The status area stays on the page, so the words are read out as they appear. */
function StaleNotice({ stale, className }: { stale: boolean; className?: string }) {
  return (
    <div role="status">
      {stale && (
        <p className={cx("flex items-center gap-2 bg-gold-soft leading-snug text-ink", className)}>
          <TriangleAlert className="size-4 shrink-0 text-gold" aria-hidden />
          These prices may be out of date. Trying to reach SodaPop again.
        </p>
      )}
    </div>
  );
}

/**
 * A query's error, kept on screen while the query asks again: asking again after a failure starts a query that never
 * loaded afresh, which clears its error until the next answer. It goes once an answer comes, or for another page.
 */
function useKeptError(error: unknown, answered: boolean, page: string): unknown {
  const [kept, setKept] = useState<{ page: string; error: unknown }>({ page, error: null });
  const shown = answered ? null : (error ?? (kept.page === page ? kept.error : null));
  if (shown !== kept.error || kept.page !== page) setKept({ page, error: shown });
  return shown;
}


// --- what the chart shows, remembered in the browser ------------------------------------------------

const VIEW_VALUES = CHART_VIEWS.map((choice) => choice.value);
const INDICATOR_VALUES = INDICATORS.map((choice) => choice.value);
/** Every set of indicators, in the menu's order and joined by commas, as the browser keeps them. */
const INDICATOR_SETS: readonly string[] = Array.from({ length: 2 ** INDICATOR_VALUES.length }, (_, mask) =>
  INDICATOR_VALUES.filter((_, index) => mask & (2 ** index)).join(","),
);

/** Kept in place of a set of indicators until the member chooses one: the screen's own default then applies. */
const SCREEN_DEFAULT = "default";

/**
 * What the chart shows, and over how long. The line over the past day comes first, as on the front page, and the
 * candles are a menu away. Each candle spans what suits the range: a quarter hour over a day, a day over all time.
 */
function useChartSettings(wide: boolean) {
  const [view, setView] = useRemembered<ChartView>("view", VIEW_VALUES, "line");
  const [range, setRange] = useRemembered<ChartRange>("range", CHART_RANGE_VALUES, "1d");
  // Until the member chooses, candles on a phone come with the shares traded, and on a wide screen with the book value
  // too. The default is read as the screen draws, so it follows a tablet turned past the width where the layouts change.
  const [stored, setStored] = useRemembered<string>("indicators", INDICATOR_SETS, SCREEN_DEFAULT);
  const fallback = wide ? DEFAULT_INDICATORS : PHONE_DEFAULT_INDICATORS;
  const indicators = useMemo(
    () => (stored === SCREEN_DEFAULT ? fallback : INDICATOR_VALUES.filter((value) => stored.split(",").includes(value))),
    [stored, fallback],
  );
  const toggleIndicator = (indicator: Indicator) => {
    const next = indicators.includes(indicator) ? indicators.filter((value) => value !== indicator) : [...indicators, indicator];
    setStored(INDICATOR_VALUES.filter((value) => next.includes(value)).join(","));
  };
  return { view, setView, range, setRange, indicators, toggleIndicator };
}

type ChartSettings = ReturnType<typeof useChartSettings>;

/** The chart's views, as its menu lists them: the line first, then an exchange's charts. */
const VIEW_CHOICES = (["line", "candles", "hollow", "depth", "table"] as const).map((value) => {
  const choice = CHART_VIEWS.find((view) => view.value === value)!;
  return value === "line" ? { ...choice, hint: "The price over the range" } : choice;
});

/** At the end of the range's tabs: what the chart shows and, for candles, what is drawn with them. */
function ChartMenus({ settings }: { settings: ChartSettings }) {
  const { view } = settings;
  return (
    // Each menu lines up with its chip's right edge, and moves in as far as it must to stay on screen (ChoiceMenu).
    <div role="group" aria-label="Chart settings" className="flex items-center gap-1">
      {(view === "candles" || view === "hollow") && (
        <ChoiceMenu
          multiple
          align="right"
          label="Indicators"
          name="Indicators"
          choices={INDICATORS}
          values={settings.indicators}
          onToggle={settings.toggleIndicator}
        />
      )}
      <ChoiceMenu
        align="right"
        label={chartViewShort(view)}
        name="Chart type"
        choices={VIEW_CHOICES}
        value={view}
        onChoose={settings.setView}
      />
    </div>
  );
}

/** Kept once, so a horse without book values hands the chart the same empty list each time. */
const NO_POINTS: readonly ValuePoint[] = [];

/** The range's candles, drawn or set out in a table, with what the member chose to draw with them. */
function RangeCandles({
  settings,
  offering,
  market,
  candles,
}: {
  settings: ChartSettings;
  offering: OfferingDetailDto;
  market: MarketDto;
  candles: MarketCandlesDto;
}) {
  const now = useMinuteClock();
  // The range on screen: the one chosen, once its candles have come.
  const range = rangeForInterval(candles.interval) ?? settings.range;
  const shown = useMemo(() => windowCandles(candles.candles, range, { now }), [candles.candles, range, now]);
  const horse = offering.horse.name;
  // The horse has traded, just not in this range: the candles' own words for no trades at all would be wrong.
  if (shown.length === 0 && candles.candles.length > 0) {
    return (
      <p className="flex flex-1 items-center justify-center px-6 text-center text-sm text-ink-soft">
        No trades in the {chartRange(range).words.toLowerCase()}.
      </p>
    );
  }
  const bookPoints = offering.value?.points ?? NO_POINTS;
  if (settings.view === "table") {
    return (
      <CandleTableView
        candles={shown}
        interval={candles.interval}
        bookPoints={bookPoints}
        horseName={horse}
        indicators={settings.indicators}
      />
    );
  }
  return (
    <CandleChart
      candles={shown}
      interval={candles.interval}
      bookPoints={bookPoints}
      lastPriceCents={market.stats.lastPriceCents}
      horseName={horse}
      style={settings.view === "hollow" ? "hollow" : "candles"}
      indicators={settings.indicators}
    />
  );
}

/**
 * What the chart draws in place of the line, when the member chose something else: the range's candles, or the depth
 * of the book. Nothing for the line, and nothing while the candles load or cannot, so the space says so as it does for
 * the line.
 */
function chartInstead(settings: ChartSettings, offering: OfferingDetailDto, market: MarketDto, chart: ChartData): ReactNode {
  const { view } = settings;
  if (view === "line" || (view !== "depth" && !chart.candles)) return undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col [--chart-surface:var(--color-term-bg)]">
      {view === "depth" ? (
        <DepthChart bids={market.bids} asks={market.asks} horseName={offering.horse.name} />
      ) : (
        <RangeCandles settings={settings} offering={offering} market={market} candles={chart.candles!} />
      )}
    </div>
  );
}

/** The candles as the chart takes them: the depth of the book is never waiting for candles, so never fades for them. */
const chartFor = (settings: ChartSettings, chart: ChartData): ChartData =>
  settings.view === "depth" && chart.loading ? { ...chart, loading: false } : chart;

/** Notices about trading being paused, or closed to people who work with the horse. */
function MarketNotices({ market, className }: { market: MarketDto; className?: string }) {
  return (
    <>
      {market.state === "paused" && market.pause && (
        <Notice tone="warning" className={className} title={market.pause.kind === "race_day" ? "Paused for race day" : "Trading is paused"}>
          <p>{market.pause.note}</p>
          <p className="mt-1">
            Limit orders can still be placed, and any order cancelled. When trading reopens, every order that can trade does, at one price.
          </p>
        </Notice>
      )}
      {market.insiderWindowClosed && market.state !== "paused" && (
        <Notice tone="info" className={className} title="People who work with the horse cannot trade for now">
          The owners chose a race at {market.insiderWindowClosed.track}. Until the result is posted, or the end of the day after the race at
          the latest, nobody who works with the horse may buy or sell: the stable and its staff, the trainer, the vet, the riders, SodaPop
          staff or anyone else who works with it.
        </Notice>
      )}
    </>
  );
}

// --- the desktop screen ---------------------------------------------------------------------------

const priceOrDash = (cents: number | null) => (cents === null ? "–" : usd2(cents));

/** The trading screen's column on a wide screen. */
const PAGE = "mx-auto max-w-[86rem] px-5 pt-6 pb-20 lg:px-8 lg:pt-7";

/** A card on the trading screen: the order book, the ticket, the member's orders. */
const CARD = "rounded-[0.875rem] border border-rule bg-term-panel";

/** The star that puts a horse on the member's watchlist, which their portfolio lists. */
function WatchButton({ slug, horse }: { slug: string; horse: string }) {
  const watchlist = useWatchlist();
  const watching = watchlist.watching(slug);
  return (
    <button
      type="button"
      aria-pressed={watching}
      onClick={() => watchlist.toggle(slug)}
      className="press inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-rule px-3.5 text-[0.8125rem] font-bold whitespace-nowrap text-ink hover:border-ink-faint hover:bg-term-raised aria-pressed:border-ink-faint aria-pressed:bg-term-raised"
    >
      <Star className="size-4" fill={watching ? "currentColor" : "none"} aria-hidden />
      Watch<span className="sr-only"> {horse}</span>
    </button>
  );
}

/** The horse's name and colours, whether its shares trade now, and the ways back to the markets and on to its page. */
function MarketTitle({ offering, market, horseLink }: { offering: OfferingDetailDto; market: MarketDto; horseLink: string }) {
  const horse = offering.horse.name;
  return (
    <div>
      <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-[0.8125rem] font-semibold text-ink-faint">
        <Link to="/markets" className="hover:text-ink">
          Markets
        </Link>
        <ChevronRight className="size-3.5 shrink-0" aria-hidden />
        <span aria-current="page" className="truncate text-ink-soft">
          {horse}
        </span>
      </nav>
      <div className="mt-3 flex items-center gap-3.5">
        <SilksIcon silks={offering.stable.silks} className="h-11 w-auto shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h1 className="text-[1.875rem] leading-tight font-bold tracking-tight text-ink [overflow-wrap:anywhere]">{horse}</h1>
            <StatePill state={market.state} />
          </div>
          <p className="mt-0.5 text-[0.84375rem] text-ink-faint [overflow-wrap:anywhere]">
            {marketTicker(offering.horse.slug)} ·{" "}
            <Link to={`/stables/${offering.stable.slug}`} className="underline-offset-2 hover:text-ink hover:underline">
              {offering.stable.name}
            </Link>{" "}
            ·{" "}
            <Link to={horseLink} className="font-semibold text-ink-soft underline-offset-2 hover:text-ink hover:underline">
              Horse page
            </Link>
          </p>
        </div>
        <WatchButton slug={offering.horse.slug} horse={horse} />
      </div>
    </div>
  );
}

/** The market's figures under the chart, as a brokerage sets out a share's key statistics. */
function KeyStatistics({ market, stale }: { market: MarketDto; stale: boolean }) {
  const headingId = useId();
  const { stats } = market;
  const bid = market.bids[0]?.priceCents ?? null;
  const ask = market.asks[0]?.priceCents ?? null;
  const book = market.bookValuePerShareCents;
  return (
    <section aria-labelledby={headingId} className="mt-9">
      <h2 id={headingId} className="text-[1.1875rem] font-bold tracking-tight text-ink">
        Key statistics
      </h2>
      <dl className={cx("mt-3 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-term-line pt-4 sm:grid-cols-4", FADE, stale && FADED)}>
        <Stat label="Best bid" tone={bid === null ? undefined : "text-term-buy-text"}>
          {priceOrDash(bid)}
        </Stat>
        <Stat label="Best ask" tone={ask === null ? undefined : "text-term-sell-text"}>
          {priceOrDash(ask)}
        </Stat>
        <Stat label="24h high">{priceOrDash(stats.high24hCents)}</Stat>
        <Stat label="24h low">{priceOrDash(stats.low24hCents)}</Stat>
        <Stat label="24h volume">{usd2(stats.volume24hCents)}</Stat>
        <Stat label="24h shares">{count(stats.volume24hUnits)}</Stat>
        <Stat label="24h trades">{count(stats.trades24h)}</Stat>
        <Stat label="Book value" tone={book === null ? undefined : "text-term-book-text"}>
          {priceOrDash(book)}
        </Stat>
      </dl>
    </section>
  );
}

/** A fact about the horse, its label over it. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.78125rem] text-ink-faint">{label}</dt>
      <dd className="mt-0.5 text-[0.9375rem] font-semibold text-ink">{children}</dd>
    </div>
  );
}

/** The horse behind the shares, in a few lines, and the way to everything about it. */
function AboutHorse({ offering, horseLink }: { offering: OfferingDetailDto; horseLink: string }) {
  const headingId = useId();
  const { horse } = offering;
  return (
    <section aria-labelledby={headingId} className="mt-10">
      <h2 id={headingId} className="text-[1.1875rem] font-bold tracking-tight text-ink">
        About {horse.name}
      </h2>
      <p className="mt-3 max-w-[46rem] text-[0.9375rem] leading-relaxed text-ink-soft">{horse.story}</p>
      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-term-line pt-4 sm:grid-cols-3">
        <Fact label="Horse">
          <span className="inline-block first-letter:uppercase">{describeHorse(horse)}</span>
        </Fact>
        <Fact label="Trainer">{horse.trainerName}</Fact>
        <Fact label="Career record">
          <span className="figure">{recordLine(horse.record)}</span>
          <span className="block text-xs font-normal text-ink-faint">starts: wins–seconds–thirds</span>
        </Fact>
      </dl>
      <Link
        to={horseLink}
        className="mt-6 inline-flex h-10 items-center gap-2 rounded-full border border-rule px-4 text-sm font-bold text-ink hover:border-ink-faint hover:bg-term-panel"
      >
        Everything about {horse.name} <ArrowRight className="size-4 shrink-0" aria-hidden />
      </Link>
    </section>
  );
}

type BookView = "book" | "trades";

/** The order book and the latest trades under two tabs, in a card that stays beside the chart. */
function BookCard({
  market,
  onPrice,
  stale,
  className,
}: {
  market: MarketDto;
  onPrice: (cents: number) => void;
  stale: boolean;
  className?: string;
}) {
  const [view, setView] = useRemembered<BookView>("book", ["book", "trades"], "book");
  const baseId = useId();
  const tabs = [
    { value: "book", label: "Order book" },
    { value: "trades", label: "Recent trades" },
  ] as const;
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = view === "book" ? "trades" : "book";
    setView(next);
    document.getElementById(`${baseId}-tab-${next}`)?.focus();
  };
  return (
    <div className={cx("flex min-h-0 flex-col overflow-hidden", CARD, className)}>
      <div role="tablist" aria-label="Order book and recent trades" className="flex gap-5 border-b border-term-line px-4" onKeyDown={onTabKey}>
        {tabs.map((tab) => (
          <button
            key={tab.value}
            id={`${baseId}-tab-${tab.value}`}
            type="button"
            role="tab"
            aria-selected={view === tab.value}
            aria-controls={`${baseId}-panel`}
            tabIndex={view === tab.value ? 0 : -1}
            onClick={() => setView(tab.value)}
            className={cx(
              "-mb-px cursor-pointer border-b-2 pt-3 pb-2.5 text-sm font-bold",
              view === tab.value ? "border-ink text-ink" : "border-transparent text-ink-faint hover:text-ink",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div
        id={`${baseId}-panel`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${view}`}
        className={cx("flex min-h-0 flex-1 flex-col overflow-y-auto", FADE, stale && FADED)}
      >
        {view === "book" ? (
          <OrderBook market={market} onPrice={onPrice} titled={false} />
        ) : (
          <TradeFeed trades={market.trades} titled={false} />
        )}
      </div>
    </div>
  );
}

// --- the phone screen -------------------------------------------------------------------------------

/** "5,380.50": dollars without the sign, as the volume is written in the row of figures. */
const plainDollars = (cents: number) => usd2(cents).replace("$", "");

/** A dash where a figure is missing, read as words. */
function Missing({ words = "none yet" }: { words?: string }) {
  return (
    <>
      <span aria-hidden>–</span>
      <span className="sr-only">{words}</span>
    </>
  );
}

/** The way to the horse's page and the watchlist star, beside the price. */
function PhoneButtons({ offering, horseLink }: { offering: OfferingDetailDto; horseLink: string }) {
  const watchlist = useWatchlist();
  const slug = offering.horse.slug;
  const watching = watchlist.watching(slug);
  const horse = offering.horse.name;
  const iconButton = "press grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-ink hover:bg-term-raised";
  return (
    <div className="-mt-0.5 -mr-1.5 flex items-center">
      <Link to={horseLink} aria-label={`About ${horse}`} className={iconButton}>
        <BookOpen className="size-5" aria-hidden />
      </Link>
      <button type="button" aria-pressed={watching} aria-label={`Watch ${horse}`} onClick={() => watchlist.toggle(slug)} className={iconButton}>
        <Star className="size-5" fill={watching ? "currentColor" : "none"} aria-hidden />
      </button>
    </div>
  );
}

/** One column of the row of figures: two labels, each beside its figure. */
function FigurePair({ rows }: { rows: { label: string; words: string; value: ReactNode; tone?: string }[] }) {
  return (
    <dl className="grid shrink-0 grid-cols-[auto_auto] gap-x-1">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-ink-faint">
            <span aria-hidden>{row.label}</span>
            <span className="sr-only">{row.words}</span>
          </dt>
          <dd className={cx("figure whitespace-nowrap", row.tone ?? "text-ink")}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The market's figures in a row that scrolls sideways, as on the reference
 * screenshots: the day's high and low, the best bid and ask, what traded, and
 * the book value. A fade at the right edge says more is hidden there. Only a
 * row that overflows takes focus, so a keyboard can scroll it.
 */
function PhoneFigures({ market }: { market: MarketDto }) {
  const { stats } = market;
  const row = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState({ scrolls: false, more: false });
  useEffect(() => {
    const element = row.current;
    if (!element) return;
    const measure = () => {
      const scrolls = element.scrollWidth > element.clientWidth + 1;
      const more = scrolls && element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
      setOverflow((current) => (current.scrolls === scrolls && current.more === more ? current : { scrolls, more }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    element.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, []);
  const price = (cents: number | null | undefined) => (cents === null || cents === undefined ? <Missing /> : usd2(cents));
  const bid = market.bids[0]?.priceCents;
  const ask = market.asks[0]?.priceCents;

  return (
    <div className="relative mt-3">
      <div
        ref={row}
        className="relative flex gap-x-12 overflow-x-auto px-3 text-[0.71875rem] leading-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        {...(overflow.scrolls ? { tabIndex: 0, role: "region", "aria-label": "Market figures" } : {})}
      >
        <FigurePair
          rows={[
            { label: "High", words: "Highest price in the last 24 hours", value: price(stats.high24hCents) },
            { label: "Low", words: "Lowest price in the last 24 hours", value: price(stats.low24hCents) },
          ]}
        />
        <FigurePair
          rows={[
            { label: "Bid", words: "Best bid", value: price(bid), tone: bid === undefined ? undefined : "text-term-buy-text" },
            { label: "Ask", words: "Best ask", value: price(ask), tone: ask === undefined ? undefined : "text-term-sell-text" },
          ]}
        />
        <FigurePair
          rows={[
            { label: "Vol (USD)", words: "Traded in the last 24 hours, in US dollars", value: plainDollars(stats.volume24hCents) },
            { label: "Vol (shares)", words: "Shares traded in the last 24 hours", value: count(stats.volume24hUnits) },
          ]}
        />
        <FigurePair
          rows={[
            {
              label: "Book value",
              words: "Book value of a share",
              value: price(market.bookValuePerShareCents),
              tone: market.bookValuePerShareCents === null ? undefined : "text-term-book-text",
            },
            { label: "Trades", words: "Trades in the last 24 hours", value: count(stats.trades24h) },
          ]}
        />
      </div>
      {overflow.more && (
        <div className="pointer-events-none absolute inset-y-0 right-0 w-16 bg-linear-to-l from-term-bg to-transparent" aria-hidden />
      )}
    </div>
  );
}

type MainTab = "charts" | "trade";
type LowerTab = "book" | "trades" | "shares" | "orders";
const LOWER_TABS: readonly LowerTab[] = ["book", "trades", "shares", "orders"];

/** How far up from the bottom of the screen Buy and Sell sit: just over the floating bar. */
const PINNED_BOTTOM = `calc(${NAV_TOP} + 0.75rem)`;

/**
 * Keeps a control that takes keyboard focus clear of what stays on screen over the page: the page scrolls it out
 * from under the top bar and, when they stay on screen too (`tabsStay`), the tabs under it; and from under Buy and
 * Sell and the floating bar at the bottom (`bottom`, a CSS length).
 */
function useScrollPadding(topBar: RefObject<HTMLElement | null>, tabs: RefObject<HTMLElement | null>, tabsStay: boolean, bottom: string) {
  useEffect(() => {
    const root = document.documentElement;
    const bar = topBar.current;
    const under = tabs.current;
    if (!bar || !under) return;
    const measure = () => {
      root.style.scrollPaddingTop = `${bar.offsetHeight + (tabsStay ? under.offsetHeight : 0) + 8}px`;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(under);
    return () => {
      observer.disconnect();
      root.style.scrollPaddingTop = "";
    };
  }, [topBar, tabs, tabsStay]);
  useEffect(() => {
    const root = document.documentElement;
    root.style.scrollPaddingBottom = bottom;
    return () => {
      root.style.scrollPaddingBottom = "";
    };
  }, [bottom]);
}

/**
 * A tab's content draws again only while its tab shows. One out of sight keeps what it last drew, so a poll does not
 * redraw it; it catches up as it shows again.
 */
const TabContent = memo(
  function TabContent({ children }: { shown: boolean; children: ReactNode }) {
    return <>{children}</>;
  },
  (_, next) => !next.shown,
);

/** A change to the ticket, or a way to work one out from the ticket as it stands. */
type TicketChange = Partial<TicketState> | ((current: TicketState) => Partial<TicketState>);

function PhoneScreen({
  offering,
  market,
  chart,
  settings,
  horseLink,
  ticket,
  updateTicket,
  fills,
  stale,
}: {
  offering: OfferingDetailDto;
  market: MarketDto;
  chart: ChartData;
  settings: ChartSettings;
  horseLink: string;
  ticket: TicketState;
  updateTicket: (change: TicketChange) => void;
  fills: FillNotes;
  stale: boolean;
}) {
  const baseId = useId();
  const mainPrefix = `${baseId}-main`;
  const lowerPrefix = `${baseId}-lower`;
  const bookHeadingId = `${baseId}-book`;
  // The tab showing, and how many times the tabs have changed. The parts that glow when a figure changes start afresh
  // each time their tab shows again, so they do not glow for everything that changed while it was out of sight.
  const [shown, setShown] = useState<{ tab: MainTab; times: number }>({ tab: "charts", times: 0 });
  const { tab, times } = shown;
  const [lower, setLower] = useRemembered<LowerTab>("lower", LOWER_TABS, "book");
  const horse = offering.horse.name;
  const openOrders = market.viewer.orders.filter((order) => order.status === "open").length;
  // On a short screen, such as a phone on its side, only the top bar stays on screen at the top, and Buy and Sell sit
  // under the chart, which is no taller than the room between the bars, instead of over the page.
  const short = useShortScreen();
  const pinned = tab === "charts" && !short;
  const topBar = useRef<HTMLDivElement>(null);
  const tabsBar = useRef<HTMLDivElement>(null);
  useScrollPadding(topBar, tabsBar, !short, pinned ? `calc(${PINNED_BOTTOM} + 3rem)` : `calc(${NAV_TOP} + 0.5rem)`);

  // The handlers given to the book stay the same from one poll to the next, so the book need not draw again for them.
  // They read the market as it is when they run.
  const latestMarket = useRef(market);
  useLayoutEffect(() => {
    latestMarket.current = market;
  });

  // Each tab opens at its top. When the control that switched tabs goes with the old tab, focus moves to the new tab.
  // The ticket takes its price from the book as it opens, unless the member has chosen one.
  const showTab = useCallback(
    (next: MainTab, moveFocus = false) => {
      if (next !== tab) {
        if (next === "trade") {
          updateTicket((current) => (current.priceChosen ? {} : { priceCents: suggestedPrice(latestMarket.current, current.side) }));
        }
        setShown((current) => ({ tab: next, times: current.times + 1 }));
      }
      window.scrollTo({ top: 0, behavior: "instant" });
      if (moveFocus) document.getElementById(`${mainPrefix}-${next}`)?.focus({ preventScroll: true });
    },
    [tab, mainPrefix, updateTicket],
  );
  const pickSide = (side: OrderSide) => {
    updateTicket((current) => ({ side, ...(current.priceChosen ? {} : { priceCents: suggestedPrice(market, side) }) }));
    showTab("trade", true);
  };
  const choosePrice = useCallback((cents: number) => updateTicket({ priceCents: cents, priceChosen: true, type: "limit" }), [updateTicket]);
  const priceFromChartsBook = useCallback(
    (cents: number) => {
      choosePrice(cents);
      showTab("trade", true);
    },
    [choosePrice, showTab],
  );
  const priceFromTradeBook = useCallback(
    (cents: number) => {
      choosePrice(cents);
      // Up to the ticket: gliding, unless the reader asked for less motion (an explicit glide ignores the page's own setting).
      const lessMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: lessMotion ? "instant" : "smooth" });
    },
    [choosePrice],
  );

  // With forced colours, where their fill cannot show, Buy and Sell keep a border.
  const buySell = (
    <>
      <button
        type="button"
        onClick={() => pickSide("buy")}
        className="press h-9 flex-1 cursor-pointer rounded-md bg-term-buy text-sm font-semibold text-term-bg inset-ring inset-ring-ink/25 hover:brightness-110 forced-colors:border"
      >
        Buy
      </button>
      <button
        type="button"
        onClick={() => pickSide("sell")}
        className="press h-9 flex-1 cursor-pointer rounded-md bg-term-sell-text text-sm font-semibold text-term-bg inset-ring inset-ring-ink/25 hover:brightness-110 forced-colors:border"
      >
        Sell
      </button>
    </>
  );

  return (
    <>
      <div ref={topBar} className="sticky top-0 z-30 bg-term-bg">
        <PhoneTopBar
          market={{ slug: offering.horse.slug, horseName: horse, stableName: offering.stable.name, stats: market.stats, stale }}
          horseLink={horseLink}
        />
      </div>
      {/* Stays on screen under the top bar, except on a short screen. */}
      <div ref={tabsBar} className={cx("z-30 bg-term-bg", short ? "relative" : "sticky top-15")}>
        <UnderlineTabs
          fill
          label="Charts or trade"
          tabs={[
            { value: "charts", label: "Charts" },
            { value: "trade", label: "Trade" },
          ]}
          value={tab}
          onChange={(next) => showTab(next)}
          idPrefix={mainPrefix}
          panelId={`${mainPrefix}-panel`}
          // As on the reference: labels as large as the tabs further down, centred 26px under the bar, and a 2px underline.
          className="[&>[role=tab]]:pt-4 [&>[role=tab]]:pb-3 [&>[role=tab]]:text-sm [&>span]:h-0.5"
        />
        {/* Takes no room until the market cannot be reached, and then shows on both tabs. */}
        <StaleNotice stale={stale} className="px-3 py-2 text-xs" />
      </div>

      <main
        id="trade-main"
        className={cx("w-full flex-1", !pinned && NAV_CLEARANCE)}
        style={pinned ? { paddingBottom: `calc(${PINNED_BOTTOM} + 2.25rem + 1.5rem)` } : undefined}
      >
        <h1 className="sr-only">
          {horse}: shares, priced in US dollars ({marketTicker(offering.horse.slug)})
        </h1>
        <div id={`${mainPrefix}-panel`} role="tabpanel" aria-labelledby={`${mainPrefix}-${tab}`}>
          <div hidden={tab !== "charts"}>
            <TabContent shown={tab === "charts"}>
              {/* As tall in every view, so the tabs below stay where they are. On a short screen the chart fits between the
                  top bar and the floating bar with room to spare, its plot taking what the legend and key leave. */}
              <div className="px-3 pt-3.5">
                <PriceAndChart
                  key={times}
                  lastCents={market.stats.lastPriceCents}
                  dayAgoCents={market.stats.priceDayAgoCents}
                  bookValueCents={market.bookValuePerShareCents}
                  chart={chartFor(settings, chart)}
                  range={settings.range}
                  onRange={settings.setRange}
                  label={`${horse}’s price`}
                  chartClassName="h-[19rem] [--chart-min:12rem]"
                  chartStyle={
                    short
                      ? ({
                          height: `min(19rem, max(9rem, calc(100dvh - 3.75rem - ${NAV_TOP} - 1rem)))`,
                          "--chart-min": "0px",
                        } as CSSProperties)
                      : undefined
                  }
                  priceEnd={<PhoneButtons offering={offering} horseLink={horseLink} />}
                  instead={chartInstead(settings, offering, market, chart)}
                  tabsEnd={<ChartMenus settings={settings} />}
                  stale={stale}
                  flash
                />
              </div>
              <div className={cx(FADE, stale && FADED)}>
                <PhoneFigures market={market} />
              </div>
              <MarketNotices market={market} className="mx-3 mt-4 px-3! py-2.5! text-[0.8125rem]!" />
              {short && <div className="flex gap-4 px-5 pt-3 pb-1">{buySell}</div>}

              <div>
                <UnderlineTabs
                  label="Book, trades and your orders"
                  tabs={[
                    { value: "book", label: "Order book" },
                    { value: "trades", label: "Recent trades" },
                    { value: "shares", label: "My shares" },
                    { value: "orders", label: "Open orders", count: openOrders },
                  ]}
                  value={lower}
                  onChange={setLower}
                  idPrefix={lowerPrefix}
                  panelId={`${lowerPrefix}-panel`}
                  // Smaller labels and gaps than the tabs elsewhere, so all four fit across a phone, and a 2px underline.
                  className="gap-4! px-3! [&>[role=tab]]:text-sm [&>span]:h-0.5"
                />
                <div
                  id={`${lowerPrefix}-panel`}
                  role="tabpanel"
                  aria-labelledby={`${lowerPrefix}-${lower}`}
                  className={cx(FADE, stale && (lower === "book" || lower === "trades") && FADED)}
                >
                  {lower === "book" ? (
                    <PairBook key={`${offering.id}-${times}`} market={market} onPrice={priceFromChartsBook} />
                  ) : lower === "trades" ? (
                    <TradeFeed key={`${offering.id}-${times}`} trades={market.trades} titled={false} />
                  ) : lower === "shares" ? (
                    <SharesPanel market={market} />
                  ) : (
                    <OpenOrdersPanel market={market} horseName={horse} />
                  )}
                </div>
              </div>
            </TabContent>
          </div>

          <div hidden={tab !== "trade"}>
            <TabContent shown={tab === "trade"}>
              <MarketNotices market={market} className="mx-3 mt-3 px-3! py-2.5! text-[0.8125rem]!" />
              <Ticket key={offering.id} offering={offering} market={market} state={ticket} onState={updateTicket} />
              <section aria-labelledby={bookHeadingId} className="mt-2 border-t border-term-line">
                <h2 id={bookHeadingId} className="px-3 pt-3 font-sans text-sm font-semibold tracking-normal">
                  Order book
                </h2>
                <div className={cx(FADE, stale && FADED)}>
                  <PairBook key={`${offering.id}-${times}`} market={market} levels={6} onPrice={priceFromTradeBook} />
                </div>
              </section>
            </TabContent>
          </div>
        </div>

        {pinned && (
          // Solid, 36px tall with a light rim, 16px apart and 20px from the sides, 12px over the floating bar.
          <div className="fixed inset-x-5 z-30 flex gap-4" style={{ bottom: PINNED_BOTTOM }}>
            {buySell}
          </div>
        )}

        <FillNoteList fills={fills} className="inset-x-3" style={{ bottom: pinned ? `calc(${PINNED_BOTTOM} + 3.25rem)` : PINNED_BOTTOM }} />
      </main>

      <BottomNav active="trade" />
    </>
  );
}

// --- the page -----------------------------------------------------------------------------------------

const FRESH_TICKET: TicketState = { side: "buy", type: "limit", priceCents: null, priceChosen: false };

export function Trade() {
  useTerminalPage();
  const wide = useWideScreen();
  const extraWide = useExtraWideScreen();
  const { slug = "" } = useParams();
  const invite = useSearchParams()[0].get("invite");
  const inviteQuery = invite ? `invite=${encodeURIComponent(invite)}` : "";
  const queryClient = useQueryClient();

  // Each request gives up after a while, and stops when react-query no longer needs it.
  const offeringQuery = useQuery({
    queryKey: ["offering", slug, invite],
    queryFn: ({ signal }) =>
      api.get<OfferingDetailDto>(`/offerings/${slug}${inviteQuery ? `?${inviteQuery}` : ""}`, { signal, timeoutMs: REQUEST_TIMEOUT_MS }),
  });
  const offering = offeringQuery.data;
  const active = offering?.status === "active";

  const marketKey = useMemo(() => ["market", slug, invite], [slug, invite]);
  const marketQuery = useQuery({
    queryKey: marketKey,
    queryFn: ({ signal }) =>
      api.get<MarketDto>(`/offerings/${slug}/market${inviteQuery ? `?${inviteQuery}` : ""}`, { signal, timeoutMs: REQUEST_TIMEOUT_MS }),
    enabled: active,
    // A market that is off stays off, and a refusal before anything was shown is not asked again by itself. Otherwise
    // the polls go on through failures, so the screen comes back by itself once SodaPop can be reached.
    refetchInterval: (query) => {
      const { data, error } = query.state;
      if (data?.state === "off") return false;
      if (!data && error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
      return POLL_MS;
    },
  });
  const market = marketQuery.data;
  const trading = market && market.state !== "off" ? market : null;
  const stale = useStale(marketKey);

  const settings = useChartSettings(wide);
  const candlesQuery = useRangeCandles(slug, invite, settings.range, Boolean(trading));
  // The last range's candles stand in only while the new range's first answer is on its way. Once the new range fails,
  // its error stays on screen through the retries until candles come, rather than the last range greying back in.
  const candlesError = useKeptError(
    candlesQuery.error,
    candlesQuery.data !== undefined && !candlesQuery.isPlaceholderData,
    `${slug}?${inviteQuery}&${settings.range}`,
  );
  const chart: ChartData = {
    candles: candlesError && candlesQuery.isPlaceholderData ? undefined : candlesQuery.data,
    loading: candlesQuery.isPlaceholderData && !candlesError,
    error: candlesError,
    retry: candlesQuery.refetch,
  };
  // A new trade redraws the last candle. The first price seen is already in the candles being loaded.
  const lastTradedAt = trading?.stats.lastTradedAt ?? null;
  const seenTradeAt = useRef<string | null>(null);
  useEffect(() => {
    if (lastTradedAt && seenTradeAt.current && lastTradedAt !== seenTradeAt.current) {
      void queryClient.invalidateQueries({ queryKey: ["candles", slug] });
    }
    seenTradeAt.current = lastTradedAt;
  }, [lastTradedAt, queryClient, slug]);
  // The book value over the chart comes with each poll of the market, and the line the chart draws from the
  // offering's history of it, which is fetched once. So when the polled figure moves from one known value to
  // another, that history is fetched again and the two agree. The first value seen for a horse is already in it.
  const bookValue = trading?.bookValuePerShareCents ?? null;
  const seenBookValue = useRef<{ slug: string; cents: number } | null>(null);
  useEffect(() => {
    if (bookValue === null) return;
    const seen = seenBookValue.current;
    if (seen && seen.slug === slug && seen.cents !== bookValue) {
      void queryClient.invalidateQueries({ queryKey: ["offering", slug] });
    }
    seenBookValue.current = { slug, cents: bookValue };
  }, [bookValue, queryClient, slug]);

  // Trade, on the phone's floating bar, comes back to this market.
  const tradable = Boolean(trading);
  useEffect(() => {
    if (tradable) rememberLastMarket(slug);
  }, [tradable, slug]);

  const [ticket, setTicket] = useState<TicketState>(FRESH_TICKET);
  // A different horse starts a fresh ticket, as the page draws and before the ticket does: the ticket takes its price
  // from the book in an effect, and a reset in an effect of this page would run after it and wipe that price for good.
  const [ticketFor, setTicketFor] = useState(slug);
  if (ticketFor !== slug) {
    setTicketFor(slug);
    setTicket(FRESH_TICKET);
  }
  // The same from one render to the next, so the parts it is handed need not draw again.
  const updateTicket = useCallback(
    (change: TicketChange) => setTicket((current) => ({ ...current, ...(typeof change === "function" ? change(current) : change) })),
    [],
  );
  const chooseBookPrice = useCallback(
    (cents: number) => updateTicket({ priceCents: cents, priceChosen: true, type: "limit" }),
    [updateTicket],
  );

  const fills = useFillNotes(trading?.viewer.signedIn ? trading.viewer.orders : undefined, slug);

  const last = trading?.stats.lastPriceCents ?? null;
  useTitle(offering ? `${last === null ? "" : `${usd2(last)} `}${marketTicker(offering.horse.slug)} · ${offering.horse.name}` : "Trade");

  const horseLink = `/horses/${slug}${inviteQuery ? `?${inviteQuery}` : ""}`;
  const page = `${slug}?${inviteQuery}`;
  const offeringError = useKeptError(offeringQuery.error, offering !== undefined, page);
  const marketError = useKeptError(marketQuery.error, market !== undefined, page);

  const skipLink = (
    <a
      href="#trade-main"
      className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-ink focus:px-3 focus:py-2 focus:text-term-bg"
    >
      Skip to the market
    </a>
  );

  // The frame around a page that has no market to show: loading, not found, or not trading here. A wide screen has the
  // site's own header and footer, as every other page there does, and the column the market comes into, so nothing
  // moves sideways as it comes.
  const shell = (content: ReactNode) =>
    wide ? (
      <SiteFrame>
        <div className={PAGE}>{content}</div>
      </SiteFrame>
    ) : (
      <div className="terminal flex min-h-dvh flex-col bg-term-bg">
        {skipLink}
        <div className="sticky top-0 z-30 bg-term-bg">
          <PhoneTopBar title={offering?.horse.name ?? "Trade"} horseLink={horseLink} />
        </div>
        <main id="trade-main" className={cx("w-full flex-1", NAV_CLEARANCE)}>
          {content}
        </main>
        <BottomNav active="trade" />
      </div>
    );

  if ((!offering && !offeringError) || (active && !market && !marketError)) {
    return shell(
      <div className="flex min-h-[50vh] items-center justify-center">
        <Spinner label="Loading the market" />
      </div>,
    );
  }
  if (!offering) {
    const missing = offeringError instanceof ApiError && offeringError.status === 404;
    return shell(
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-semibold">
          {missing ? "That horse could not be found" : "The market could not be loaded"}
        </h1>
        {!missing && <ErrorNotice error={offeringError} className="mt-4 text-left" />}
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {!missing && <TryAgain retry={offeringQuery.refetch} />}
          <LinkButton to="/horses" variant="secondary">
            See the horses
          </LinkButton>
        </div>
      </div>,
    );
  }
  // The market could not be fetched: that says nothing about whether the horse trades here. The polls go on meanwhile.
  if (active && !market) {
    return shell(
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-semibold">The market could not be loaded</h1>
        <ErrorNotice error={marketError} className="mt-4 text-left" />
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <TryAgain retry={marketQuery.refetch} />
          <LinkButton to={horseLink} variant="secondary">
            Back to {offering.horse.name}
          </LinkButton>
        </div>
      </div>,
    );
  }
  if (!trading) {
    return shell(
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-semibold">{offering.horse.name}&rsquo;s shares do not trade here</h1>
        <p className="mt-3 text-ink-soft">
          {market?.offReason ??
            (offering.status === "live"
              ? "The offering is still open. Shares can change hands once it closes and the horse is racing."
              : "Shares in this horse are not on the practice market.")}
        </p>
        <LinkButton to={horseLink} variant="secondary" className="mt-6">
          Back to {offering.horse.name}
        </LinkButton>
      </div>,
    );
  }

  if (!wide) {
    return (
      <div className="terminal flex min-h-dvh flex-col bg-term-bg">
        {skipLink}
        <PhoneScreen
          offering={offering}
          market={trading}
          chart={chart}
          settings={settings}
          horseLink={horseLink}
          ticket={ticket}
          updateTicket={updateTicket}
          fills={fills}
          stale={stale}
        />
      </div>
    );
  }

  // As a brokerage lays out a share: the price and its line, the figures and the horse down the left; the order book
  // beside them on a screen wide enough, under the figures on a narrower one; and the ticket on the right, staying on
  // screen as the page scrolls.
  const horse = offering.horse.name;
  return (
    <SiteFrame>
      <div className={PAGE}>
        <div className="grid grid-cols-[minmax(0,1fr)_22.5rem] gap-8 xl:grid-cols-[minmax(0,1fr)_18.75rem_21.25rem] xl:gap-6">
          <div className="min-w-0">
            <MarketTitle offering={offering} market={trading} horseLink={horseLink} />
            <StaleNotice stale={stale} className="mt-4 rounded-md px-3 py-2 text-sm" />
            <MarketNotices market={trading} className="mt-4" />
            <div className="mt-5">
              <PriceAndChart
                lastCents={trading.stats.lastPriceCents}
                dayAgoCents={trading.stats.priceDayAgoCents}
                bookValueCents={trading.bookValuePerShareCents}
                chart={chartFor(settings, chart)}
                range={settings.range}
                onRange={settings.setRange}
                label={`${horse}’s price`}
                chartClassName="h-[21rem]"
                instead={chartInstead(settings, offering, trading, chart)}
                tabsEnd={<ChartMenus settings={settings} />}
                stale={stale}
                flash
              />
            </div>
            <KeyStatistics market={trading} stale={stale} />
            {!extraWide && (
              // Each as tall as the book of eleven prices a side, the trades scrolling within theirs.
              <div className={cx("mt-8 grid grid-cols-2 gap-4", FADE, stale && FADED)}>
                <div className={cx("flex h-[39rem] flex-col overflow-hidden", CARD)}>
                  <OrderBook market={trading} onPrice={chooseBookPrice} />
                </div>
                <div className={cx("flex h-[39rem] flex-col overflow-hidden", CARD)}>
                  <TradeFeed trades={trading.trades} />
                </div>
              </div>
            )}
            <div className={cx("mt-8 overflow-hidden", CARD)}>
              <MyOrders market={trading} horseName={horse} />
            </div>
            <AboutHorse offering={offering} horseLink={horseLink} />
          </div>

          {extraWide && (
            <BookCard
              market={trading}
              onPrice={chooseBookPrice}
              stale={stale}
              className="sticky top-24 h-[min(46rem,calc(100dvh-7rem))] self-start"
            />
          )}
          {/* No taller than the screen under the header, so the button that sends an order is always in reach. */}
          <div className="sticky top-24 self-start">
            <div className={cx("max-h-[calc(100dvh-7rem)] overflow-y-auto", CARD)}>
              <Ticket key={offering.id} offering={offering} market={trading} state={ticket} onState={updateTicket} roomy />
            </div>
          </div>
        </div>
        <FillNoteList fills={fills} className="right-4 bottom-4 w-[min(24rem,calc(100vw-1rem))]" />
      </div>
    </SiteFrame>
  );
}
