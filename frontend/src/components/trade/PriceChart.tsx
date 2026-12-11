/**
 * The trading screen's charts: the price of a share as candles or a line, with
 * the shares traded, the book value and a moving average drawn with it; the
 * same candles as a table; a depth chart of the orders waiting on each side;
 * and the chips that choose between them.
 *
 * The x axis counts candles, not hours: a span with no trade has no candle and
 * takes no room, as on other trading screens. The caption says so.
 */

import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { valueOn, type CandleInterval, type MarketCandleDto, type MarketLevelDto, type ValuePoint } from "@sodapop/shared";
import {
  depthWindow,
  furtherOutWords,
  offScaleWords,
  plainDollars,
  priceScale,
  priceTicks,
  ticks,
  type OffScale,
} from "../../lib/chartScale.ts";
import { calendarDateOf, calendarZoneName, count, percentSigned, plural, usd2 } from "../../lib/format.ts";
import { cx } from "../ui.tsx";
import { useWideScreen } from "./common.tsx";
import { ChoiceMenu, type Choice } from "./controls.tsx";

// --- what the chips choose -----------------------------------------------------------------------

export const INTERVALS: readonly {
  value: CandleInterval;
  /** Short, for a row of buttons: "6H". */
  label: string;
  /** For the chip: "6 hours". */
  long: string;
  words: string;
  /** One candle's span in a sentence: "a candle for each hour with trades". */
  unit: string;
  empty: string;
}[] = [
  { value: "15m", label: "15m", long: "15 minutes", words: "Every 15 minutes", unit: "quarter hour", empty: "Quarter hours" },
  { value: "1h", label: "1H", long: "1 hour", words: "Hourly", unit: "hour", empty: "Hours" },
  { value: "4h", label: "4H", long: "4 hours", words: "Every four hours", unit: "span of four hours", empty: "Spans of four hours" },
  { value: "6h", label: "6H", long: "6 hours", words: "Every six hours", unit: "span of six hours", empty: "Spans of six hours" },
  { value: "1d", label: "1D", long: "1 day", words: "Daily", unit: "day", empty: "Days" },
  { value: "1w", label: "1W", long: "1 week", words: "Weekly", unit: "week", empty: "Weeks" },
];

const intervalMeta = (interval: CandleInterval) => INTERVALS.find((entry) => entry.value === interval) ?? INTERVALS[1]!;

const INTERVAL_CHOICES: readonly Choice<CandleInterval>[] = INTERVALS.map((entry) => ({ value: entry.value, label: entry.long }));

/** What the chart area shows: the price drawn three ways, the orders waiting, or the candles as a table. */
export type ChartView = "candles" | "hollow" | "line" | "depth" | "table";

export const CHART_VIEWS: readonly (Choice<ChartView> & { /** The chip's word: "Candle". */ short: string })[] = [
  { value: "candles", label: "Candles", short: "Candle" },
  { value: "hollow", label: "Hollow candles", short: "Hollow", hint: "Hollow when the price rose" },
  { value: "line", label: "Line", short: "Line", hint: "The closing prices" },
  { value: "depth", label: "Depth", short: "Depth", hint: "The shares waiting at each price" },
  { value: "table", label: "Table", short: "Table", hint: "Each candle as a row of figures" },
];

/** The chip's word for a view: "Candle", "Hollow", "Line", "Depth" or "Table". */
export function chartViewShort(view: ChartView): string {
  return CHART_VIEWS.find((choice) => choice.value === view)?.short ?? "Candle";
}

/** How CandleChart draws the price: candles filled both ways, hollow when the price rose, or a line through the closes. */
export type CandleStyle = "candles" | "hollow" | "line";

/** What is drawn with the price. */
export type Indicator = "volume" | "book" | "average";

export const INDICATORS: readonly Choice<Indicator>[] = [
  { value: "volume", label: "Volume", hint: "Shares traded in each candle" },
  { value: "book", label: "Book value", hint: "The estimate from the horse’s books" },
  { value: "average", label: "Moving average (20)", hint: "The average close of the last 20 candles" },
];

/** What a wide screen draws with the price until the member chooses: the shares traded and the book value. */
export const DEFAULT_INDICATORS: readonly Indicator[] = ["volume", "book"];

/**
 * What a phone draws with the price until the member chooses: the shares
 * traded only, as an exchange's phone chart opens. The book value is one tap
 * away under Indicators, and the figures over the chart give it too.
 */
export const PHONE_DEFAULT_INDICATORS: readonly Indicator[] = ["volume"];

/**
 * The chips over the chart: what it shows, the span of each candle, and what
 * is drawn with the price. The span is left out for the depth chart, and the
 * indicators for the depth chart and the table, where they mean nothing.
 */
export function ChartControls({
  view,
  onView,
  interval,
  onInterval,
  indicators,
  onToggleIndicator,
  className,
}: {
  view: ChartView;
  onView: (view: ChartView) => void;
  interval: CandleInterval;
  onInterval: (interval: CandleInterval) => void;
  indicators: readonly Indicator[];
  onToggleIndicator: (indicator: Indicator) => void;
  className?: string;
}) {
  return (
    // Each menu lines up with its chip and moves in as far as it must to stay on screen (ChoiceMenu).
    <div role="group" aria-label="Chart settings" className={cx("flex flex-wrap items-center gap-1", className)}>
      <ChoiceMenu label={chartViewShort(view)} name="Chart type" choices={CHART_VIEWS} value={view} onChoose={onView} />
      {view !== "depth" && (
        <ChoiceMenu
          label={intervalMeta(interval).long}
          name="Time per candle"
          choices={INTERVAL_CHOICES}
          value={interval}
          onChoose={onInterval}
        />
      )}
      {view !== "depth" && view !== "table" && (
        <ChoiceMenu multiple label="Indicators" name="Indicators" choices={INDICATORS} values={indicators} onToggle={onToggleIndicator} />
      )}
    </div>
  );
}

// --- sizes and scales -----------------------------------------------------------------------

/** The size of an element, kept up to date; the ref can move between elements. */
export function useSize(): [(element: HTMLElement | null) => void, { width: number; height: number }] {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((element: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!element) return;
    const box = element.getBoundingClientRect();
    setSize({ width: box.width, height: box.height });
    observer.current = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setSize({ width: rect.width, height: rect.height });
    });
    observer.current.observe(element);
  }, []);
  return [ref, size];
}

// The round steps, the scales and the figures on them are worked out in lib/chartScale.ts, apart from the drawing.
const dollars = plainDollars;

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** About how wide a label is in the chart's sans, whose digits are all one width (0.6 of the size). */
function textWidth(text: string, size: number): number {
  let em = 0;
  for (const char of text) em += /\d/.test(char) ? 0.6 : /[.,:]/.test(char) ? 0.26 : char === " " ? 0.27 : /[A-Z]/.test(char) ? 0.7 : 0.56;
  return em * size;
}

// --- time on SodaPop's calendar ---------------------------------------------------------------------

interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 1 for Monday to 7 for Sunday. */
  weekday: number;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const wallFormats = new Map<string, Intl.DateTimeFormat>();

/** What a clock in `zone` shows at an instant. */
function wallTimeIn(zone: string, instant: number): WallTime {
  let format = wallFormats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      weekday: "short",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    wallFormats.set(zone, format);
  }
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const part of format.formatToParts(instant)) parts[part.type] = part.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAYS.indexOf(parts.weekday ?? "Mon") + 1,
  };
}

/** How far a clock in `zone` is ahead of UTC at an instant, in milliseconds. */
function offsetAt(zone: string, instant: number): number {
  const wall = wallTimeIn(zone, instant);
  const wholeSecond = instant - (((instant % 1000) + 1000) % 1000);
  return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second) - wholeSecond;
}

/**
 * The instant a clock in `zone` shows a date and time, written as if it were
 * UTC. Each offset the zone uses that day is tried and checked at the result,
 * since the offset can change in between. A time the clocks skip when they go
 * forward is read with the offset from before the change, and a time they show
 * twice when they go back is taken the second time: both as the database reads
 * them, so a countdown ends when the server starts its next candle.
 */
export function instantOfWallTime(zone: string, wall: number): number {
  const day = 86_400_000;
  const candidates = [offsetAt(zone, wall - day), offsetAt(zone, wall + day)].map((offset) => wall - offset);
  const exact = candidates.filter((instant) => instant + offsetAt(zone, instant) === wall);
  return Math.max(...(exact.length > 0 ? exact : candidates));
}

/**
 * When the candle span that holds `now` ends, which is when the server starts
 * the next one: quarter hours and hours of SodaPop's clock, spans of four or six
 * hours counted from its midnight, its days, and weeks from Monday.
 */
export function spanEnd(interval: CandleInterval, now: number, zone: string = calendarZoneName()): number {
  const wall = wallTimeIn(zone, now);
  const intoHour = (wall.minute * 60 + wall.second) * 1000 + (((now % 1000) + 1000) % 1000);
  switch (interval) {
    // Minutes pass at the same pace on every clock, so these count on from now.
    case "15m":
      return now - (intoHour % 900_000) + 900_000;
    case "1h":
      return now - intoHour + 3_600_000;
    case "4h":
    case "6h": {
      const hours = interval === "4h" ? 4 : 6;
      return instantOfWallTime(zone, Date.UTC(wall.year, wall.month - 1, wall.day, (Math.floor(wall.hour / hours) + 1) * hours));
    }
    case "1d":
      return instantOfWallTime(zone, Date.UTC(wall.year, wall.month - 1, wall.day + 1));
    case "1w":
      return instantOfWallTime(zone, Date.UTC(wall.year, wall.month - 1, wall.day + 8 - wall.weekday));
  }
}

/** The time left in a candle's span: 14:59 for quarter hours, 03:17:09 within a day, 3d 04:12 for a day or more. */
export function countdownText(milliseconds: number, interval: CandleInterval): string {
  const seconds = Math.max(Math.ceil(milliseconds / 1000), 0);
  const two = (value: number) => String(value).padStart(2, "0");
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0) return `${days}d ${two(hours)}:${two(minutes)}`;
  if (interval === "15m") return `${two(minutes)}:${two(seconds % 60)}`;
  return `${two(hours)}:${two(minutes)}:${two(seconds % 60)}`;
}

