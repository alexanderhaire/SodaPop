/**
 * The trading screen for one horse's shares: the price chart, the order book,
 * the latest trades, an order ticket and the member's own orders, on one dark
 * screen that refreshes itself every few seconds.
 *
 * Like the practice market it shows, it runs only on sample data.
 */

import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronDown, CirclePause, CirclePlay, X } from "lucide-react";
import { Link, useLocation, useParams, useSearchParams } from "react-router";
import {
  CANDLE_INTERVALS,
  type CandleInterval,
  type MarketCandlesDto,
  type MarketDto,
  type MarketOrderDto,
  type MarketStatsDto,
  type MarketSummaryDto,
  type OfferingDetailDto,
} from "@sodapop/shared";
import { useTitle, Wordmark } from "../components/Layout.tsx";
import { withNext } from "../components/member/next.ts";
import { OrderBook, TradeFeed } from "../components/trade/Book.tsx";
import { MyOrders } from "../components/trade/Orders.tsx";
import { CandleChart, DepthChart, INTERVALS } from "../components/trade/PriceChart.tsx";
import { suggestedPrice, Ticket, type TicketState } from "../components/trade/Ticket.tsx";
import { cx, ErrorNotice, LinkButton, Notice, Spinner } from "../components/ui.tsx";
import { api, ApiError } from "../lib/api.ts";
import { count, plural, usd2 } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";

/** A horse's market named like a trading pair: its name in capitals, priced in US dollars. */
export function marketTicker(slug: string): string {
  return `${slug.replace(/-/g, "").toUpperCase().slice(0, 14)}-USD`;
}

/** How often the book and the trades are fetched again while the screen is open. */
const POLL_MS = 3_000;

/** A choice on this screen remembered in the browser, such as the span of each candle. */
function useRemembered<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = window.localStorage.getItem(`sodapop.trade.${key}`);
      return allowed.includes(stored as T) ? (stored as T) : fallback;
    } catch {
      return fallback;
    }
  });
  const remember = (next: T) => {
    setValue(next);
    try {
      window.localStorage.setItem(`sodapop.trade.${key}`, next);
    } catch {
      // A browser that keeps nothing still works, without remembering.
    }
  };
  return [value, remember];
}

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

/** The page is dark to its edges, overscroll included, while it is open. */
function useTerminalPage() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("terminal-page");
    return () => root.classList.remove("terminal-page");
  }, []);
}

/** The change over 24 hours, in cents and as a percentage; null without a price a day ago. */
function dayChange(stats: MarketStatsDto): { cents: number; percent: number } | null {
  if (stats.lastPriceCents === null || stats.priceDayAgoCents === null || stats.priceDayAgoCents === 0) return null;
  const cents = stats.lastPriceCents - stats.priceDayAgoCents;
  return { cents, percent: (cents / stats.priceDayAgoCents) * 100 };
}

