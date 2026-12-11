import { describe, expect, it } from "vitest";
import {
  depthWindow,
  fitPrices,
  furtherOutWords,
  niceStep,
  offScaleWords,
  plainDollars,
  priceScale,
  priceTicks,
  ticks,
  type OffScale,
} from "../src/lib/chartScale.ts";

/** The same numbers on every run. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

/** 1, 2, 2.5 or 5 times a power of ten, and whole. */
function isRound(step: number): boolean {
  if (!Number.isInteger(step) || step < 1) return false;
  let rest = step;
  while (rest % 10 === 0) rest /= 10;
  return rest === 1 || rest === 2 || rest === 5 || rest === 25;
}

/** niceStep as it was before it was shared, which could give a step of 3. */
function oldNiceStep(span: number, parts: number): number {
  const raw = Math.max(span / parts, 1);
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const factor of [1, 2, 2.5, 5, 10]) {
    if (factor * power >= raw) return Math.max(Math.round(factor * power), 1);
  }
  return 10 * power;
}

const PARTS = [2, 3, 4, 5, 6, 8, 10, 12, 13];

describe("niceStep", () => {
  it("gives only whole steps of 1, 2, 2.5 or 5 times a power of ten", () => {
    for (let span = 1; span <= 100_000; span += span < 2_000 ? 1 : 37) {
      for (const parts of PARTS) {
        const step = niceStep(span, parts);
        if (!isRound(step)) throw new Error(`niceStep(${span}, ${parts}) = ${step}`);
      }
    }
    for (const span of [0.04, 0.5, 250_000, 12_345_678, 100_000_000, 3.3e12]) {
      for (const parts of PARTS) expect(isRound(niceStep(span, parts))).toBe(true);
    }
  });

  it("gives 2, not 3, where 2.5 is not whole", () => {
    expect(niceStep(9, 4)).toBe(2);
    expect(niceStep(22, 10)).toBe(2);
    expect(niceStep(250, 100)).toBe(2);
    expect(niceStep(10, 4)).toBe(2);
  });

  it("is the old step everywhere else", () => {
    let changed = 0;
    for (let span = 1; span <= 100_000; span += span < 2_000 ? 1 : 37) {
      for (const parts of PARTS) {
        const before = oldNiceStep(span, parts);
        const now = niceStep(span, parts);
        if (before === 3) {
          changed += 1;
          expect(now).toBe(2);
        } else if (now !== before) throw new Error(`niceStep(${span}, ${parts}) was ${before} and is ${now}`);
      }
    }
    expect(changed).toBeGreaterThan(0);
  });

  it("cuts the span into about as many pieces as asked", () => {
    for (let span = 1; span <= 50_000; span += span < 2_000 ? 1 : 41) {
      for (const parts of PARTS) {
        const raw = span / parts;
        const step = niceStep(span, parts);
        if (raw <= 1) expect(step).toBe(1);
        // At most a quarter more pieces than asked (2 for 2.5), and never fewer than two fifths of them.
        else if (step < raw * 0.8 || step > raw * 2.5) throw new Error(`niceStep(${span}, ${parts}) = ${step}`);
      }
    }
    expect(niceStep(100, 4)).toBe(25);
    expect(niceStep(101, 4)).toBe(50);
    expect(niceStep(1_000, 4)).toBe(250);
    expect(niceStep(40_000, 4)).toBe(10_000);
  });

  it("is 1 for a span of nothing, or one that is not a number", () => {
    expect(niceStep(0, 4)).toBe(1);
    expect(niceStep(-5, 4)).toBe(1);
    expect(niceStep(Number.NaN, 4)).toBe(1);
    expect(niceStep(3, 4)).toBe(1);
  });
});

