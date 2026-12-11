/**
 * A standing pool: an account that always shows a price it will buy a horse's
 * shares at and a price it will sell them at, so a member has something to
 * trade against when no other member is on the other side.
 *
 * Its prices come from what it holds, by the constant-product rule: shares
 * times money stays the same as it trades. Each share it sells makes its next
 * one dearer, and each one it buys makes the next one cheaper, so it cannot be
 * emptied at one price and it never needs anyone to set its prices by hand.
 *
 * The pool is not a second market. It rests a ladder of ordinary limit orders
 * in the book and the book's own rules do the rest: price then time, the 5%
 * band on market orders, the pauses, and the single price a paused market
 * reopens at. Each rung carries the shares the rule releases between the rung
 * before it and itself, all at the rung's own price, so every rounding goes
 * the pool's way and buying from it and selling straight back always costs
 * the member something (poolSells and poolBuys refuse a trade that would not).
 *
 * `reach` is how many times deeper it quotes than its own holdings, near its
 * price: a pool with a reach of 5 moves its price as slowly as one five times
 * its size, and in return has no shares left to offer after a rise of about a
 * half, and no money left to bid with after a fall of about a third. A reach
 * of 1 never runs out. See docs/market-design.md for the sums, what the pool
 * costs whoever funds it, and how it can be gamed.
 *
 * Two things keep it whole that are easy to get wrong when it is wired in.
 * Its price follows nothing but its own trades and the steps movePool takes:
 * never the last trade, which one share between two accounts can set. And a
 * change that comes a little every day is taken in steps no larger than
 * largestStepCents allows, or a member can trade around each step.
 *
 * Nothing in the practice market uses this yet.
 */

import type { AuctionOrder } from "./market.ts";
import { MAX_CENTS, type Bps, type Cents } from "./money.ts";

export interface Pool {
  /** Shares the pool holds. */
  units: number;
  /** Money the pool holds. */
  cashCents: Cents;
  /** Where it stands on its curve, in shares: it moves one for one with every share the pool trades. */
  curveUnits: number;
  /** A point its curve passes through: its price when it stands at anchorUnits. Its price where it stands now follows from the two. */
  anchorUnits: number;
  anchorCents: Cents;
}

export const POOL_LIMITS = { maxReach: 50, maxRungs: 100, maxUnits: 100_000 } as const;

/** The shape of the ladder a pool rests in the book. */
export interface PoolLadderShape {
  /** How far the nearest rung on each side stands from the pool's price. */
  halfSpreadBps: Bps;
  /** How far each further rung stands from the one before it. */
  stepBps: Bps;
  /** Rungs on each side. */
  rungs: number;
  /** Prices are whole multiples of this. */
  tickCents: Cents;
  /** The most shares to offer and to bid for: what the pool is still prepared to trade each way before the next auction. */
  mostToSell?: number;
  mostToBuy?: number;
}

export interface PoolLadder {
  bids: AuctionOrder[];
  asks: AuctionOrder[];
}

function isqrt(value: bigint): bigint {
  if (value < 2n) return value;
  let low = 1n << BigInt(Math.floor((value.toString(2).length - 1) / 2));
  let high = low << 1n;
  while (low < high) {
    const mid = (low + high + 1n) >> 1n;
    if (mid * mid <= value) low = mid;
    else high = mid - 1n;
  }
  return low;
}

const ceilDivBig = (numerator: bigint, denominator: bigint): bigint => (numerator + denominator - 1n) / denominator;

/** The curve's constant: where it stands, squared, times its price there. */
function product(pool: Pool): bigint {
  return BigInt(pool.anchorUnits) * BigInt(pool.anchorUnits) * BigInt(pool.anchorCents);
}

function assertPool(pool: Pool): void {
  const whole = (value: number, least: number) => Number.isSafeInteger(value) && value >= least;
  if (!whole(pool.units, 0) || pool.units > POOL_LIMITS.maxUnits) throw new RangeError("a pool holds a whole number of shares");
  if (!whole(pool.cashCents, 0) || pool.cashCents > MAX_CENTS) throw new RangeError("a pool holds a whole number of cents");
  if (!whole(pool.curveUnits, 1) || !whole(pool.anchorUnits, 1) || !whole(pool.anchorCents, 1) || pool.anchorCents > MAX_CENTS) {
    throw new RangeError("a pool's curve needs whole shares and a price of a cent or more");
  }
}

/**
 * Centre a pool on a price: its curve starts there, `reach` times as deep as
 * what it holds would make it. Done when the pool is opened, and again when
 * shares or money are added to it or taken out.
 */
