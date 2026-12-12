/**
 * A share's price over a range of time, as a brokerage's app shows it: the
 * price in large figures, the change over the range under it, and a line that
 * is green when the price ended the range higher than it started and red when
 * it ended lower. Pointing along the line, or moving along it with the arrow
 * keys, reads the price at each moment into the figures above. The book value
 * of a share runs across as a gold dotted line, or is named at the chart's
 * edge when it is off the line's scale.
 */

import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { MarketCandlesDto, MarketSummaryDto } from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { calendarZoneName, percentSigned, usd2 } from "../../lib/format.ts";
import {
  CHART_RANGES,
  chartRange,
  lineChange,
  priceLine,
  rangeForInterval,
  type ChartRange,
  type PriceLine,
} from "../../lib/priceLine.ts";
import { cx, ErrorNotice, Spinner } from "../ui.tsx";
import { FADE, FADED, REQUEST_TIMEOUT_MS, TryAgain, useFlash, zonedFormat } from "./common.tsx";

// --- the candles behind the line ---------------------------------------------------------------------

/** The candles for the range chosen, as their query stands. */
export interface ChartData {
  candles: MarketCandlesDto | undefined;
  /** The candles shown are another range's, while the chosen range's load. */
  loading: boolean;
  error: unknown;
  retry: () => Promise<unknown>;
}

/**
 * The candles a range is drawn from. While another range's load, the last
 * range's stay on screen, faded; never another horse's, so a line is never
 * drawn from one horse's trades to another's price.
 */
export function useRangeCandles(slug: string, invite: string | null, range: ChartRange, enabled = true) {
  const { interval } = chartRange(range);
  const inviteQuery = invite ? `&invite=${encodeURIComponent(invite)}` : "";
  return useQuery({
    queryKey: ["candles", slug, invite, interval],
    queryFn: ({ signal }) =>
      api.get<MarketCandlesDto>(`/offerings/${slug}/market/candles?interval=${interval}${inviteQuery}`, {
        signal,
        timeoutMs: REQUEST_TIMEOUT_MS,
      }),
    enabled,
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[1] === slug ? previous : undefined),
    refetchInterval: 30_000,
  });
}

/** Each market's day as a line, from the quarter-hour candles a day's line is drawn from: null until they come. */
export function useDayLines(markets: readonly MarketSummaryDto[]): ReadonlyMap<string, PriceLine | null> {
  const results = useQueries({
    queries: markets.map((market) => ({
      queryKey: ["candles", market.slug, null, "15m"],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<MarketCandlesDto>(`/offerings/${market.slug}/market/candles?interval=15m`, { signal, timeoutMs: REQUEST_TIMEOUT_MS }),
      staleTime: 30_000,
      refetchInterval: 60_000,
    })),
  });
  const now = Date.now();
  const lines = new Map<string, PriceLine | null>();
  markets.forEach((market, index) => {
    const data = results[index]?.data;
    lines.set(
      market.slug,
      data
        ? priceLine(data.candles, "1d", { now, lastCents: market.stats.lastPriceCents, dayAgoCents: market.stats.priceDayAgoCents })
        : null,
    );
  });
  return lines;
}

/**
 * Each market's highest price: the highest of its daily candles (the latest 300 days with trades, as far back as
 * the chart's All reaches), its past day and its last trade. Null until the candles come, or for one never traded.
 */
export function useAllTimeHighs(markets: readonly MarketSummaryDto[]): ReadonlyMap<string, number | null> {
  const results = useQueries({
    queries: markets.map((market) => ({
      queryKey: ["candles", market.slug, null, "1d"],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api.get<MarketCandlesDto>(`/offerings/${market.slug}/market/candles?interval=1d`, { signal, timeoutMs: REQUEST_TIMEOUT_MS }),
      staleTime: 60_000,
      refetchInterval: 120_000,
    })),
  });
  const highs = new Map<string, number | null>();
  markets.forEach((market, index) => {
    const data = results[index]?.data;
    const high = data
      ? Math.max(0, ...data.candles.map((candle) => candle.highCents), market.stats.high24hCents ?? 0, market.stats.lastPriceCents ?? 0)
      : 0;
    highs.set(market.slug, high > 0 ? high : null);
  });
  return highs;
}

/** The time now, read again each minute, so a line keeps reaching to now while no new trade comes. */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** A range's line from its candles, or null until they come or for a horse that has never traded. */
export function useLine(
  candles: MarketCandlesDto | undefined,
  lastCents: number | null,
  dayAgoCents: number | null,
): { line: PriceLine | null; range: ChartRange | null } {
  const now = useMinuteClock();
  const range = candles ? rangeForInterval(candles.interval) : null;
  const line = useMemo(
    () => (candles && range ? priceLine(candles.candles, range, { now, lastCents, dayAgoCents }) : null),
    [candles, range, now, lastCents, dayAgoCents],
  );
  return { line, range };
}

