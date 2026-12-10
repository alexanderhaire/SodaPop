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

import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ArrowDownRight, ArrowUpRight, BookOpen, ChevronDown, CirclePause, CirclePlay, Star, X } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router";
import {
  CANDLE_INTERVALS,
  type CandleInterval,
  type MarketCandlesDto,
  type MarketDto,
  type MarketOrderDto,
  type MarketSummaryDto,
  type OfferingDetailDto,
} from "@sodapop/shared";
import { useTitle } from "../components/Layout.tsx";
import { BottomNav, DesktopTopBar, NAV_CLEARANCE, NAV_TOP, PhoneTopBar } from "../components/trade/AppChrome.tsx";
import { OrderBook, PairBook, TradeFeed } from "../components/trade/Book.tsx";
import {
  Change,
  ChangePercent,
  dayChange,
  direction,
  marketTicker,
  POLL_MS,
  rememberLastMarket,
  useRemembered,
  useTerminalPage,
  useWatchlist,
  useWideScreen,
} from "../components/trade/common.tsx";
import { UnderlineTabs } from "../components/trade/controls.tsx";
import { MyOrders, OpenOrdersPanel, SharesPanel } from "../components/trade/Orders.tsx";
import {
  CandleChart,
  CandleTableView,
  CHART_VIEWS,
  ChartControls,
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
import { count, plural, usd2 } from "../lib/format.ts";

/** One line for each waiting order that traded since the last look, while the screen is open. */
function useFillNotes(orders: readonly MarketOrderDto[] | undefined) {
  const seen = useRef<Map<string, number> | null>(null);
  const [notes, setNotes] = useState<{ key: string; text: string }[]>([]);
  useEffect(() => {
    if (!orders) return;
    const before = seen.current;
    seen.current = new Map(orders.map((order) => [order.id, order.unitsFilled]));
    // Orders placed from the ticket report there; only orders already seen waiting count here.
    if (!before) return;
    const fresh = orders.flatMap((order) => {
      const was = before.get(order.id);
      if (was === undefined || order.unitsFilled <= was) return [];
      const what = `${order.side} ${plural(order.units, "share")} at ${usd2(order.limitPriceCents)}`;
      const average = order.averagePriceCents === null ? "" : `, at ${usd2(order.averagePriceCents)} on average`;
      const text =
        order.status === "filled"
          ? `Your order to ${what} has traded${average}.`
          : `${order.unitsFilled} of your order to ${what} ${order.unitsFilled === 1 ? "has" : "have"} traded so far${average}.`;
      return [{ key: `${order.id}:${order.unitsFilled}`, text }];
    });
    if (fresh.length > 0) setNotes((current) => [...current, ...fresh].slice(-3));
  }, [orders]);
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

/** A glow on a figure when it changes, in the direction it moved. */
function useFlash(value: number | null): { direction: "up" | "down"; key: number } | null {
  const previous = useRef(value);
  const [flash, setFlash] = useState<{ direction: "up" | "down"; key: number } | null>(null);
  useEffect(() => {
    if (previous.current !== null && value !== null && value !== previous.current) {
      setFlash({ direction: value > previous.current ? "up" : "down", key: Date.now() });
    }
    previous.current = value;
  }, [value]);
  return flash;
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

function useChartSettings(wide: boolean) {
  const [view, setView] = useRemembered<ChartView>("chart", VIEW_VALUES, "candles");
  const [interval, setCandleInterval] = useRemembered<CandleInterval>("interval", Object.keys(CANDLE_INTERVALS) as CandleInterval[], "6h");
  // Until the member chooses, a phone draws the shares traded with the price and a wide screen adds the book value.
  // The default is read as the screen draws, so it follows a tablet turned past the width where the layouts change.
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
  return { view, setView, interval, setCandleInterval, indicators, toggleIndicator };
}

type ChartSettings = ReturnType<typeof useChartSettings>;

function Controls({ settings }: { settings: ChartSettings }) {
  return (
    <ChartControls
      view={settings.view}
      onView={settings.setView}
      interval={settings.interval}
      onInterval={settings.setCandleInterval}
      indicators={settings.indicators}
      onToggleIndicator={settings.toggleIndicator}
    />
  );
}

/** The chart the member chose: candles or a line, the depth of the book, or the candles as a table. */
function ChartArea({
  settings,
  offering,
  market,
  candles,
}: {
  settings: ChartSettings;
  offering: OfferingDetailDto;
  market: MarketDto;
  candles: MarketCandlesDto | undefined;
}) {
  const { view } = settings;
  if (view === "depth") return <DepthChart bids={market.bids} asks={market.asks} horseName={offering.horse.name} />;
  if (!candles) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner label="Loading the chart" />
      </div>
    );
  }
  const bookPoints = offering.value?.points ?? [];
  if (view === "table") {
    return (
      <CandleTableView candles={candles.candles} interval={candles.interval} bookPoints={bookPoints} horseName={offering.horse.name} />
    );
  }
  return (
    <CandleChart
      candles={candles.candles}
      interval={candles.interval}
      bookPoints={bookPoints}
      lastPriceCents={market.stats.lastPriceCents}
      horseName={offering.horse.name}
      style={view}
      indicators={settings.indicators}
    />
  );
}

/** Notices about trading being paused, or closed to people who work with the horse. */
function MarketNotices({ market, className }: { market: MarketDto; className?: string }) {
  return (
    <>
      {market.state === "paused" && market.pause && (
        <Notice tone="warning" className={className} title={market.pause.kind === "race_day" ? "Paused for race day" : "Trading is paused"}>
          <p>{market.pause.note}</p>
          <p className="mt-1">
            Orders can still be placed and cancelled. When trading reopens, every order that can trade does, at one price.
          </p>
        </Notice>
      )}
      {market.insiderWindowClosed && market.state !== "paused" && (
        <Notice tone="info" className={className} title="People who work with the horse cannot trade for now">
          The owners chose a race at {market.insiderWindowClosed.track}. Until the result is posted, the stable, its staff, the trainer, the
          vet and the riders may not buy or sell.
        </Notice>
      )}
    </>
  );
}

// --- the desktop screen ---------------------------------------------------------------------------

function MarketPicker({
  slug,
  horseName,
  stableName,
  markets,
}: {
  slug: string;
  horseName: string;
  stableName: string;
  markets: MarketSummaryDto[] | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const baseId = useId();
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const wanted = search.trim().toLowerCase();
  const shown = (markets ?? []).filter(
    (entry) => wanted === "" || `${entry.horseName} ${entry.stableName} ${marketTicker(entry.slug)}`.toLowerCase().includes(wanted),
  );

  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={`${baseId}-list`}
        onClick={() => setOpen((value) => !value)}
        className="-mx-2 flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1 text-left hover:bg-paper-deep"
      >
        <span
          className="grid size-8 shrink-0 place-items-center rounded-full bg-cherry-soft font-display text-sm font-semibold text-cherry"
          aria-hidden
        >
          {horseName.slice(0, 1)}
        </span>
        <span className="min-w-0">
          <span className="flex items-center gap-1 text-base leading-tight font-semibold">
            <span className="sr-only">Markets. Now showing </span>
            {marketTicker(slug)}
            <ChevronDown className={cx("size-4 text-ink-faint transition-transform", open && "rotate-180")} aria-hidden />
          </span>
          <span className="block truncate text-xs text-ink-faint">
            {horseName} · {stableName}
          </span>
        </span>
      </button>
      {open && (
        <div
          id={`${baseId}-list`}
          className="absolute top-full left-0 z-40 mt-2 w-[26rem] max-w-[calc(100vw-1rem)] rounded-md border border-rule bg-term-panel shadow-2xl"
        >
          <div className="border-b border-term-line p-2">
            <label htmlFor={`${baseId}-search`} className="sr-only">
              Search the markets
            </label>
            <input
              id={`${baseId}-search`}
              type="search"
              autoFocus
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search horses"
              className="w-full rounded-md border border-rule bg-term-bg px-3 py-1.5 text-sm placeholder:text-ink-faint focus:border-ink-faint focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-[1fr_6rem_6rem] px-3 pt-2 pb-1 text-[0.7rem] font-semibold text-ink-faint" aria-hidden>
            <span>Market</span>
            <span className="text-right">Price</span>
            <span className="text-right">24h change</span>
          </div>
          {!markets ? (
            <p className="px-3 py-2 text-sm text-ink-soft">Loading…</p>
          ) : shown.length === 0 ? (
            <p className="px-3 py-2 text-sm text-ink-soft">{markets.length === 0 ? "None right now." : "No horse matches."}</p>
          ) : (
            <ul className="max-h-80 overflow-y-auto pb-1">
              {shown.map((entry) => (
                <li key={entry.offeringId}>
                  <Link
                    to={`/horses/${entry.slug}/trade`}
                    aria-current={entry.slug === slug ? "page" : undefined}
                    onClick={() => setOpen(false)}
                    className={cx(
                      "grid grid-cols-[1fr_6rem_6rem] items-center px-3 py-2 hover:bg-paper-deep",
                      entry.slug === slug && "bg-term-raised",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{marketTicker(entry.slug)}</span>
                      <span className="block truncate text-xs text-ink-faint">
                        {entry.horseName}
                        {entry.state === "paused" && " · paused"}
                      </span>
                    </span>
                    <span className="figure text-right text-sm">
                      {entry.stats.lastPriceCents === null ? "–" : usd2(entry.stats.lastPriceCents)}
                    </span>
                    <span className="text-right">
                      <ChangePercent stats={entry.stats} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function Figure({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cx("min-w-0", className)}>
      <dt className="text-[0.7rem] text-ink-faint">{label}</dt>
      <dd className="figure mt-0.5 text-sm whitespace-nowrap">{children}</dd>
    </div>
  );
}

function MarketHeader({ offering, market, picker }: { offering: OfferingDetailDto; market: MarketDto; picker: ReactNode }) {
  const { stats } = market;
  const flash = useFlash(stats.lastPriceCents);
  const change = dayChange(stats);
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-3 border-b border-term-line bg-term-panel px-4 py-2">
      <h1 className="sr-only">
        {offering.horse.name}: shares, priced in US dollars ({marketTicker(offering.horse.slug)})
      </h1>
      {picker}
      <p
        key={flash?.key ?? 0}
        className={cx(
          "figure -mx-1 rounded px-1 text-xl font-semibold",
          flash?.direction === "up" && "flash-up",
          flash?.direction === "down" && "flash-down",
          change && change.cents > 0 && "text-term-buy-text",
          change && change.cents < 0 && "text-term-sell-text",
        )}
      >
        <span className="sr-only">Last price </span>
        {stats.lastPriceCents === null ? "–" : usd2(stats.lastPriceCents)}
      </p>
      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        <Figure label="24h change">
          <Change stats={stats} />
        </Figure>
        <Figure label="24h volume">{usd2(stats.volume24hCents)}</Figure>
        <Figure label="24h shares">{count(stats.volume24hUnits)}</Figure>
        <Figure label="24h high">{stats.high24hCents === null ? "–" : usd2(stats.high24hCents)}</Figure>
        <Figure label="24h low">{stats.low24hCents === null ? "–" : usd2(stats.low24hCents)}</Figure>
        <Figure label="Book value">
          <span className="text-term-book-text">{market.bookValuePerShareCents === null ? "–" : usd2(market.bookValuePerShareCents)}</span>
        </Figure>
      </dl>
      <p className="ml-auto">
        {market.state === "open" ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-turf/40 bg-turf-soft px-2.5 py-0.5 text-xs font-semibold text-turf-deep">
            <CirclePlay className="size-3" aria-hidden /> Trading
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-gold/45 bg-gold-soft px-2.5 py-0.5 text-xs font-semibold text-gold">
            <CirclePause className="size-3" aria-hidden /> Paused
          </span>
        )}
      </p>
    </div>
  );
}

function ChartPanel({
  settings,
  offering,
  market,
  candles,
}: {
  settings: ChartSettings;
  offering: OfferingDetailDto;
  market: MarketDto;
  candles: MarketCandlesDto | undefined;
}) {
  return (
    <section aria-label="Charts" className="flex min-h-0 flex-col bg-term-panel [--chart-surface:var(--color-term-panel)]">
      <div className="border-b border-term-line px-3 py-1">
        <Controls settings={settings} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <ChartArea settings={settings} offering={offering} market={market} candles={candles} />
      </div>
    </section>
  );
}

type BookView = "book" | "trades";

function BookPanel({ market, onPrice }: { market: MarketDto; onPrice: (cents: number) => void }) {
  const [view, setView] = useRemembered<BookView>("book", ["book", "trades"], "book");
  const baseId = useId();
  const tabs = [
    { value: "book", label: "Order book" },
    { value: "trades", label: "Trades" },
  ] as const;
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = view === "book" ? "trades" : "book";
    setView(next);
    document.getElementById(`${baseId}-tab-${next}`)?.focus();
  };
  return (
    <div className="flex min-h-0 flex-col bg-term-panel">
      <div role="tablist" aria-label="Order book and trades" className="flex gap-4 border-b border-term-line px-3" onKeyDown={onTabKey}>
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
              "-mb-px cursor-pointer border-b-2 py-2 text-sm font-semibold",
              view === tab.value ? "border-ink text-ink" : "border-transparent text-ink-faint hover:text-ink",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div id={`${baseId}-panel`} role="tabpanel" aria-labelledby={`${baseId}-tab-${view}`} className="flex min-h-0 flex-1 flex-col">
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

/** The last price, large, with its change over 24 hours, the way to the horse's page, and the watchlist star. */
function PhonePrice({ offering, market, horseLink }: { offering: OfferingDetailDto; market: MarketDto; horseLink: string }) {
  const { stats } = market;
  const flash = useFlash(stats.lastPriceCents);
  const change = dayChange(stats);
  const way = direction(change?.cents);
  const watchlist = useWatchlist();
  const slug = offering.horse.slug;
  const watching = watchlist.watching(slug);
  const horse = offering.horse.name;
  const iconButton = "press grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-ink hover:bg-term-raised";
  return (
    <div className="px-3 pt-3.5">
      <div className="flex items-center justify-between gap-3">
        <p
          key={flash?.key ?? 0}
          className={cx(
            "figure -mx-1 min-w-0 rounded px-1 text-[2rem] leading-10 text-ink",
            flash?.direction === "up" && "flash-up",
            flash?.direction === "down" && "flash-down",
          )}
        >
          <span className="sr-only">Last price </span>
          {stats.lastPriceCents === null ? <Missing words="no trades yet" /> : usd2(stats.lastPriceCents)}
        </p>
        <div className="-mr-1.5 flex items-center">
          <Link to={horseLink} aria-label={`About ${horse}`} className={iconButton}>
            <BookOpen className="size-5" aria-hidden />
          </Link>
          <button
            type="button"
            aria-pressed={watching}
            aria-label={`Watch ${horse}`}
            onClick={() => watchlist.toggle(slug)}
            className={iconButton}
          >
            <Star className="size-5" fill={watching ? "currentColor" : "none"} aria-hidden />
          </button>
        </div>
      </div>
      <p
        className={cx(
          "figure mt-px flex items-center gap-px pl-0.5 text-[0.6875rem] leading-5",
          way === "up" ? "text-term-buy-text" : way === "down" ? "text-term-sell-text" : "text-ink-soft",
        )}
      >
        {change === null ? (
          <Missing words="No change over 24 hours yet" />
        ) : (
          <>
            {way === "up" && <ArrowUpRight className="size-3" aria-hidden />}
            {way === "down" && <ArrowDownRight className="size-3" aria-hidden />}
            <span className="sr-only">{way === "up" ? "Up " : way === "down" ? "Down " : "No change, "}</span>
            {Math.abs(change.percent).toFixed(2)}%<span className="sr-only"> over 24 hours</span>
          </>
        )}
      </p>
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
            { label: "High", words: "Highest price in 24 hours", value: price(stats.high24hCents) },
            { label: "Low", words: "Lowest price in 24 hours", value: price(stats.low24hCents) },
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
            { label: "Vol (USD)", words: "Traded in 24 hours, in US dollars", value: plainDollars(stats.volume24hCents) },
            { label: "Vol (shares)", words: "Shares traded in 24 hours", value: count(stats.volume24hUnits) },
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
            { label: "Trades", words: "Trades in 24 hours", value: count(stats.trades24h) },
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
 * from under the header at the top, and from under Buy and Sell and the floating bar at the bottom.
 */
function useScrollPadding(header: RefObject<HTMLElement | null>, bottom: string) {
  useEffect(() => {
    const root = document.documentElement;
    const element = header.current;
    if (!element) return;
    const measure = () => {
      root.style.scrollPaddingTop = `${element.offsetHeight + 8}px`;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.scrollPaddingTop = "";
    };
  }, [header]);
  useEffect(() => {
    const root = document.documentElement;
    root.style.scrollPaddingBottom = bottom;
    return () => {
      root.style.scrollPaddingBottom = "";
    };
  }, [bottom]);
}

function PhoneScreen({
  offering,
  market,
  candles,
  settings,
  horseLink,
  ticket,
  updateTicket,
  fills,
}: {
  offering: OfferingDetailDto;
  market: MarketDto;
  candles: MarketCandlesDto | undefined;
  settings: ChartSettings;
  horseLink: string;
  ticket: TicketState;
  updateTicket: (next: Partial<TicketState>) => void;
  fills: FillNotes;
}) {
  const baseId = useId();
  const mainPrefix = `${baseId}-main`;
  const lowerPrefix = `${baseId}-lower`;
  const bookHeadingId = `${baseId}-book`;
  const [tab, setTab] = useState<MainTab>("charts");
  const [lower, setLower] = useRemembered<LowerTab>("lower", LOWER_TABS, "book");
  const horse = offering.horse.name;
  const openOrders = market.viewer.orders.filter((order) => order.status === "open").length;
  const header = useRef<HTMLDivElement>(null);
  useScrollPadding(header, tab === "charts" ? `calc(${PINNED_BOTTOM} + 3rem)` : `calc(${NAV_TOP} + 0.5rem)`);

  // Each tab opens at its top. When the control that switched tabs goes with the old tab, focus moves to the new tab.
  const showTab = (next: MainTab, moveFocus = false) => {
    setTab(next);
    window.scrollTo({ top: 0, behavior: "instant" });
    if (moveFocus) document.getElementById(`${mainPrefix}-${next}`)?.focus({ preventScroll: true });
  };
  const pickSide = (side: "buy" | "sell") => {
    updateTicket({ side, ...(ticket.priceChosen ? {} : { priceCents: suggestedPrice(market, side) }) });
    showTab("trade", true);
  };
  const choosePrice = (cents: number) => updateTicket({ priceCents: cents, priceChosen: true, type: "limit" });

  return (
    <>
      <div ref={header} className="sticky top-0 z-30 bg-term-bg">
        <PhoneTopBar
          market={{ slug: offering.horse.slug, horseName: horse, stableName: offering.stable.name, stats: market.stats }}
          horseLink={horseLink}
        />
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
      </div>

      <main
        id="trade-main"
        className={cx("w-full flex-1", tab === "trade" && NAV_CLEARANCE)}
        style={tab === "charts" ? { paddingBottom: `calc(${PINNED_BOTTOM} + 2.25rem + 1.5rem)` } : undefined}
      >
        <h1 className="sr-only">
          {horse}: shares, priced in US dollars ({marketTicker(offering.horse.slug)})
        </h1>
        <div id={`${mainPrefix}-panel`} role="tabpanel" aria-labelledby={`${mainPrefix}-${tab}`}>
          <div hidden={tab !== "charts"}>
            <PhonePrice offering={offering} market={market} horseLink={horseLink} />
            <PhoneFigures market={market} />
            <MarketNotices market={market} className="mx-3 mt-4 px-3! py-2.5! text-[0.8125rem]!" />
            <div className="mt-3.5 px-3">
              <Controls settings={settings} />
            </div>
            {/* Right under the chips, and as tall in every view, so the tabs below stay where they are. */}
            <div className="h-[22.125rem] bg-term-bg [--chart-surface:var(--color-term-bg)]">
              <ChartArea settings={settings} offering={offering} market={market} candles={candles} />
            </div>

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
              <div id={`${lowerPrefix}-panel`} role="tabpanel" aria-labelledby={`${lowerPrefix}-${lower}`}>
                {lower === "book" ? (
                  <PairBook
                    key={offering.id}
                    market={market}
                    onPrice={(cents) => {
                      choosePrice(cents);
                      showTab("trade", true);
                    }}
                  />
                ) : lower === "trades" ? (
                  <TradeFeed key={offering.id} trades={market.trades} titled={false} />
                ) : lower === "shares" ? (
                  <SharesPanel market={market} />
                ) : (
                  <OpenOrdersPanel market={market} horseName={horse} />
                )}
              </div>
            </div>
          </div>

          <div hidden={tab !== "trade"}>
            <MarketNotices market={market} className="mx-3 mt-3 px-3! py-2.5! text-[0.8125rem]!" />
            <Ticket key={offering.id} offering={offering} market={market} state={ticket} onState={updateTicket} />
            <section aria-labelledby={bookHeadingId} className="mt-2 border-t border-term-line">
              <h2 id={bookHeadingId} className="px-3 pt-3 font-sans text-sm font-semibold tracking-normal">
                Order book
              </h2>
              <PairBook
                key={offering.id}
                market={market}
                levels={6}
                onPrice={(cents) => {
                  choosePrice(cents);
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
              />
            </section>
          </div>
        </div>

        {tab === "charts" && (
          // Solid, 36px tall with a light rim, 16px apart and 20px from the sides, 12px over the floating bar.
          <div className="fixed inset-x-5 z-30 flex gap-4" style={{ bottom: PINNED_BOTTOM }}>
            <button
              type="button"
              onClick={() => pickSide("buy")}
              className="press h-9 flex-1 cursor-pointer rounded-md bg-term-buy text-sm font-semibold text-term-bg inset-ring inset-ring-ink/25 hover:brightness-110"
            >
              Buy
            </button>
            <button
              type="button"
              onClick={() => pickSide("sell")}
              className="press h-9 flex-1 cursor-pointer rounded-md bg-term-sell-text text-sm font-semibold text-term-bg inset-ring inset-ring-ink/25 hover:brightness-110"
            >
              Sell
            </button>
          </div>
        )}

        <FillNoteList
          fills={fills}
          className="inset-x-3"
          style={{ bottom: tab === "charts" ? `calc(${PINNED_BOTTOM} + 3.25rem)` : PINNED_BOTTOM }}
        />
      </main>

      <BottomNav active="trade" />
    </>
  );
}

// --- the page -----------------------------------------------------------------------------------------

export function Trade() {
  useTerminalPage();
  const wide = useWideScreen();
  const { slug = "" } = useParams();
  const invite = useSearchParams()[0].get("invite");
  const inviteQuery = invite ? `invite=${encodeURIComponent(invite)}` : "";
  const queryClient = useQueryClient();

  const offeringQuery = useQuery({
    queryKey: ["offering", slug, invite],
    queryFn: () => api.get<OfferingDetailDto>(`/offerings/${slug}${inviteQuery ? `?${inviteQuery}` : ""}`),
  });
  const offering = offeringQuery.data;
  const active = offering?.status === "active";

  const marketQuery = useQuery({
    queryKey: ["market", slug, invite],
    queryFn: () => api.get<MarketDto>(`/offerings/${slug}/market${inviteQuery ? `?${inviteQuery}` : ""}`),
    enabled: active,
    refetchInterval: (query) => (query.state.data && query.state.data.state !== "off" ? POLL_MS : false),
  });
  const market = marketQuery.data;
  const trading = market && market.state !== "off" ? market : null;

  const settings = useChartSettings(wide);
  const { interval } = settings;
  const candlesQuery = useQuery({
    queryKey: ["candles", slug, invite, interval],
    queryFn: () =>
      api.get<MarketCandlesDto>(`/offerings/${slug}/market/candles?interval=${interval}${inviteQuery ? `&${inviteQuery}` : ""}`),
    enabled: Boolean(trading),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  // A new trade redraws the last candle. The first price seen is already in the candles being loaded.
  const lastTradedAt = trading?.stats.lastTradedAt ?? null;
  const seenTradeAt = useRef<string | null>(null);
  useEffect(() => {
    if (lastTradedAt && seenTradeAt.current && lastTradedAt !== seenTradeAt.current) {
      void queryClient.invalidateQueries({ queryKey: ["candles", slug] });
    }
    seenTradeAt.current = lastTradedAt;
  }, [lastTradedAt, queryClient, slug]);

  // The desktop screen lists the markets in its picker; a phone's bar fetches them when its list opens.
  const marketsQuery = useQuery({
    queryKey: ["markets"],
    queryFn: () => api.get<MarketSummaryDto[]>("/markets"),
    enabled: Boolean(trading) && wide,
    refetchInterval: 15_000,
  });

  // Trade, on the phone's floating bar, comes back to this market.
  const tradable = Boolean(trading);
  useEffect(() => {
    if (tradable) rememberLastMarket(slug);
  }, [tradable, slug]);

  const [ticket, setTicket] = useState<TicketState>({ side: "buy", type: "limit", priceCents: null, priceChosen: false });
  // A different horse starts a fresh ticket.
  useEffect(() => setTicket({ side: "buy", type: "limit", priceCents: null, priceChosen: false }), [slug]);
  const updateTicket = (next: Partial<TicketState>) => setTicket((current) => ({ ...current, ...next }));

  const fills = useFillNotes(trading?.viewer.signedIn ? trading.viewer.orders : undefined);

  const last = trading?.stats.lastPriceCents ?? null;
  useTitle(offering ? `${last === null ? "" : `${usd2(last)} `}${marketTicker(offering.horse.slug)} · ${offering.horse.name}` : "Trade");

  const horseLink = `/horses/${slug}${inviteQuery ? `?${inviteQuery}` : ""}`;

  const skipLink = (
    <a
      href="#trade-main"
      className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-ink focus:px-3 focus:py-2 focus:text-term-bg"
    >
      Skip to the market
    </a>
  );

  // The frame around a page that has no market to show: loading, not found, or not trading here.
  const shell = (content: ReactNode) => (
    <div className="terminal flex min-h-dvh flex-col bg-term-bg">
      {skipLink}
      {wide ? (
        <DesktopTopBar horseLink={horseLink} />
      ) : (
        <div className="sticky top-0 z-30 bg-term-bg">
          <PhoneTopBar title={offering?.horse.name ?? "Trade"} horseLink={horseLink} />
        </div>
      )}
      <main id="trade-main" className={cx("w-full flex-1", !wide && NAV_CLEARANCE)}>
        {content}
      </main>
      {!wide && <BottomNav active="trade" />}
    </div>
  );

  if (offeringQuery.isPending || (active && marketQuery.isPending)) {
    return shell(
      <div className="flex min-h-[50vh] items-center justify-center">
        <Spinner label="Loading the market" />
      </div>,
    );
  }
  if (!offering) {
    const missing = offeringQuery.error instanceof ApiError && offeringQuery.error.status === 404;
    return shell(
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-semibold">
          {missing ? "That horse could not be found" : "The market could not be loaded"}
        </h1>
        {!missing && <ErrorNotice error={offeringQuery.error} className="mt-4 text-left" />}
        <LinkButton to="/horses" variant="secondary" className="mt-6">
          See the horses
        </LinkButton>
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
        <ErrorNotice error={marketQuery.error} className="mt-4 text-left" />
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
          candles={candlesQuery.data}
          settings={settings}
          horseLink={horseLink}
          ticket={ticket}
          updateTicket={updateTicket}
          fills={fills}
        />
      </div>
    );
  }

  return (
    <div className="terminal flex min-h-dvh flex-col bg-term-bg">
      {skipLink}
      <DesktopTopBar horseLink={horseLink} />
      <main id="trade-main" className="w-full flex-1">
        <MarketHeader
          offering={offering}
          market={trading}
          picker={
            <MarketPicker slug={slug} horseName={offering.horse.name} stableName={offering.stable.name} markets={marketsQuery.data} />
          }
        />
        <MarketNotices market={trading} className="m-2" />

        <div className="grid h-[max(38rem,calc(100dvh-7.25rem))] grid-cols-[minmax(0,1fr)_19rem_21rem] gap-px border-b border-term-line bg-term-line xl:grid-cols-[minmax(0,1fr)_20rem_22rem]">
          <ChartPanel settings={settings} offering={offering} market={trading} candles={candlesQuery.data} />
          <BookPanel market={trading} onPrice={(cents) => updateTicket({ priceCents: cents, priceChosen: true, type: "limit" })} />
          <div className="relative min-h-0 overflow-y-auto bg-term-panel">
            <Ticket key={offering.id} offering={offering} market={trading} state={ticket} onState={updateTicket} />
          </div>
        </div>

        <div className="bg-term-panel">
          <MyOrders market={trading} horseName={offering.horse.name} />
        </div>

        <FillNoteList fills={fills} className="right-4 bottom-4 w-[min(24rem,calc(100vw-1rem))]" />
      </main>
    </div>
  );
}
