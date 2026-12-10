/**
 * The trading screen's charts: candles for the price of a share, with the
 * shares traded under them and the book value drawn across them, and a depth
 * chart of the orders waiting on each side.
 *
 * The x axis counts candles, not hours: a span with no trade has no candle and
 * takes no room, as on other trading screens. The caption says so.
 */

import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Minus, Plus, Table2 } from "lucide-react";
import { valueOn, type CandleInterval, type MarketCandleDto, type MarketLevelDto, type ValuePoint } from "@sodapop/shared";
import { calendarDateOf, calendarZoneName, count, plural, usd2 } from "../../lib/format.ts";
import { cx } from "../ui.tsx";

export const INTERVALS: readonly {
  value: CandleInterval;
  label: string;
  words: string;
  empty: string;
}[] = [
  { value: "15m", label: "15m", words: "Every 15 minutes", empty: "Quarter hours" },
  { value: "1h", label: "1H", words: "Hourly", empty: "Hours" },
  {
    value: "4h",
    label: "4H",
    words: "Every four hours",
    empty: "Spans of four hours",
  },
  { value: "6h", label: "6H", words: "Every six hours", empty: "Spans of six hours" },
  { value: "1d", label: "1D", words: "Daily", empty: "Days" },
  { value: "1w", label: "1W", words: "Weekly", empty: "Weeks" },
];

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

/** A round step that cuts `span` into about `parts` pieces. */
function niceStep(span: number, parts: number): number {
  const raw = Math.max(span / parts, 1);
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const factor of [1, 2, 2.5, 5, 10]) {
    if (factor * power >= raw) return Math.max(Math.round(factor * power), 1);
  }
  return 10 * power;
}

function ticks(min: number, max: number, parts: number): number[] {
  const step = niceStep(max - min, parts);
  const out: number[] = [];
  for (let value = Math.ceil(min / step) * step; value <= max; value += step) out.push(value);
  return out;
}

const dollars = (cents: number) =>
  (cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

// --- words for a candle ---------------------------------------------------------------------

function inZone(iso: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: calendarZoneName(),
    ...options,
  });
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

function candleSentence(candle: MarketCandleDto, interval: CandleInterval, book: number | null): string {
  const moved =
    candle.openCents === candle.closeCents && candle.highCents === candle.lowCents
      ? `traded at ${usd2(candle.closeCents)}`
      : `opened at ${usd2(candle.openCents)}, high ${usd2(candle.highCents)}, low ${usd2(candle.lowCents)}, closed at ${usd2(candle.closeCents)}`;
  const bookWords = book === null ? "" : ` Book value ${usd2(book)}.`;
  return `${candleWhen(candle.start, interval)}: ${moved}. ${plural(candle.units, "share")} in ${plural(candle.trades, "trade")}.${bookWords}`;
}

/** An x-axis label: the time within a day, or the date where a new day (or month) starts. */
function axisLabel(iso: string, previous: string | null, interval: CandleInterval): string {
  const day = (value: string) => calendarDateOf(value);
  if (withinDay(interval)) {
    if (previous === null || day(previous) !== day(iso)) return inZone(iso, { month: "short", day: "numeric" });
    return inZone(iso, interval === "15m" ? { hour: "numeric", minute: "2-digit" } : { hour: "numeric" });
  }
  if (interval === "1d" && previous !== null && day(previous).slice(0, 7) !== day(iso).slice(0, 7))
    return inZone(iso, { month: "short", year: "2-digit" });
  return inZone(iso, { month: "short", day: "numeric" });
}

// --- the candle chart ---------------------------------------------------------------------------

const AXIS_WIDTH = 66;
const X_AXIS_HEIGHT = 22;
const VOLUME_SHARE = 0.18;
const MIN_SLOT = 4;
const MAX_SLOT = 30;

interface CandleChartProps {
  candles: readonly MarketCandleDto[];
  interval: CandleInterval;
  bookPoints: readonly ValuePoint[];
  lastPriceCents: number | null;
  horseName: string;
}

