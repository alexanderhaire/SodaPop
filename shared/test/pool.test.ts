import { describe, expect, it } from "vitest";
import { auctionPrice, marketOrderLimit, sweepBook } from "../src/market.ts";
import { MAX_CENTS } from "../src/money.ts";
import {
  centrePool,
  largestStepCents,
  movePool,
  poolBuys,
  poolLadder,
  poolPriceCents,
  poolSells,
  type Pool,
  type PoolLadderShape,
} from "../src/pool.ts";

const SHAPE: PoolLadderShape = { halfSpreadBps: 50, stepBps: 100, rungs: 12, tickCents: 25 };
/** A tenth of Soda Pop's 1,000 shares and the same again in money, at $90.50 a share. */
const SODA_POP = { units: 100, cashCents: 905_000 };

/** A repeatable stream of numbers from 0 up to 1. */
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

describe("a pool's ladder", () => {
  it("quotes both sides around its price, deeper the further it reaches", () => {
    const pool = centrePool(SODA_POP, 9_050, 5);
    expect(pool).toEqual({ units: 100, cashCents: 905_000, curveUnits: 500, anchorUnits: 500, anchorCents: 9_050 });
    expect(poolPriceCents(pool)).toBe(9_050);
    const ladder = poolLadder(pool, SHAPE);
    expect(ladder.asks.slice(0, 4)).toEqual([
      { limitPriceCents: 9_100, units: 1 },
      { limitPriceCents: 9_200, units: 3 },
      { limitPriceCents: 9_300, units: 2 },
      { limitPriceCents: 9_400, units: 3 },
    ]);
    expect(ladder.bids.slice(0, 4)).toEqual([
      { limitPriceCents: 9_000, units: 1 },
      { limitPriceCents: 8_900, units: 3 },
      { limitPriceCents: 8_800, units: 3 },
      { limitPriceCents: 8_700, units: 2 },
    ]);
    // The same holdings without the reach show a fifth of that.
    const plain = poolLadder(centrePool(SODA_POP, 9_050), SHAPE);
    expect(plain.asks.reduce((sum, rung) => sum + rung.units, 0)).toBeLessThan(ladder.asks.reduce((sum, rung) => sum + rung.units, 0) / 4);
  });

  it("gives a market order the prices the design note quotes", () => {
    const ladder = poolLadder(centrePool(SODA_POP, 9_050, 5), SHAPE);
    const levels = (orders: typeof ladder.asks) => orders.map((order) => ({ priceCents: order.limitPriceCents, units: order.units }));
    const buy = (units: number) => sweepBook("buy", levels(ladder.asks), units, marketOrderLimit("buy", ladder.asks[0]!.limitPriceCents));
    const sell = (units: number) => sweepBook("sell", levels(ladder.bids), units, marketOrderLimit("sell", ladder.bids[0]!.limitPriceCents));
    expect(buy(1)).toMatchObject({ units: 1, valueCents: 9_100 });
    expect(buy(5)).toMatchObject({ units: 5, valueCents: 46_000 });
    expect(buy(10)).toMatchObject({ units: 10, valueCents: 93_000 });
    expect(sell(10)).toMatchObject({ units: 10, valueCents: 88_100 });
    // The 5% band stops a market order at $95.55 and $85.50, however much it asks for.
    expect(buy(25)).toMatchObject({ units: 11, worstPriceCents: 9_500 });
    expect(sell(25)).toMatchObject({ units: 12, worstPriceCents: 8_600 });
  });

  it("never offers its last share when it reaches no further than it holds", () => {
    const pool = centrePool({ units: 3, cashCents: 30_000 }, 10_000);
    const ladder = poolLadder(pool, { halfSpreadBps: 0, stepBps: 10_000, rungs: 100, tickCents: 1 });
    expect(ladder.asks.reduce((sum, rung) => sum + rung.units, 0)).toBe(2);
    expect(ladder.asks.at(-1)!.limitPriceCents).toBeGreaterThanOrEqual(90_000);
  });

  it("stops at what it holds, and at the most it is prepared to trade", () => {
    const short = poolLadder(centrePool({ units: 4, cashCents: 20_000 }, 9_050, 20), { ...SHAPE, rungs: 40 });
    expect(short.asks.reduce((sum, rung) => sum + rung.units, 0)).toBe(4);
    expect(short.bids.reduce((sum, rung) => sum + rung.units * rung.limitPriceCents, 0)).toBeLessThanOrEqual(20_000);
    const capped = poolLadder(centrePool(SODA_POP, 9_050, 5), { ...SHAPE, mostToSell: 5, mostToBuy: 0 });
    expect(capped.asks).toEqual([
      { limitPriceCents: 9_100, units: 1 },
      { limitPriceCents: 9_200, units: 3 },
      { limitPriceCents: 9_300, units: 1 },
    ]);
    expect(capped.bids).toEqual([]);
  });

  it("quotes with one side empty", () => {
    const cash = poolLadder(centrePool({ units: 0, cashCents: 905_000 }, 9_050, 5), SHAPE);
    expect(cash.asks).toEqual([]);
    expect(cash.bids.length).toBeGreaterThan(0);
    const shares = poolLadder(centrePool({ units: 100, cashCents: 0 }, 9_050, 5), SHAPE);
    expect(shares.bids).toEqual([]);
    expect(shares.asks.length).toBeGreaterThan(0);
  });

  it("never shows a rung it would refuse to fill", () => {
    const shape: PoolLadderShape = { ...SHAPE, rungs: 40 };
    // Ten shares short of the most a pool may hold, with money for millions more: its bids stop at the ten.
    const full = centrePool({ units: 99_990, cashCents: 2_000_000_000_000 }, 9_050);
    const bids = poolLadder(full, shape).bids;
    expect(bids).toEqual([{ limitPriceCents: 9_000, units: 10 }]);
    expect(bids.reduce((after, rung) => poolBuys(after, rung.units, rung.limitPriceCents), full).units).toBe(100_000);
    // $10,000 short of the most money the books accept, with 50,000 shares to sell: its offers stop at that money.
    const rich = centrePool({ units: 50_000, cashCents: MAX_CENTS - 1_000_000 }, 20_000);
    const asks = poolLadder(rich, shape).asks;
    expect(asks).toEqual([{ limitPriceCents: 20_100, units: 49 }]);
    expect(asks.reduce((after, rung) => poolSells(after, rung.units, rung.limitPriceCents), rich).cashCents).toBe(MAX_CENTS - 15_100);
  });

  it("moves its price without trading when the change is one everyone can see coming", () => {
    const pool = poolSells(centrePool(SODA_POP, 9_050, 5), 4, 9_200);
    expect(poolPriceCents(pool)).toBe(9_196.5563);
    const moved = movePool(pool, 9_097);
    expect(moved).toMatchObject({ units: pool.units, cashCents: pool.cashCents, curveUnits: pool.curveUnits });
    expect(poolPriceCents(moved)).toBe(9_097);
    expect(poolLadder(pool, SHAPE).asks[0]!.limitPriceCents).toBe(9_250);
    expect(poolLadder(moved, SHAPE).asks[0]!.limitPriceCents).toBe(9_150);
    expect(poolLadder(moved, SHAPE).bids[0]!.limitPriceCents).toBe(9_050);
  });

  it("fits the auction: a rise fills its offers at the one price, with nothing given away", () => {
    const pool = centrePool(SODA_POP, 9_050, 5);
    const ladder = poolLadder(pool, { ...SHAPE, rungs: 30 });
    // After a win the buyers will pay $108.
    const found = auctionPrice([{ limitPriceCents: 10_800, units: 500 }], ladder.asks, 9_050)!;
    expect(found.priceCents).toBeGreaterThan(10_000);
    let after = pool;
    for (const rung of ladder.asks) if (rung.limitPriceCents <= found.priceCents) after = poolSells(after, rung.units, found.priceCents);
    // Counted at the auction's price it is worth exactly what it would have been had it not traded.
    expect(after.units * found.priceCents + after.cashCents).toBe(pool.units * found.priceCents + pool.cashCents);
    expect(after.units).toBe(pool.units - found.units);
  });
});