describe("ticks", () => {
  it("steps on round figures", () => {
    expect(ticks(0, 9, 4)).toEqual([0, 2, 4, 6, 8]);
    expect(ticks(0, 134.4, 6)).toEqual([0, 25, 50, 75, 100, 125]);
    expect(ticks(8_670, 9_480, 6)).toEqual([8_800, 9_000, 9_200, 9_400]);
  });

  it("never gives minus zero", () => {
    // The depth chart's old scale with one offer at $200.
    const marks = ticks(-2_724, 20_874, 3);
    expect(marks).toContain(0);
    for (const mark of [...marks, ...ticks(-0.5, 3, 3), ...ticks(-40, 40, 4)]) expect(Object.is(mark, -0)).toBe(false);
  });
});

describe("priceTicks", () => {
  it("keeps to round, whole steps", () => {
    const next = random(7);
    for (let run = 0; run < 4_000; run += 1) {
      const low = Math.floor(next() * 20_000);
      const high = low + 1 + Math.floor(next() ** 3 * 60_000);
      const pixels = 120 + Math.floor(next() * 700);
      const marks = priceTicks(low, high, pixels, 48);
      for (let index = 1; index < marks.length; index += 1) {
        const step = marks[index]! - marks[index - 1]!;
        if (!isRound(step)) throw new Error(`priceTicks(${low}, ${high}, ${pixels}, 48) steps by ${step}`);
      }
    }
  });

  it("no longer steps by 3 cents", () => {
    // 19 cents over 300 pixels: the old grid stepped 801, 804, 807.
    const marks = priceTicks(800, 819, 300, 48);
    expect(marks[1]! - marks[0]!).toBe(2);
    expect(marks).toEqual([800, 802, 804, 806, 808, 810, 812, 814, 816, 818]);
  });

  it("starts at plain zero", () => {
    const marks = priceTicks(-0.4, 60, 300, 48);
    expect(marks[0]).toBe(0);
    expect(Object.is(marks[0], -0)).toBe(false);
  });
});

describe("plainDollars", () => {
  it("writes cents as dollars with separators", () => {
    expect(plainDollars(123_456)).toBe("1,234.56");
    expect(plainDollars(100_000_000)).toBe("1,000,000.00");
    expect(plainDollars(1)).toBe("0.01");
    expect(plainDollars(0)).toBe("0.00");
  });

  it("never writes -0.00", () => {
    for (const cents of [-0, -0.2, -0.4, -1e-9]) expect(plainDollars(cents)).toBe("0.00");
  });

  it("takes a true minus below zero", () => {
    expect(plainDollars(-1_234)).toBe("−12.34");
    expect(plainDollars(-1)).toBe("−0.01");
  });
});

/** Candles like the practice market's: lows from $90, highs to $95 at most. */
function steadyCandles(count: number, seed: number): { lows: number[]; highs: number[] } {
  const next = random(seed);
  const lows: number[] = [];
  const highs: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const low = 9_000 + Math.floor(next() * 350);
    lows.push(low);
    highs.push(low + 25 + Math.floor(next() * 125));
  }
  return { lows, highs };
}

/** The two layouts of the candle chart: a wide screen's plot runs on under the candles for the bars of shares traded. */
const LAYOUTS = [
  { name: "wide", reach: 0.58, below: 81 / 536, above: 6 / 536 },
  { name: "phone", reach: 0.675, below: 0, above: 0 },
];

