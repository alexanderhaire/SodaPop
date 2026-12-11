/**
 * The price a paused market reopens at (docs/market-design.md, section 3),
 * measured on random books whose orders cross:
 *
 *   npx tsx docs/research/reopening-price.ts
 *
 * It sets the rule the practice market uses (auctionPrice in
 * shared/src/market.ts) beside the rule it replaced, which is kept below so
 * the comparison can be run again. Two questions are asked of each:
 *
 *   - can the last trade before the pause choose the price? One share traded
 *     at a chosen price is cheap, so whatever the last price decides, anyone
 *     can decide;
 *   - is anyone left out who named a better price than the one that traded?
 *
 * The same seed gives the same figures every time.
 */

import { auctionPrice, type AuctionOrder, type AuctionPrice } from "../../shared/src/market.ts";

/**
 * The rule before: the most shares, then the fewest unmatched, then nearest
 * the last price, then the lower, tried only at the orders' own prices and at
 * the last price.
 */
function ruleBefore(bids: readonly AuctionOrder[], asks: readonly AuctionOrder[], referenceCents: number | null): AuctionPrice | null {
  const candidates = new Set([...bids, ...asks].map((order) => order.limitPriceCents));
  if (referenceCents !== null && referenceCents > 0) candidates.add(referenceCents);
  let best: { price: number; volume: number; imbalance: number; distance: number } | null = null;
  for (const price of [...candidates].sort((a, b) => a - b)) {
    const demand = bids.reduce((sum, bid) => (bid.limitPriceCents >= price ? sum + bid.units : sum), 0);
    const supply = asks.reduce((sum, ask) => (ask.limitPriceCents <= price ? sum + ask.units : sum), 0);
    const volume = Math.min(demand, supply);
    if (volume === 0) continue;
    const imbalance = Math.abs(demand - supply);
    const distance = referenceCents === null ? 0 : Math.abs(price - referenceCents);
    if (
      !best ||
      volume > best.volume ||
      (volume === best.volume && imbalance < best.imbalance) ||
      (volume === best.volume && imbalance === best.imbalance && distance < best.distance)
    ) {
      best = { price, volume, imbalance, distance };
    }
  }
  return best ? { priceCents: best.price, units: best.volume } : null;
}

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const usd = (cents: number) => "$" + (cents / 100).toFixed(2);
const percent = (part: number, whole: number) => ((100 * part) / Math.max(whole, 1)).toFixed(1) + "%";
const books = (count: number, whole: number) => (count === 0 ? "no books" : count + " books (" + percent(count, whole) + ")");

/** Orders left with shares after the price's shares are filled best price first, among those the price lets trade. */
function leftOut(orders: readonly AuctionOrder[], side: "buy" | "sell", price: AuctionPrice): AuctionOrder[] {
  let toFill = price.units;
  return orders
    .filter((order) => (side === "buy" ? order.limitPriceCents >= price.priceCents : order.limitPriceCents <= price.priceCents))
    .sort((a, b) => (side === "buy" ? b.limitPriceCents - a.limitPriceCents : a.limitPriceCents - b.limitPriceCents))
    .filter((order) => {
      const filled = Math.min(toFill, order.units);
      toFill -= filled;
      return order.units > filled;
    });
}

// Assumed: one to six orders a side, each for 1 to 30 shares, priced on 25-cent steps from $90 to $100, about where
// Soda Pop's shares stand on the books. The last price before the pause is anywhere in that range.
const BOOKS = 60_000;
const random = seeded(20261211);
const rules = { "the rule before": ruleBefore, "the rule now": auctionPrice } as const;
const tally = Object.fromEntries(
  Object.keys(rules).map((name) => [name, { steered: 0, gapCents: 0, worstCents: 0, buyerLeftOut: 0, sellerLeftOut: 0, fromLastCents: 0 }]),
);
let crossing = 0;
for (let book = 0; book < BOOKS; book += 1) {
  const side = () =>
    Array.from({ length: 1 + Math.floor(random() * 6) }, () => ({
      limitPriceCents: 9_000 + Math.floor(random() * 41) * 25,
      units: 1 + Math.floor(random() * 30),
    }));
  const bids = side();
  const asks = side();
  const lastPrice = 9_000 + Math.floor(random() * 1_001);
  if (!auctionPrice(bids, asks, lastPrice)) continue;
  crossing += 1;
  for (const [name, rule] of Object.entries(rules)) {
    const counts = tally[name]!;
    // The lowest and the highest price the last trade could bring about: one share at a cent, or far above the book.
    const gap = rule(bids, asks, 20_000)!.priceCents - rule(bids, asks, 1)!.priceCents;
    if (gap !== 0) {
      counts.steered += 1;
      counts.gapCents += gap;
      counts.worstCents = Math.max(counts.worstCents, gap);
    }
    const price = rule(bids, asks, lastPrice)!;
    counts.fromLastCents += Math.abs(price.priceCents - lastPrice);
    if (leftOut(bids, "buy", price).some((bid) => bid.limitPriceCents > price.priceCents)) counts.buyerLeftOut += 1;
    if (leftOut(asks, "sell", price).some((ask) => ask.limitPriceCents < price.priceCents)) counts.sellerLeftOut += 1;
  }
}

console.log(crossing + " random books whose orders cross, of " + BOOKS + " drawn\n");
for (const [name, counts] of Object.entries(tally)) {
  console.log(name);
  console.log(
    "  the last trade can choose the price in " +
      percent(counts.steered, crossing) +
      " of books" +
      (counts.steered > 0 ? ", by " + usd(counts.gapCents / counts.steered) + " on average and " + usd(counts.worstCents) + " at most" : ""),
  );
  console.log("  a buyer who bid more than the price is left short in " + books(counts.buyerLeftOut, crossing));
  console.log("  a seller who asked less than the price is left with shares in " + books(counts.sellerLeftOut, crossing));
  console.log("  the price is " + usd(counts.fromLastCents / crossing) + " from the last trade on average\n");
}

// Speed: the rule before summed every order again for each price it tried.
const deep = (orders: number) =>
  Array.from({ length: orders }, () => ({ limitPriceCents: 1 + Math.floor(random() * 100_000), units: 1 + Math.floor(random() * 50) }));
console.log("time to price one book");
for (const orders of [200, 2_000, 20_000]) {
  const bids = deep(orders);
  const asks = deep(orders);
  const timed = (rule: typeof auctionPrice) => {
    const start = performance.now();
    rule(bids, asks, 50_000);
    return performance.now() - start;
  };
  console.log("  " + orders + " orders a side: " + timed(ruleBefore).toFixed(1) + " ms before, " + timed(auctionPrice).toFixed(1) + " ms now");
}
