/**
 * The arithmetic behind the charts' scales, kept apart from the drawing so it
 * can be tested without a browser: round steps for an axis, the figures on a
 * price axis, the candle chart's price scale, the depth chart's window around
 * the mid price, and the words for what a scale leaves out.
 *
 * Prices are whole cents and counts are whole shares. Nothing here adds up
 * money: it only finds where figures fall on a scale.
 */

import { plural, usd2 } from "./format.ts";

// --- round steps ------------------------------------------------------------------------------

/**
 * A round step that cuts `span` into about `parts` pieces: the first of 1, 2, 2.5 and 5 times a power of ten that
 * is at least a `parts`th of the span. Steps are whole, as cents and shares are, so the least is 1; and under ten,
 * where 2.5 is not whole, 2 stands in for it.
 */
export function niceStep(span: number, parts: number): number {
  const raw = span / parts;
  // Also when the span is nothing, or is not a number.
  if (!(raw > 1)) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const factor of [1, 2, 2.5, 5]) {
    const step = factor * power;
    if (step >= raw) return Math.floor(step);
  }
  return 10 * power;
}

/** The round figures from `min` to `max`, a niceStep apart. Zero is plain zero, never minus zero. */
export function ticks(min: number, max: number, parts: number): number[] {
  const step = niceStep(max - min, parts);
  const out: number[] = [];
  for (let value = Math.ceil(min / step) * step; value <= max; value += step) out.push(value === 0 ? 0 : value);
  return out;
}

/**
 * Prices for grid lines about `gap` pixels apart over `pixels`, on round figures: 1, 2, 2.5 or 5 times a power of
 * ten cents. A step is whole cents, so 2.5 is used from 25 cents up.
 */
export function priceTicks(low: number, high: number, pixels: number, gap: number): number[] {
  const perPixel = (high - low) / Math.max(pixels, 1);
  const power = 10 ** Math.floor(Math.log10(Math.max(perPixel * gap, 1)));
  let step = power * 10;
  let best = Infinity;
  for (const scale of [power / 10, power, power * 10]) {
    for (const factor of [1, 2, 2.5, 5]) {
      const candidate = factor * scale;
      if (!Number.isInteger(candidate)) continue;
      const spacing = candidate / perPixel;
      const miss = Math.abs(Math.log(spacing / gap));
      if (spacing >= 30 && miss < best) {
        best = miss;
        step = candidate;
      }
    }
  }
  const out: number[] = [];
  for (let value = Math.ceil(low / step) * step; value <= high; value += step) out.push(value === 0 ? 0 : value);
  return out;
}

// One formatter for every figure, as making one each time is slow.
const DOLLARS = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Cents as dollars without the dollar sign, for a chart's figures: "1,234.50". An amount that rounds to nothing is
 * "0.00", never "-0.00", and one below zero takes the minus sign the screen's other figures use.
 */
export function plainDollars(cents: number): string {
  const text = DOLLARS.format(cents / 100);
  if (!text.startsWith("-")) return text;
  return /[1-9]/.test(text) ? `−${text.slice(1)}` : text.slice(1);
}

// --- the candle chart's price scale -----------------------------------------------------------

/**
 * A high or low is far off only when it lies at least this share of the price beyond the rest, however flat the
 * rest is. A market order may move the price as far (MARKET_ORDER_BAND_BPS in shared/src/market.ts), so a move of
 * that size always stays on the scale.
 */
const FAR_SHARE = 0.05;
/** And at least this many cents beyond, for a share worth pennies. */
const FAR_CENTS = 4;
/**
 * The last price is fitted at once while it is within this many times the rest's prices: down to half the lowest
 * and up to twice the highest. A win or a bad injury can move a share by that much. A stray print at a cent, or at
 * a million dollars, is far outside it.
 */
const KEEP_TIMES = 2;

/**
 * How many candles are set aside at each end before the scale is fitted: none of one or two, then one in twenty,
 * at least one and at most three. More would keep a price that has truly moved off the scale for longer.
 */
function setAside(count: number): number {
  return count < 3 ? 0 : Math.min(Math.max(Math.floor(count / 20), 1), 3);
}

export interface PriceFit {
  /** The lowest and the highest price the scale is fitted to. */
  low: number;
  high: number;
}