function Change({ stats, className }: { stats: MarketStatsDto; className?: string }) {
  const change = dayChange(stats);
  if (!change) return <span className={cx("text-ink-faint", className)}>–</span>;
  const up = change.cents > 0;
  const down = change.cents < 0;
  return (
    <span
      className={cx(
        "figure inline-flex items-center gap-0.5",
        up && "text-term-buy-text",
        down && "text-term-sell-text",
        !up && !down && "text-ink-soft",
        className,
      )}
    >
      {up && <ArrowUp className="size-3.5" aria-hidden />}
      {down && <ArrowDown className="size-3.5" aria-hidden />}
      <span className="sr-only">{up ? "Up" : down ? "Down" : "No change,"}</span>
      {up ? "+" : down ? "−" : ""}
      {usd2(Math.abs(change.cents))} ({up ? "+" : down ? "−" : ""}
      {Math.abs(change.percent).toFixed(2)}%)
    </span>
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

// --- the bar along the top ---------------------------------------------------------------------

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
        aria-controls="market-list"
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
          id="market-list"
          className="absolute top-full left-0 z-40 mt-2 w-[26rem] max-w-[calc(100vw-1rem)] rounded-md border border-rule bg-term-panel shadow-2xl"
        >
          <div className="border-b border-term-line p-2">
            <label htmlFor="market-search" className="sr-only">
              Search the markets
            </label>
            <input
              id="market-search"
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

/** The 24-hour change as a percentage alone, as a list of markets shows it. */
function ChangePercent({ stats }: { stats: MarketStatsDto }) {
  const change = dayChange(stats);
  if (!change) return <span className="text-sm text-ink-faint">–</span>;
  const up = change.cents > 0;
  const down = change.cents < 0;
  return (
    <span className={cx("figure text-sm", up && "text-term-buy-text", down && "text-term-sell-text", !up && !down && "text-ink-soft")}>
      <span className="sr-only">{up ? "Up " : down ? "Down " : "No change, "}</span>
      {up ? "+" : down ? "−" : ""}
      {Math.abs(change.percent).toFixed(2)}%
    </span>
  );
}

function TopBar({ horseLink }: { horseLink: string | null }) {
  const { ready, user } = useSession();
  const location = useLocation();
  const linkClass = "rounded px-2 py-1.5 text-sm font-semibold text-ink-soft hover:bg-paper-deep hover:text-ink";
  return (
    <header className="border-b border-term-line bg-term-panel">
      <div className="flex h-12 items-center gap-2 px-3">
        <Link to="/" aria-label="SodaPop home" className="mr-2 shrink-0 [&_.font-display]:text-[1.2rem]">
          <Wordmark />
        </Link>
        <span className="hidden rounded-full border border-gold/50 px-2 py-0.5 text-[0.7rem] font-semibold text-gold sm:inline">
          Practice market
        </span>
        <nav aria-label="Leave the trading screen" className="ml-auto flex items-center gap-1">
          {horseLink && (
            <Link to={horseLink} className={linkClass}>
              Horse page
            </Link>
          )}
          {ready && user && (
            <Link to="/portfolio" className={cx(linkClass, "hidden sm:inline")}>
              My shares
            </Link>
          )}
          {ready && !user && (
            <Link to={withNext("/login", location.pathname + location.search)} className={linkClass}>
              Sign in
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}

// --- the figures under the bar ------------------------------------------------------------------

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

// --- the chart panel --------------------------------------------------------------------------------

type View = "price" | "depth";

function ChartPanel({
  offering,
  market,
  candles,
  interval,
  onInterval,
}: {
  offering: OfferingDetailDto;
  market: MarketDto;
  candles: MarketCandlesDto | undefined;
  interval: CandleInterval;
  onInterval: (interval: CandleInterval) => void;
}) {
  const [view, setView] = useRemembered<View>("view", ["price", "depth"], "price");
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = view === "price" ? "depth" : "price";
    setView(next);
    document.getElementById(`chart-tab-${next}`)?.focus();
  };
  return (
    <section aria-label="Charts" className="flex min-h-[26rem] flex-col bg-term-panel lg:min-h-0">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 border-b border-term-line px-3">
        <div role="tablist" aria-label="Chart" className="flex gap-4" onKeyDown={onTabKey}>
          {(
            [
              { value: "price", label: "Price" },
              { value: "depth", label: "Depth" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.value}
              id={`chart-tab-${tab.value}`}
              type="button"
              role="tab"
              aria-selected={view === tab.value}
              aria-controls="chart-panel"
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
        {view === "price" && (
          <div role="radiogroup" aria-label="Each candle covers" className="flex gap-0.5 pb-1.5">
            {INTERVALS.map((entry) => (
              <button
                key={entry.value}
                type="button"
                role="radio"
                aria-checked={interval === entry.value}
                aria-label={entry.words}
                title={entry.words}
                onClick={() => onInterval(entry.value)}
                className={cx(
                  "figure cursor-pointer rounded px-2 py-0.5 text-xs font-semibold",
                  interval === entry.value ? "bg-paper-deep text-ink" : "text-ink-faint hover:text-ink",
                )}
              >
                {entry.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <div id="chart-panel" role="tabpanel" aria-labelledby={`chart-tab-${view}`} className="flex min-h-0 flex-1 flex-col">
        {view === "price" ? (
          candles ? (
            <CandleChart
              candles={candles.candles}
              interval={candles.interval}
              bookPoints={offering.value?.points ?? []}
              lastPriceCents={market.stats.lastPriceCents}
              horseName={offering.horse.name}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center">
              <Spinner label="Loading the chart" />
            </div>
          )
        ) : (
          <DepthChart bids={market.bids} asks={market.asks} horseName={offering.horse.name} />
        )}
      </div>
    </section>
  );
}

// --- the order book and the trades -------------------------------------------------------------------

type BookView = "book" | "trades";

function BookPanel({ market, onPrice }: { market: MarketDto; onPrice: (cents: number) => void }) {
  const [view, setView] = useRemembered<BookView>("book", ["book", "trades"], "book");
  const tabs = [
    { value: "book", label: "Order book" },
    { value: "trades", label: "Trades" },
  ] as const;
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = view === "book" ? "trades" : "book";
    setView(next);
    document.getElementById(`book-tab-${next}`)?.focus();
  };
  return (
    <div className="flex min-h-64 flex-col bg-term-panel lg:min-h-0">
      <div role="tablist" aria-label="Order book and trades" className="flex gap-4 border-b border-term-line px-3" onKeyDown={onTabKey}>
        {tabs.map((tab) => (
          <button
            key={tab.value}
            id={`book-tab-${tab.value}`}
            type="button"
            role="tab"
            aria-selected={view === tab.value}
            aria-controls="book-panel"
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
      <div id="book-panel" role="tabpanel" aria-labelledby={`book-tab-${view}`} className="flex min-h-0 flex-1 flex-col">
        {view === "book" ? (
          <OrderBook market={market} onPrice={onPrice} titled={false} />
        ) : (
          <TradeFeed trades={market.trades} titled={false} />
        )}
      </div>
    </div>
  );
}

// --- the page -----------------------------------------------------------------------------------------

export function Trade() {
  useTerminalPage();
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

  const [interval, setCandleInterval] = useRemembered<CandleInterval>("interval", Object.keys(CANDLE_INTERVALS) as CandleInterval[], "1h");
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

  const marketsQuery = useQuery({
    queryKey: ["markets"],
    queryFn: () => api.get<MarketSummaryDto[]>("/markets"),
    enabled: Boolean(trading),
    refetchInterval: 15_000,
  });

  const [ticket, setTicket] = useState<TicketState>({ side: "buy", type: "limit", priceCents: null, priceChosen: false });
  // A different horse starts a fresh ticket.
  useEffect(() => setTicket({ side: "buy", type: "limit", priceCents: null, priceChosen: false }), [slug]);
  const updateTicket = (next: Partial<TicketState>) => setTicket((current) => ({ ...current, ...next }));

  const fills = useFillNotes(trading?.viewer.signedIn ? trading.viewer.orders : undefined);

  const last = trading?.stats.lastPriceCents ?? null;
  useTitle(offering ? `${last === null ? "" : `${usd2(last)} `}${marketTicker(offering.horse.slug)} · ${offering.horse.name}` : "Trade");

  const horseLink = `/horses/${slug}${inviteQuery ? `?${inviteQuery}` : ""}`;

  const shell = (content: ReactNode) => (
    <div className="terminal flex min-h-dvh flex-col bg-term-bg">
      <a
        href="#trade-main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-ink focus:px-3 focus:py-2 focus:text-card"
      >
        Skip to the market
      </a>
      <TopBar horseLink={horseLink} />
      <main id="trade-main" className="w-full flex-1 pb-16 lg:pb-0">
        {content}
      </main>
    </div>
  );

  if (offeringQuery.isPending || (active && marketQuery.isPending)) {
    return shell(
      <div className="flex min-h-[50vh] items-center justify-center">
        <Spinner />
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
        <LinkButton to={horseLink ?? "/horses"} variant="secondary" className="mt-6">
          Back to {offering.horse.name}
        </LinkButton>
      </div>,
    );
  }

  const pickSide = (side: "buy" | "sell") => {
    updateTicket({ side, ...(ticket.priceChosen ? {} : { priceCents: suggestedPrice(trading, side) }) });
    document.getElementById("ticket")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return shell(
    <>
      <MarketHeader
        offering={offering}
        market={trading}
        picker={<MarketPicker slug={slug} horseName={offering.horse.name} stableName={offering.stable.name} markets={marketsQuery.data} />}
      />

      {trading.state === "paused" && trading.pause && (
        <Notice tone="warning" className="m-2" title={trading.pause.kind === "race_day" ? "Paused for race day" : "Trading is paused"}>
          <p>{trading.pause.note}</p>
          <p className="mt-1">
            Orders can still be placed and cancelled. When trading reopens, every order that can trade does, at one price.
          </p>
        </Notice>
      )}
      {trading.insiderWindowClosed && trading.state !== "paused" && (
        <Notice tone="info" className="m-2" title="People who work with the horse cannot trade for now">
          The owners chose a race at {trading.insiderWindowClosed.track}. Until the result is posted, the stable, its staff, the trainer,
          the vet and the riders may not buy or sell.
        </Notice>
      )}

      <div className="grid grid-cols-1 gap-px border-b border-term-line bg-term-line lg:h-[max(38rem,calc(100dvh-7.25rem))] lg:grid-cols-[minmax(0,1fr)_19rem_21rem] xl:grid-cols-[minmax(0,1fr)_20rem_22rem]">
        <ChartPanel offering={offering} market={trading} candles={candlesQuery.data} interval={interval} onInterval={setCandleInterval} />
        <BookPanel market={trading} onPrice={(cents) => updateTicket({ priceCents: cents, priceChosen: true, type: "limit" })} />
        <div id="ticket" className="relative scroll-mt-2 bg-term-panel lg:min-h-0 lg:overflow-y-auto">
          <Ticket key={offering.id} offering={offering} market={trading} state={ticket} onState={updateTicket} />
        </div>
      </div>

      <div className="bg-term-panel">
        <MyOrders market={trading} horseName={offering.horse.name} />
      </div>

      <div
        role="status"
        aria-live="polite"
        className="fixed right-2 bottom-16 z-40 flex w-[min(24rem,calc(100vw-1rem))] flex-col gap-2 lg:right-4 lg:bottom-4"
      >
        {fills.notes.map((note) => (
          <div
            key={note.key}
            className="flex items-start gap-2 rounded-md border border-term-buy/50 bg-term-raised px-3 py-2.5 text-sm shadow-xl"
          >
            <p className="flex-1 leading-snug">{note.text}</p>
            <button
              type="button"
              onClick={() => fills.dismiss(note.key)}
              className="-m-1 cursor-pointer rounded p-1 text-ink-faint hover:text-ink"
              aria-label="Dismiss"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        ))}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-term-line bg-term-panel p-2 lg:hidden">
        <button
          type="button"
          onClick={() => pickSide("buy")}
          className="flex-1 cursor-pointer rounded-md bg-term-buy py-2.5 text-sm font-semibold text-term-panel"
        >
          Buy
        </button>
        <button
          type="button"
          onClick={() => pickSide("sell")}
          className="flex-1 cursor-pointer rounded-md bg-term-sell py-2.5 text-sm font-semibold text-white"
        >
          Sell
        </button>
      </div>
    </>,
  );
}