export function centrePool(holdings: { units: number; cashCents: Cents }, priceCents: Cents, reach = 1): Pool {
  if (!Number.isInteger(reach) || reach < 1 || reach > POOL_LIMITS.maxReach) {
    throw new RangeError(`reach must be a whole number from 1 to ${POOL_LIMITS.maxReach}`);
  }
  if (!Number.isSafeInteger(priceCents) || priceCents < 1 || priceCents > MAX_CENTS) throw new RangeError("the price must be a cent or more");
  const start: Pool = { units: holdings.units, cashCents: holdings.cashCents, curveUnits: 1, anchorUnits: 1, anchorCents: priceCents };
  assertPool(start);
  if (holdings.units === 0 && holdings.cashCents === 0) throw new RangeError("a pool needs shares or money to start with");
  // Half of what it holds, counted in shares at this price, times its reach: rounded to the nearest share.
  const value = BigInt(holdings.units) * BigInt(priceCents) + BigInt(holdings.cashCents);
  const twice = 2n * BigInt(priceCents);
  const stands = Number((BigInt(reach) * value + BigInt(priceCents)) / twice);
  const curveUnits = Math.max(stands, 1);
  return { ...start, curveUnits, anchorUnits: curveUnits };
}

function assertSpacing(halfSpreadBps: Bps, stepBps: Bps): void {
  if (!Number.isInteger(halfSpreadBps) || halfSpreadBps < 0 || halfSpreadBps >= 10_000) throw new RangeError("the half spread must be under 100%");
  if (!Number.isInteger(stepBps) || stepBps < 1 || stepBps > 10_000) throw new RangeError("the step must be between 0.01% and 100%");
}

/** The pool's own price: between its best bid and its best offer. A fraction of a cent is kept, for charts. */
export function poolPriceCents(pool: Pool): number {
  assertPool(pool);
  const scaled = (product(pool) * 10_000n) / (BigInt(pool.curveUnits) * BigInt(pool.curveUnits));
  return Number(scaled) / 10_000;
}

/**
 * The same pool with its price moved to `priceCents`, holding what it holds
 * and standing where it stands. For a change in what a share is worth that
 * everyone can see coming and nobody needs to trade on: a horse sold with its
 * running costs paid up front loses its budgeted bills a share each day.
 * Without this the pool would buy all the way down.
 *
 * Its ladder is taken out of the book before the move and laid again after
 * it: a rung laid for the old price is not safe at the new one. A change that
 * comes a little every day goes in steps no larger than largestStepCents. A
 * payout or a call for more money is one step of any size, taken on the day
 * it is declared, when the market cancels the orders it leaves out of date.
 */
export function movePool(pool: Pool, priceCents: Cents): Pool {
  assertPool(pool);
  if (!Number.isSafeInteger(priceCents) || priceCents < 1 || priceCents > MAX_CENTS) throw new RangeError("the price must be a cent or more");
  return { ...pool, anchorUnits: pool.curveUnits, anchorCents: priceCents };
}

/**
 * The largest step, in whole cents, that a change coming a little every day
 * may take at once where the pool stands, up or down.
 *
 * A step moves every price the pool quotes at the same moment, so a member
 * can sell to it just before a step down and buy back just after. Whatever is
 * bought from a ladder costs more than the curve's own price for it, and
 * whatever is sold to one fetches less, each by at least the square root of
 * one plus the ladder's closest spacing: the smaller of its half spread and
 * the gap between its rungs. So the trip pays nothing while the step, as a
 * part of the pool's price, is no more than that spacing over one plus it.
 * Half a cent is kept back, because a step is taken from the price rounded to
 * the cent. A change larger than this goes in several steps through the day.
 */
export function largestStepCents(pool: Pool, shape: Pick<PoolLadderShape, "halfSpreadBps" | "stepBps">): Cents {
  assertPool(pool);
  assertSpacing(shape.halfSpreadBps, shape.stepBps);
  const spacing = BigInt(Math.min(shape.halfSpreadBps, shape.stepBps));
  const square = BigInt(pool.curveUnits) * BigInt(pool.curveUnits);
  const over = 10_000n + spacing;
  // price × spacing ÷ (1 + spacing) − ½, rounded down, in whole numbers.
  const twice = 2n * product(pool) * spacing - square * over;
  if (twice <= 0n) return 0;
  const step = twice / (2n * square * over);
  return step > BigInt(MAX_CENTS) ? MAX_CENTS : Number(step);
}