/** The same time left in words, to the minute, for a screen reader: "2 days 4 hours", "3 hours 17 minutes", "under a minute". */
export function countdownWords(milliseconds: number): string {
  // Rounded up, as the figures are, so the words and the tag agree at each whole minute.
  const minutes = Math.ceil(Math.max(milliseconds, 0) / 60_000);
  if (minutes < 1) return "under a minute";
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor((minutes % 1_440) / 60);
  const parts = days > 0 ? [plural(days, "day"), hours > 0 ? plural(hours, "hour") : ""] : [hours > 0 ? plural(hours, "hour") : ""];
  if (days === 0 && minutes % 60 > 0) parts.push(plural(minutes % 60, "minute"));
  return parts.filter(Boolean).join(" ");
}

/** The time now, read again just after each whole `step` of the clock (a second or a minute), so a countdown turns over with it. */
function useClock(step: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      setNow(Date.now());
      timer = window.setTimeout(tick, step + 10 - (Date.now() % step));
    };
    timer = window.setTimeout(tick, step + 10 - (Date.now() % step));
    return () => window.clearTimeout(timer);
  }, [step]);
  return now;
}

// --- words for a candle ---------------------------------------------------------------------

const zoneFormats = new Map<string, Intl.DateTimeFormat>();

/** A moment as SodaPop's clock and calendar show it. One formatter is kept for each zone and set of options, as making one is slow. */
function inZone(iso: string, options: Intl.DateTimeFormatOptions): string {
  const zone = calendarZoneName();
  const key = `${zone} ${JSON.stringify(options)}`;
  let format = zoneFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone: zone, ...options });
    zoneFormats.set(key, format);
  }
  return format.format(Date.parse(iso));
}

/** Spans shorter than a day, whose candles are told apart by the time of day. */
const withinDay = (interval: CandleInterval) => interval === "15m" || interval === "1h" || interval === "4h" || interval === "6h";