describe("fitPrices", () => {
  it("is the plain fit while no price is far off", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const { lows, highs } = steadyCandles(1 + (seed % 60), seed);
      expect(fitPrices(lows, highs)).toEqual({ low: Math.min(...lows), high: Math.max(...highs) });
    }
  });

  it("leaves a one-cent print among candles at $90 to $95 off the scale", () => {
    for (const count of [3, 5, 19, 20, 41, 42, 120]) {
      const { lows, highs } = steadyCandles(count, count);
      const others = { low: Math.min(...lows.slice(0, -1)), high: Math.max(...highs) };
      lows[count - 1] = 1;
      expect(fitPrices(lows, highs)).toEqual(others);
      // The same when the candle is nothing but that print.
      highs[count - 1] = 1;
      expect(fitPrices(lows, highs)).toEqual({ low: others.low, high: Math.max(...highs) });
    }
  });

  it("leaves a far-off high off the scale too", () => {
    const { lows, highs } = steadyCandles(41, 3);
    const others = { low: Math.min(...lows), high: Math.max(...highs.slice(1)) };
    highs[0] = 100_000_000;
    expect(fitPrices(lows, highs)).toEqual(others);
  });

  it("takes in a low within the rest's own height, or 5% of the price, and no further", () => {
    // Ten candles from $90.00 to $92.00: 5% of the price, $4.55, is more than their height.
    const lows = Array.from({ length: 10 }, () => 9_000);
    const highs = Array.from({ length: 10 }, () => 9_200);
    expect(fitPrices([...lows, 9_000 - 455], [...highs, 9_100])).toEqual({ low: 8_545, high: 9_200 });
    expect(fitPrices([...lows, 9_000 - 456], [...highs, 9_100])).toEqual({ low: 9_000, high: 9_200 });
    // Ten from $88.00 to $96.00: their height, $8.00, is more.
    const tall = Array.from({ length: 10 }, () => 9_600);
    const deep = Array.from({ length: 10 }, () => 8_800);
    expect(fitPrices([...deep, 8_000], [...tall, 9_000])).toEqual({ low: 8_000, high: 9_600 });
    expect(fitPrices([...deep, 7_999], [...tall, 9_000])).toEqual({ low: 8_800, high: 9_600 });
    expect(fitPrices([...deep, 9_000], [...tall, 10_400])).toEqual({ low: 8_800, high: 10_400 });
    expect(fitPrices([...deep, 9_000], [...tall, 10_401])).toEqual({ low: 8_800, high: 9_600 });
  });

  it("fits a price that stays far off once more candles trade there than are set aside", () => {
    // 41 candles in view: two are set aside at each end.
    const { lows, highs } = steadyCandles(41, 11);
    const steady = Math.min(...lows.slice(0, 38));
    for (const index of [39, 40]) {
      lows[index] = 2_000;
      highs[index] = 2_100;
    }
    expect(fitPrices(lows, highs)?.low).toBe(steady);
    lows[38] = 2_050;
    highs[38] = 9_100;
    expect(fitPrices(lows, highs)?.low).toBe(2_000);
  });

  it("sets aside three candles at each end at most, however many are in view", () => {
    const { lows, highs } = steadyCandles(300, 17);
    const steady = Math.max(...highs.slice(0, 296));
    for (const index of [297, 298, 299]) {
      lows[index] = 19_900;
      highs[index] = 20_000;
    }
    expect(fitPrices(lows, highs)?.high).toBe(steady);
    lows[296] = 9_100;
    highs[296] = 19_950;
    expect(fitPrices(lows, highs)?.high).toBe(20_000);
  });

  it("sets nothing aside from one or two candles", () => {
    expect(fitPrices([9_000], [9_100])).toEqual({ low: 9_000, high: 9_100 });
    expect(fitPrices([1, 9_000], [9_050, 9_100])).toEqual({ low: 1, high: 9_100 });
    expect(fitPrices([], [])).toBeNull();
  });

  it("fits the last price at once after a real move, with the newest candle whole", () => {
    // 41 candles from $90.00 to $95.00 at most, and the newest runs up to a last price of $110.00.
    const { lows, highs } = steadyCandles(41, 23);
    const steady = Math.max(...highs.slice(0, 40));
    highs[40] = 11_000;
    // Without the last price the move is cut, as any far-off high is.
    expect(fitPrices(lows, highs)?.high).toBe(steady);
    expect(fitPrices(lows, highs, 11_000)).toEqual({ low: Math.min(...lows), high: 11_000 });
    // The candle went higher before it came back to the last price: that is fitted too.
    highs[40] = 11_500;
    expect(fitPrices(lows, highs, 11_000)?.high).toBe(11_500);
    // And a fall: the newest candle drops to a last price of $60.00.
    const fall = steadyCandles(41, 29);
    fall.lows[40] = 6_000;
    expect(fitPrices(fall.lows, fall.highs)?.low).toBe(Math.min(...fall.lows.slice(0, 40)));
    expect(fitPrices(fall.lows, fall.highs, 6_000)).toEqual({ low: 6_000, high: Math.max(...fall.highs) });
  });

  it("fits the last price up to twice the rest's highest and down to half its lowest, and no further", () => {
    // Ten candles from $90.00 to $92.00, then the newest with the last price in it.
    const lows = Array.from({ length: 10 }, () => 9_000);
    const highs = Array.from({ length: 10 }, () => 9_200);
    expect(fitPrices([...lows, 9_100], [...highs, 18_400], 18_400)).toEqual({ low: 9_000, high: 18_400 });
    expect(fitPrices([...lows, 9_100], [...highs, 18_401], 18_401)).toEqual({ low: 9_000, high: 9_200 });
    expect(fitPrices([...lows, 4_500], [...highs, 9_100], 4_500)).toEqual({ low: 4_500, high: 9_200 });
    expect(fitPrices([...lows, 4_499], [...highs, 9_100], 4_499)).toEqual({ low: 9_000, high: 9_200 });
  });

  it("still leaves a last price of one cent, or a million dollars, off the scale", () => {
    for (const count of [3, 5, 19, 20, 41, 42, 120]) {
      const { lows, highs } = steadyCandles(count, count + 40);
      const others = { low: Math.min(...lows.slice(0, -1)), high: Math.max(...highs) };
      const printed = [...lows.slice(0, -1), 1];
      expect(fitPrices(printed, highs, 1)).toEqual(others);
      const above = { low: Math.min(...lows), high: Math.max(...highs.slice(0, -1)) };
      expect(fitPrices(lows, [...highs.slice(0, -1), 100_000_000], 100_000_000)).toEqual(above);
    }
  });

  it("changes nothing when the last price is among the rest", () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const { lows, highs } = steadyCandles(3 + (seed % 60), seed + 300);
      const last = lows.at(-1)! + 10;
      expect(fitPrices(lows, highs, last)).toEqual(fitPrices(lows, highs));
      expect(fitPrices(lows, highs, null)).toEqual(fitPrices(lows, highs));
    }
  });
});