// --- the line ------------------------------------------------------------------------------------------

export interface LinePoint {
  at: number;
  cents: number;
}

/** Room over the line for the moment pointed at, and under it so the line's lowest point is not cut. */
const TOP = 28;
const BOTTOM = 8;
/** The least the scale spans, in cents, so a move of a few cents is not drawn as a cliff. */
const MIN_SPAN = 100;

const MOMENT: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" };
const DATE_ONLY: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };

/** A moment on the line, by SodaPop's clock: "Dec 11, 11:45 PM EST", or the date alone over all time. */
export function momentWords(at: number, range: ChartRange): string {
  return zonedFormat(range === "all" ? DATE_ONLY : MOMENT, calendarZoneName()).format(at);
}

/** The size of an element, kept up to date. */
function useBoxSize(element: HTMLElement | null): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () =>
      setSize((current) =>
        current.width === element.clientWidth && current.height === element.clientHeight
          ? current
          : { width: element.clientWidth, height: element.clientHeight },
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return size;
}

/** The line's scale: the prices it spans, padded a little, and never less than MIN_SPAN. */
function scaleOf(cents: readonly number[]): { low: number; high: number } {
  let low = Math.min(...cents);
  let high = Math.max(...cents);
  if (high - low < MIN_SPAN) {
    const middle = (high + low) / 2;
    low = middle - MIN_SPAN / 2;
    high = middle + MIN_SPAN / 2;
  }
  const pad = (high - low) * 0.08;
  return { low: low - pad, high: high + pad };
}

interface LineChartProps {
  line: PriceLine;
  range: ChartRange;
  bookValueCents?: number | null;
  /** Told of each moment pointed at, and of null when the pointer leaves. */
  onPoint?: (point: LinePoint | null) => void;
  /** What the line shows, for a screen reader: "Lemon Lime's price". */
  label: string;
  className?: string;
}

/**
 * The line itself. It takes the keyboard as a slider does: the arrow keys move
 * from moment to moment, Home and End go to the first and the last, and
 * Escape lets go. A pointer moving across it does the same, and so does a
 * finger dragged along it on a phone, while a finger moving up or down still
 * scrolls the page.
 */