describe("a pool's trades", () => {
  it("refuses a price its curve does not allow", () => {
    const pool = centrePool(SODA_POP, 9_050, 5);
    // One share from where it stands is worth $90.50 times 500/499 to it, or $90.69, and $90.50 times 500/501 when it buys.
    expect(() => poolSells(pool, 1, 9_050)).toThrow(/asks more/);
    expect(() => poolSells(pool, 1, 9_068)).toThrow(/asks more/);
    expect(poolSells(pool, 1, 9_069)).toMatchObject({ units: 99, cashCents: 914_069, curveUnits: 499 });
    expect(() => poolBuys(pool, 1, 9_050)).toThrow(/offers less/);
    expect(() => poolBuys(pool, 1, 9_032)).toThrow(/offers less/);
    expect(poolBuys(pool, 1, 9_031)).toMatchObject({ units: 101, cashCents: 895_969, curveUnits: 501 });
    expect(() => poolSells(pool, 101, 20_000)).toThrow(/does not hold that many shares/);
    expect(() => poolBuys(pool, 100, 9_051)).toThrow(/does not hold that much money/);
  });

  it("keeps every share and every cent, and never pays out on a round trip", () => {
    const random = seeded(20261211);
    let trades = 0;
    for (let trial = 0; trial < 300; trial++) {
      const units = Math.floor(random() * 500);
      const priceCents = 1 + Math.floor(random() ** 3 * 40_000);
      const cashCents = Math.floor(units * priceCents * random() * 2) + (units === 0 ? 1 + Math.floor(random() * 1_000_000) : 0);
      const shape: PoolLadderShape = {
        halfSpreadBps: [0, 5, 50, 150][Math.floor(random() * 4)]!,
        stepBps: [10, 100, 400][Math.floor(random() * 3)]!,
        rungs: 1 + Math.floor(random() * 20),
        tickCents: [1, 5, 25, 100][Math.floor(random() * 4)]!,
      };
      const start = centrePool({ units, cashCents }, priceCents, 1 + Math.floor(random() * 12));
      let pool: Pool = start;
      let memberCash = 0;
      let memberUnits = 0;
      for (let step = 0; step < 20; step++) {
        const ladder = poolLadder(pool, shape);
        const price = poolPriceCents(pool);
        expect(ladder.asks.reduce((sum, rung) => sum + rung.units, 0)).toBeLessThanOrEqual(pool.units);
        expect(ladder.bids.reduce((sum, rung) => sum + rung.units * rung.limitPriceCents, 0)).toBeLessThanOrEqual(pool.cashCents);
        if (ladder.asks[0]) expect(ladder.asks[0].limitPriceCents).toBeGreaterThanOrEqual(price);
        if (ladder.bids[0]) expect(ladder.bids[0].limitPriceCents).toBeLessThanOrEqual(price);
        for (let index = 1; index < ladder.asks.length; index++) expect(ladder.asks[index]!.limitPriceCents).toBeGreaterThan(ladder.asks[index - 1]!.limitPriceCents);
        for (let index = 1; index < ladder.bids.length; index++) expect(ladder.bids[index]!.limitPriceCents).toBeLessThan(ladder.bids[index - 1]!.limitPriceCents);
        // A member takes some rungs from one side, best first, perhaps only part of the last.
        const buying = random() < 0.5;
        const rungs = buying ? ladder.asks : ladder.bids;
        const reach = Math.floor(random() * (rungs.length + 1));
        for (let index = 0; index < reach; index++) {
          const rung = rungs[index]!;
          const take = index === reach - 1 && random() < 0.5 ? 1 + Math.floor(random() * rung.units) : rung.units;
          pool = buying ? poolSells(pool, take, rung.limitPriceCents) : poolBuys(pool, take, rung.limitPriceCents);
          memberCash += (buying ? -1 : 1) * take * rung.limitPriceCents;
          memberUnits += buying ? take : -take;
          trades++;
          if (take < rung.units) break;
        }
      }
      expect(pool.units + memberUnits).toBe(start.units);
      expect(pool.cashCents + memberCash).toBe(start.cashCents);
      // Whoever ends with the shares they started with has not been paid for the trip.
      if (memberUnits === 0) expect(memberCash).toBeLessThanOrEqual(0);
    }
    expect(trades).toBeGreaterThan(5_000);
  });

  it("stays exact with the largest figures it accepts", () => {
    const pool = centrePool({ units: 50_000, cashCents: 2_500_000_000_000 }, 50_000_000, 50);
    expect(pool.curveUnits).toBe(2_500_000);
    const shape: PoolLadderShape = { halfSpreadBps: 10, stepBps: 25, rungs: 100, tickCents: 100 };
    const ladder = poolLadder(pool, shape);
    // Fifty times its own depth, so its shares and its money are spoken for within a few rungs. All 50,000 shares
    // at these prices would bring in more money than the books accept, so it offers the 48,959 it can be paid for.
    expect(ladder.asks.reduce((sum, rung) => sum + rung.units, 0)).toBe(48_959);
    const soldOut = ladder.asks.reduce((sold, rung) => poolSells(sold, rung.units, rung.limitPriceCents), pool);
    expect(soldOut.cashCents).toBeLessThanOrEqual(MAX_CENTS);
    expect(MAX_CENTS - soldOut.cashCents).toBeLessThan(ladder.asks.at(-1)!.limitPriceCents);
    expect(ladder.bids.reduce((sum, rung) => sum + rung.units * rung.limitPriceCents, 0)).toBeLessThanOrEqual(2_500_000_000_000);
    let after = pool;
    for (const rung of ladder.asks.slice(0, 5)) after = poolSells(after, rung.units, rung.limitPriceCents);
    for (const rung of poolLadder(after, shape).bids.slice(0, 5)) after = poolBuys(after, rung.units, rung.limitPriceCents);
    expect(after.units + (pool.curveUnits - after.curveUnits)).toBe(pool.units);
    expect(Number.isSafeInteger(after.cashCents)).toBe(true);
    // It holds no more shares than a horse can have, and no more money than the books accept.
    const full = centrePool({ units: 100_000, cashCents: 5_000_000_000_000 }, 50_000_000, 50);
    expect(() => poolBuys(full, 1, 1)).toThrow(/cannot hold that many shares/);
    expect(() => poolSells(full, 1, 60_000_000)).toThrow(/cannot hold that much money/);
    // A cent a share and a single share are as exact.
    const small = centrePool({ units: 1, cashCents: 1 }, 1);
    expect(poolLadder(small, { halfSpreadBps: 0, stepBps: 1, rungs: 5, tickCents: 1 })).toEqual({ bids: [], asks: [] });
  });

  it("refuses figures that are not whole or not in range", () => {
    expect(() => centrePool({ units: 0, cashCents: 0 }, 9_050)).toThrow(/shares or money/);
    expect(() => centrePool({ units: 1.5, cashCents: 0 }, 9_050)).toThrow(/whole number of shares/);
    expect(() => centrePool({ units: 1, cashCents: -1 }, 9_050)).toThrow(/whole number of cents/);
    expect(() => centrePool(SODA_POP, 0)).toThrow(/a cent or more/);
    expect(() => centrePool(SODA_POP, 9_050, 0)).toThrow(/reach/);
    expect(() => centrePool(SODA_POP, 9_050, 2.5)).toThrow(/reach/);
    const pool = centrePool(SODA_POP, 9_050, 5);
    expect(() => poolLadder(pool, { ...SHAPE, rungs: 0 })).toThrow(/rungs/);
    expect(() => poolLadder(pool, { ...SHAPE, tickCents: 0 })).toThrow(/tick/);
    expect(() => poolLadder(pool, { ...SHAPE, stepBps: 0 })).toThrow(/step/);
    expect(() => poolLadder(pool, { ...SHAPE, mostToSell: -1 })).toThrow(/most shares/);
    expect(() => poolSells(pool, 0, 9_100)).toThrow(/one share or more/);
    expect(() => movePool(pool, 0)).toThrow(/a cent or more/);
  });
});

