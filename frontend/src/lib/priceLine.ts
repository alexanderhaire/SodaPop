/**
 * The price of a share over a range of time, drawn as a line: the past day,
 * week or month, or all time. Each range is drawn from candles of its own
 * span. The line steps along SodaPop's clock from the end of one span to the
 * next, each step at the last price traded by then, so a quiet spell is a flat
 * line rather than a slope between two trades far apart.
 */

import type { CandleInterval, MarketCandleDto } from "@sodapop/shared";
import { spanEnd } from "./clock.ts";
import { calendarZoneName } from "./format.ts";

export type ChartRange = "1d" | "1w" | "1m" | "all";

export interface ChartRangeInfo {
  value: ChartRange;
  /** The tab's label: "1D". */
  label: string;
  /** The span of the candles the line is drawn from. */
  interval: CandleInterval;
  /** How far back the range reaches; null for all time, which starts at the first trade. */
  spanMs: number | null;
  /** Said beside the change over the range: "Past day". */
  words: string;
}

const DAY = 86_400_000;

export const CHART_RANGES: readonly ChartRangeInfo[] = [
  { value: "1d", label: "1D", interval: "15m", spanMs: DAY, words: "Past day" },
  { value: "1w", label: "1W", interval: "1h", spanMs: 7 * DAY, words: "Past week" },
  { value: "1m", label: "1M", interval: "4h", spanMs: 30 * DAY, words: "Past month" },
  { value: "all", label: "All", interval: "1d", spanMs: null, words: "All time" },
];

export const CHART_RANGE_VALUES: readonly ChartRange[] = CHART_RANGES.map((range) => range.value);

export function chartRange(value: ChartRange): ChartRangeInfo {
  return CHART_RANGES.find((range) => range.value === value) ?? CHART_RANGES[0]!;
}

/** The range a span of candles is drawn for, or null for a span no range uses. */
export function rangeForInterval(interval: CandleInterval): ChartRange | null {
  return CHART_RANGES.find((range) => range.interval === interval)?.value ?? null;
}

/** The candles that end inside a range, the one it starts in included: all of them for all time. */
export function windowCandles(
  candles: readonly MarketCandleDto[],
  range: ChartRange,
  { now, zone = calendarZoneName() }: { now: number; zone?: string },
): MarketCandleDto[] {
  const { interval, spanMs } = chartRange(range);
  if (spanMs === null) return [...candles];
  const start = now - spanMs;
  return candles.filter((candle) => spanEnd(interval, Date.parse(candle.start), zone) > start);
}

export interface PriceLine {
  /** Instants in milliseconds, oldest first. */
  times: number[];
  /** The price at each, in cents. */
  cents: number[];
}

/**
 * The line for a range, from that range's candles (oldest first). It opens at
 * the price when the range starts: for the past day the price a day ago, as
 * the day's change is counted, and otherwise the close of the last candle that
 * had ended by then. A horse that began trading inside the range opens where
 * its trading did. The line ends now, at the last price, which may be newer
 * than the candles. Null for a horse that has never traded.
 */
export function priceLine(
  candles: readonly MarketCandleDto[],
  range: ChartRange,
  {
    now,
    lastCents,
    dayAgoCents = null,
    zone = calendarZoneName(),
  }: { now: number; lastCents: number | null; dayAgoCents?: number | null; zone?: string },
): PriceLine | null {
  const { interval, spanMs } = chartRange(range);
  const ends = candles.map((candle) => spanEnd(interval, Date.parse(candle.start), zone));
  let start = spanMs !== null ? now - spanMs : candles[0] ? Date.parse(candles[0].start) : now;

  // The candles that had ended by the start, of which the last one's close is the opening price.
  let next = 0;
  let price: number | null = null;
  while (next < candles.length && ends[next]! <= start) price = candles[next++]!.closeCents;
  if (range === "1d" && dayAgoCents !== null) price = dayAgoCents;
  if (price === null) {
    const opening = candles[next];
    if (!opening) return lastCents === null ? null : { times: [start, Math.max(now, start)], cents: [lastCents, lastCents] };
    start = Math.max(start, Date.parse(opening.start));
    price = opening.openCents;
  }

  // A clock running behind SodaPop's could put the start after now: the line then ends where it starts.
  const end = Math.max(now, start);
  const times = [start];
  const cents = [price];
  for (let step = spanEnd(interval, start, zone); step < end; step = spanEnd(interval, step, zone)) {
    while (next < candles.length && ends[next]! <= step) price = candles[next++]!.closeCents;
    times.push(step);
    cents.push(price);
  }
  while (next < candles.length) price = candles[next++]!.closeCents;
  times.push(end);
  cents.push(lastCents ?? price);
  return { times, cents };
}

/** The change from a line's first price to its last, in cents and as a percentage (none from a price of nothing). */
export function lineChange(line: PriceLine): { cents: number; percent: number | null } {
  const first = line.cents[0] ?? 0;
  const cents = (line.cents.at(-1) ?? first) - first;
  return { cents, percent: first === 0 ? null : (cents / first) * 100 };
}