export const LineChart = memo(function LineChart({ line, range, bookValueCents = null, onPoint, label, className }: LineChartProps) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const { width, height } = useBoxSize(box);
  const [picked, setPicked] = useState<number | null>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [tipWidth, setTipWidth] = useState(0);
  const { times, cents } = line;
  const index = picked === null ? null : Math.min(picked, times.length - 1);

  const first = cents[0]!;
  const last = cents.at(-1)!;
  const up = last >= first;
  const { low, high } = useMemo(() => scaleOf(cents), [cents]);
  const start = times[0]!;
  const end = times.at(-1)!;
  const x = (at: number) => (end === start ? width : ((at - start) / (end - start)) * width);
  const y = (price: number) => TOP + (1 - (price - low) / (high - low)) * Math.max(height - TOP - BOTTOM, 1);
  // Drawn again only when the line or the chart's size changes, not as the pointer moves.
  const path = useMemo(() => {
    if (width === 0) return "";
    const plot = Math.max(height - TOP - BOTTOM, 1);
    const across = end === start ? 0 : width / (end - start);
    return times
      .map((at, i) => `${i ? "L" : "M"}${((at - start) * across).toFixed(1)} ${(TOP + (1 - (cents[i]! - low) / (high - low)) * plot).toFixed(1)}`)
      .join("");
  }, [times, cents, width, height, low, high, start, end]);

  const choose = (next: number | null) => {
    setPicked(next);
    onPoint?.(next === null ? null : { at: times[next]!, cents: cents[next]! });
  };
  const pointAt = (event: PointerEvent<HTMLDivElement>) => {
    if (!box || width === 0) return;
    const offset = event.clientX - box.getBoundingClientRect().left;
    let before = 0;
    let after = times.length - 1;
    while (after - before > 1) {
      const middle = (before + after) >> 1;
      if (x(times[middle]!) < offset) before = middle;
      else after = middle;
    }
    choose(Math.abs(x(times[before]!) - offset) <= Math.abs(x(times[after]!) - offset) ? before : after);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const lastIndex = times.length - 1;
    const step = event.shiftKey ? 10 : 1;
    let next: number | null | undefined;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = Math.max((index ?? lastIndex + 1) - step, 0);
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = Math.min((index ?? -1) + step, lastIndex);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = lastIndex;
    else if (event.key === "Escape" && index !== null) next = null;
    if (next === undefined) return;
    event.preventDefault();
    choose(next);
  };

  const words = index === null ? null : momentWords(times[index]!, range);
  useLayoutEffect(() => {
    if (tip.current) setTipWidth(tip.current.offsetWidth);
  }, [words]);

  const over = range === "all" ? "all time" : `the ${chartRange(range).words.toLowerCase()}`;
  const summary = `From ${usd2(first)} to ${usd2(last)} over ${over}, between ${usd2(Math.min(...cents))} and ${usd2(Math.max(...cents))}`;
  const pointX = index === null ? 0 : x(times[index]!);
  const book = bookValueCents;
  const bookY = book === null ? null : y(book);
  const bookOnScale = book !== null && book >= low && book <= high;

  return (
    <div
      ref={setBox}
      role="slider"
      tabIndex={0}
      aria-label={`${label} over ${over}`}
      aria-valuemin={0}
      aria-valuemax={times.length - 1}
      aria-valuenow={index ?? times.length - 1}
      aria-valuetext={index === null ? summary : `${words}: ${usd2(cents[index]!)}`}
      onPointerMove={pointAt}
      onPointerDown={pointAt}
      onPointerLeave={() => choose(null)}
      onKeyDown={onKeyDown}
      onBlur={() => index !== null && choose(null)}
      className={cx(
        "relative cursor-crosshair touch-pan-y rounded-sm outline-none select-none focus-visible:ring-2 focus-visible:ring-ink-faint focus-visible:ring-offset-4 focus-visible:ring-offset-term-bg",
        className,
      )}
    >
      {width > 0 && (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="absolute inset-0 overflow-visible" aria-hidden>
          {bookOnScale && (
            <line
              x1={0}
              x2={width}
              y1={bookY!}
              y2={bookY!}
              className="stroke-term-book-text"
              strokeWidth={1.5}
              strokeDasharray="1 5"
              strokeLinecap="round"
            />
          )}
          <path
            d={path}
            fill="none"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            className={up ? "stroke-term-buy-text" : "stroke-term-sell-text"}
          />
          {index !== null && (
            <g>
              <line x1={pointX} x2={pointX} y1={TOP - 4} y2={height} className="stroke-ink-faint" strokeWidth={1} />
              <circle
                cx={pointX}
                cy={y(cents[index]!)}
                r={5}
                strokeWidth={2}
                className={cx("stroke-term-bg", up ? "fill-term-buy-text" : "fill-term-sell-text")}
              />
            </g>
          )}
        </svg>
      )}
      {width > 0 && book !== null && (
        <p
          className="pointer-events-none absolute right-0 rounded bg-term-bg/85 px-1.5 text-[0.71875rem] font-semibold whitespace-nowrap text-term-book-text"
          style={{ top: bookOnScale ? Math.round(bookY! - 20) : book < low ? height - BOTTOM - 18 : TOP }}
          aria-hidden
        >
          Book value {usd2(book)}
          {!bookOnScale && (book < low ? " ↓ below" : " ↑ above")}
        </p>
      )}
      {words !== null && (
        <div
          ref={tip}
          className="figure pointer-events-none absolute top-0 text-xs whitespace-nowrap text-ink-soft"
          style={{ left: Math.min(Math.max(pointX - tipWidth / 2, 0), Math.max(width - tipWidth, 0)) }}
          aria-hidden
        >
          {words}
        </div>
      )}
    </div>
  );
});

// --- the price, its change and the line together -------------------------------------------------------

/** "↑ +$4.00 (+1.77%)": a change in dollars and as a percentage, with its arrow and its colour. */
export function ChangeLine({ cents, percent, words }: { cents: number; percent: number | null; words: string }) {
  const way = cents > 0 ? "up" : cents < 0 ? "down" : "flat";
  return (
    <>
      <span
        className={cx(
          "inline-flex items-center gap-0.5",
          way === "up" && "text-term-buy-text",
          way === "down" && "text-term-sell-text",
          way === "flat" && "text-ink-soft",
        )}
      >
        {way === "up" && <ArrowUp className="size-4" aria-hidden />}
        {way === "down" && <ArrowDown className="size-4" aria-hidden />}
        <span className="sr-only">{way === "up" ? "Up" : way === "down" ? "Down" : "No change,"} </span>
        {way === "up" ? "+" : way === "down" ? "−" : ""}
        {usd2(Math.abs(cents))}
        {percent !== null && ` (${percentSigned(percent)})`}
      </span>
      <span className="font-medium text-ink-soft">{words}</span>
    </>
  );
}