/** When a candle starts, as its legend and table show it. */
export function candleWhen(iso: string, interval: CandleInterval): string {
  if (withinDay(interval))
    return inZone(iso, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  if (interval === "1w") return `Week of ${inZone(iso, { month: "short", day: "numeric", year: "numeric" })}`;
  return inZone(iso, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function candleSentence(candle: MarketCandleDto, interval: CandleInterval, book: number | null, average: number | null): string {
  const moved =
    candle.openCents === candle.closeCents && candle.highCents === candle.lowCents
      ? `traded at ${usd2(candle.closeCents)}`
      : `opened at ${usd2(candle.openCents)}, high ${usd2(candle.highCents)}, low ${usd2(candle.lowCents)}, closed at ${usd2(candle.closeCents)}`;
  const bookWords = book === null ? "" : ` Book value ${usd2(book)}.`;
  const averageWords = average === null ? "" : ` Average close of the last 20 candles ${usd2(Math.round(average))}.`;
  return `${candleWhen(candle.start, interval)}: ${moved}. ${plural(candle.units, "share")} in ${plural(candle.trades, "trade")}.${bookWords}${averageWords}`;
}

/** The book value in effect when each candle starts; null before the books opened. */
function useBookValues(candles: readonly MarketCandleDto[], bookPoints: readonly ValuePoint[]): (number | null)[] {
  return useMemo(
    () =>
      candles.map((candle) => (bookPoints.length > 0 ? (valueOn(bookPoints, calendarDateOf(candle.start))?.perShareCents ?? null) : null)),
    [candles, bookPoints],
  );
}

/** The average close of each candle and the ones before it, `length` in all; null until there are that many. */
function movingAverage(candles: readonly MarketCandleDto[], length: number): (number | null)[] {
  let sum = 0;
  return candles.map((candle, index) => {
    sum += candle.closeCents;
    if (index >= length) sum -= candles[index - length]!.closeCents;
    return index >= length - 1 ? sum / length : null;
  });
}

// --- the dates under the chart -------------------------------------------------------------------------
//
// Each candle gets a label and a weight from the boundary it starts after the
// candle before it: a new year, month or day, or a round hour. The heaviest
// labels are kept first, then lighter ones where they fit, scanning from the
// left, so the labels fall at even steps and stay put while the chart pans.
// Where trading is thin a month's label can lose its place to the month
// before; the next label then names the month ("Dec 2", not "2").

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SPAN_MS: Record<CandleInterval, number> = {
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "6h": 21_600_000,
  "1d": 86_400_000,
  "1w": 604_800_000,
};
const YEAR_MARK = 70;
const MONTH_MARK = 60;
const DAY_MARK = 50;

interface TimeMark {
  index: number;
  weight: number;
  text: string;
  /** The text names the month or the year. */
  dated: boolean;
  wall: WallTime;
}

function markFor(wall: WallTime, before: WallTime): { weight: number; text: string; dated: boolean } {
  if (wall.year !== before.year) return { weight: YEAR_MARK, text: String(wall.year), dated: true };
  if (wall.month !== before.month) return { weight: MONTH_MARK, text: MONTHS[wall.month - 1] ?? "", dated: true };
  if (wall.day !== before.day) return { weight: DAY_MARK, text: String(wall.day), dated: false };
  const hour = wall.hour % 12 === 0 ? 12 : wall.hour % 12;
  const text = `${hour}${wall.minute === 0 ? "" : `:${String(wall.minute).padStart(2, "0")}`} ${wall.hour < 12 ? "AM" : "PM"}`;
  if (wall.minute !== 0) return { weight: wall.minute === 30 ? 21 : 20, text, dated: false };
  return { weight: wall.hour % 12 === 0 ? 34 : wall.hour % 6 === 0 ? 33 : wall.hour % 3 === 0 ? 32 : 30, text, dated: false };
}

const monthDay = (wall: WallTime) => `${MONTHS[wall.month - 1] ?? ""} ${wall.day}`;

function timeMarks(candles: readonly MarketCandleDto[], interval: CandleInterval, zone: string): TimeMark[] {
  const walls = candles.map((candle) => wallTimeIn(zone, Date.parse(candle.start)));
  return walls.map((wall, index) => {
    const before = walls[index - 1] ?? wallTimeIn(zone, Date.parse(candles[0]!.start) - SPAN_MS[interval]);
    return { index, wall, ...markFor(wall, before) };
  });
}

/** The labels to show, at least `spacing` candles apart, each naming any bigger boundary passed since the label before it. */
function chooseMarks(marks: readonly TimeMark[], spacing: number): TimeMark[] {
  let previous = -1;
  return pickMarks(marks, spacing).map((mark) => {
    let passed = 0;
    for (let index = previous + 1; index <= mark.index; index += 1) passed = Math.max(passed, marks[index]?.weight ?? 0);
    previous = mark.index;
    if (passed <= mark.weight || passed < DAY_MARK) return mark;
    if (mark.weight === MONTH_MARK) return { ...mark, text: `${MONTHS[mark.wall.month - 1] ?? ""} ${mark.wall.year}` };
    // A new month gets its name; a new day in the same month, its number.
    return passed >= MONTH_MARK ? { ...mark, text: monthDay(mark.wall), dated: true } : { ...mark, text: String(mark.wall.day) };
  });
}

function pickMarks(marks: readonly TimeMark[], spacing: number): TimeMark[] {
  const weights = [...new Set(marks.map((mark) => mark.weight))].sort((a, b) => b - a);
  let chosen: TimeMark[] = [];
  for (const weight of weights) {
    const kept = chosen;
    chosen = [];
    let pointer = 0;
    let left = -Infinity;
    for (const mark of marks) {
      if (mark.weight !== weight) continue;
      let right = Infinity;
      while (pointer < kept.length) {
        const heavier = kept[pointer]!;
        if (heavier.index < mark.index) {
          chosen.push(heavier);
          left = heavier.index;
          pointer += 1;
        } else {
          right = heavier.index;
          break;
        }
      }
      if (right - mark.index >= spacing && mark.index - left >= spacing) {
        chosen.push(mark);
        left = mark.index;
      }
    }
    chosen.push(...kept.slice(pointer));
  }
  return chosen;
}

// --- the candle chart ---------------------------------------------------------------------------

/**
 * The colour behind the chart, for marks that cut into it: hollow candles, the
 * ring round the focus dot, the tag on the last price. The screen sets it on a
 * parent, as [--chart-surface:var(--color-term-bg)] on a phone; without it the
 * marks take the panel's colour.
 */
const SURFACE = "var(--chart-surface, var(--color-term-panel))";

const AXIS_FONT = 12;
/** A phone's axis figures, as on an exchange's phone chart, where they stand about 8px tall. */
const PHONE_AXIS_FONT = 11;
/** The band under the plot that holds the dates, on a wide screen and under the depth chart. */
const X_AXIS_HEIGHT = 24;
/** The tag on the price axis: the last price over the time left in the candle, 8px either side of its middle. */
const TAG_HEIGHT = 36;
const MIN_SLOT = 3;
const MAX_SLOT = 40;
/** A candle's slot on a phone before the member zooms, as on an exchange's phone chart; a short history gets wider ones. */
const PHONE_SLOT = 6;
/** Slots across a wide plot before the member zooms. */
const SLOTS_ACROSS = 52;
/** How far the price scale reaches either side of the middle of what is in view, as a share of its span. */
const PHONE_REACH = 0.675;
const WIDE_REACH = 0.58;
/** A price far off the scale is drawn no further than this many pixels past the plot, whose edge trims it. */
const OFF_PLOT = 50_000;

/**
 * How the chart is laid out on a phone and on a wide screen. On a phone it
 * takes the screen's width as an exchange's phone chart does: the legend floats
 * over the top of the plot, the price axis runs to the screen's edge, the price
 * scale leaves about an eighth of the plot free above and below what is in view, and
 * the buttons to reset and zoom sit at the bottom of the plot. A wide screen
 * keeps the legend in a row above the plot and the zoom buttons under it.
 */
interface ChartLayout {
  /** Where the plot starts, under the legend on a wide screen; a phone's legend floats over it. */
  plotTop: number;
  /** The band under the plot that holds the dates. */
  axisHeight: number;
  /** How much of the plot the tallest bar of shares traded fills. */
  volumeShare: number;
  /** The empty room right of the newest candle's middle at rest, as a share of the plot's width. */
  roomShare: number;
  /** The least room between two dates under the plot. */
  labelGap: number;
  /** A candle's body as a share of its slot. */
  bodyShare: number;
  /** No grid line above this, so none runs through the legend. */
  gridTop: number;
}

const PHONE_LAYOUT: ChartLayout = {
  plotTop: 16,
  axisHeight: 22,
  volumeShare: 0.25,
  roomShare: 0.22,
  labelGap: 84,
  bodyShare: 0.8,
  gridTop: 44,
};
const WIDE_LAYOUT: ChartLayout = {
  plotTop: 6,
  axisHeight: X_AXIS_HEIGHT,
  volumeShare: 0.16,
  roomShare: 0.2,
  labelGap: 64,
  bodyShare: 0.66,
  gridTop: 6,
};

const clampSlot = (slot: number) => clamp(slot, MIN_SLOT, MAX_SLOT);

/**
 * A flick's glide, in pixels a millisecond: the least speed at the lift that
 * starts one, the share of its speed it keeps each millisecond, and the speed
 * at which it stops; and the time before the lift its speed is measured over.
 * A fast flick carries on about 350px and stops within about a second.
 */
const GLIDE = { least: 0.3, keep: 0.996, stop: 0.02, measureMs: 80 } as const;

/** Whether the reader asked for less motion, in which case the chart stops where the finger lifts. */
const lessMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The last candle that starts by `instant`, or -1 when none does; the candles run oldest first. */
function lastStartingBy(candles: readonly MarketCandleDto[], instant: number): number {
  let low = 0;
  let high = candles.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (Date.parse(candles[middle]!.start) <= instant) {
      found = middle;
      low = middle + 1;
    } else high = middle - 1;
  }
  return found;
}

/**
 * The key to the candles' colours: a candle that rose, filled or hollow as the
 * style draws it, and one that fell. A wide screen shows it over the chart; a
 * phone, smaller, at the end of the line under it.
 */
function CandleKey({ hollow, compact = false }: { hollow: boolean; compact?: boolean }) {
  // A phone's swatches are as narrow as the one for the shares traded in its legend. They keep their colours with
  // forced colours, as the candles do.
  const swatch = cx("inline-block h-2.5 shrink-0 rounded-[1px] forced-color-adjust-none", compact ? "w-1.5" : "w-2");
  const item = cx("flex items-center", compact ? "gap-1" : "gap-1.5");
  return (
    <ul className={cx("flex shrink-0 items-center", compact ? "gap-2" : "gap-3 pt-0.5 text-xs text-ink-soft")} aria-label="Key">
      <li className={item}>
        <span className={cx(swatch, hollow ? "border-[1.5px] border-term-buy" : "bg-term-buy")} aria-hidden /> Rose
      </li>
      <li className={item}>
        <span className={cx(swatch, "bg-term-sell")} aria-hidden /> Fell
      </li>
    </ul>
  );
}

interface CandleChartProps {
  candles: readonly MarketCandleDto[];
  interval: CandleInterval;
  bookPoints: readonly ValuePoint[];
  lastPriceCents: number | null;
  horseName: string;
  /** Candles filled both ways (the default), hollow when the price rose, or a line through the closes. */
  style?: CandleStyle;
  /** What is drawn with the price; until the member chooses, PHONE_DEFAULT_INDICATORS on a phone and DEFAULT_INDICATORS on a wide screen. */
  indicators?: readonly Indicator[];
}

/** Kept from redrawing while its props stay the same, as when a poll brings no new candles. */
export const CandleChart = memo(function CandleChart({
  candles,
  interval,
  bookPoints,
  lastPriceCents,
  horseName,
  style = "candles",
  indicators: chosen,
}: CandleChartProps) {
  const wide = useWideScreen();
  const layout = wide ? WIDE_LAYOUT : PHONE_LAYOUT;
  const axisFont = wide ? AXIS_FONT : PHONE_AXIS_FONT;
  const indicators = chosen ?? (wide ? DEFAULT_INDICATORS : PHONE_DEFAULT_INDICATORS);
  const [sizeRef, { width, height }] = useSize();
  const [plot, setPlot] = useState<HTMLDivElement | null>(null);
  const plotRef = useCallback(
    (element: HTMLDivElement | null) => {
      sizeRef(element);
      setPlot(element);
    },
    [sizeRef],
  );
  // The width of a candle's slot once the member zooms; until then it follows the chart's width.
  const [zoomSlot, setZoomSlot] = useState<number | null>(null);
  // After panning, the moment the right edge is counted from (the start of the candle it was counted from) and how
  // many slots past that candle the edge sits, so new candles do not move the view. It is read by time, so a new
  // span keeps the place too. Null follows the newest candle, with room after it.
  const [pan, setPan] = useState<{ anchor: number; extra: number } | null>(null);
  // The candle described, by its start, so it stays the same candle as candles arrive.
  const [focusStart, setFocusStart] = useState<string | null>(null);
  const [pointerY, setPointerY] = useState<number | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  // A candle of one span is not a candle of another, so a new span lets go of the one described.
  const [focusSpan, setFocusSpan] = useState(interval);
  if (focusSpan !== interval) {
    setFocusSpan(interval);
    setFocusStart(null);
    setPointerY(null);
  }
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<
    | {
        kind: "drag";
        x: number;
        right: number;
        moved: boolean;
        /** Where the finger was lately, for the speed of a flick. */
        trail: { x: number; at: number }[];
        /** The touch stopped a glide, so it is not a tap. */
        caught: boolean;
      }
    | { kind: "pinch"; distance: number; slot: number }
    | null
  >(null);
  // The frame of a glide under way after a flick; 0 when there is none.
  const glide = useRef(0);
  const uid = useId();
  const liveId = `${uid}-live`;
  const tagWordsId = `${uid}-tag`;
  const offWordsId = `${uid}-off`;
  const clipId = `chart-plot-${uid.replace(/[^\w-]/g, "")}`;
  const meta = intervalMeta(interval);
  const zone = calendarZoneName();
  const showVolume = indicators.includes("volume");
  const showBook = indicators.includes("book");
  const showAverage = indicators.includes("average");

  const books = useBookValues(candles, bookPoints);
  const averages = useMemo(() => movingAverage(candles, 20), [candles]);
  const marks = useMemo(() => timeMarks(candles, interval, zone), [candles, interval, zone]);
  const n = candles.length;

  // The price axis is as wide as its longest figure or the countdown under the last price, measured over every
  // candle so it keeps its width while the chart pans.
  let highest = lastPriceCents ?? 0;
  for (const candle of candles) highest = Math.max(highest, candle.highCents);
  const tagText = Math.max(
    textWidth(dollars(Math.round(highest * 1.1)), axisFont),
    textWidth(interval === "15m" ? "00:00" : "00:00:00", axisFont),
  );
  const plotLeft = 0;
  // A wide screen's tag sits whole inside the chart. A phone's figures end 5px from the screen's edge, its tag runs
  // off that edge with about 5px before its figures, and the grid stops about 13px short of the tag, as on an
  // exchange's phone chart.
  let plotRight: number;
  let tagLeft: number;
  if (wide) {
    plotRight = Math.max(width - Math.ceil(Math.max(tagText, 36) + 13) - 3, plotLeft + 40);
    tagLeft = Math.round(plotRight) + 2;
  } else {
    tagLeft = Math.round(width - 10 - tagText);
    plotRight = Math.max(tagLeft - 3, plotLeft + 40);
  }
  const tagRight = wide ? width - 1 : width + 8;
  const figuresRight = wide ? width - 7 : width - 5;
  const gridRight = wide ? plotRight : plotRight - 10;
  const plotWidth = plotRight - plotLeft;
  const plotTop = layout.plotTop;
  const plotBottom = Math.max(height - layout.axisHeight, plotTop + 60);
  const plotHeight = plotBottom - plotTop;
  // On a phone the price scale spans the whole plot, the bars of shares traded behind its lower part. On a wide
  // screen the candles keep above most of the bars, which fill the bottom of the plot behind them.
  const priceTop = wide ? plotTop + 6 : plotTop;
  const priceBottom = wide ? plotBottom - (showVolume ? plotHeight * 0.13 : 6) : plotBottom;

  // A phone's candles take 6px each, a wide screen's about a 52nd of the plot, or wider where a short history
  // would leave most of the plot empty.
  const baseSlot = wide ? plotWidth / SLOTS_ACROSS : PHONE_SLOT;
  const defaultSlot = clamp(Math.round(Math.max(baseSlot, (plotWidth * (1 - layout.roomShare)) / Math.max(n, 1)) * 2) / 2, 6, 16);
  const slot = zoomSlot ?? defaultSlot;
  const capacity = plotWidth / slot;
  // At rest the newest candle's middle sits roomShare of the plot's width in from its right edge.
  const room = Math.max(Math.round(capacity * layout.roomShare - 0.5), 0);
  // The slot at the plot's right edge, counted in candles: past the newest candle while there is room after it.
  const liveRight = n - 1 + room;
  const minRight = Math.min(Math.floor(capacity) - 1, liveRight);
  // The last candle that starts by the anchor: the same candle while the span stays, the one holding that moment (or
  // the nearest before it) at another span, and the oldest when the span's candles start later.
  const right = pan ? clamp(lastStartingBy(candles, pan.anchor) + pan.extra, minRight, liveRight) : liveRight;
  const start = Math.max(Math.floor(right - capacity) + 1, 0);
  const end = Math.min(right + 1, n);
  const x = (index: number) => plotRight - (right - index + 0.5) * slot;
  const changed = right !== liveRight || zoomSlot !== null;
  const canZoomOut = n > 0 && slot > MIN_SLOT;
  const canZoomIn = n > 0 && slot < MAX_SLOT;

  const setRight = (next: number) => {
    const value = clamp(Math.round(next), minRight, liveRight);
    if (value >= liveRight || n === 0) {
      setPan(null);
      return;
    }
    const index = clamp(value, 0, n - 1);
    setPan({ anchor: Date.parse(candles[index]!.start), extra: value - index });
  };
  const stopGlide = () => {
    if (glide.current) cancelAnimationFrame(glide.current);
    glide.current = 0;
  };
  useEffect(() => stopGlide, []);
  // A glide reads the latest bounds and candles, which move as trades arrive.
  const latest = useRef({ setRight, minRight, liveRight });
  useLayoutEffect(() => {
    latest.current = { setRight, minRight, liveRight };
  });
  /**
   * After a flick the chart carries on the way the finger went, slowing as a
   * phone's lists do, until it stops or reaches either end. A touch stops it.
   */
  const startGlide = (from: number, travelled: number, speed: number, slotWidth: number) => {
    stopGlide();
    let offset = travelled;
    let velocity = speed;
    let last = performance.now();
    let shown = Math.round(from - offset / slotWidth);
    const step = (time: number) => {
      const elapsed = clamp(time - last, 0, 64);
      last = time;
      offset += velocity * elapsed;
      velocity *= GLIDE.keep ** elapsed;
      const target = from - offset / slotWidth;
      const now = latest.current;
      if (Math.round(target) !== shown) {
        shown = Math.round(target);
        now.setRight(target);
      }
      if (Math.abs(velocity) < GLIDE.stop || target <= now.minRight || target >= now.liveRight) {
        glide.current = 0;
        return;
      }
      glide.current = requestAnimationFrame(step);
    };
    glide.current = requestAnimationFrame(step);
  };
  const zoomBy = (factor: number) => {
    stopGlide();
    setZoomSlot((value) => clampSlot((value ?? defaultSlot) * factor));
  };

  // A pinch on a trackpad, or ctrl and the wheel, zooms the chart rather than the page. React's wheel
  // listener is passive and cannot stop the page zooming, so this one is added by hand.
  useEffect(() => {
    if (!plot) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (glide.current) cancelAnimationFrame(glide.current);
      glide.current = 0;
      const factor = Math.exp(-clamp(event.deltaY, -40, 40) * 0.01);
      setZoomSlot((value) => clampSlot((value ?? defaultSlot) * factor));
    };
    plot.addEventListener("wheel", onWheel, { passive: false });
    return () => plot.removeEventListener("wheel", onWheel);
  }, [plot, defaultSlot]);

  const spacing = Math.max(Math.ceil(layout.labelGap / slot), 1);
  const labels = useMemo(() => chooseMarks(marks, spacing), [marks, spacing]);
  // The dates in view that fit whole. The first names its month when it would be a bare day.
  const fits = (index: number, text: string) => {
    const at = x(index);
    const half = textWidth(text, axisFont) / 2;
    return at - half >= plotLeft + 2 && at + half <= width - 2;
  };
  const dates = labels.filter((mark) => mark.index >= start && mark.index < end && fits(mark.index, mark.text));
  const firstDate = dates[0];
  if (firstDate && !firstDate.dated && /^\d{1,2}$/.test(firstDate.text) && fits(firstDate.index, monthDay(firstDate.wall)))
    dates[0] = { ...firstDate, text: monthDay(firstDate.wall), dated: true };

  // The price scale fits the bulk of what is in view: the candles (or the closes for a line) and the book value
  // drawn with them. A high or low far from the rest is left off it (priceScale in lib/chartScale.ts), so one
  // far-off print cannot flatten the other candles; it runs off the plot, where it is cut with a mark and named in
  // the words under the chart. The last price is fitted at once unless it is further off than any real move goes,
  // so a horse's win shows on the chart as it happens. The scale never goes below zero.
  const lows: number[] = [];
  const highs: number[] = [];
  const lines: number[] = [];
  for (let index = start; index < end; index += 1) {
    const candle = candles[index]!;
    lows.push(style === "line" ? candle.closeCents : candle.lowCents);
    highs.push(style === "line" ? candle.closeCents : candle.highCents);
    const book = books[index];
    if (showBook && book !== null && book !== undefined) lines.push(book);
  }
  const newestInView = n > 0 && end === n;
  // The last price is the newest candle's, which may not have caught up with it yet.
  if (newestInView && lastPriceCents !== null && lows.length > 0) {
    lows[lows.length - 1] = Math.min(lows[lows.length - 1]!, lastPriceCents);
    highs[highs.length - 1] = Math.max(highs[highs.length - 1]!, lastPriceCents);
  }
  const { min: yMin, max: yMax } = priceScale({
    lows,
    highs,
    lines,
    keep: newestInView ? lastPriceCents : null,
    reach: wide ? WIDE_REACH : PHONE_REACH,
    below: (plotBottom - priceBottom) / (priceBottom - priceTop),
  });
  const y = (cents: number) => priceTop + ((yMax - cents) / (yMax - yMin)) * (priceBottom - priceTop);
  // Where a price is drawn: one far off the scale is held just past the plot, whose edge trims it.
  const yDrawn = (cents: number) => clamp(y(cents), plotTop - OFF_PLOT, plotBottom + OFF_PLOT);
  const priceAt = (pixel: number) => yMax - ((pixel - priceTop) / (priceBottom - priceTop)) * (yMax - yMin);
  // Grid lines run the plot's whole height, over the bars of shares traded too, and none is below zero.
  // An empty chart has no scale to show, only its message.
  const gridPrices = n === 0 ? [] : priceTicks(Math.max(priceAt(plotBottom), 0), priceAt(plotTop), plotHeight, 48);

  // What runs off the plot, for the marks at its edges and the words under it. Half a pixel over is not counted.
  const offPlot = (cents: number): "below" | "above" | null => {
    const at = y(cents);
    return at > plotBottom + 0.5 ? "below" : at < plotTop - 0.5 ? "above" : null;
  };
  const cuts: { index: number; side: "below" | "above" }[] = [];
  const off: OffScale = { below: null, above: null, last: null, book: null, average: null };
  for (let index = start; index < end; index += 1) {
    const candle = candles[index]!;
    const candleLow = style === "line" ? candle.closeCents : candle.lowCents;
    const candleHigh = style === "line" ? candle.closeCents : candle.highCents;
    if (offPlot(candleLow) === "below") {
      cuts.push({ index, side: "below" });
      off.below = { count: (off.below?.count ?? 0) + 1, cents: Math.min(off.below?.cents ?? candleLow, candleLow) };
    }
    if (offPlot(candleHigh) === "above") {
      cuts.push({ index, side: "above" });
      off.above = { count: (off.above?.count ?? 0) + 1, cents: Math.max(off.above?.cents ?? candleHigh, candleHigh) };
    }
    const book = books[index];
    if (showBook && book !== null && book !== undefined) off.book = offPlot(book) ?? off.book;
    const average = averages[index];
    if (showAverage && average !== null && average !== undefined) off.average = offPlot(average) ?? off.average;
  }
  if (newestInView && lastPriceCents !== null) {
    const side = offPlot(lastPriceCents);
    if (side) off.last = { side, cents: lastPriceCents };
  }
  const offWords = n === 0 ? "" : offScaleWords(style === "line", off);

  let mostUnits = 1;
  for (let index = start; index < end; index += 1) mostUnits = Math.max(mostUnits, candles[index]!.units);
  const volumeTop = plotBottom - plotHeight * layout.volumeShare;
  const volumeY = (units: number) => plotBottom - (units / mostUnits) * (plotBottom - volumeTop);
  const body = Math.max(Math.round(slot * layout.bodyShare), 1);

  const focusIndex = focusStart === null ? -1 : candles.findIndex((candle) => candle.start === focusStart);
  const focused = focusIndex >= start && focusIndex < end ? focusIndex : null;
  const setFocus = (index: number | null) => setFocusStart(index === null ? null : (candles[index]?.start ?? null));
  const indexAt = (pixel: number) => clamp(Math.round(right + 0.5 - (plotRight - pixel) / slot), start, end - 1);
  const inPlot = (pixel: number) => (pixel >= plotTop && pixel <= plotBottom ? pixel : null);

  // The lines start a candle off the left edge, so they run to it; the clip trims them there.
  const from = Math.max(start - 1, 0);
  let bookPath = "";
  let averagePath = "";
  let averagePoints = 0;
  let averageLast: { cx: number; cy: number } | null = null;
  let closePath = "";
  for (let index = from; index < end; index += 1) {
    const book = books[index];
    if (showBook && book !== null && book !== undefined) {
      bookPath += bookPath === "" ? `M${x(index) - slot / 2},${yDrawn(book)}` : `V${yDrawn(book)}`;
      bookPath += `H${x(index) + slot / 2}`;
    }
    const average = averages[index];
    if (showAverage && average !== null && average !== undefined) {
      averagePath += `${averagePath === "" ? "M" : "L"}${x(index)},${yDrawn(average)}`;
      averagePoints += 1;
      averageLast = { cx: x(index), cy: yDrawn(average) };
    }
    if (style === "line") closePath += `${closePath === "" ? "M" : "L"}${x(index)},${yDrawn(candles[index]!.closeCents)}`;
  }
  // A line needs two closes; a lone one, as in a market's first candle, is drawn as a dot.
  const loneClose = style === "line" && end - from === 1 ? candles[from] : undefined;
  // So does the average: with exactly 20 candles it has a single point, also drawn as a dot.
  const loneAverage = averagePoints === 1 ? averageLast : null;

  // The last price keeps its line and tag while the chart pans back, as long as it is within the scale.
  const lastPixel = lastPriceCents === null || n === 0 ? null : Math.round(y(lastPriceCents)) + 0.5;
  const lastY = lastPixel !== null && lastPixel >= plotTop && lastPixel <= plotBottom ? lastPixel : null;
  const tagTop = lastY === null ? null : clamp(Math.round(lastY - TAG_HEIGHT / 2), plotTop, plotBottom - TAG_HEIGHT);

  // The legend: the focused candle, or the newest, against the close before it.
  const legendIndex = focused ?? (n > 0 ? n - 1 : null);
  const legendCandle = legendIndex === null ? null : (candles[legendIndex] ?? null);
  const legendBase = legendIndex === null ? null : (candles[legendIndex - 1]?.closeCents ?? legendCandle?.openCents ?? null);
  const legendChange = legendCandle && legendBase ? legendCandle.closeCents - legendBase : 0;
  const legendWay = legendChange > 0 ? "up" : legendChange < 0 ? "down" : "flat";
  const legendTone = legendWay === "up" ? "text-term-buy-text" : legendWay === "down" ? "text-term-sell-text" : "text-ink-soft";
  const legendSign = legendWay === "up" ? "+" : legendWay === "down" ? "−" : "";
  const legendMove = `${legendSign}${dollars(Math.abs(legendChange))} (${percentSigned(legendBase ? (legendChange / legendBase) * 100 : 0)})`;
  const legendBook = legendIndex === null ? null : (books[legendIndex] ?? null);
  const legendAverage = legendIndex === null ? null : (averages[legendIndex] ?? null);
  const legendRose = legendCandle ? legendCandle.closeCents >= legendCandle.openCents : true;

  const point = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    stopGlide();
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      zoomBy(1.25);
      return;
    }
    if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      zoomBy(1 / 1.25);
      return;
    }
    if (n === 0) return;
    const current = focused ?? end - 1;
    let next: number;
    if (event.key === "ArrowLeft") next = Math.max(current - 1, 0);
    else if (event.key === "ArrowRight") next = Math.min(current + 1, n - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = n - 1;
    else if (event.key === "Escape") {
      setFocus(null);
      return;
    } else return;
    event.preventDefault();
    setKeyboard(true);
    setPointerY(null);
    // Keep the chosen candle in view.
    if (next < start) setRight(next + Math.floor(capacity) - 1);
    else if (next >= end) setRight(next === n - 1 ? liveRight : next);
    setFocus(next);
  };

  const reset = (event: MouseEvent<HTMLButtonElement>) => {
    stopGlide();
    setPan(null);
    setZoomSlot(null);
    setFocus(null);
    setPointerY(null);
    // A wide screen's button goes once the chart is reset, so a keyboard carries on from the chart. A phone's stays.
    if (wide && event.detail === 0) plot?.focus();
  };

  const zoneWords = zone === "America/New_York" ? "New York" : zone;
  // The tag's price and countdown are drawn, so a screen reader is given them in words.
  const showTagWords = lastPriceCents !== null && n > 0;
  const swatch = "inline-block shrink-0 rounded-full";
  const volumeSwatch = cx(
    "inline-block h-2.5 w-1.5 shrink-0 rounded-[1px] forced-color-adjust-none",
    legendRose ? "bg-term-buy/35" : "bg-term-sell/35",
  );
  const bookKey = (
    <span className="inline-flex items-center gap-1.5">
      <span className={cx(swatch, "h-0.5 w-3 bg-term-book")} />
      Book value <span className="text-ink">{legendBook === null ? "–" : dollars(legendBook)}</span>
    </span>
  );
  const averageKey = (
    <span className="inline-flex items-center gap-1.5">
      <span className={cx(swatch, "h-[1.5px] w-3 bg-ink-soft")} />
      Avg (20) <span className="text-ink">{legendAverage === null ? "–" : dollars(Math.round(legendAverage))}</span>
    </span>
  );
  const prices = legendCandle && (
    <>
      O <span className="text-ink">{dollars(legendCandle.openCents)}</span> H{" "}
      <span className="text-ink">{dollars(legendCandle.highCents)}</span> L{" "}
      <span className="text-ink">{dollars(legendCandle.lowCents)}</span> C{" "}
      <span className="text-ink">{dollars(legendCandle.closeCents)}</span>
    </>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {wide && (
        <div className="flex items-start justify-between gap-x-4 px-3 pt-2">
          <div className="min-w-0" aria-hidden>
            <p className="figure flex min-h-5 flex-wrap items-baseline gap-x-2.5 text-[0.8125rem] leading-5">
              {legendCandle && (
                <>
                  {focused !== null && <span className="text-ink-soft">{candleWhen(legendCandle.start, interval)}</span>}
                  <span className={legendTone}>{dollars(legendCandle.closeCents)}</span>
                  <span className={legendTone}>{legendMove}</span>
                  <span className="text-ink-soft">{prices}</span>
                </>
              )}
            </p>
            {legendCandle && (showBook || showAverage || showVolume) && (
              <p className="figure flex flex-wrap items-center gap-x-3 text-xs leading-5 text-ink-soft">
                {showBook && bookKey}
                {showAverage && averageKey}
                {showVolume && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className={volumeSwatch} />
                    Vol <span className="text-ink">{count(legendCandle.units)}</span> {legendCandle.units === 1 ? "share" : "shares"}
                  </span>
                )}
              </p>
            )}
          </div>
          {style !== "line" && n > 0 && <CandleKey hollow={style === "hollow"} />}
        </div>
      )}

      {/* At least 15rem tall, unless the page sets --chart-min, as a phone on its side does to fit the chart on screen. */}
      <div className="relative min-h-[var(--chart-min,15rem)] flex-1">
        <div
          ref={plotRef}
          className="absolute inset-0 cursor-crosshair touch-pan-y outline-offset-[-2px] select-none"
          tabIndex={0}
          role="group"
          aria-roledescription="chart"
          aria-label={`Price of a share in ${horseName}: ${style === "line" ? "a point on the line" : "a candle"} for each ${meta.unit} with trades. Use the left and right arrow keys to move between candles, and plus and minus to zoom.`}
          aria-describedby={[showTagWords && tagWordsId, offWords && offWordsId, liveId].filter(Boolean).join(" ")}
          onKeyDown={onKey}
          onFocus={(event) => {
            // A keyboard arrives on the newest candle in view; a click or a tap does not.
            if (event.target !== event.currentTarget || focused !== null || n === 0) return;
            if (!event.currentTarget.matches(":focus-visible")) return;
            setKeyboard(true);
            setFocus(end - 1);
          }}
          onBlur={() => keyboard && setFocus(null)}
          onPointerDown={(event) => {
            if (event.pointerType === "mouse" && event.button !== 0) return;
            // A touch stops a glide where it is, and is not taken for a tap.
            const caught = glide.current !== 0;
            stopGlide();
            const at = point(event);
            pointers.current.set(event.pointerId, at);
            if (event.pointerType !== "touch") event.currentTarget.setPointerCapture(event.pointerId);
            const [a, b] = [...pointers.current.values()];
            if (a && b) {
              // Two fingers: a pinch.
              gesture.current = { kind: "pinch", distance: Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1), slot };
              setFocus(null);
              setPointerY(null);
            } else {
              gesture.current = { kind: "drag", x: at.x, right, moved: false, trail: [{ x: at.x, at: event.timeStamp }], caught };
            }
          }}
          onPointerMove={(event) => {
            const at = point(event);
            const held = pointers.current.has(event.pointerId);
            if (held) pointers.current.set(event.pointerId, at);
            const current = gesture.current;
            if (current?.kind === "pinch") {
              const [a, b] = [...pointers.current.values()];
              if (a && b) setZoomSlot(clampSlot((current.slot * Math.hypot(a.x - b.x, a.y - b.y)) / current.distance));
              return;
            }
            if (current?.kind === "drag" && held) {
              current.trail.push({ x: at.x, at: event.timeStamp });
              while (current.trail.length > 2 && current.trail[0]!.at < event.timeStamp - GLIDE.measureMs) current.trail.shift();
              if (Math.abs(at.x - current.x) > 4) current.moved = true;
              if (current.moved) setRight(current.right - Math.round((at.x - current.x) / slot));
            }
            // A finger only pans; a mouse or a pen also moves the crosshair.
            if (event.pointerType === "touch" || n === 0) return;
            setKeyboard(false);
            setFocus(indexAt(at.x));
            setPointerY(inPlot(at.y));
          }}
          onPointerUp={(event) => {
            const current = gesture.current;
            pointers.current.delete(event.pointerId);
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            if (current?.kind === "drag" && !current.moved && !current.caught && event.pointerType === "touch" && n > 0) {
              // A tap shows the candle under it, and a second tap on it hides it again.
              const at = point(event);
              const index = indexAt(at.x);
              setKeyboard(false);
              setFocus(index === focused ? null : index);
              setPointerY(index === focused ? null : inPlot(at.y));
            }
            // A finger (or a pen) that lifts while moving fast enough sets the chart gliding on; a mouse does not.
            if (
              current?.kind === "drag" &&
              current.moved &&
              event.pointerType !== "mouse" &&
              pointers.current.size === 0 &&
              !lessMotion()
            ) {
              const at = point(event);
              const recent = [...current.trail, { x: at.x, at: event.timeStamp }].filter(
                (sample) => sample.at >= event.timeStamp - GLIDE.measureMs,
              );
              const first = recent[0];
              const took = first ? event.timeStamp - first.at : 0;
              const speed = first && took > 0 ? (at.x - first.x) / took : 0;
              if (Math.abs(speed) >= GLIDE.least) startGlide(current.right, at.x - current.x, speed, slot);
            }
            if (pointers.current.size === 0) gesture.current = null;
          }}
          onPointerCancel={(event) => {
            // The page took the finger over, to scroll.
            pointers.current.delete(event.pointerId);
            if (pointers.current.size === 0) gesture.current = null;
          }}
          onPointerLeave={(event) => {
            // A finger leaves as it lifts; what it showed stays until the next tap.
            if (event.pointerType === "touch" || gesture.current) return;
            setFocus(null);
            setPointerY(null);
          }}
        >
          {width > 0 && height > 0 && (
            <svg width={width} height={height} className="absolute inset-0 block" aria-hidden>
              <defs>
                <clipPath id={clipId}>
                  <rect x={plotLeft} y={plotTop} width={plotWidth} height={plotHeight} />
                </clipPath>
              </defs>

              {/* faint grid lines, and the prices at the right. One too near the plot's top or bottom for its price is
                  left out, so no unlabelled line sits on the base of the bars of shares traded. One under the tag
                  keeps its line, as on an exchange's phone chart. */}
              {gridPrices.map((tick) => {
                const lineY = Math.round(y(tick)) + 0.5;
                if (lineY < layout.gridTop || lineY < plotTop + 7 || lineY > plotBottom - 7) return null;
                const underTag = tagTop !== null && lineY > tagTop - 6 && lineY < tagTop + TAG_HEIGHT + 6;
                return (
                  <g key={tick}>
                    <line x1={plotLeft} x2={gridRight} y1={lineY} y2={lineY} stroke="var(--color-term-line)" strokeWidth={1} />
                    {!underTag && (
                      <text
                        x={wide ? width - 6 : figuresRight}
                        y={lineY}
                        dy="0.35em"
                        textAnchor="end"
                        className="figure"
                        fontSize={axisFont}
                        fill="var(--color-ink-faint)"
                      >
                        {dollars(tick)}
                      </text>
                    )}
                  </g>
                );
              })}

              <g clipPath={`url(#${clipId})`}>
                {/* shares traded, behind the candles */}
                {showVolume &&
                  candles.slice(start, end).map((candle, offset) => {
                    const index = start + offset;
                    const top = volumeY(candle.units);
                    return (
                      <rect
                        key={`v${candle.start}`}
                        x={Math.round(x(index) - body / 2)}
                        y={top}
                        width={body}
                        height={Math.max(plotBottom - top, 1)}
                        fill={candle.closeCents >= candle.openCents ? "var(--color-term-buy)" : "var(--color-term-sell)"}
                        opacity={0.35}
                        shapeRendering="crispEdges"
                      />
                    );
                  })}

                {/* the book value */}
                {bookPath && <path d={bookPath} fill="none" stroke="var(--color-term-book)" strokeWidth={2} strokeLinejoin="round" />}

                {/* the price: a line through the closes, in ink so its colour says nothing of rise or fall, or candles */}
                {style === "line" ? (
                  loneClose ? (
                    <circle cx={x(from)} cy={yDrawn(loneClose.closeCents)} r={2.5} fill="var(--color-ink)" />
                  ) : (
                    closePath && (
                      <path
                        d={closePath}
                        fill="none"
                        stroke="var(--color-ink)"
                        strokeWidth={2}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    )
                  )
                ) : (
                  <g shapeRendering="crispEdges">
                    {candles.slice(start, end).map((candle, offset) => {
                      const index = start + offset;
                      const up = candle.closeCents >= candle.openCents;
                      const color = up ? "var(--color-term-buy)" : "var(--color-term-sell)";
                      const left = Math.round(x(index) - body / 2);
                      const top = yDrawn(Math.max(candle.openCents, candle.closeCents));
                      const bottom = yDrawn(Math.min(candle.openCents, candle.closeCents));
                      return (
                        <g key={candle.start}>
                          <line
                            x1={left + body / 2}
                            x2={left + body / 2}
                            y1={yDrawn(candle.highCents)}
                            y2={yDrawn(candle.lowCents)}
                            stroke={color}
                            strokeWidth={1}
                          />
                          {style === "hollow" && up ? (
                            <rect
                              x={left + 0.5}
                              y={top + 0.5}
                              width={Math.max(body - 1, 1)}
                              height={Math.max(bottom - top - 1, 1)}
                              fill={SURFACE}
                              stroke={color}
                              strokeWidth={1}
                            />
                          ) : (
                            <rect x={left} y={top} width={body} height={Math.max(bottom - top, 1)} fill={color} />
                          )}
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* the moving average */}
                {loneAverage ? (
                  <circle cx={loneAverage.cx} cy={loneAverage.cy} r={2} fill="var(--color-ink-soft)" />
                ) : (
                  averagePath && (
                    <path
                      d={averagePath}
                      fill="none"
                      stroke="var(--color-ink-soft)"
                      strokeWidth={1.5}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  )
                )}

                {/* a small arrowhead at the plot's edge where a candle, or the line, runs off the scale: in ink, so
                    it says nothing of rise or fall, and edged in the chart's own colour to stand clear of the candle */}
                {cuts.map(({ index, side }) => {
                  const middle = style === "line" ? x(index) : Math.round(x(index) - body / 2) + body / 2;
                  const tip = side === "below" ? plotBottom - 1 : plotTop + 1;
                  const base = side === "below" ? tip - 6 : tip + 6;
                  return (
                    <path
                      key={`${side}${candles[index]!.start}`}
                      data-off-scale={side}
                      d={`M${middle - 5},${base}H${middle + 5}L${middle},${tip}Z`}
                      fill="var(--color-ink)"
                      stroke={SURFACE}
                      strokeWidth={1}
                      strokeLinejoin="round"
                    />
                  );
                })}
              </g>

              {/* the last price, across the plot to its tag on the axis */}
              {lastY !== null && tagTop !== null && lastPriceCents !== null && (
                <>
                  <line
                    x1={plotLeft}
                    x2={wide ? plotRight + 2 : plotRight}
                    y1={lastY}
                    y2={lastY}
                    stroke="var(--color-ink-faint)"
                    strokeOpacity={wide ? 1 : 0.42}
                    strokeDasharray={wide ? "3 3" : "4 4"}
                    strokeWidth={1}
                  />
                  <LastPriceTag
                    left={tagLeft}
                    top={tagTop}
                    right={tagRight}
                    figuresRight={figuresRight}
                    faint={!wide}
                    fontSize={axisFont}
                    price={dollars(lastPriceCents)}
                    interval={interval}
                  />
                </>
              )}

              {/* dates along the bottom */}
              {dates.map((mark) => (
                <text
                  key={`d${candles[mark.index]?.start ?? mark.index}`}
                  x={x(mark.index)}
                  y={plotBottom + 16}
                  textAnchor="middle"
                  className="figure"
                  fontSize={axisFont}
                  fill="var(--color-ink-faint)"
                >
                  {mark.text}
                </text>
              ))}

              {/* crosshair */}
              {focused !== null && (
                <g pointerEvents="none">
                  <line
                    x1={x(focused)}
                    x2={x(focused)}
                    y1={plotTop}
                    y2={plotBottom}
                    stroke="var(--color-ink-soft)"
                    strokeDasharray="2 3"
                    strokeWidth={1}
                  />
                  {pointerY !== null && (
                    <>
                      <line
                        x1={plotLeft}
                        x2={plotRight}
                        y1={pointerY}
                        y2={pointerY}
                        stroke="var(--color-ink-soft)"
                        strokeDasharray="2 3"
                        strokeWidth={1}
                      />
                      <rect
                        x={tagLeft}
                        y={clamp(pointerY - 10, plotTop, plotBottom - 20)}
                        width={Math.max(tagRight - tagLeft, 0)}
                        height={20}
                        rx={4}
                        fill="var(--color-term-raised)"
                      />
                      <text
                        x={figuresRight}
                        y={clamp(pointerY - 10, plotTop, plotBottom - 20) + 10}
                        dy="0.35em"
                        textAnchor="end"
                        className="figure"
                        fontSize={axisFont}
                        fill="var(--color-ink)"
                      >
                        {dollars(priceAt(pointerY))}
                      </text>
                    </>
                  )}
                  {keyboard && (
                    <circle
                      cx={x(focused)}
                      cy={clamp(y(candles[focused]!.closeCents), plotTop, plotBottom)}
                      r={4}
                      fill="var(--color-ink)"
                      stroke={SURFACE}
                      strokeWidth={2}
                    />
                  )}
                </g>
              )}
            </svg>
          )}
          {n === 0 && (
            <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-balance text-ink-soft">
              No trades yet. The first trade draws the first candle.
            </p>
          )}
          {showTagWords && <LastPriceWords id={tagWordsId} priceCents={lastPriceCents} interval={interval} />}
          <p id={liveId} className="sr-only" aria-live="polite">
            {keyboard && focused !== null && candles[focused]
              ? candleSentence(
                  candles[focused]!,
                  interval,
                  showBook ? (books[focused] ?? null) : null,
                  showAverage ? (averages[focused] ?? null) : null,
                )
              : ""}
          </p>
        </div>

        {/* A phone's legend floats over the top of the plot: one line at rest, as on an exchange's phone chart; a tap on
            a candle adds its time and prices, and the book value and the average add their keys. */}
        {!wide && legendCandle && (
          <div className="pointer-events-none absolute top-5 left-2 max-w-[calc(100%-4.5rem)] text-[0.6875rem] leading-5" aria-hidden>
            <p className="figure flex flex-wrap items-baseline gap-x-2.5">
              {focused !== null && <span className="text-ink-soft">{candleWhen(legendCandle.start, interval)}</span>}
              <span className={legendTone}>{dollars(legendCandle.closeCents)}</span>
              <span className={legendTone}>{legendMove}</span>
              {showVolume && (
                <span className="inline-flex items-center gap-1 self-center text-ink-faint">
                  <span className={volumeSwatch} />
                  Vol {count(legendCandle.units)}
                </span>
              )}
            </p>
            {(focused !== null || showBook || showAverage) && (
              <p className="figure flex flex-wrap items-center gap-x-3 text-ink-soft">
                {focused !== null && <span>{prices}</span>}
                {showBook && bookKey}
                {showAverage && averageKey}
              </p>
            )}
          </div>
        )}

        {/* A phone's chart always shows a button to reset it at the bottom of the plot, as on an exchange's phone chart,
            with quieter zoom out and zoom in either side, so a pinch and a drag each have a one-finger way round them.
            Each target is 44px across; they meet without overlapping (PlotButton). */}
        {!wide && n > 0 && (
          <div
            className="pointer-events-none absolute inset-x-0 flex items-center justify-center gap-2.5"
            style={{ bottom: layout.axisHeight + 12 }}
          >
            <PlotButton label="Zoom out" onClick={() => zoomBy(1 / 1.4)} available={canZoomOut} side="left">
              <Minus className="size-3.5" aria-hidden />
            </PlotButton>
            <PlotButton label="Reset the chart" onClick={reset} side="middle">
              <RotateCcw className="size-[0.8125rem]" aria-hidden />
            </PlotButton>
            <PlotButton label="Zoom in" onClick={() => zoomBy(1.4)} available={canZoomIn} side="right">
              <Plus className="size-3.5" aria-hidden />
            </PlotButton>
          </div>
        )}

        {/* A wide screen's reset shows once the member pans or zooms: a small round button, with a target 44px across. */}
        {wide && changed && (
          <button
            type="button"
            onClick={reset}
            aria-label="Reset the chart"
            title="Reset the chart"
            className="absolute left-1/2 grid size-8 -translate-x-1/2 cursor-pointer place-items-center rounded-full bg-term-raised text-ink-soft shadow-md shadow-black/40 after:absolute after:-inset-1.5 after:rounded-full hover:text-ink"
            style={{ bottom: layout.axisHeight + 6 }}
          >
            <RotateCcw className="size-4" aria-hidden />
          </button>
        )}
      </div>

      {wide ? (
        <div className="flex items-center justify-between gap-x-4 border-t border-term-line px-3 py-1.5 text-xs text-ink-faint">
          <div className="min-w-0">
            {/* What the scale cuts comes first, in a stronger ink than the standing line under it. */}
            {offWords && (
              <p id={offWordsId} className="text-ink-soft">
                {offWords}
              </p>
            )}
            <p>
              Practice trades on sample data, in {zoneWords} time. {meta.empty} with no trades are left out.
              {showBook && " Book value is the estimate from the horse’s books."}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              className="cursor-pointer rounded p-1 text-ink-soft hover:bg-term-raised hover:text-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
              onClick={() => canZoomOut && zoomBy(1 / 1.4)}
              aria-disabled={!canZoomOut || undefined}
              aria-label="Show more candles"
              title="Show more candles"
            >
              <Minus className="size-4" aria-hidden />
            </button>
            <button
              type="button"
              className="cursor-pointer rounded p-1 text-ink-soft hover:bg-term-raised hover:text-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
              onClick={() => canZoomIn && zoomBy(1.4)}
              aria-disabled={!canZoomIn || undefined}
              aria-label="Show fewer, wider candles"
              title="Show fewer, wider candles"
            >
              <Plus className="size-4" aria-hidden />
            </button>
          </div>
        </div>
      ) : (
        // A phone's line under the chart takes the size of its other figures, so the key to the candles fits at its end.
        <div className="flex items-start justify-between gap-x-2 px-3 pb-1 text-[0.6875rem] leading-4 text-ink-faint">
          <div className="min-w-0">
            {offWords && (
              <p id={offWordsId} className="text-ink-soft">
                {offWords}
              </p>
            )}
            <p>
              Practice trades, {zoneWords} time. Empty spans are left out.
              {showBook && " Book value is the estimate from the horse’s books."}
            </p>
          </div>
          {style !== "line" && n > 0 && <CandleKey hollow={style === "hollow"} compact />}
        </div>
      )}
    </div>
  );
});

/**
 * A button at the bottom of a phone's plot. The one in the middle is a 24px
 * square a shade lighter than the chart; the ones either side are bare 20px
 * glyphs that take a fill under a finger or the pointer. Their middles are
 * 32px apart, and each target is 44px across: the middle one's around it,
 * the side ones' reaching outwards, so the three meet without overlapping.
 * A side button at the end of the zoom is unavailable rather than disabled,
 * so it keeps a keyboard's focus.
 */
function PlotButton({
  label,
  onClick,
  available = true,
  side,
  children,
}: {
  label: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  available?: boolean;
  side: "left" | "middle" | "right";
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={!available || undefined}
      onClick={(event) => available && onClick(event)}
      className={cx(
        "press pointer-events-auto relative grid cursor-pointer place-items-center rounded-md text-ink-faint after:absolute hover:bg-term-raised hover:text-ink active:bg-term-raised aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent",
        side === "middle"
          ? "size-6 bg-term-panel after:-inset-2.5"
          : cx("size-5 after:-inset-y-3", side === "left" ? "after:right-0 after:-left-6" : "after:-right-6 after:left-0"),
      )}
    >
      {children}
    </button>
  );
}

/**
 * The tag on the price axis: the last price and, under it, the time left in
 * the current candle. It ticks each second on its own, so the chart around it
 * does not redraw. On a phone it runs off the screen's edge, its border as
 * faint as the dashed line that leads to it.
 */
function LastPriceTag({
  left,
  top,
  right,
  figuresRight,
  faint,
  fontSize,
  price,
  interval,
}: {
  left: number;
  top: number;
  right: number;
  figuresRight: number;
  faint: boolean;
  fontSize: number;
  price: string;
  interval: CandleInterval;
}) {
  const now = useClock(1_000);
  const middle = top + TAG_HEIGHT / 2;
  return (
    <g>
      <rect
        x={left + 0.5}
        y={top + 0.5}
        width={Math.max(right - left - 1, 0)}
        height={TAG_HEIGHT - 1}
        rx={4}
        fill={SURFACE}
        stroke="var(--color-ink-faint)"
        strokeOpacity={faint ? 0.42 : 1}
        strokeWidth={1}
      />
      <text
        x={figuresRight}
        y={middle - 8}
        dy="0.35em"
        textAnchor="end"
        className="figure"
        fontSize={fontSize}
        fontWeight={faint ? 500 : undefined}
        fill="var(--color-ink)"
      >
        {price}
      </text>
      <text
        x={figuresRight}
        y={middle + 8}
        dy="0.35em"
        textAnchor="end"
        className="figure"
        fontSize={fontSize}
        fontWeight={faint ? 500 : undefined}
        fill="var(--color-ink)"
      >
        <title>Time left in this candle</title>
        {countdownText(spanEnd(interval, now) - now, interval)}
      </text>
    </g>
  );
}

/**
 * The tag's figures in words, for a screen reader: the last price and the
 * time left in the candle. They change once a minute, not each second.
 */
function LastPriceWords({ id, priceCents, interval }: { id: string; priceCents: number; interval: CandleInterval }) {
  const now = useClock(60_000);
  return (
    <p id={id} className="sr-only">
      Last price {usd2(priceCents)}. Time left in this candle: {countdownWords(spanEnd(interval, now) - now)}.
    </p>
  );
}

// --- the candles as a table ---------------------------------------------------------------------------

/** How many rows the table lists at first, and how many more each press of Show older adds. */
const TABLE_PAGE = 60;

/**
 * The candles as rows, newest first: every figure the chart draws, for a
 * screen reader or anyone who wants them exact. The newest rows come first and
 * older ones on request, so a long history does not hold up the screen.
 */
export const CandleTableView = memo(function CandleTableView({
  candles,
  interval,
  bookPoints,
  horseName,
  indicators: chosen,
}: {
  candles: readonly MarketCandleDto[];
  interval: CandleInterval;
  bookPoints: readonly ValuePoint[];
  horseName?: string;
  /** What the chart draws with the price, as CandleChart takes it; the moving average adds a column. */
  indicators?: readonly Indicator[];
}) {
  const wide = useWideScreen();
  const showAverage = (chosen ?? (wide ? DEFAULT_INDICATORS : PHONE_DEFAULT_INDICATORS)).includes("average");
  const books = useBookValues(candles, bookPoints);
  const averages = useMemo(() => (showAverage ? movingAverage(candles, 20) : []), [candles, showAverage]);
  const meta = intervalMeta(interval);
  const zone = calendarZoneName();
  const zoneWords = zone === "America/New_York" ? "New York" : zone;
  const region = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(TABLE_PAGE);
  // A new span starts again from its newest rows.
  const [limitSpan, setLimitSpan] = useState(interval);
  if (limitSpan !== interval) {
    setLimitSpan(interval);
    setLimit(TABLE_PAGE);
  }
  const first = Math.max(candles.length - limit, 0);
  const rows: { candle: MarketCandleDto; book: number | null; average: number | null }[] = [];
  for (let index = candles.length - 1; index >= first; index -= 1) {
    rows.push({ candle: candles[index]!, book: books[index] ?? null, average: averages[index] ?? null });
  }
  const showOlder = () => {
    // The button goes once every row is listed, so a keyboard carries on from the table.
    if (first <= TABLE_PAGE) region.current?.focus({ preventScroll: true });
    setLimit(limit + TABLE_PAGE);
  };
  // Sticky cells take the chart's surface so rows scroll under them unseen.
  const surface = "bg-[var(--chart-surface,var(--color-term-panel))]";
  const th = `sticky top-0 ${surface} px-3 py-2 text-left text-xs font-semibold text-ink-faint`;
  const td = "border-t border-term-line px-3 py-1.5 text-xs";
  const num = `${td} figure text-right whitespace-nowrap`;
  const bookWords = " Book value is the estimate from the horse’s books.";
  return (
    <div className="flex h-full min-h-0 flex-col">
      {rows.length === 0 ? (
        <p className="flex min-h-[var(--chart-min,15rem)] flex-1 items-center justify-center px-6 text-center text-sm text-ink-soft">
          No trades yet. The first trade makes the first row.
        </p>
      ) : (
        <div
          ref={region}
          className="relative min-h-[var(--chart-min,15rem)] flex-1 basis-0 overflow-auto"
          tabIndex={0}
          role="region"
          aria-label={`Price of a share${horseName ? ` in ${horseName}` : ""}, as a table`}
        >
          <table className="w-full min-w-[36rem] border-collapse">
            <caption className="sr-only">
              One row for each {meta.unit} with trades, newest first, in {zoneWords} time.
            </caption>
            <thead>
              <tr>
                <th scope="col" className={`${th} left-0 z-10`}>
                  From
                </th>
                {["Open", "High", "Low", "Close", "Shares", "Trades", "Book value", ...(showAverage ? ["Avg (20)"] : [])].map((label) => (
                  <th key={label} scope="col" className={`${th} text-right`}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ candle, book, average }) => (
                <tr key={candle.start}>
                  <th scope="row" className={`${td} sticky left-0 ${surface} text-left font-normal whitespace-nowrap text-ink-soft`}>
                    {candleWhen(candle.start, interval)}
                  </th>
                  <td className={num}>{usd2(candle.openCents)}</td>
                  <td className={num}>{usd2(candle.highCents)}</td>
                  <td className={num}>{usd2(candle.lowCents)}</td>
                  <td className={num}>{usd2(candle.closeCents)}</td>
                  <td className={num}>{count(candle.units)}</td>
                  <td className={num}>{count(candle.trades)}</td>
                  <td className={num}>{book === null ? "–" : usd2(book)}</td>
                  {showAverage && <td className={num}>{average === null ? "–" : usd2(Math.round(average))}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          {first > 0 && (
            // Held at the left while the table scrolls sideways.
            <div className="sticky left-0 flex w-max items-center gap-3 px-3 py-2.5">
              <button
                type="button"
                onClick={showOlder}
                className="press h-8 cursor-pointer rounded-lg bg-term-raised px-3 text-xs font-semibold text-ink hover:bg-term-line"
              >
                Show older
              </button>
              <span className="text-xs text-ink-faint">
                Showing the newest {count(rows.length)} of {count(candles.length)}
              </span>
            </div>
          )}
        </div>
      )}
      <p className="px-3 pt-1.5 pb-2 text-xs text-ink-faint lg:border-t lg:border-term-line">
        <span className="lg:hidden">
          Practice trades, {zoneWords} time. Spans with no trades are left out.{bookWords}
        </span>
        <span className="hidden lg:inline">
          Practice trades on sample data, in {zoneWords} time. {meta.empty} with no trades are left out.{bookWords}
        </span>
      </p>
    </div>
  );
});

// --- the depth chart ------------------------------------------------------------------------------

/** The depth chart's axis at the right, for counts of shares. */
const DEPTH_AXIS_WIDTH = 56;

interface DepthChartProps {
  bids: readonly MarketLevelDto[];
  asks: readonly MarketLevelDto[];
  horseName: string;
}

interface Step {
  priceCents: number;
  /** Shares waiting at this price or better. */
  total: number;
  /** What those shares come to. */
  valueCents: number;
}

function cumulative(levels: readonly MarketLevelDto[]): Step[] {
  let total = 0;
  let valueCents = 0;
  return levels.map((level) => {
    total += level.units;
    valueCents += level.units * level.priceCents;
    return { priceCents: level.priceCents, total, valueCents };
  });
}

/** Kept from redrawing while the orders stay the same. */
export const DepthChart = memo(function DepthChart({ bids, asks, horseName }: DepthChartProps) {
  const wide = useWideScreen();
  // A phone's axis figures are a size smaller, as on the candle chart.
  const axisFont = wide ? AXIS_FONT : PHONE_AXIS_FONT;
  const [ref, { width, height }] = useSize();
  const [focus, setFocus] = useState<{
    side: "buy" | "sell";
    index: number;
  } | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const liveId = useId();
  const furtherOutId = useId();
  const buySteps = useMemo(() => cumulative(bids), [bids]);
  const sellSteps = useMemo(() => cumulative(asks), [asks]);
  // The chart draws a window around the mid price, so one far-off order cannot flatten the rest (depthWindow in
  // lib/chartScale.ts). The orders beyond it are counted in the words under the chart.
  const frame = useMemo(
    () =>
      depthWindow(
        bids.map((level) => level.priceCents),
        asks.map((level) => level.priceCents),
      ),
    [bids, asks],
  );

  const plotLeft = 8;
  const plotRight = Math.max(width - DEPTH_AXIS_WIDTH, plotLeft + 40);
  const top = 26;
  const bottom = Math.max(height - X_AXIS_HEIGHT, top + 40);

  if (frame === null) {
    return (
      <div className="flex h-full min-h-[var(--chart-min,15rem)] items-center justify-center px-6 text-center text-sm text-ink-soft">
        No orders are waiting on either side.
      </div>
    );
  }
  const { mid, min: xMin, max: xMax } = frame;
  // Each side's steps inside the window, best first. The totals at each step are of that price and better, so
  // leaving out the far ones changes none of them.
  const shownBuys = buySteps.slice(0, frame.bids);
  const shownSells = sellSteps.slice(0, frame.asks);
  const furtherOut = [furtherOutWords("buy", bids.slice(frame.bids)), furtherOutWords("sell", asks.slice(frame.asks))]
    .filter(Boolean)
    .join(" ");
  const x = (cents: number) => plotLeft + ((cents - xMin) / (xMax - xMin)) * (plotRight - plotLeft);
  const most = Math.max(shownBuys.at(-1)?.total ?? 0, shownSells.at(-1)?.total ?? 0, 1);
  const yTop = most * 1.12;
  const y = (units: number) => bottom - (units / yTop) * (bottom - top);
  const unitTicks = ticks(0, yTop, Math.max(Math.round((bottom - top) / 50), 2)).filter((tick) => tick > 0);
  const priceMarks = ticks(xMin, xMax, Math.max(Math.round((plotRight - plotLeft) / 110), 2));

  const area = (steps: readonly Step[], edge: number) => {
    if (steps.length === 0) return "";
    let path = `M${x(steps[0]!.priceCents)},${bottom}`;
    for (const [index, step] of steps.entries()) {
      if (index > 0) path += `H${x(step.priceCents)}`;
      path += `V${y(step.total)}`;
    }
    return `${path}H${x(edge)}V${bottom}Z`;
  };
  const line = (steps: readonly Step[], edge: number) => {
    if (steps.length === 0) return "";
    let path = `M${x(steps[0]!.priceCents)},${bottom}`;
    for (const [index, step] of steps.entries()) {
      if (index > 0) path += `H${x(step.priceCents)}`;
      path += `V${y(step.total)}`;
    }
    return `${path}H${x(edge)}`;
  };

  const stops: { side: "buy" | "sell"; index: number; price: number }[] = [
    ...shownBuys.map((step, index) => ({
      side: "buy" as const,
      index,
      price: step.priceCents,
    })),
    ...shownSells.map((step, index) => ({
      side: "sell" as const,
      index,
      price: step.priceCents,
    })),
  ].sort((a, b) => a.price - b.price);
  const focusedStep = focus ? (focus.side === "buy" ? shownBuys[focus.index] : shownSells[focus.index]) : undefined;

  const describe = (side: "buy" | "sell", step: Step) =>
    side === "buy"
      ? `At ${usd2(step.priceCents)} or more, buyers want ${plural(step.total, "share")}: ${usd2(step.valueCents)} in all.`
      : `At ${usd2(step.priceCents)} or less, sellers offer ${plural(step.total, "share")}: ${usd2(step.valueCents)} in all.`;

  const nearest = (pixel: number) => {
    const price = xMin + ((pixel - plotLeft) / (plotRight - plotLeft)) * (xMax - xMin);
    if (price <= mid && shownBuys.length > 0) {
      // The deepest bid level at or above this price.
      let index = 0;
      for (const [i, step] of shownBuys.entries()) if (step.priceCents >= price) index = i;
      return { side: "buy" as const, index };
    }
    if (shownSells.length > 0) {
      let index = 0;
      for (const [i, step] of shownSells.entries()) if (step.priceCents <= price) index = i;
      return { side: "sell" as const, index };
    }
    return null;
  };

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (stops.length === 0) return;
    const current = focus ? stops.findIndex((stop) => stop.side === focus.side && stop.index === focus.index) : -1;
    let next: number | null = null;
    if (event.key === "ArrowRight") next = Math.min(current + 1, stops.length - 1);
    else if (event.key === "ArrowLeft") next = current < 0 ? stops.length - 1 : Math.max(current - 1, 0);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = stops.length - 1;
    else if (event.key === "Escape") {
      setFocus(null);
      return;
    } else return;
    event.preventDefault();
    setKeyboard(true);
    const stop = stops[next]!;
    setFocus({ side: stop.side, index: stop.index });
  };

  const fx = focusedStep ? x(focusedStep.priceCents) : null;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 pt-1 text-xs lg:pt-2">
        <p className="min-h-5 text-ink-soft" aria-hidden>
          {focus && focusedStep ? describe(focus.side, focusedStep) : `Mid price ${usd2(Math.round(mid))}`}
        </p>
        <ul className="flex items-center gap-3 text-ink-soft" aria-label="Key">
          <li className="flex items-center gap-1.5">
            <span className="inline-block size-2.5 rounded-[2px] border-2 border-term-buy bg-term-buy/25" aria-hidden /> Buyers
          </li>
          <li className="flex items-center gap-1.5">
            <span className="inline-block size-2.5 rounded-[2px] border-2 border-term-sell bg-term-sell/25" aria-hidden /> Sellers
          </li>
        </ul>
      </div>
      <div
        ref={ref}
        className="relative min-h-[var(--chart-min,15rem)] flex-1 cursor-crosshair touch-pan-y outline-offset-[-2px] select-none"
        tabIndex={0}
        role="group"
        aria-roledescription="chart"
        aria-label={`Orders waiting in ${horseName}: how many shares buyers want at each price or more, and sellers offer at each price or less. The order book lists the best of the same orders. Use the left and right arrow keys to move between prices.`}
        aria-describedby={furtherOut ? `${furtherOutId} ${liveId}` : liveId}
        onKeyDown={onKey}
        onBlur={() => keyboard && setFocus(null)}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setKeyboard(false);
          setFocus(nearest(event.clientX - box.left));
        }}
        onPointerLeave={(event) => {
          // A finger leaves as it lifts; what it showed stays until the next touch.
          if (event.pointerType !== "touch") setFocus(null);
        }}
      >
        {width > 0 && height > 0 && (
          <svg width={width} height={height} className="absolute inset-0 block" aria-hidden>
            {unitTicks.map((tick) => (
              <g key={tick}>
                <line
                  x1={plotLeft}
                  x2={plotRight}
                  y1={Math.round(y(tick)) + 0.5}
                  y2={Math.round(y(tick)) + 0.5}
                  stroke="var(--color-term-line)"
                  strokeWidth={1}
                />
                <text
                  x={width - 6}
                  y={y(tick)}
                  dy="0.35em"
                  textAnchor="end"
                  className="figure"
                  fontSize={axisFont}
                  fill="var(--color-ink-faint)"
                >
                  {count(tick)}
                </text>
              </g>
            ))}
            <text x={width - 6} y={top - 12} textAnchor="end" fontSize={11} fill="var(--color-ink-faint)">
              Shares
            </text>
            <path d={area(shownBuys, xMin)} fill="var(--color-term-buy)" opacity={0.22} />
            <path d={area(shownSells, xMax)} fill="var(--color-term-sell)" opacity={0.24} />
            <path d={line(shownBuys, xMin)} fill="none" stroke="var(--color-term-buy)" strokeWidth={2} strokeLinejoin="round" />
            <path d={line(shownSells, xMax)} fill="none" stroke="var(--color-term-sell)" strokeWidth={2} strokeLinejoin="round" />
            <line x1={x(mid)} x2={x(mid)} y1={top - 6} y2={bottom} stroke="var(--color-ink-faint)" strokeDasharray="3 3" strokeWidth={1} />
            <text x={x(mid)} y={top - 12} textAnchor="middle" className="figure" fontSize={11} fill="var(--color-ink-soft)">
              Mid {dollars(Math.round(mid))}
            </text>
            {shownBuys.length > 0 && (
              <text x={plotLeft + 6} y={top + 8} fontSize={11.5} fontWeight={600} fill="var(--color-ink-soft)">
                Buyers
              </text>
            )}
            {shownSells.length > 0 && (
              <text x={plotRight - 6} y={top + 8} textAnchor="end" fontSize={11.5} fontWeight={600} fill="var(--color-ink-soft)">
                Sellers
              </text>
            )}
            {priceMarks.map((tick) => {
              const at = x(tick);
              const half = textWidth(dollars(tick), axisFont) / 2;
              if (at - half < 2 || at + half > plotRight + DEPTH_AXIS_WIDTH / 2) return null;
              return (
                <text
                  key={tick}
                  x={at}
                  y={bottom + 16}
                  textAnchor="middle"
                  className="figure"
                  fontSize={axisFont}
                  fill="var(--color-ink-faint)"
                >
                  {dollars(tick)}
                </text>
              );
            })}
            {fx !== null && focusedStep && focus && (
              <g pointerEvents="none">
                <line x1={fx} x2={fx} y1={top} y2={bottom} stroke="var(--color-ink-soft)" strokeDasharray="2 3" strokeWidth={1} />
                <circle
                  cx={fx}
                  cy={y(focusedStep.total)}
                  r={4.5}
                  fill={focus.side === "buy" ? "var(--color-term-buy)" : "var(--color-term-sell)"}
                  stroke={SURFACE}
                  strokeWidth={2}
                />
              </g>
            )}
          </svg>
        )}
        <p id={liveId} className="sr-only" aria-live="polite">
          {keyboard && focus && focusedStep ? describe(focus.side, focusedStep) : ""}
        </p>
      </div>
      <div className="px-3 pt-1.5 pb-2 text-xs text-ink-faint lg:border-t lg:border-term-line">
        {/* The orders the window leaves out come first, in a stronger ink than the standing line under them. */}
        {furtherOut && (
          <p id={furtherOutId} className="text-ink-soft">
            {furtherOut}
          </p>
        )}
        <p>Each side adds up the shares waiting at its best price and beyond. Practice orders on sample data.</p>
      </div>
    </div>
  );
});
