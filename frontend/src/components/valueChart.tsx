/**
 * The chart on a horse's page: what a share is worth on the books, day by
 * day, with the practice market's trades beside it when there are any.
 *
 * Plain SVG measured to its box. A crosshair snaps to the nearest day (or to
 * a nearby day when something happened), the arrow keys do the same from the
 * keyboard, and a table view carries every figure the chart draws.
 */

import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { valueOn, type MarketDayDto, type ValueEventDto, type ValueHistoryDto, type ValuePoint } from "@sodapop/shared";
import { niceStep } from "../lib/chartScale.ts";
import { formatDate, plural, usd0, usd2, usdSigned } from "../lib/format.ts";
import { cx, Segmented, TableScroll, TD, TD_NUM, TH, TH_NUM } from "./ui.tsx";

// --- calendar days as numbers ----------------------------------------------------------

const DAY_MS = 86_400_000;

function dayOf(date: string): number {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

function dateOf(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** The same day `months` earlier, kept inside the shorter month. */
function monthsBefore(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(year, month - 1 - months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

const shortDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const monthLabel = (date: string, withYear: boolean) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });

// --- ranges ------------------------------------------------------------------------------

type RangeKey = "1m" | "3m" | "6m" | "1y" | "all";
const RANGES: { value: RangeKey; label: string; months: number | null; words: string }[] = [
  { value: "1m", label: "1M", months: 1, words: "the last month" },
  { value: "3m", label: "3M", months: 3, words: "the last three months" },
  { value: "6m", label: "6M", months: 6, words: "the last six months" },
  { value: "1y", label: "1Y", months: 12, words: "the last year" },
  { value: "all", label: "All", months: null, words: "since the offering closed" },
];

// --- what the markers along the bottom mean ---------------------------------------------

const EVENT_MARKS: Record<ValueEventDto["kind"], { letter: string; label: string; rank: number }> = {
  sale: { letter: "S", label: "Sold or claimed", rank: 0 },
  left: { letter: "E", label: "Partnership ended", rank: 1 },
  payout: { letter: "P", label: "Payout to owners", rank: 2 },
  call: { letter: "C", label: "Call for money", rank: 3 },
  race: { letter: "R", label: "Race", rank: 4 },
};

// --- scales ---------------------------------------------------------------------------------
//
// The round step between the figures on the value axis is niceStep, in lib/chartScale.ts, shared with the trading
// screen's charts.

/** The width of an element, kept up to date; the ref can move between elements. */
function useWidth(): [(element: HTMLElement | null) => void, number] {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((element: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!element) return;
    setWidth(element.getBoundingClientRect().width);
    observer.current = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0));
    observer.current.observe(element);
  }, []);
  return [ref, width];
}

// --- the figures for a range ---------------------------------------------------------------

interface DayRow {
  date: string;
  value: ValuePoint;
  /** True when the value changed on this day. */
  changed: boolean;
  events: ValueEventDto[];
  trades: MarketDayDto | null;
}

interface RangeData {
  start: string;
  end: string;
  startValue: ValuePoint;
  endValue: ValuePoint;
  /** Points inside the range, after its first day. */
  points: ValuePoint[];
  days: MarketDayDto[];
  events: ValueEventDto[];
  /** Days with something on them, oldest first. */
  rows: DayRow[];
}

function rangeData(value: ValueHistoryDto, trades: readonly MarketDayDto[], start: string): RangeData {
  const end = value.through;
  const startValue = valueOn(value.points, start) ?? value.points[0]!;
  const endValue = valueOn(value.points, end) ?? startValue;
  const inRange = (date: string) => date >= start && date <= end;
  const points = value.points.filter((point) => point.date > start && point.date <= end);
  const days = trades.filter((day) => inRange(day.date));
  const events = value.events.filter((event) => inRange(event.date));

  const dates = new Set<string>([start, ...points.map((point) => point.date), ...days.map((day) => day.date), ...events.map((event) => event.date)]);
  const pointDates = new Set(value.points.map((point) => point.date));
  const rows = [...dates].sort().map((date) => ({
    date,
    value: valueOn(value.points, date) ?? startValue,
    changed: pointDates.has(date),
    events: events.filter((event) => event.date === date).sort((a, b) => EVENT_MARKS[a.kind].rank - EVENT_MARKS[b.kind].rank),
    trades: days.find((day) => day.date === date) ?? null,
  }));
  return { start, end, startValue, endValue, points, days, events, rows };
}