/** The tabs under the line that choose its range, underlined in the line's colour. */
export function RangeTabs({
  value,
  onChange,
  up,
  children,
  className,
}: {
  value: ChartRange;
  onChange: (range: ChartRange) => void;
  /** Whether the line on screen rose, for the colour of the chosen tab. */
  up: boolean;
  /** Put at the right end of the row, such as a menu of what the chart shows. */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("flex items-center gap-2 border-b border-term-line", className)}>
      <div role="group" aria-label="Range of the chart" className="flex">
        {CHART_RANGES.map((range) => {
          const chosen = range.value === value;
          return (
            <button
              key={range.value}
              type="button"
              aria-pressed={chosen}
              aria-label={`${range.label}: ${range.words.toLowerCase()}`}
              onClick={() => onChange(range.value)}
              className={cx(
                "relative cursor-pointer px-3 pt-2.5 pb-3 text-[0.8125rem] font-bold tracking-wide",
                chosen ? (up ? "text-term-buy-text" : "text-term-sell-text") : "text-ink-soft hover:text-ink",
              )}
            >
              {range.label}
              {chosen && <span className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-current" aria-hidden />}
            </button>
          );
        })}
      </div>
      {children && <div className="ml-auto">{children}</div>}
    </div>
  );
}

/**
 * A horse's price in large figures with the change under it, the line over
 * the range chosen, and the range's tabs. The figures follow the moment
 * pointed at on the line, and go back to now when the pointer leaves. The
 * state lives here, so pointing redraws these figures and nothing else on the
 * page.
 */
export function PriceAndChart({
  lastCents,
  dayAgoCents,
  bookValueCents,
  chart,
  range,
  onRange,
  label,
  chartClassName,
  chartStyle,
  priceClassName,
  priceEnd,
  instead,
  tabsEnd,
  stale = false,
  flash = false,
  line: drawn,
  figureWords = "Last price",
  emptyWords = "No trades yet: the line starts with the first.",
}: {
  lastCents: number | null;
  dayAgoCents: number | null;
  bookValueCents: number | null;
  chart: ChartData;
  range: ChartRange;
  onRange: (range: ChartRange) => void;
  /** What the line shows, for a screen reader: "Lemon Lime's price". */
  label: string;
  /** The chart's height. */
  chartClassName: string;
  chartStyle?: CSSProperties;
  priceClassName?: string;
  /** Beside the price, at the right, such as buttons. */
  priceEnd?: ReactNode;
  /** Drawn in place of the line, such as candles or a table of them. */
  instead?: ReactNode;
  /** At the right end of the range's tabs. */
  tabsEnd?: ReactNode;
  stale?: boolean;
  /** The big price glows when it changes. */
  flash?: boolean;
  /** A line drawn elsewhere, such as the value of a member's shares, in place of the one from the candles. */
  line?: { line: PriceLine | null; range: ChartRange | null };
  /** What the big figure is, for a screen reader: "Last price". */
  figureWords?: string;
  /** Said where there is nothing to draw. */
  emptyWords?: string;
}) {
  const [point, setPoint] = useState<LinePoint | null>(null);
  const fromCandles = useLine(chart.candles, lastCents, dayAgoCents);
  const { line, range: shownRange } = drawn ?? fromCandles;
  // A line drawn elsewhere has come once it is no longer loading; one from candles once they have.
  const arrived = drawn ? !chart.loading : Boolean(chart.candles);
  // A different line lets go of the moment pointed at on the last one.
  useEffect(() => setPoint(null), [shownRange]);
  const glow = useFlash(flash ? lastCents : null);

  const pointed = instead ? null : point;
  const price = pointed?.cents ?? lastCents;
  // The change from where the line starts to the price shown: now, or the moment pointed at.
  const change =
    line && shownRange
      ? { ...lineChange({ times: [], cents: [line.cents[0]!, price ?? line.cents.at(-1)!] }), words: chartRange(shownRange).words }
      : null;
  const up = change ? change.cents >= 0 : true;
  // The glow plays as the price changes, not again when the pointer leaves the line a while later.
  const glowing = !pointed && glow !== null && Date.now() - glow.key < 1_000 ? glow.direction : null;

  const priceText = (
    <p
      key={pointed ? "point" : (glow?.key ?? 0)}
      className={cx(
        "figure -mx-1 w-fit rounded px-1 text-[2.5rem] leading-none font-semibold tracking-tight text-ink sm:text-[2.875rem]",
        FADE,
        stale && FADED,
        glowing === "up" && "flash-up",
        glowing === "down" && "flash-down",
        priceClassName,
      )}
    >
      {price === null ? (
        <>
          <span className="sr-only">No trades yet</span>
          <span aria-hidden>–</span>
        </>
      ) : (
        <>
          <span className="sr-only">{pointed ? `${momentWords(pointed.at, shownRange ?? range)}: ` : `${figureWords} `}</span>
          {usd2(price)}
        </>
      )}
    </p>
  );

  return (
    <div>
      {priceEnd ? (
        <div className="flex items-start justify-between gap-3">
          {priceText}
          {priceEnd}
        </div>
      ) : (
        priceText
      )}
      <p className={cx("figure mt-2.5 flex min-h-6 flex-wrap items-baseline gap-x-2 text-[0.9375rem] font-semibold", FADE, stale && FADED)}>
        {change && <ChangeLine cents={change.cents} percent={change.percent} words={change.words} />}
      </p>
      <div
        className={cx("relative mt-3 flex flex-col", chartClassName, FADE, (stale || chart.loading) && FADED)}
        style={chartStyle}
        aria-busy={chart.loading || undefined}
      >
        {instead ??
          (line && shownRange ? (
            <LineChart
              key={shownRange}
              line={line}
              range={shownRange}
              bookValueCents={bookValueCents}
              onPoint={setPoint}
              label={label}
              className="min-h-0 flex-1"
            />
          ) : chart.error && !arrived ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4">
              <ErrorNotice error={chart.error} className="w-full max-w-sm" />
              <TryAgain retry={chart.retry} size="sm" />
            </div>
          ) : arrived ? (
            <p className="flex flex-1 items-center justify-center px-4 text-center text-sm text-ink-soft">{emptyWords}</p>
          ) : (
            <div className="flex flex-1 items-center justify-center">
              <Spinner label="Loading the chart" />
            </div>
          ))}
      </div>
      <RangeTabs value={range} onChange={onRange} up={up} className="mt-1.5">
        {tabsEnd}
      </RangeTabs>
    </div>
  );
}