/** The orders a pool rests in the book as it stands: bids from the highest down, offers from the lowest up. */
export function poolLadder(pool: Pool, shape: PoolLadderShape): PoolLadder {
  assertPool(pool);
  const { halfSpreadBps, stepBps, rungs, tickCents } = shape;
  assertSpacing(halfSpreadBps, stepBps);
  if (!Number.isInteger(rungs) || rungs < 1 || rungs > POOL_LIMITS.maxRungs) throw new RangeError(`a ladder has 1 to ${POOL_LIMITS.maxRungs} rungs a side`);
  if (!Number.isSafeInteger(tickCents) || tickCents < 1) throw new RangeError("the tick must be a cent or more");
  const most = (value: number | undefined): bigint | null => {
    if (value === undefined) return null;
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("the most shares to trade must be a whole number");
    return BigInt(value);
  };
  const mostToSell = most(shape.mostToSell);
  const mostToBuy = most(shape.mostToBuy);

  const k = product(pool);
  const stands = BigInt(pool.curveUnits);
  const square = stands * stands;
  const tick = BigInt(tickCents);
  const base = 10_000n;
  const dearest = BigInt(MAX_CENTS);

  const asks: AuctionOrder[] = [];
  // The lowest offer: the pool's price plus the half spread, up to the next tick.
  let ask = ceilDivBig(ceilDivBig(k * (base + BigInt(halfSpreadBps)), square * base), tick) * tick;
  let offered = 0n;
  let takings = 0n;
  for (let rung = 0; rung < rungs && ask <= dearest; rung++) {
    // Where the curve stands once its price has risen to this rung: never past it, so rounded up.
    const standsAt = ((): bigint => {
      const least = ceilDivBig(k, ask);
      const root = isqrt(least);
      return root * root === least ? root : root + 1n;
    })();
    let size = stands - standsAt - offered;
    const left = BigInt(pool.units) - offered;
    if (size > left) size = left;
    if (mostToSell !== null && size > mostToSell - offered) size = mostToSell - offered;
    // Never more money than the books accept, so poolSells takes every rung it is shown.
    const roomForMoney = (dearest - BigInt(pool.cashCents) - takings) / ask;
    if (size > roomForMoney) size = roomForMoney;
    if (size > 0n) {
      asks.push({ limitPriceCents: Number(ask), units: Number(size) });
      offered += size;
      takings += size * ask;
    }
    const next = ceilDivBig(ceilDivBig(ask * (base + BigInt(stepBps)), base), tick) * tick;
    ask = next > ask ? next : ask + tick;
  }

  const bids: AuctionOrder[] = [];
  let bid = ((k * (base - BigInt(halfSpreadBps))) / (square * base) / tick) * tick;
  let wanted = 0n;
  let committed = 0n;
  for (let rung = 0; rung < rungs && bid >= tick; rung++) {
    // Where the curve stands once its price has fallen to this rung: never past it, so rounded down.
    const standsAt = bid > dearest ? stands : isqrt(k / bid);
    let size = standsAt - stands - wanted;
    const affordable = (BigInt(pool.cashCents) - committed) / bid;
    if (size > affordable) size = affordable;
    if (mostToBuy !== null && size > mostToBuy - wanted) size = mostToBuy - wanted;
    // Never more shares than a pool may hold, so poolBuys takes every rung it is shown.
    const roomForShares = BigInt(POOL_LIMITS.maxUnits) - BigInt(pool.units) - wanted;
    if (size > roomForShares) size = roomForShares;
    if (size > 0n && bid <= dearest) {
      bids.push({ limitPriceCents: Number(bid), units: Number(size) });
      wanted += size;
      committed += size * bid;
    }
    const next = ((bid * base) / (base + BigInt(stepBps)) / tick) * tick;
    bid = next < bid ? next : bid - tick;
  }
  return { bids, asks };
}

function assertTrade(units: number, priceCents: Cents): void {
  if (!Number.isSafeInteger(units) || units < 1) throw new RangeError("a trade is for one share or more");
  if (!Number.isSafeInteger(priceCents) || priceCents < 1 || priceCents > MAX_CENTS) throw new RangeError("the price must be a cent or more");
}

/**
 * The pool after selling `units` at `priceCents` each. Refused when it does
 * not hold them, or when the price is under what its curve asks for them: a
 * fill from its own ladder never is.
 */
export function poolSells(pool: Pool, units: number, priceCents: Cents): Pool {
  assertPool(pool);
  assertTrade(units, priceCents);
  if (units > pool.units) throw new RangeError("the pool does not hold that many shares");
  if (units >= pool.curveUnits) throw new RangeError("the pool's curve does not reach that far");
  const stands = BigInt(pool.curveUnits);
  if (BigInt(priceCents) * stands * (stands - BigInt(units)) < product(pool)) {
    throw new RangeError("the pool's curve asks more than that for those shares");
  }
  const cashCents = pool.cashCents + units * priceCents;
  if (!Number.isSafeInteger(cashCents) || cashCents > MAX_CENTS) throw new RangeError("the pool cannot hold that much money");
  return { ...pool, units: pool.units - units, cashCents, curveUnits: pool.curveUnits - units };
}

/** The pool after buying `units` at `priceCents` each. Refused when it cannot pay, or when the price is over what its curve offers. */
export function poolBuys(pool: Pool, units: number, priceCents: Cents): Pool {
  assertPool(pool);
  assertTrade(units, priceCents);
  const cost = units * priceCents;
  if (!Number.isSafeInteger(cost) || cost > pool.cashCents) throw new RangeError("the pool does not hold that much money");
  if (pool.units + units > POOL_LIMITS.maxUnits) throw new RangeError("the pool cannot hold that many shares");
  const stands = BigInt(pool.curveUnits);
  if (BigInt(priceCents) * stands * (stands + BigInt(units)) > product(pool)) {
    throw new RangeError("the pool's curve offers less than that for those shares");
  }
  return { ...pool, units: pool.units + units, cashCents: pool.cashCents - cost, curveUnits: pool.curveUnits + units };
}