describe("priceScale", () => {
  it("leaves the other candles at least half the plot's height after a one-cent print", () => {
    for (const layout of LAYOUTS) {
      for (const style of ["candles", "line"]) {
        for (const count of [3, 4, 8, 22, 41, 42, 55, 130]) {
          const { lows, highs } = steadyCandles(count, count + 100);
          // The candles before the print reach from $90.00 to $95.00.
          lows[0] = 9_000;
          highs[1] = 9_500;
          // A line is fitted to the closes: one value for each candle.
          const closes = [...lows];
          closes[1] = 9_500;
          const before = style === "line" ? { lows: closes, highs: closes } : { lows, highs };
          const printed = [...before.lows.slice(0, -1), 1];
          const after = style === "line" ? { lows: printed, highs: printed } : { lows: printed, highs };
          const scale = priceScale({ ...after, reach: layout.reach, below: layout.below });
          const band = scale.max - scale.min;
          const share = (9_500 - 9_000) / (band * (1 + layout.below + layout.above));
          if (share < 0.5) throw new Error(`${layout.name} ${style} ${count}: the rest takes ${share} of the plot`);
          // The print takes no room: the scale is the one the same candles had before it.
          if (style === "candles") expect(scale).toEqual(priceScale({ ...before, reach: layout.reach, below: layout.below }));
          // And the print itself is under the plot's bottom edge, to be cut there.
          expect(1).toBeLessThan(scale.min - band * layout.below);
        }
      }
    }
  });

  it("leaves the same room when that one-cent print is the last price", () => {
    for (const layout of LAYOUTS) {
      for (const count of [3, 8, 41, 130]) {
        const { lows, highs } = steadyCandles(count, count + 200);
        const printed = [...lows.slice(0, -1), 1];
        const without = priceScale({ lows: printed, highs, reach: layout.reach, below: layout.below });
        expect(priceScale({ lows: printed, highs, keep: 1, reach: layout.reach, below: layout.below })).toEqual(without);
      }
    }
  });

  it("puts the last price inside the plot after a win", () => {
    for (const layout of LAYOUTS) {
      for (const count of [3, 8, 41, 130]) {
        const { lows, highs } = steadyCandles(count, count + 250);
        highs[count - 1] = 11_000;
        const scale = priceScale({ lows, highs, keep: 11_000, reach: layout.reach, below: layout.below });
        expect(scale.max).toBeGreaterThan(11_000);
        expect(scale.min).toBeLessThan(Math.min(...lows));
        // Without it the newest candle's top is beyond the plot's top edge for a count of 3 or more.
        const cut = priceScale({ lows, highs, reach: layout.reach, below: layout.below });
        expect(cut.max + (cut.max - cut.min) * layout.above).toBeLessThan(11_000);
      }
    }
  });

  it("is the old scale while no price is far off", () => {
    for (const layout of LAYOUTS) {
      const { lows, highs } = steadyCandles(41, 5);
      const low = Math.min(...lows, 8_956);
      const high = Math.max(...highs, 9_056);
      const middle = (low + high) / 2;
      const span = Math.max(high - low, middle * 0.02, 4);
      const scale = priceScale({ lows, highs, lines: [8_956, 9_056], reach: layout.reach, below: layout.below });
      expect(scale.min).toBeCloseTo(middle - span * layout.reach, 9);
      expect(scale.max).toBeCloseTo(middle + span * layout.reach, 9);
    }
  });

  it("never shows a price below zero", () => {
    const next = random(21);
    for (const layout of LAYOUTS) {
      // A share at one cent: the old scale ran from about -1.3 cents.
      const penny = priceScale({ lows: [1], highs: [1], reach: layout.reach, below: layout.below });
      expect(penny.min - (penny.max - penny.min) * layout.below).toBeGreaterThanOrEqual(-1e-9);
      expect(penny.max).toBeGreaterThan(1);
      for (let run = 0; run < 2_000; run += 1) {
        const count = 1 + Math.floor(next() * 60);
        const lows: number[] = [];
        const highs: number[] = [];
        for (let index = 0; index < count; index += 1) {
          const low = 1 + Math.floor(next() ** 4 * 20_000);
          lows.push(low);
          highs.push(low + Math.floor(next() ** 3 * 30_000));
        }
        const lines = next() < 0.3 ? [Math.floor(next() * 400) - 200] : [];
        const scale = priceScale({ lows, highs, lines, reach: layout.reach, below: layout.below });
        const bottom = scale.min - (scale.max - scale.min) * layout.below;
        if (bottom < -1e-6) throw new Error(`${layout.name}: the plot's bottom edge is at ${bottom}`);
        expect(scale.max).toBeGreaterThan(scale.min);
      }
    }
  });

  it("takes in the book value line, unless it is below zero", () => {
    const { lows, highs } = steadyCandles(41, 9);
    const plain = priceScale({ lows, highs, reach: 0.58, below: 0.15 });
    const withBook = priceScale({ lows, highs, lines: [8_000], reach: 0.58, below: 0.15 });
    expect(withBook.min).toBeLessThan(8_000);
    expect(withBook.max).toBeGreaterThan(Math.max(...highs));
    expect(priceScale({ lows, highs, lines: [-120], reach: 0.58, below: 0.15 })).toEqual(plain);
  });

  it("has a scale to draw before the first candle", () => {
    expect(priceScale({ lows: [], highs: [], reach: 0.5 })).toEqual({ min: 95, max: 105 });
  });
});