// --- a small line, for a list ------------------------------------------------------------------------------

const SPARK_WIDTH = 64;
const SPARK_HEIGHT = 28;

/** A small line over the past day, with the price a day ago dotted across it. It says nothing the figures beside it do not. */
export function Sparkline({
  line,
  className,
  width = SPARK_WIDTH,
  height = SPARK_HEIGHT,
  filled = false,
}: {
  line: PriceLine | null;
  className?: string;
  width?: number;
  height?: number;
  /** The ground under the line shaded in its colour, as a screener's are. */
  filled?: boolean;
}) {
  // An id for the shading's gradient that a url() can name: React's own ids have characters it may not.
  const fillId = `spark-${useId().replace(/[^\w-]/g, "")}`;
  if (!line) return <span className={cx("block", className)} style={{ width, height }} aria-hidden />;
  const { times, cents } = line;
  let low = Math.min(...cents);
  let high = Math.max(...cents);
  if (high - low < 20) {
    const middle = (high + low) / 2;
    low = middle - 10;
    high = middle + 10;
  }
  const start = times[0]!;
  const span = times.at(-1)! - start || 1;
  const x = (at: number) => ((at - start) / span) * width;
  const y = (price: number) => 2 + (1 - (price - low) / (high - low)) * (height - 4);
  const base = y(cents[0]!).toFixed(1);
  const up = cents.at(-1)! >= cents[0]!;
  const path = times.map((at, i) => `${i ? "L" : "M"}${x(at).toFixed(1)} ${y(cents[i]!).toFixed(1)}`).join("");
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={cx("block overflow-visible", className)} aria-hidden>
      {filled && (
        <>
          <defs>
            <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity={0.28} />
              <stop offset="1" stopColor="currentColor" stopOpacity={0} />
            </linearGradient>
          </defs>
          <path
            d={`${path}L${width} ${height}L0 ${height}Z`}
            fill={`url(#${fillId})`}
            className={up ? "text-term-buy-text" : "text-term-sell-text"}
          />
        </>
      )}
      {!filled && (
        <line x1={0} x2={width} y1={base} y2={base} className="stroke-ink-faint" strokeWidth={1} strokeDasharray="1 3" opacity={0.7} />
      )}
      <path
        d={path}
        fill="none"
        strokeWidth={1.5}
        strokeLinejoin="round"
        className={up ? "stroke-term-buy-text" : "stroke-term-sell-text"}
      />
    </svg>
  );
}