describe("a step in a pool's price", () => {
  /** One order against the ladder as it stands, best rung first: the shares it got and what the member paid or was paid. */
  function sweep(pool: Pool, shape: PoolLadderShape, memberBuys: boolean, units: number): { pool: Pool; done: number; memberCash: number } {
    const ladder = poolLadder(pool, shape);
    let done = 0;
    let memberCash = 0;
    for (const rung of memberBuys ? ladder.asks : ladder.bids) {
      if (done === units) break;
      const take = Math.min(units - done, rung.units);
      pool = memberBuys ? poolSells(pool, take, rung.limitPriceCents) : poolBuys(pool, take, rung.limitPriceCents);
      memberCash += (memberBuys ? -1 : 1) * take * rung.limitPriceCents;
      done += take;
    }
    return { pool, done, memberCash };
  }

  it("is held to the closest spacing of the ladder", () => {
    const pool = centrePool(SODA_POP, 9_050, 5);
    // The smaller of the half spread (0.5%) and the gap between rungs (1%): 9,050 × 0.5 ÷ 100.5, less half a cent.
    expect(largestStepCents(pool, SHAPE)).toBe(44);
    expect(largestStepCents(pool, { halfSpreadBps: 150, stepBps: 100 })).toBe(89);
    // Soda Pop's bills are 14 cents a share a day, so its slide fits in one step. On a $10 share it would not.
    expect(largestStepCents(centrePool({ units: 100, cashCents: 100_000 }, 1_000, 5), SHAPE)).toBe(4);
    // A ladder with no spread has no room for a step at all.
    expect(largestStepCents(pool, { halfSpreadBps: 0, stepBps: 100 })).toBe(0);
    expect(() => largestStepCents(pool, { halfSpreadBps: 50, stepBps: 0 })).toThrow(/step/);
  });

  it("pays nobody who trades one way just before it and back just after", () => {
    const random = seeded(20261211);
    let trips = 0;
    let atTheLimit = 0;
    for (let trial = 0; trial < 4_000; trial++) {
      const units = 1 + Math.floor(random() ** 2 * 20_000);
      const priceCents = 50 + Math.floor(random() ** 2 * 400_000);
      const cashCents = Math.floor(units * priceCents * (0.25 + random() * 1.5));
      const shape: PoolLadderShape = {
        halfSpreadBps: 1 + Math.floor(random() ** 2 * 800),
        stepBps: 1 + Math.floor(random() ** 2 * 800),
        rungs: 1 + Math.floor(random() * 60),
        tickCents: [1, 1, 5, 25][Math.floor(random() * 4)]!,
      };
      const start = centrePool({ units, cashCents }, priceCents, 1 + Math.floor(random() * 20));
      // A step down is traded by selling first, a step up by buying first.
      const down = random() < 0.5;
      // One order, or two with the ladder laid again between them.
      const first = sweep(start, shape, !down, 1 + Math.floor(random() ** 2 * 400));
      const second = random() < 0.3 ? sweep(first.pool, shape, !down, 1 + Math.floor(random() * 50)) : { pool: first.pool, done: 0, memberCash: 0 };
      const traded = first.done + second.done;
      if (traded === 0) continue;
      const most = largestStepCents(second.pool, shape);
      const step = random() < 0.7 ? most : Math.floor(random() * (most + 1));
      const target = Math.round(poolPriceCents(second.pool)) + (down ? -step : step);
      if (target < 1 || target > MAX_CENTS) continue;
      let pool = movePool(second.pool, target);
      // The same shares back, in as many orders as it takes.
      let back = 0;
      let memberCash = first.memberCash + second.memberCash;
      for (let order = 0; order < 400 && back < traded; order++) {
        const leg = sweep(pool, shape, down, traded - back);
        if (leg.done === 0) break;
        pool = leg.pool;
        back += leg.done;
        memberCash += leg.memberCash;
      }
      if (back !== traded) continue;
      trips++;
      if (step === most && most > 0) atTheLimit++;
      expect(memberCash).toBeLessThanOrEqual(0);
    }
    // The design note quotes these two figures.
    expect(trips).toBeGreaterThan(3_900);
    expect(atTheLimit).toBeGreaterThan(2_700);
  });

  it("pays them when it is larger, which is why a slide goes in small steps", () => {
    const pool = centrePool(SODA_POP, 9_050, 5);
    // A member sells one share to the best bid, at $90.00.
    const sold = sweep(pool, SHAPE, false, 1);
    expect(sold.memberCash).toBe(9_000);
    expect(largestStepCents(sold.pool, SHAPE)).toBe(44);
    const price = Math.round(poolPriceCents(sold.pool));
    // The largest step allowed: the share costs $90.25 to buy back, so the trip cost the member 25 cents.
    expect(sweep(movePool(sold.pool, price - 44), SHAPE, true, 1).memberCash).toBe(-9_025);
    // A step of $2 at once: it comes back for $88.75, and the member is $1.25 ahead for nothing.
    expect(sweep(movePool(sold.pool, price - 200), SHAPE, true, 1).memberCash).toBe(-8_875);
  });
});