describe("offScaleWords", () => {
  const none: OffScale = { below: null, above: null, last: null, book: null, average: null };

  it("says nothing when nothing is cut", () => {
    expect(offScaleWords(false, none)).toBe("");
  });

  it("names what runs off the chart, and how far", () => {
    expect(offScaleWords(false, { ...none, below: { count: 1, cents: 1 }, last: { side: "below", cents: 1 } })).toBe(
      "One candle runs off the bottom of the chart, down to $0.01. The last price, $0.01, is off the bottom too.",
    );
    expect(offScaleWords(false, { ...none, below: { count: 3, cents: 1 }, above: { count: 1, cents: 100_000_000 } })).toBe(
      "3 candles run off the bottom of the chart, the lowest down to $0.01. One candle runs off the top of the chart, up to $1,000,000.00.",
    );
    expect(offScaleWords(false, { ...none, above: { count: 2, cents: 20_000 } })).toBe(
      "2 candles run off the top of the chart, the highest up to $200.00.",
    );
    expect(offScaleWords(false, { ...none, last: { side: "above", cents: 9_200 } })).toBe("The last price, $92.00, is off the top of the chart.");
  });

  it("speaks of closing prices for a line", () => {
    expect(offScaleWords(true, { ...none, below: { count: 1, cents: 1 } })).toBe("One closing price is off the bottom of the chart, at $0.01.");
    expect(offScaleWords(true, { ...none, above: { count: 4, cents: 20_000 } })).toBe(
      "4 closing prices are off the top of the chart, the highest at $200.00.",
    );
  });

  it("names the lines drawn with the price", () => {
    expect(offScaleWords(false, { ...none, book: "below", average: "above" })).toBe(
      "The book value line runs off the bottom of the chart. The average line runs off the top of the chart.",
    );
  });
});