/**
 * The prices the candle chart's scale is fitted to: the bulk of the candles in view, so that one far-off print
 * does not flatten the rest.
 *
 * `lows` and `highs` hold the low and the high of each candle in view (for a line, its close as both). With three
 * candles or more, the ones that reach lowest and the ones that reach highest are set aside: one in twenty at each
 * end, at least one and at most three. The fit starts from the rest and takes in every low and high within reach
 * of them, where the reach is the rest's own height, or 5% of the price if that is more. A low or high further off
 * is left out: it runs off the plot, where the chart cuts it and says so. From one or two candles nothing is set
 * aside.
 *
 * So the fit is the plain one while no price is far off; a far-off print takes no room from the other candles;
 * and a price that stays far off is fitted once more candles have traded there than are set aside, four at most.
 *
 * `keep` is the last price, when the newest candle is in view. It is the price a member would trade at now, so a
 * real move is fitted at once and not after those few candles: the last price counts with the rest wherever it is
 * between half the rest's lowest price and twice its highest. One further off than that (a share printed at a
 * cent, or at a million dollars) is treated like any other far-off price.
 */
export function fitPrices(lows: readonly number[], highs: readonly number[], keep: number | null = null): PriceFit | null {
  const count = Math.min(lows.length, highs.length);
  if (count === 0) return null;
  const aside = setAside(count);
  let restLow = lows.slice(0, count).sort((a, b) => a - b)[aside]!;
  let restHigh = highs.slice(0, count).sort((a, b) => b - a)[aside]!;
  if (keep !== null && keep >= restLow / KEEP_TIMES && keep <= restHigh * KEEP_TIMES) {
    restLow = Math.min(restLow, keep);
    restHigh = Math.max(restHigh, keep);
  }
  const reach = Math.max(restHigh - restLow, ((restLow + restHigh) / 2) * FAR_SHARE, FAR_CENTS);
  let low = restLow;
  let high = restHigh;
  for (const value of lows) if (value < low && value >= restLow - reach) low = value;
  for (const value of highs) if (value > high && value <= restHigh + reach) high = value;
  return { low, high };
}

export interface PriceScale {
  /** The prices at the bottom and at the top of the band the candles are drawn in. */
  min: number;
  max: number;
}

/**
 * The candle chart's price scale: fitPrices over the candles in view, with any line drawn with them (the book
 * value), then room either side.
 *
 * `reach` is how far the scale goes either side of the middle of what it fits, as a share of its span. `below` is
 * how far the plot runs on under the band the candles are drawn in, as a share of that band's height. No price is
 * below zero, so the scale never shows any: where its bottom edge would fall under zero the whole scale moves up,
 * and a line that is itself below zero is left off it.
 */
