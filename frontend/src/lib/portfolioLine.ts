/**
 * What a member's shares were worth over a range, as one line: at each moment,
 * the shares they hold now at the price each horse's shares had traded at by
 * then. It is drawn for the shares held today, so a sale or a purchase inside
 * the range moves the whole line rather than a step in it. A horse that began
 * trading inside the range counts at its first price before then; one that has
 * never traded counts at the value given for it throughout, or at nothing.
 */

import type { PriceLine } from "./priceLine.ts";

export interface HeldLine {
  units: number;
  /** The horse's price over the range, or null for one that has never traded. */
  line: PriceLine | null;
  /** What a share counts for without a line, such as its value on the books. */
  fallbackCents: number | null;
}

/** The price on a line at a moment: the last one at or before it, or the first one before the line starts. */
function priceAt(line: PriceLine, at: number): number {
  let low = 0;
  let high = line.times.length - 1;
  if (at < line.times[0]!) return line.cents[0]!;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (line.times[middle]! <= at) low = middle;
    else high = middle - 1;
  }
  return line.cents[low]!;
}

/** The value of the shares over the range, or null when no horse among them has a line. */
export function portfolioLine(holdings: readonly HeldLine[]): PriceLine | null {
  const drawn = holdings.filter((holding): holding is HeldLine & { line: PriceLine } => holding.line !== null && holding.line.times.length > 0);
  if (drawn.length === 0) return null;
  const steady = holdings.reduce((sum, holding) => (holding.line ? sum : sum + holding.units * (holding.fallbackCents ?? 0)), 0);
  const times = [...new Set(drawn.flatMap((holding) => holding.line.times))].sort((a, b) => a - b);
  const cents = times.map((at) => drawn.reduce((sum, holding) => sum + holding.units * priceAt(holding.line, at), steady));
  return { times, cents };
}