export function CandleChart({ candles, interval, bookPoints, lastPriceCents, horseName }: CandleChartProps) {
  const [ref, { width, height }] = useSize();
  const [slot, setSlot] = useState(16);
  // After panning back in time, the candle at the right edge, by its start, so new candles do not move the view.
  const [anchor, setAnchor] = useState<string | null>(null);
  // The candle described, by its start, so it stays the same candle as candles arrive or the span changes.
  const [focusStart, setFocusStart] = useState<string | null>(null);
  const [pointerY, setPointerY] = useState<number | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const [table, setTable] = useState(false);
  const drag = useRef<{ x: number; offset: number; moved: boolean } | null>(null);
  const liveId = useId();
  const meta = INTERVALS.find((entry) => entry.value === interval) ?? INTERVALS[2]!;

  const books = useMemo(
    () =>
      candles.map((candle) => (bookPoints.length > 0 ? (valueOn(bookPoints, calendarDateOf(candle.start))?.perShareCents ?? null) : null)),
    [candles, bookPoints],
  );

  const plotLeft = 8;
  const plotRight = Math.max(width - AXIS_WIDTH, plotLeft + 40);
  const plotWidth = plotRight - plotLeft;
  const priceTop = 10;
  const volumeBottom = Math.max(height - X_AXIS_HEIGHT, 60);
  const priceBottom = priceTop + (volumeBottom - priceTop) * (1 - VOLUME_SHARE) - 10;
  const volumeTop = priceBottom + 14;

  const n = candles.length;
  const indexOf = (start: string | null) => (start === null ? -1 : candles.findIndex((candle) => candle.start === start));
  const anchorIndex = indexOf(anchor);
  // Candles hidden past the right edge.
  const offset = anchorIndex === -1 ? 0 : n - 1 - anchorIndex;
  const setOffset = (hidden: number) => setAnchor(hidden <= 0 ? null : (candles[n - 1 - hidden]?.start ?? null));
  const focusIndex = indexOf(focusStart);
  const focus = focusIndex === -1 ? null : focusIndex;
  const setFocus = (index: number | null) => setFocusStart(index === null ? null : (candles[index]?.start ?? null));
  const visible = Math.max(Math.floor(plotWidth / slot), 1);
  const maxOffset = Math.max(n - visible, 0);
  const shift = Math.min(offset, maxOffset);
  const end = n - shift;
  const start = Math.max(end - visible, 0);
  const shown = candles.slice(start, end);
  const x = (index: number) => plotRight - (end - 1 - index) * slot - slot / 2;

  // The price scale fits the candles in view and the book value beside them.
  let low = Infinity;
  let high = -Infinity;
  for (let index = start; index < end; index += 1) {
    const candle = candles[index]!;
    low = Math.min(low, candle.lowCents);
    high = Math.max(high, candle.highCents);
    const book = books[index];
    if (book !== null && book !== undefined) {
      low = Math.min(low, book);
      high = Math.max(high, book);
    }
  }
  if (lastPriceCents !== null && shift === 0) {
    low = Math.min(low, lastPriceCents);
    high = Math.max(high, lastPriceCents);
  }
  if (!Number.isFinite(low)) {
    low = 0;
    high = 100;
  }
  const middle = (low + high) / 2;
  const span = Math.max(high - low, middle * 0.02, 4);
  const yMin = middle - span * 0.6;
  const yMax = middle + span * 0.6;
  const y = (cents: number) => priceTop + ((yMax - cents) / (yMax - yMin)) * (priceBottom - priceTop);
  const priceAt = (pixel: number) => yMax - ((pixel - priceTop) / (priceBottom - priceTop)) * (yMax - yMin);
  const priceTicks = ticks(yMin, yMax, Math.max(Math.round((priceBottom - priceTop) / 46), 3));
  const mostUnits = Math.max(...shown.map((candle) => candle.units), 1);
  const volumeY = (units: number) => volumeBottom - (units / mostUnits) * (volumeBottom - volumeTop);

  const body = Math.max(Math.round(slot * 0.62), 1);
  const labelEvery = Math.max(Math.ceil(70 / slot), 1);

  const indexAt = (pixel: number) => {
    const fromRight = Math.round((plotRight - slot / 2 - pixel) / slot);
    return Math.min(Math.max(end - 1 - fromRight, start), end - 1);
  };
  const focused = focus !== null && focus >= start && focus < end ? focus : null;
  const legendIndex = focused ?? (n > 0 ? end - 1 : null);
  const legendCandle = legendIndex === null ? null : (candles[legendIndex] ?? null);
  const legendBook = legendIndex === null ? null : (books[legendIndex] ?? null);

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - box.left;
    const py = event.clientY - box.top;
    if (drag.current) {
      const moved = Math.round((px - drag.current.x) / slot);
      if (moved !== 0) drag.current.moved = true;
      setOffset(Math.min(Math.max(drag.current.offset + moved, 0), maxOffset));
    }
    if (n === 0) return;
    setKeyboard(false);
    setFocus(indexAt(px));
    setPointerY(py >= priceTop && py <= priceBottom ? py : null);
  };

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (n === 0) return;
    const current = focused ?? end - 1;
    let next: number | null = null;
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
    if (next < start) setOffset(Math.min(n - next - visible, maxOffset));
    else if (next >= end) setOffset(Math.max(n - next - 1, 0));
    setFocus(next);
  };

  const zoom = (factor: number) => setSlot((value) => Math.min(Math.max(Math.round(value * factor), MIN_SLOT), MAX_SLOT));

  // The book value as a step line across the candles in view.
  let bookPath = "";
  for (let index = start; index < end; index += 1) {
    const book = books[index];
    if (book === null || book === undefined) continue;
    const left = x(index) - slot / 2;
    bookPath += bookPath === "" ? `M${left},${y(book)}` : `V${y(book)}`;
    bookPath += `H${x(index) + slot / 2}`;
  }

  const lastY = lastPriceCents === null ? null : y(lastPriceCents);
  const showLast = lastY !== null && shift === 0 && lastY >= priceTop && lastY <= priceBottom;
  const lastUp = n > 0 ? candles[n - 1]!.closeCents >= candles[n - 1]!.openCents : true;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 pt-2 text-xs">
        <p className="figure min-h-5 text-ink-soft" aria-hidden>
          {legendCandle ? (
            <>
              <span className="text-ink">{candleWhen(legendCandle.start, interval)}</span>
              <span className="ml-3">O</span> <span className="text-ink">{dollars(legendCandle.openCents)}</span>
              <span className="ml-2">H</span> <span className="text-ink">{dollars(legendCandle.highCents)}</span>
              <span className="ml-2">L</span> <span className="text-ink">{dollars(legendCandle.lowCents)}</span>
              <span className="ml-2">C</span> <span className="text-ink">{dollars(legendCandle.closeCents)}</span>
              <span className="ml-3 text-ink">{count(legendCandle.units)}</span> {legendCandle.units === 1 ? "share" : "shares"}
              {legendBook !== null && (
                <>
                  <span className="ml-3">Book</span> <span className="text-term-book-text">{dollars(legendBook)}</span>
                </>
              )}
            </>
          ) : (
            "No trades yet"
          )}
        </p>
        <ul className="flex items-center gap-3 text-ink-soft" aria-label="Key">
          <li className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2 rounded-[1px] border-[1.5px] border-term-buy" aria-hidden /> Rose
          </li>
          <li className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2 rounded-[1px] bg-term-sell" aria-hidden /> Fell
          </li>
          <li className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3 rounded bg-term-book" aria-hidden /> Book value
          </li>
        </ul>
      </div>

      {table ? (
        <CandleTable candles={candles} books={books} interval={interval} />
      ) : (
        <div
          ref={ref}
          className="relative min-h-[16rem] flex-1 cursor-crosshair touch-pan-y outline-offset-[-2px] select-none"
          tabIndex={0}
          role="group"
          aria-roledescription="chart"
          aria-label={`Price of a share in ${horseName}, ${meta.words.toLowerCase()} candles. Use the left and right arrow keys to move between candles.`}
          aria-describedby={liveId}
          onKeyDown={onKey}
          onFocus={() => {
            if (focus === null && n > 0) {
              setKeyboard(true);
              setFocus(n - 1 - shift);
            }
          }}
          onBlur={() => keyboard && setFocus(null)}
          onPointerMove={onPointerMove}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            const box = event.currentTarget.getBoundingClientRect();
            drag.current = {
              x: event.clientX - box.left,
              offset: shift,
              moved: false,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerUp={(event) => {
            drag.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerLeave={() => {
            if (drag.current) return;
            setFocus(null);
            setPointerY(null);
          }}
        >
          {width > 0 && height > 0 && (
            <svg width={width} height={height} className="absolute inset-0 block" aria-hidden>
              {/* grid and price axis */}
              {priceTicks.map((tick) => (
                <g key={tick}>
                  <line x1={plotLeft} x2={plotRight} y1={y(tick)} y2={y(tick)} stroke="var(--color-term-line)" strokeWidth={1} />
                  {/* The tag on the last price covers the label beside it. */}
                  {!(showLast && Math.abs(y(tick) - lastY!) < 13) && (
                    <text x={plotRight + 8} y={y(tick)} dy="0.32em" className="figure" fontSize={11} fill="var(--color-ink-faint)">
                      {dollars(tick)}
                    </text>
                  )}
                </g>
              ))}
              <line x1={plotLeft} x2={plotRight} y1={volumeTop - 7} y2={volumeTop - 7} stroke="var(--color-term-line)" strokeWidth={1} />
              <text x={plotLeft + 2} y={volumeTop + 4} fontSize={10.5} fill="var(--color-ink-faint)">
                Shares traded
              </text>

              {/* shares traded */}
              {shown.map((candle, offsetIndex) => {
                const index = start + offsetIndex;
                const up = candle.closeCents >= candle.openCents;
                const top = volumeY(candle.units);
                return (
                  <rect
                    key={`v${candle.start}`}
                    x={x(index) - body / 2}
                    y={top}
                    width={body}
                    height={Math.max(volumeBottom - top, 1)}
                    rx={Math.min(body / 4, 2)}
                    fill={up ? "var(--color-term-buy)" : "var(--color-term-sell)"}
                    opacity={focused === null || focused === index ? 0.4 : 0.22}
                  />
                );
              })}

              {/* the book value */}
              {bookPath && <path d={bookPath} fill="none" stroke="var(--color-term-book)" strokeWidth={2} strokeLinejoin="round" />}

              {/* candles: hollow when the price rose, filled when it fell */}
              {shown.map((candle, offsetIndex) => {
                const index = start + offsetIndex;
                const up = candle.closeCents >= candle.openCents;
                const color = up ? "var(--color-term-buy)" : "var(--color-term-sell)";
                const top = y(Math.max(candle.openCents, candle.closeCents));
                const bottom = y(Math.min(candle.openCents, candle.closeCents));
                const cx0 = Math.round(x(index)) + 0.5;
                return (
                  <g key={candle.start} opacity={focused === null || focused === index ? 1 : 0.75}>
                    <line x1={cx0} x2={cx0} y1={y(candle.highCents)} y2={y(candle.lowCents)} stroke={color} strokeWidth={1} />
                    <rect
                      x={cx0 - body / 2 + (up ? 0.5 : 0)}
                      y={top + (up ? 0.5 : 0)}
                      width={Math.max(body - (up ? 1 : 0), 1)}
                      height={Math.max(bottom - top - (up ? 1 : 0), 1)}
                      fill={up ? "var(--color-term-panel)" : color}
                      stroke={color}
                      strokeWidth={up ? 1.25 : 0}
                      rx={1}
                    />
                  </g>
                );
              })}

              {/* the last price, tagged on the axis */}
              {showLast && lastY !== null && lastPriceCents !== null && (
                <g>
                  <line
                    x1={plotLeft}
                    x2={plotRight}
                    y1={lastY}
                    y2={lastY}
                    stroke="var(--color-ink-faint)"
                    strokeDasharray="3 3"
                    strokeWidth={1}
                  />
                  <rect
                    x={plotRight + 2}
                    y={lastY - 9}
                    width={AXIS_WIDTH - 4}
                    height={18}
                    rx={3}
                    fill={lastUp ? "var(--color-term-buy)" : "var(--color-term-sell)"}
                  />
                  <text
                    x={plotRight + 8}
                    y={lastY}
                    dy="0.33em"
                    className="figure"
                    fontSize={11}
                    fontWeight={600}
                    fill={lastUp ? "var(--color-term-panel)" : "#ffffff"}
                  >
                    {dollars(lastPriceCents)}
                  </text>
                </g>
              )}

              {/* dates along the bottom */}
              {shown.map((candle, offsetIndex) => {
                const index = start + offsetIndex;
                if ((n - 1 - index) % labelEvery !== 0) return null;
                const previous = index - labelEvery >= 0 ? candles[index - labelEvery]!.start : null;
                const left = x(index);
                if (left < plotLeft + 18 || left > plotRight - 18) return null;
                return (
                  <text
                    key={`t${candle.start}`}
                    x={left}
                    y={volumeBottom + 15}
                    textAnchor="middle"
                    fontSize={11}
                    fill="var(--color-ink-faint)"
                  >
                    {axisLabel(candle.start, previous, interval)}
                  </text>
                );
              })}

              {/* crosshair */}
              {focused !== null && (
                <g pointerEvents="none">
                  <line
                    x1={x(focused)}
                    x2={x(focused)}
                    y1={priceTop}
                    y2={volumeBottom}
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
                      <rect x={plotRight + 2} y={pointerY - 9} width={AXIS_WIDTH - 4} height={18} rx={3} fill="var(--color-paper-deep)" />
                      <text x={plotRight + 8} y={pointerY} dy="0.33em" className="figure" fontSize={11} fill="var(--color-ink)">
                        {dollars(priceAt(pointerY))}
                      </text>
                    </>
                  )}
                  {keyboard && (
                    <circle
                      cx={x(focused)}
                      cy={y(candles[focused]!.closeCents)}
                      r={4}
                      fill="var(--color-ink)"
                      stroke="var(--color-term-panel)"
                      strokeWidth={2}
                    />
                  )}
                </g>
              )}
            </svg>
          )}
          {n === 0 && (
            <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-ink-soft">
              No trades yet. The first trade draws the first candle.
            </p>
          )}
          <p id={liveId} className="sr-only" aria-live="polite">
            {keyboard && focused !== null && candles[focused] ? candleSentence(candles[focused]!, interval, books[focused] ?? null) : ""}
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-term-line px-3 py-1.5 text-xs text-ink-faint">
        <p>
          Practice trades on sample data, in {calendarZoneName() === "America/New_York" ? "New York" : calendarZoneName()} time.{" "}
          {meta.empty} with no trades are left out. Book value is the estimate from the horse&rsquo;s books.
        </p>
        <div className="flex items-center gap-1">
          {!table && (
            <>
              <button
                type="button"
                className="cursor-pointer rounded p-1 text-ink-soft hover:bg-paper-deep hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                onClick={() => zoom(1 / 1.4)}
                disabled={slot <= MIN_SLOT}
                aria-label="Show more candles"
                title="Show more candles"
              >
                <Minus className="size-4" aria-hidden />
              </button>
              <button
                type="button"
                className="cursor-pointer rounded p-1 text-ink-soft hover:bg-paper-deep hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                onClick={() => zoom(1.4)}
                disabled={slot >= MAX_SLOT}
                aria-label="Show fewer, wider candles"
                title="Show fewer, wider candles"
              >
                <Plus className="size-4" aria-hidden />
              </button>
            </>
          )}
          <button
            type="button"
            className={cx(
              "ml-1 inline-flex cursor-pointer items-center gap-1.5 rounded px-2 py-1 font-semibold hover:bg-paper-deep hover:text-ink",
              table ? "bg-paper-deep text-ink" : "text-ink-soft",
            )}
            aria-pressed={table}
            onClick={() => setTable((value) => !value)}
          >
            <Table2 className="size-4" aria-hidden /> Table
          </button>
        </div>
      </div>
    </div>
  );
}

function CandleTable({
  candles,
  books,
  interval,
}: {
  candles: readonly MarketCandleDto[];
  books: readonly (number | null)[];
  interval: CandleInterval;
}) {
  const rows = candles.map((candle, index) => ({ candle, book: books[index] ?? null })).reverse();
  const th = "sticky top-0 bg-card px-3 py-2 text-left text-xs font-semibold text-ink-faint";
  const td = "border-t border-term-line px-3 py-1.5 text-xs";
  const num = `${td} figure text-right whitespace-nowrap`;
  if (rows.length === 0) return <p className="flex-1 px-3 py-6 text-sm text-ink-soft">No trades yet.</p>;
  return (
    <div
      className="relative min-h-[16rem] flex-1 basis-0 overflow-auto"
      tabIndex={0}
      role="region"
      aria-label="Price of a share, as a table"
    >
      <table className="w-full min-w-[36rem] border-collapse">
        <thead>
          <tr>
            <th scope="col" className={th}>
              From
            </th>
            {["Open", "High", "Low", "Close", "Shares", "Trades", "Book value"].map((label) => (
              <th key={label} scope="col" className={`${th} text-right`}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ candle, book }) => (
            <tr key={candle.start}>
              <th scope="row" className={`${td} text-left font-normal whitespace-nowrap text-ink-soft`}>
                {candleWhen(candle.start, interval)}
              </th>
              <td className={num}>{usd2(candle.openCents)}</td>
              <td className={num}>{usd2(candle.highCents)}</td>
              <td className={num}>{usd2(candle.lowCents)}</td>
              <td className={num}>{usd2(candle.closeCents)}</td>
              <td className={num}>{count(candle.units)}</td>
              <td className={num}>{count(candle.trades)}</td>
              <td className={num}>{book === null ? "–" : usd2(book)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// --- the depth chart ------------------------------------------------------------------------------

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

export function DepthChart({ bids, asks, horseName }: DepthChartProps) {
  const [ref, { width, height }] = useSize();
  const [focus, setFocus] = useState<{
    side: "buy" | "sell";
    index: number;
  } | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const liveId = useId();
  const buySteps = useMemo(() => cumulative(bids), [bids]);
  const sellSteps = useMemo(() => cumulative(asks), [asks]);
  const bestBid = bids[0]?.priceCents ?? null;
  const bestAsk = asks[0]?.priceCents ?? null;
  const mid = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : (bestBid ?? bestAsk);

  const plotLeft = 8;
  const plotRight = Math.max(width - AXIS_WIDTH, plotLeft + 40);
  const top = 26;
  const bottom = Math.max(height - X_AXIS_HEIGHT, top + 40);

  if (mid === null) {
    return (
      <div className="flex h-full min-h-[16rem] items-center justify-center px-6 text-center text-sm text-ink-soft">
        No orders are waiting on either side.
      </div>
    );
  }
  const lowest = buySteps.at(-1)?.priceCents ?? mid;
  const highest = sellSteps.at(-1)?.priceCents ?? mid;
  const half = Math.max(mid - lowest, highest - mid, mid * 0.02) * 1.08;
  const xMin = mid - half;
  const xMax = mid + half;
  const x = (cents: number) => plotLeft + ((cents - xMin) / (xMax - xMin)) * (plotRight - plotLeft);
  const most = Math.max(buySteps.at(-1)?.total ?? 0, sellSteps.at(-1)?.total ?? 0, 1);
  const yTop = most * 1.12;
  const y = (units: number) => bottom - (units / yTop) * (bottom - top);
  const unitTicks = ticks(0, yTop, Math.max(Math.round((bottom - top) / 50), 2)).filter((tick) => tick > 0);
  const priceTicks = ticks(xMin, xMax, Math.max(Math.round((plotRight - plotLeft) / 110), 2));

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
    ...buySteps.map((step, index) => ({
      side: "buy" as const,
      index,
      price: step.priceCents,
    })),
    ...sellSteps.map((step, index) => ({
      side: "sell" as const,
      index,
      price: step.priceCents,
    })),
  ].sort((a, b) => a.price - b.price);
  const focusedStep = focus ? (focus.side === "buy" ? buySteps[focus.index] : sellSteps[focus.index]) : undefined;

  const describe = (side: "buy" | "sell", step: Step) =>
    side === "buy"
      ? `At ${usd2(step.priceCents)} or more, buyers want ${plural(step.total, "share")}: ${usd2(step.valueCents)} in all.`
      : `At ${usd2(step.priceCents)} or less, sellers offer ${plural(step.total, "share")}: ${usd2(step.valueCents)} in all.`;

  const nearest = (pixel: number) => {
    const price = xMin + ((pixel - plotLeft) / (plotRight - plotLeft)) * (xMax - xMin);
    if (price <= mid && buySteps.length > 0) {
      // The deepest bid level at or above this price.
      let index = 0;
      for (const [i, step] of buySteps.entries()) if (step.priceCents >= price) index = i;
      return { side: "buy" as const, index };
    }
    if (sellSteps.length > 0) {
      let index = 0;
      for (const [i, step] of sellSteps.entries()) if (step.priceCents <= price) index = i;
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
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 pt-2 text-xs">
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
        className="relative min-h-[16rem] flex-1 cursor-crosshair touch-pan-y outline-offset-[-2px] select-none"
        tabIndex={0}
        role="group"
        aria-roledescription="chart"
        aria-label={`Orders waiting in ${horseName}: how many shares buyers want at each price or more, and sellers offer at each price or less. The order book lists the same orders. Use the left and right arrow keys to move between prices.`}
        aria-describedby={liveId}
        onKeyDown={onKey}
        onBlur={() => keyboard && setFocus(null)}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          setKeyboard(false);
          setFocus(nearest(event.clientX - box.left));
        }}
        onPointerLeave={() => setFocus(null)}
      >
        {width > 0 && height > 0 && (
          <svg width={width} height={height} className="absolute inset-0 block" aria-hidden>
            {unitTicks.map((tick) => (
              <g key={tick}>
                <line x1={plotLeft} x2={plotRight} y1={y(tick)} y2={y(tick)} stroke="var(--color-term-line)" strokeWidth={1} />
                <text x={plotRight + 8} y={y(tick)} dy="0.32em" className="figure" fontSize={11} fill="var(--color-ink-faint)">
                  {count(tick)}
                </text>
              </g>
            ))}
            <text x={plotRight + 8} y={top - 12} fontSize={10.5} fill="var(--color-ink-faint)">
              Shares
            </text>
            <path d={area(buySteps, xMin)} fill="var(--color-term-buy)" opacity={0.22} />
            <path d={area(sellSteps, xMax)} fill="var(--color-term-sell)" opacity={0.24} />
            <path d={line(buySteps, xMin)} fill="none" stroke="var(--color-term-buy)" strokeWidth={2} strokeLinejoin="round" />
            <path d={line(sellSteps, xMax)} fill="none" stroke="var(--color-term-sell)" strokeWidth={2} strokeLinejoin="round" />
            <line x1={x(mid)} x2={x(mid)} y1={top - 6} y2={bottom} stroke="var(--color-ink-faint)" strokeDasharray="3 3" strokeWidth={1} />
            <text x={x(mid)} y={top - 12} textAnchor="middle" className="figure" fontSize={11} fill="var(--color-ink-soft)">
              Mid {dollars(Math.round(mid))}
            </text>
            {buySteps.length > 0 && (
              <text x={plotLeft + 6} y={top + 8} fontSize={11.5} fontWeight={600} fill="var(--color-ink-soft)">
                Buyers
              </text>
            )}
            {sellSteps.length > 0 && (
              <text x={plotRight - 6} y={top + 8} textAnchor="end" fontSize={11.5} fontWeight={600} fill="var(--color-ink-soft)">
                Sellers
              </text>
            )}
            {priceTicks.map((tick) => (
              <text
                key={tick}
                x={x(tick)}
                y={bottom + 15}
                textAnchor="middle"
                className="figure"
                fontSize={11}
                fill="var(--color-ink-faint)"
              >
                {dollars(tick)}
              </text>
            ))}
            {fx !== null && focusedStep && focus && (
              <g pointerEvents="none">
                <line x1={fx} x2={fx} y1={top} y2={bottom} stroke="var(--color-ink-soft)" strokeDasharray="2 3" strokeWidth={1} />
                <circle
                  cx={fx}
                  cy={y(focusedStep.total)}
                  r={4.5}
                  fill={focus.side === "buy" ? "var(--color-term-buy)" : "var(--color-term-sell)"}
                  stroke="var(--color-term-panel)"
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
      <p className="border-t border-term-line px-3 py-1.5 text-xs text-ink-faint">
        Each side adds up the shares waiting at its best price and beyond. Practice orders on sample data.
      </p>
    </div>
  );
}