/** The practice market's book: bids from $90.50 down and asks from $91.00 up, a quarter apart. */
const BIDS = Array.from({ length: 14 }, (_, index) => 9_050 - 25 * index);
const ASKS = Array.from({ length: 15 }, (_, index) => 9_100 + 25 * index);

describe("depthWindow", () => {
  it("is the old scale for an ordinary book, with every price drawn", () => {
    const mid = 9_075;
    const half = Math.max(mid - 8_725, 9_450 - mid, mid * 0.02) * 1.08;
    expect(depthWindow(BIDS, ASKS)).toEqual({ mid, min: mid - half, max: mid + half, bids: 14, asks: 15 });
  });

  it("keeps one far-off order out, whatever its price", () => {
    const ordinary = depthWindow(BIDS, ASKS)!;
    for (const far of [20_000, 100_000_000]) {
      expect(depthWindow(BIDS, [...ASKS, far])).toEqual(ordinary);
    }
    expect(depthWindow([...BIDS, 4_500, 1], ASKS)).toEqual(ordinary);
  });

  it("reaches 15% of the mid price past each side's best price", () => {
    // 15% of $90.75 is $13.6125: an offer at $104.61 is inside, one at $104.62 is not.
    const inside = depthWindow(BIDS, [...ASKS, 10_461])!;
    expect(inside.asks).toBe(16);
    expect(inside.max).toBeCloseTo(9_075 + (10_461 - 9_075) * 1.08, 9);
    expect(depthWindow(BIDS, [...ASKS, 10_462])!.asks).toBe(15);
    // And a bid: $90.50 less $13.6125 is $76.8875.
    expect(depthWindow([...BIDS, 7_689], ASKS)!.bids).toBe(15);
    expect(depthWindow([...BIDS, 7_688], ASKS)!.bids).toBe(14);
  });

  it("keeps the practice market's own furthest order, a tenth above the last price, in view as the price moves", () => {
    // The stable's seeded offer at $99.75, with the book around a last price of $90.75 and then 4% lower.
    const frame = depthWindow(BIDS, [...ASKS, 9_975])!;
    expect(frame).toMatchObject({ bids: 14, asks: 16 });
    expect(frame.min).toBeCloseTo(9_075 - (9_975 - 9_075) * 1.08, 9);
    const lower = depthWindow(BIDS.map((price) => price - 350), [...ASKS.map((price) => price - 350), 9_975])!;
    expect(lower).toMatchObject({ bids: 14, asks: 16 });
  });

  it("draws every price inside the window and none outside it", () => {
    const next = random(5);
    for (let run = 0; run < 3_000; run += 1) {
      const bestBid = 2 + Math.floor(next() ** 2 * 20_000);
      const bestAsk = Math.max(bestBid + Math.floor((next() - 0.2) * 400), 1);
      const side = (best: number, way: 1 | -1) => {
        const prices = [best];
        const count = Math.floor(next() * 25);
        for (let index = 0; index < count; index += 1) {
          const step = next() < 0.85 ? 1 + Math.floor(next() * 60) : 1 + Math.floor(next() ** 2 * 5_000_000);
          const price = prices.at(-1)! + way * step;
          if (price < 1) break;
          prices.push(price);
        }
        return prices;
      };
      const bids = next() < 0.1 ? [] : side(bestBid, -1);
      const asks = next() < 0.1 ? [] : side(bestAsk, 1);
      const frame = depthWindow(bids, asks);
      if (bids.length === 0 && asks.length === 0) {
        expect(frame).toBeNull();
        continue;
      }
      if (!frame) throw new Error("no window for a book with orders");
      expect(frame.min).toBeGreaterThanOrEqual(0);
      expect(frame.max).toBeGreaterThan(frame.min);
      // Each side's best price is always drawn.
      if (bids.length > 0) expect(frame.bids).toBeGreaterThan(0);
      if (asks.length > 0) expect(frame.asks).toBeGreaterThan(0);
      expect(frame.bids).toBe(bids.filter((price) => price >= frame.min && price <= frame.max).length);
      expect(frame.asks).toBe(asks.filter((price) => price >= frame.min && price <= frame.max).length);
    }
  });

  it("stops at zero", () => {
    // The best bid far under the best ask: the same distance below the mid price would run under zero.
    expect(depthWindow([1], [199])).toMatchObject({ mid: 100, min: 0, bids: 1, asks: 1 });
  });

  it("shows a lone side around its best price", () => {
    // After the bids are gone and one offer waits at a cent, with the ordinary offers far above it.
    const frame = depthWindow([], [1, ...ASKS])!;
    expect(frame).toMatchObject({ mid: 1, min: 0, bids: 0, asks: 1 });
    expect(frame.max).toBeLessThan(5);
    expect(depthWindow([9_050], [])).toMatchObject({ mid: 9_050, bids: 1, asks: 0 });
    expect(depthWindow([], [])).toBeNull();
  });

  it("holds both best prices when a bid waits above the best ask", () => {
    for (const [bid, ask] of [
      [9_150, 9_100],
      [20_000, 10_000],
    ] as const) {
      const frame = depthWindow([bid, 9_000], [ask, 20_500])!;
      expect(frame.min).toBeLessThanOrEqual(ask);
      expect(frame.max).toBeGreaterThanOrEqual(bid);
    }
  });
});

describe("furtherOutWords", () => {
  it("says nothing when no order is beyond the window", () => {
    expect(furtherOutWords("sell", [])).toBe("");
  });

  it("counts the orders and says where they wait", () => {
    expect(furtherOutWords("sell", [{ priceCents: 20_000, orders: 1 }])).toBe("One more sell order waits further out, at $200.00.");
    expect(
      furtherOutWords("sell", [
        { priceCents: 20_000, orders: 1 },
        { priceCents: 100_000_000, orders: 1 },
      ]),
    ).toBe("2 more sell orders wait further out, from $200.00 to $1,000,000.00.");
    expect(
      furtherOutWords("buy", [
        { priceCents: 4_500, orders: 3 },
        { priceCents: 1, orders: 1_200 },
      ]),
    ).toBe("1,203 more buy orders wait further out, from $45.00 to $0.01.");
    expect(furtherOutWords("buy", [{ priceCents: 4_500, orders: 2 }])).toBe("2 more buy orders wait further out, at $45.00.");
  });
});