export function priceScale({
  lows,
  highs,
  lines = [],
  keep = null,
  reach,
  below = 0,
}: {
  lows: readonly number[];
  highs: readonly number[];
  lines?: readonly number[];
  /** The last price, when the newest candle is in view (see fitPrices). */
  keep?: number | null;
  reach: number;
  below?: number;
}): PriceScale {
  const fit = fitPrices(lows, highs, keep);
  let low = fit?.low ?? Infinity;
  let high = fit?.high ?? -Infinity;
  for (const value of lines) {
    if (value < 0) continue;
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  if (!Number.isFinite(low) || !Number.isFinite(high)) {
    low = 95;
    high = 105;
  }
  const middle = (low + high) / 2;
  const span = Math.max(high - low, middle * 0.02, 4);
  let min = middle - span * reach;
  let max = middle + span * reach;
  const edge = min - (max - min) * below;
  if (edge < 0) {
    min -= edge;
    max -= edge;
  }
  return { min, max };
}

export interface OffScale {
  /** How many candles (or closes, for a line) run off the bottom of the plot, and the lowest price among them. */
  below: { count: number; cents: number } | null;
  /** The same for the top, with the highest price. */
  above: { count: number; cents: number } | null;
  /** The last price, when it is off the plot. */
  last: { side: "below" | "above"; cents: number } | null;
  /** Where the book value line and the moving average run off the plot, if they do. */
  book: "below" | "above" | null;
  average: "below" | "above" | null;
}

const EDGE = { below: "bottom", above: "top" } as const;

/** What the candle chart says, under the plot, of the prices its scale cuts. Nothing when there are none. */
export function offScaleWords(line: boolean, off: OffScale): string {
  const out: string[] = [];
  for (const side of ["below", "above"] as const) {
    const cut = off[side];
    if (!cut) continue;
    const price = usd2(cut.cents);
    const most = side === "below" ? "lowest" : "highest";
    const way = side === "below" ? "down" : "up";
    if (line) {
      out.push(
        cut.count === 1
          ? `One closing price is off the ${EDGE[side]} of the chart, at ${price}.`
          : `${plural(cut.count, "closing price")} are off the ${EDGE[side]} of the chart, the ${most} at ${price}.`,
      );
    } else {
      out.push(
        cut.count === 1
          ? `One candle runs off the ${EDGE[side]} of the chart, ${way} to ${price}.`
          : `${plural(cut.count, "candle")} run off the ${EDGE[side]} of the chart, the ${most} ${way} to ${price}.`,
      );
    }
  }
  if (off.last) {
    const edge = EDGE[off.last.side];
    out.push(`The last price, ${usd2(off.last.cents)}, is off the ${edge}${off[off.last.side] ? " too" : " of the chart"}.`);
  }
  if (off.book) out.push(`The book value line runs off the ${EDGE[off.book]} of the chart.`);
  if (off.average) out.push(`The average line runs off the ${EDGE[off.average]} of the chart.`);
  return out.join(" ");
}

// --- the depth chart's window -----------------------------------------------------------------

/**
 * The depth chart reaches this share of the mid price past the best bid and the best ask. The practice market's
 * furthest order of its own, the stable's offer a tenth above the last price (openTheBook in
 * backend/src/seed/demoMarket.ts), is well inside it, so it does not drop in and out as the price moves.
 */
const DEPTH_NEAR_SHARE = 0.15;
/** Or this many cents, for a share worth pennies. */
const DEPTH_NEAR_CENTS = 2;

export interface DepthWindow {
  /** Halfway between the best bid and the best ask, or the best price of the only side with orders. */
  mid: number;
  /** The prices at the left and at the right edge of the plot. The left is never below zero. */
  min: number;
  max: number;
  /** How many of the bids and of the asks, best first, lie inside the window and are drawn. */
  bids: number;
  asks: number;
}

/**
 * The window of prices the depth chart draws, around the mid price. `bids` and `asks` are each side's prices, best
 * first. Null when neither side has an order.
 *
 * The window reaches the same distance either side of the mid price: as far as the furthest price that is within
 * 15% of the mid price of its side's best price, and a little more for a margin. Every price inside the window is
 * drawn. The ones beyond it are not, so that one far-off order cannot flatten the rest, and the chart says how many
 * orders wait there. The window stops at zero.
 */
export function depthWindow(bids: readonly number[], asks: readonly number[]): DepthWindow | null {
  const bestBid = bids[0] ?? null;
  const bestAsk = asks[0] ?? null;
  const mid = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : (bestBid ?? bestAsk);
  if (mid === null) return null;
  const near = Math.max(mid * DEPTH_NEAR_SHARE, DEPTH_NEAR_CENTS);
  let half = Math.max(mid * 0.02, DEPTH_NEAR_CENTS);
  for (const price of bids) {
    if (price < bestBid! - near) break;
    half = Math.max(half, Math.abs(mid - price));
  }
  for (const price of asks) {
    if (price > bestAsk! + near) break;
    half = Math.max(half, Math.abs(price - mid));
  }
  half *= 1.08;
  const min = Math.max(mid - half, 0);
  const max = mid + half;
  let shownBids = 0;
  while (shownBids < bids.length && bids[shownBids]! >= min) shownBids += 1;
  let shownAsks = 0;
  while (shownAsks < asks.length && asks[shownAsks]! <= max) shownAsks += 1;
  return { mid, min, max, bids: shownBids, asks: shownAsks };
}

/**
 * What the depth chart says of the levels beyond its window on one side, nearest first: "2 more sell orders wait
 * further out, from $200.00 to $1,000,000.00." Nothing when there are none.
 */
export function furtherOutWords(side: "buy" | "sell", levels: readonly { priceCents: number; orders: number }[]): string {
  const nearest = levels[0];
  const furthest = levels.at(-1);
  if (!nearest || !furthest) return "";
  let orders = 0;
  for (const level of levels) orders += Math.max(level.orders, 1);
  const where =
    nearest.priceCents === furthest.priceCents
      ? `at ${usd2(nearest.priceCents)}`
      : `from ${usd2(nearest.priceCents)} to ${usd2(furthest.priceCents)}`;
  return orders === 1
    ? `One more ${side} order waits further out, ${where}.`
    : `${orders.toLocaleString("en-US")} more ${side} orders wait further out, ${where}.`;
}
