import { describe, expect, it } from "vitest";
import type { MarketCandleDto } from "@sodapop/shared";
import { CHART_RANGES, lineChange, priceLine, rangeForInterval, windowCandles } from "../src/lib/priceLine.ts";

const NY = "America/New_York";
const DAY = 86_400_000;
const ms = (iso: string) => Date.parse(iso);

/** A candle that opened and closed at the prices given, with one trade. */
function candle(start: string, openCents: number, closeCents: number): MarketCandleDto {
  return {
    start,
    openCents,
    highCents: Math.max(openCents, closeCents),
    lowCents: Math.min(openCents, closeCents),
    closeCents,
    units: 1,
    valueCents: closeCents,
    trades: 1,
  };
}

// 11:13:30 PM on Thursday, December 11, 2026 in New York.
const now = ms("2026-12-12T04:13:30Z");

describe("CHART_RANGES", () => {
  it("offers a day, a week, a month and all time, each drawn from candles of its own span", () => {
    expect(CHART_RANGES.map((range) => [range.value, range.label, range.interval, range.words])).toEqual([
      ["1d", "1D", "15m", "Past day"],
      ["1w", "1W", "1h", "Past week"],
      ["1m", "1M", "4h", "Past month"],
      ["all", "All", "1d", "All time"],
    ]);
  });
});

describe("priceLine", () => {
  const dayCandles = [
    candle("2026-12-11T03:45:00Z", 23700, 23800),
    candle("2026-12-11T10:00:00Z", 24100, 25000),
    candle("2026-12-12T02:30:00Z", 25200, 25500),
  ];

  it("opens the day at the price a day ago and steps on each quarter hour of the clock to the last price now", () => {
    const line = priceLine(dayCandles, "1d", { now, lastCents: 25600, dayAgoCents: 24000, zone: NY })!;
    const at = (iso: string) => line.cents[line.times.indexOf(ms(iso))];
    expect(line.times[0]).toBe(now - DAY);
    expect(line.cents[0]).toBe(24000);
    expect(line.times[1]).toBe(ms("2026-12-11T04:15:00Z"));
    expect(line.times.at(-2)).toBe(ms("2026-12-12T04:00:00Z"));
    expect(line.times.at(-1)).toBe(now);
    expect(line.cents.at(-1)).toBe(25600);
    expect(line.times).toHaveLength(98);
    // A candle's close counts from the end of its span, and holds until the next one's.
    expect(at("2026-12-11T10:00:00Z")).toBe(24000);
    expect(at("2026-12-11T10:15:00Z")).toBe(25000);
    expect(at("2026-12-12T02:30:00Z")).toBe(25000);
    expect(at("2026-12-12T02:45:00Z")).toBe(25500);
  });

  it("opens at the close of the last candle before the range when there is no price a day ago", () => {
    const line = priceLine(dayCandles, "1d", { now, lastCents: 25600, dayAgoCents: null, zone: NY })!;
    expect(line.times[0]).toBe(now - DAY);
    expect(line.cents[0]).toBe(23800);
  });

  it("starts where trading started when the horse began trading inside the range", () => {
    const candles = [candle("2026-12-10T15:00:00Z", 20000, 20500), candle("2026-12-11T18:00:00Z", 20600, 21000)];
    const line = priceLine(candles, "1w", { now, lastCents: 21000, zone: NY })!;
    expect(line.times[0]).toBe(ms("2026-12-10T15:00:00Z"));
    expect(line.cents[0]).toBe(20000);
    expect(line.times[1]).toBe(ms("2026-12-10T16:00:00Z"));
    expect(line.cents[1]).toBe(20500);
  });

  it("steps spans of four hours from midnight on SodaPop's clock, not on UTC's", () => {
    const line = priceLine([candle("2026-11-10T05:00:00Z", 30000, 30000)], "1m", { now, lastCents: 30000, zone: NY })!;
    expect(line.times[0]).toBe(now - 30 * DAY);
    expect(line.times[1]).toBe(ms("2026-11-12T05:00:00Z"));
    expect(line.times[2]).toBe(ms("2026-11-12T09:00:00Z"));
  });

  it("runs all time from the first candle, a step for each of SodaPop's days", () => {
    const candles = [candle("2026-09-14T04:00:00Z", 10000, 10100), candle("2026-09-16T04:00:00Z", 10200, 10300)];
    const line = priceLine(candles, "all", { now: ms("2026-09-17T12:00:00Z"), lastCents: 10350, zone: NY });
    expect(line).toEqual({
      times: [
        ms("2026-09-14T04:00:00Z"),
        ms("2026-09-15T04:00:00Z"),
        ms("2026-09-16T04:00:00Z"),
        ms("2026-09-17T04:00:00Z"),
        ms("2026-09-17T12:00:00Z"),
      ],
      cents: [10000, 10100, 10100, 10300, 10350],
    });
  });

  it("draws a flat line for a horse that has not traded since before the range", () => {
    const line = priceLine([candle("2026-12-08T15:00:00Z", 15000, 15000)], "1d", { now, lastCents: 15000, zone: NY })!;
    expect(line.times[0]).toBe(now - DAY);
    expect(new Set(line.cents)).toEqual(new Set([15000]));
  });

  it("ends at the last candle's close when no last price is given", () => {
    const line = priceLine(dayCandles, "1d", { now, lastCents: null, dayAgoCents: 24000, zone: NY })!;
    expect(line.cents.at(-1)).toBe(25500);
  });

  it("has no line for a horse that has never traded", () => {
    expect(priceLine([], "1d", { now, lastCents: null, dayAgoCents: null, zone: NY })).toBeNull();
  });
});

describe("lineChange", () => {
  it("is the change from the line's first price to its last, in cents and as a percentage", () => {
    expect(lineChange({ times: [0, 1], cents: [24000, 25600] })).toEqual({ cents: 1600, percent: (1600 / 24000) * 100 });
  });

  it("has no percentage from a price of nothing", () => {
    expect(lineChange({ times: [0, 1], cents: [0, 100] })).toEqual({ cents: 100, percent: null });
  });
});

describe("rangeForInterval", () => {
  it("names the range a span of candles is drawn for", () => {
    expect(["15m", "1h", "4h", "1d", "6h", "1w"].map((interval) => rangeForInterval(interval as never))).toEqual([
      "1d",
      "1w",
      "1m",
      "all",
      null,
      null,
    ]);
  });
});

describe("windowCandles", () => {
  it("keeps the candles that end inside the range, the one it starts in included", () => {
    const candles = [
      candle("2026-12-11T03:45:00Z", 100, 100),
      candle("2026-12-11T04:00:00Z", 100, 110),
      candle("2026-12-12T02:30:00Z", 110, 120),
    ];
    expect(windowCandles(candles, "1d", { now, zone: NY }).map((kept) => kept.start)).toEqual([
      "2026-12-11T04:00:00Z",
      "2026-12-12T02:30:00Z",
    ]);
  });

  it("keeps every candle for all time", () => {
    const candles = [candle("2026-09-14T04:00:00Z", 100, 100), candle("2026-09-16T04:00:00Z", 100, 110)];
    expect(windowCandles(candles, "all", { now, zone: NY })).toEqual(candles);
  });
});