// --- the header --------------------------------------------------------------------------------

function Change({ from, to, since }: { from: number; to: number; since: string }) {
  const delta = to - from;
  const percent = from > 0 ? (Math.abs(delta) / from) * 100 : null;
  const share = percent === null ? "" : ` (${percent < 0.1 && delta !== 0 ? "under 0.1" : percent.toFixed(1)}%)`;
  if (delta === 0) {
    return (
      <p className="flex items-center gap-1.5 text-ink-soft">
        <Minus className="size-4" aria-hidden /> No change {since}
      </p>
    );
  }
  const up = delta > 0;
  return (
    <p className={cx("flex items-center gap-1.5 font-semibold", up ? "text-turf" : "text-cherry-deep")}>
      {up ? <ArrowUpRight className="size-4.5" aria-hidden /> : <ArrowDownRight className="size-4.5" aria-hidden />}
      <span>
        {up ? "Up" : "Down"} {usd2(Math.abs(delta))}
        {share} {since}
      </span>
    </p>
  );
}

// --- the chart ----------------------------------------------------------------------------------

const PLOT_TOP = 14;
const MARK_ROW = 18;

function Plot({
  data,
  width,
  offeringPriceCents,
  horseName,
  rangeWords,
}: {
  data: RangeData;
  width: number;
  offeringPriceCents: number;
  horseName: string;
  rangeWords: string;
}) {
  const [focusDay, setFocusDay] = useState<number | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const liveId = useId();

  const narrow = width < 480;
  const labelled = width >= 560;
  const plotHeight = narrow ? 200 : 260;
  const left = 54;
  const right = labelled ? 84 : 10;
  const plotWidth = Math.max(width - left - right, 40);

  const d0 = dayOf(data.start);
  const d1 = Math.max(dayOf(data.end), d0 + 1);
  const x = (day: number) => left + ((day - d0) / (d1 - d0)) * plotWidth;

  // Event markers, in up to two rows so neighbours do not sit on each other.
  const marks = useMemo(() => {
    const byDate = new Map<string, ValueEventDto[]>();
    for (const event of data.events) byDate.set(event.date, [...(byDate.get(event.date) ?? []), event]);
    const lastX = [-Infinity, -Infinity];
    return [...byDate.entries()].map(([date, events]) => {
      const first = [...events].sort((a, b) => EVENT_MARKS[a.kind].rank - EVENT_MARKS[b.kind].rank)[0]!;
      const cx = left + ((dayOf(date) - d0) / (d1 - d0)) * plotWidth;
      const row = cx - lastX[0]! >= 18 ? 0 : cx - lastX[1]! >= 18 ? 1 : 0;
      lastX[row] = cx;
      return { date, cx, row, letter: EVENT_MARKS[first.kind].letter, count: events.length };
    });
  }, [data.events, d0, d1, left, plotWidth]);
  const markRows = marks.length === 0 ? 0 : marks.some((mark) => mark.row === 1) ? 2 : 1;
  const plotBottom = PLOT_TOP + plotHeight;
  const height = plotBottom + markRows * MARK_ROW + (markRows ? 8 : 0) + 24;

  // The value axis, from everything drawn: the value, each day's last trade and the offering price. A day's lowest
  // and highest trades are in the words for the day pointed at and not on the chart, so they take no room: one
  // share printed at a cent in the middle of a day does not flatten the lines.
  const values = [
    data.startValue.perShareCents,
    ...data.points.map((point) => point.perShareCents),
    ...data.days.map((day) => day.lastPriceCents),
    offeringPriceCents,
  ];
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = Math.max((high - low) * 0.12, Math.abs(high) * 0.04, 50);
  const step = niceStep(high - low + 2 * pad, narrow ? 3 : 4);
  // The room under the lowest figure stops at zero, unless a figure is itself below zero (a horse that owes more
  // than it has): no price is, so the axis shows no dollars below zero for the room's sake.
  const roomBelow = Math.floor((low - pad) / step) * step;
  const yMin = low >= 0 ? Math.max(roomBelow, 0) : roomBelow;
  const yMax = Math.ceil((high + pad) / step) * step;
  const y = (cents: number) => PLOT_TOP + (1 - (cents - yMin) / (yMax - yMin)) * plotHeight;
  const yTicks: number[] = [];
  for (let tick = yMin; tick <= yMax + 0.5; tick += step) yTicks.push(tick);
  const tickLabel = (cents: number) => (step % 100 === 0 ? usd0(cents) : usd2(cents));

  // Dates along the bottom: weeks for a short range, months otherwise.
  const span = d1 - d0;
  const xTicks: { day: number; label: string }[] = [];
  if (span <= 62) {
    const every = span <= 14 ? 2 : 7;
    for (let day = d0; day <= d1; day += every) xTicks.push({ day, label: shortDate(dateOf(day)) });
  } else {
    const months: string[] = [];
    const first = new Date(d0 * DAY_MS);
    let cursor = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + (first.getUTCDate() === 1 ? 0 : 1), 1);
    while (cursor / DAY_MS <= d1) {
      months.push(new Date(cursor).toISOString().slice(0, 10));
      const date = new Date(cursor);
      cursor = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    }
    const fits = Math.max(Math.floor(plotWidth / 64), 1);
    const every = Math.max(Math.ceil(months.length / fits), 1);
    months.forEach((date, index) => {
      if (index % every !== 0) return;
      const withYear = index === 0 || date.slice(5, 7) === "01";
      xTicks.push({ day: dayOf(date), label: monthLabel(date, withYear) });
    });
  }

  // The value line: it holds until the next change, so it steps.
  let valuePath = `M${x(d0)},${y(data.startValue.perShareCents)}`;
  for (const point of data.points) valuePath += `H${x(dayOf(point.date))}V${y(point.perShareCents)}`;
  valuePath += `H${x(d1)}`;
  const areaPath = `${valuePath}V${plotBottom}H${x(d0)}Z`;
  const tradePath = data.days.map((day, index) => `${index === 0 ? "M" : "L"}${x(dayOf(day.date))},${y(day.lastPriceCents)}`).join("");
  const showTradeDots = data.days.length <= Math.max(plotWidth / 14, 8);

  // Days worth stopping on, for the pointer and the arrow keys.
  const stops = useMemo(() => data.rows.map((row) => dayOf(row.date)), [data.rows]);
  const snap = (px: number): number => {
    const raw = Math.min(Math.max(Math.round(d0 + ((px - left) / plotWidth) * (d1 - d0)), d0), dayOf(data.end));
    let nearest = raw;
    let distance = Infinity;
    for (const stop of stops) {
      const gap = Math.abs(x(stop) - px);
      if (gap < distance) {
        distance = gap;
        nearest = stop;
      }
    }
    return distance <= 12 ? nearest : raw;
  };

  const focusDate = focusDay === null ? null : dateOf(focusDay);
  const focusRow =
    focusDate === null
      ? null
      : (data.rows.find((row) => row.date === focusDate) ?? {
          date: focusDate,
          value: valueOn(data.points.length ? [data.startValue, ...data.points] : [data.startValue], focusDate) ?? data.startValue,
          changed: false,
          events: [],
          trades: null,
        });
  // On a day without trades, the last price before it still stands.
  const priorTrade = focusDate === null || focusRow?.trades ? null : ([...data.days].reverse().find((day) => day.date < focusDate) ?? null);

  const onPointer = (event: PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.ownerSVGElement!.getBoundingClientRect();
    setKeyboard(false);
    setFocusDay(snap(event.clientX - box.left));
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = focusDay ?? stops.at(-1) ?? d0;
    let next: number | undefined;
    if (event.key === "ArrowRight") next = stops.find((stop) => stop > current) ?? current;
    else if (event.key === "ArrowLeft") next = [...stops].reverse().find((stop) => stop < current) ?? current;
    else if (event.key === "Home") next = stops[0];
    else if (event.key === "End") next = stops.at(-1);
    else if (event.key === "Escape") {
      setFocusDay(null);
      return;
    }
    if (next === undefined) return;
    event.preventDefault();
    setKeyboard(true);
    setFocusDay(next);
  };

  const fx = focusDay === null ? 0 : x(focusDay);
  const tooltipLeft = fx > left + plotWidth * 0.55;
  const lastTrade = data.days.at(-1) ?? null;

  // Labels at the right-hand ends of the lines, kept apart.
  const ends: { key: string; text: string; y: number }[] = [{ key: "value", text: "Book value", y: y(data.endValue.perShareCents) }];
  if (lastTrade) ends.push({ key: "trade", text: "Last trade", y: y(lastTrade.lastPriceCents) });
  if (ends.length === 2 && Math.abs(ends[0]!.y - ends[1]!.y) < 15) {
    const [upper, lower] = ends[0]!.y <= ends[1]!.y ? [ends[0]!, ends[1]!] : [ends[1]!, ends[0]!];
    const middle = (upper.y + lower.y) / 2;
    upper.y = middle - 7.5;
    lower.y = middle + 7.5;
  }

  return (
    <div
      className="relative touch-pan-y rounded-md outline-offset-4"
      tabIndex={0}
      role="group"
      aria-roledescription="chart"
      aria-label={`Value of a share in ${horseName}, ${rangeWords}. Use the left and right arrow keys to move between days when something changed.`}
      aria-describedby={liveId}
      onKeyDown={onKey}
      onFocus={() => {
        if (focusDay === null) {
          setKeyboard(true);
          setFocusDay(stops.at(-1) ?? d1);
        }
      }}
      onBlur={() => keyboard && setFocusDay(null)}
    >
      <svg width={width} height={height} aria-hidden className="block overflow-visible select-none">
        {/* grid and value axis */}
        {yTicks.map((tick) => (
          <g key={tick}>
            <line x1={left} x2={left + plotWidth} y1={y(tick)} y2={y(tick)} className="stroke-rule-soft" strokeWidth={1} />
            <text x={left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-ink-faint text-[11px] [font-variant-numeric:tabular-nums]">
              {tickLabel(tick)}
            </text>
          </g>
        ))}
        <line x1={left} x2={left + plotWidth} y1={plotBottom} y2={plotBottom} className="stroke-rule" strokeWidth={1} />

        {/* the offering price, for reference */}
        <line
          x1={left}
          x2={left + plotWidth}
          y1={y(offeringPriceCents)}
          y2={y(offeringPriceCents)}
          className="stroke-ink-faint"
          strokeWidth={1}
          strokeDasharray="3 4"
        />

        {/* value: a step line with a light wash under it */}
        <path d={areaPath} className="fill-chart-value" fillOpacity={0.1} />
        <path d={valuePath} className="stroke-chart-value" fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />

        {/* practice trades: each day's last price */}
        {data.days.length > 1 && (
          <path d={tradePath} className="stroke-chart-trade" fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        )}
        {(showTradeDots || data.days.length === 1) &&
          data.days.map((day) => (
            <circle
              key={day.date}
              cx={x(dayOf(day.date))}
              cy={y(day.lastPriceCents)}
              r={4}
              className="fill-chart-trade stroke-card"
              strokeWidth={2}
            />
          ))}

        {/* the offering price's label, over the lines, with a halo so it stays readable */}
        <text
          x={left + 6}
          y={y(offeringPriceCents) - 6}
          className="fill-ink-faint stroke-card text-[11px]"
          strokeWidth={4}
          strokeLinejoin="round"
          paintOrder="stroke"
        >
          Offering price {usd2(offeringPriceCents)}
        </text>

        {/* labels at the ends of the lines */}
        {labelled &&
          ends.map((end) => (
            <g key={end.key}>
              <line
                x1={left + plotWidth + 4}
                x2={left + plotWidth + 12}
                y1={end.y}
                y2={end.y}
                className={end.key === "value" ? "stroke-chart-value" : "stroke-chart-trade"}
                strokeWidth={2}
              />
              <text x={left + plotWidth + 16} y={end.y} dy="0.32em" className="fill-ink-soft text-[11px] font-semibold">
                {end.text}
              </text>
            </g>
          ))}

        {/* what happened, along the bottom */}
        {marks.map((mark) => {
          const cy = plotBottom + 8 + MARK_ROW / 2 + mark.row * MARK_ROW;
          return (
            <g key={mark.date}>
              <line x1={mark.cx} x2={mark.cx} y1={plotBottom} y2={cy - 7} className="stroke-rule" strokeWidth={1} />
              <circle cx={mark.cx} cy={cy} r={7.5} className="fill-card stroke-ink-faint" strokeWidth={1} />
              <text x={mark.cx} y={cy} dy="0.34em" textAnchor="middle" className="fill-ink-soft text-[9px] font-bold">
                {mark.letter}
              </text>
              {mark.count > 1 && (
                <text x={mark.cx + 9} y={cy - 5} className="fill-ink-faint text-[9px] font-semibold">
                  +{mark.count - 1}
                </text>
              )}
            </g>
          );
        })}

        {/* dates */}
        {xTicks.map((tick) => (
          <text
            key={tick.day}
            x={x(tick.day)}
            y={height - 6}
            textAnchor={x(tick.day) < left + 20 ? "start" : "middle"}
            className="fill-ink-faint text-[11px]"
          >
            {tick.label}
          </text>
        ))}

        {/* the crosshair */}
        {focusRow && (
          <g>
            <line x1={fx} x2={fx} y1={PLOT_TOP} y2={plotBottom} className="stroke-ink/40" strokeWidth={1} />
            <circle cx={fx} cy={y(focusRow.value.perShareCents)} r={5} className="fill-chart-value stroke-card" strokeWidth={2} />
            {focusRow.trades && (
              <circle cx={fx} cy={y(focusRow.trades.lastPriceCents)} r={5} className="fill-chart-trade stroke-card" strokeWidth={2} />
            )}
          </g>
        )}

        {/* the pointer's target: the plot and the markers under it */}
        <rect
          x={left}
          y={PLOT_TOP}
          width={plotWidth}
          height={height - PLOT_TOP - 20}
          fill="transparent"
          onPointerMove={onPointer}
          onPointerDown={onPointer}
          onPointerLeave={() => !keyboard && setFocusDay(null)}
        />
      </svg>

      {focusRow && (
        <div
          className={cx(
            "pointer-events-none absolute top-2 z-10 w-60 max-w-[70%] rounded-md border border-rule bg-card px-3 py-2.5 text-sm shadow-sheet",
          )}
          style={tooltipLeft ? { right: width - fx + 12 } : { left: fx + 12 }}
        >
          <p className="font-semibold">{formatDate(focusRow.date)}</p>
          <dl className="mt-1.5 space-y-1">
            <div className="flex items-baseline justify-between gap-3">
              <dt className="flex items-center gap-1.5 text-ink-soft">
                <span className="inline-block h-0.5 w-3 rounded bg-chart-value" aria-hidden />
                Book value
              </dt>
              <dd className="figure">{usd2(focusRow.value.perShareCents)}</dd>
            </div>
            {focusRow.trades ? (
              <div className="flex items-baseline justify-between gap-3">
                <dt className="flex items-center gap-1.5 text-ink-soft">
                  <span className="inline-block size-2 rounded-full bg-chart-trade" aria-hidden />
                  Last trade
                </dt>
                <dd className="figure">{usd2(focusRow.trades.lastPriceCents)}</dd>
              </div>
            ) : (
              priorTrade && (
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="flex items-center gap-1.5 text-ink-soft">
                    <span className="inline-block size-2 rounded-full bg-chart-trade" aria-hidden />
                    Last trade, {shortDate(priorTrade.date)}
                  </dt>
                  <dd className="figure">{usd2(priorTrade.lastPriceCents)}</dd>
                </div>
              )
            )}
          </dl>
          {focusRow.trades && (
            <p className="mt-1 text-xs text-ink-faint">
              {plural(focusRow.trades.trades, "trade")}, {plural(focusRow.trades.units, "share")}
              {focusRow.trades.lowPriceCents !== focusRow.trades.highPriceCents &&
                `, ${usd2(focusRow.trades.lowPriceCents)} to ${usd2(focusRow.trades.highPriceCents)}`}
            </p>
          )}
          {focusRow.events.length > 0 && (
            <ul className="mt-2 space-y-1 border-t border-rule-soft pt-2 text-xs leading-snug text-ink-soft">
              {focusRow.events.map((event, index) => (
                <li key={index}>{event.text}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <p id={liveId} className="sr-only" aria-live="polite">
        {focusRow
          ? `${formatDate(focusRow.date)}: book value ${usd2(focusRow.value.perShareCents)} a share.` +
            (focusRow.trades
              ? ` Last practice trade ${usd2(focusRow.trades.lastPriceCents)}.`
              : priorTrade
                ? ` Last practice trade ${usd2(priorTrade.lastPriceCents)}, on ${formatDate(priorTrade.date)}.`
                : "") +
            (focusRow.events.length ? ` ${focusRow.events.map((event) => event.text).join(". ")}.` : "")
          : ""}
      </p>
    </div>
  );
}

// --- the table view -----------------------------------------------------------------------------

function ValueTable({ data }: { data: RangeData }) {
  const rows = [...data.rows].reverse();
  const anyTrades = data.days.length > 0;
  return (
    <TableScroll label="Value of a share, day by day" className="max-h-[26rem] overflow-y-auto">
      <table className="w-full min-w-[36rem] border-collapse">
        <thead className="sticky top-0 bg-card">
          <tr>
            <th scope="col" className={TH}>
              Date
            </th>
            <th scope="col" className={TH_NUM}>
              Book value
            </th>
            <th scope="col" className={TH_NUM}>
              Change
            </th>
            <th scope="col" className={TH}>
              What happened
            </th>
            {anyTrades && (
              <th scope="col" className={TH_NUM}>
                Last trade
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const before = rows[index + 1];
            const change = before ? row.value.perShareCents - before.value.perShareCents : 0;
            return (
              <tr key={row.date}>
                <td className={cx(TD, "whitespace-nowrap")}>{formatDate(row.date)}</td>
                <td className={TD_NUM}>{usd2(row.value.perShareCents)}</td>
                <td className={cx(TD_NUM, change < 0 && "text-cherry-deep")}>{change === 0 ? "" : usdSigned(change)}</td>
                <td className={cx(TD, "text-ink-soft")}>
                  {row.events.map((event) => event.text).join(". ") || (row.date === data.start && index === rows.length - 1 ? "Start of the period" : "")}
                </td>
                {anyTrades && (
                  <td className={TD_NUM}>
                    {row.trades ? (
                      <>
                        {usd2(row.trades.lastPriceCents)}
                        <span className="block text-xs text-ink-faint">{plural(row.trades.units, "share")}</span>
                      </>
                    ) : (
                      ""
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableScroll>
  );
}

// --- the whole block ------------------------------------------------------------------------------

export function ValueChart({
  value,
  trades,
  horseName,
}: {
  value: ValueHistoryDto;
  /** The practice market's days, when it runs. */
  trades: readonly MarketDayDto[];
  horseName: string;
}) {
  const [frameRef, width] = useWidth();
  const first = value.points[0]?.date ?? value.through;
  // Only ranges shorter than the history, then all of it.
  const ranges = RANGES.filter((range) => range.months === null || monthsBefore(value.through, range.months) > first);
  const [rangeKey, setRangeKey] = useState<RangeKey>("all");
  const range = ranges.find((entry) => entry.value === rangeKey) ?? ranges.at(-1)!;
  const [view, setView] = useState<"chart" | "table">("chart");

  const start = range.months === null ? first : monthsBefore(value.through, range.months);
  const data = useMemo(() => rangeData(value, trades, start), [value, trades, start]);

  const paid = data.events.filter((event) => event.kind === "payout" && event.date > start).reduce((sum, event) => sum - (event.perShareCents ?? 0), 0);
  const called = data.events.filter((event) => event.kind === "call" && event.date > start).reduce((sum, event) => sum + (event.perShareCents ?? 0), 0);
  const lastTrade = trades.at(-1) ?? null;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
        <div>
          <p className="eyebrow text-ink-faint">Estimated value of a share</p>
          <p className="mt-1.5 font-sans text-4xl font-semibold tracking-tight [font-variant-numeric:proportional-nums]">
            {usd2(data.endValue.perShareCents)}
          </p>
          <div className="mt-1.5 text-[0.95rem]">
            <Change
              from={data.startValue.perShareCents}
              to={data.endValue.perShareCents}
              since={`from ${usd2(data.startValue.perShareCents)} ${range.months === null ? "when the offering closed" : `on ${formatDate(start)}`}`}
            />
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-8 gap-y-3 text-sm sm:flex sm:flex-wrap">
          <div>
            <dt className="text-ink-faint">A share cost</dt>
            <dd className="figure mt-0.5 font-medium">{usd2(value.offeringPriceCents)}</dd>
          </div>
          {lastTrade && (
            <div>
              <dt className="text-ink-faint">Last practice trade</dt>
              <dd className="figure mt-0.5 font-medium">
                {usd2(lastTrade.lastPriceCents)} <span className="font-sans text-ink-faint">{shortDate(lastTrade.date)}</span>
              </dd>
            </div>
          )}
          {paid > 0 && (
            <div>
              <dt className="text-ink-faint">Paid to owners</dt>
              <dd className="figure mt-0.5 font-medium">{usd2(paid)} a share</dd>
            </div>
          )}
          {called > 0 && (
            <div>
              <dt className="text-ink-faint">Called from owners</dt>
              <dd className="figure mt-0.5 font-medium">{usd2(called)} a share</dd>
            </div>
          )}
        </dl>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        {ranges.length > 1 ? (
          <Segmented label="Period" size="sm" value={range.value} onChange={setRangeKey} options={ranges.map(({ value: key, label }) => ({ value: key, label }))} />
        ) : (
          <span />
        )}
        <Segmented
          label="Show as"
          size="sm"
          value={view}
          onChange={setView}
          options={[
            { value: "chart", label: "Chart" },
            { value: "table", label: "Table" },
          ]}
        />
      </div>

      {view === "chart" ? (
        <>
          <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-ink-soft" aria-label="Key">
            <li className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4 rounded bg-chart-value" aria-hidden /> Book value of a share
            </li>
            {data.days.length > 0 && (
              <li className="flex items-center gap-1.5">
                <span className="inline-block size-2 rounded-full bg-chart-trade" aria-hidden /> Practice trades, each day&rsquo;s last price
              </li>
            )}
            {(Object.keys(EVENT_MARKS) as ValueEventDto["kind"][])
              .filter((kind) => data.events.some((event) => event.kind === kind))
              .map((kind) => (
                <li key={kind} className="flex items-center gap-1.5">
                  <span className="inline-flex size-4 items-center justify-center rounded-full border border-ink-faint bg-card text-[9px] font-bold" aria-hidden>
                    {EVENT_MARKS[kind].letter}
                  </span>
                  {EVENT_MARKS[kind].label}
                </li>
              ))}
          </ul>
          <div ref={frameRef} className="mt-3 min-h-60">
            {width > 0 && (
              <Plot data={data} width={width} offeringPriceCents={value.offeringPriceCents} horseName={horseName} rangeWords={range.words} />
            )}
          </div>
        </>
      ) : (
        <div className="mt-4">
          <ValueTable data={data} />
        </div>
      )}

      <p className="mt-4 max-w-2xl text-sm leading-relaxed text-ink-faint">
        An estimate from the books, not a price anyone has offered: the horse at its last price tag (its value in the offering, or the
        claiming price of a race it ran in), plus the money in its account, divided by {value.unitsTotal.toLocaleString("en-US")} shares.
        Payouts take it down by what each share was paid.
        {data.days.length > 0 && " Practice trades use sample accounts, and no money changes hands."}
      </p>
    </div>
  );
}
