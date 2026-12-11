import { describe, expect, it } from "vitest";
import {
  auctionPrice,
  aYearAfter,
  marketOrderLimit,
  marketOrderTooFar,
  marketSymbol,
  resaleRule,
  sweepBook,
  type AuctionOrder,
  type AuctionPrice,
} from "../src/market.ts";

/**
 * The reopening rule written the long way, as the check on the quick one:
 * every cent is tried, and the rule's four steps are applied in turn.
 */
function auctionPriceAtEveryCent(bids: readonly AuctionOrder[], asks: readonly AuctionOrder[], referenceCents: number | null): AuctionPrice | null {
  const top = Math.max(0, ...[...bids, ...asks].map((order) => order.limitPriceCents)) + 2;
  const prices: { price: number; demand: number; supply: number }[] = [];
  for (let price = 1; price <= top; price += 1) {
    const demand = bids.reduce((sum, bid) => (bid.limitPriceCents >= price ? sum + bid.units : sum), 0);
    const supply = asks.reduce((sum, ask) => (ask.limitPriceCents <= price ? sum + ask.units : sum), 0);
    if (Math.min(demand, supply) > 0) prices.push({ price, demand, supply });
  }
  if (prices.length === 0) return null;
  const units = Math.max(...prices.map((at) => Math.min(at.demand, at.supply)));
  const mostShares = prices.filter((at) => Math.min(at.demand, at.supply) === units);
  const fewest = Math.min(...mostShares.map((at) => Math.abs(at.demand - at.supply)));
  const fewestUnmatched = mostShares.filter((at) => Math.abs(at.demand - at.supply) === fewest);
  const buyersLeft = fewestUnmatched.filter((at) => at.demand > at.supply);
  const sellersLeft = fewestUnmatched.filter((at) => at.demand < at.supply);
  // Buyers left over pull the price to the highest such cent, sellers to the lowest; otherwise the whole run is open.
  const lowest = buyersLeft.length > 0 ? buyersLeft.at(-1)!.price : fewestUnmatched[0]!.price;
  const highest = sellersLeft.length > 0 ? sellersLeft[0]!.price : fewestUnmatched.at(-1)!.price;
  const priceCents = referenceCents === null ? lowest : Math.min(Math.max(referenceCents, lowest), highest);
  return { priceCents, units };
}

/** A small generator with a fixed seed, so a failure can be run again. */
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

describe("a market's symbol", () => {
  it("names a horse's market like a trading pair, priced in US dollars", () => {
    expect(marketSymbol("soda-pop")).toBe("SODAPOP-USD");
    expect(marketSymbol("ticker-tape-2")).toBe("TICKERTAPE2-USD");
  });

  it("cuts a long name to 14 characters, so the slug stays the way to find a market", () => {
    expect(marketSymbol("a-very-long-name-for-a-horse")).toBe("AVERYLONGNAMEF-USD");
    expect(marketSymbol("a-very-long-name-for-a-filly")).toBe(marketSymbol("a-very-long-name-for-a-horse"));
  });
});

describe("who may buy shares after the offering", () => {
  it("lets anyone buy Regulation A shares at once", () => {
    expect(resaleRule("reg_a", "2026-07-01", "2026-07-02")).toMatchObject({ tradable: true, buyers: "anyone", changesOn: null });
  });

  it("keeps Regulation Crowdfunding shares to accredited buyers for a year", () => {
    const early = resaleRule("reg_cf", "2026-07-01", "2027-06-30");
    expect(early).toMatchObject({ tradable: true, buyers: "accredited", changesOn: "2027-07-01" });
    expect(early.explanation).toMatch(/July 1, 2027/);
    expect(resaleRule("reg_cf", "2026-07-01", "2027-07-01")).toMatchObject({ tradable: true, buyers: "anyone" });
  });

  it("locks Regulation D shares for a year, then opens them to accredited buyers", () => {
    expect(resaleRule("reg_d_506c", "2026-07-01", "2026-12-01")).toMatchObject({ tradable: false, changesOn: "2027-07-01" });
    expect(resaleRule("reg_d_506b", "2026-07-01", "2027-07-01")).toMatchObject({ tradable: true, buyers: "accredited" });
  });

  it("does not trade shares whose route is not settled", () => {
    for (const path of ["undetermined", "not_a_security", "outside_us"] as const) {
      expect(resaleRule(path, "2026-07-01", "2028-01-01").tradable).toBe(false);
    }
  });

  it("counts a year to the same calendar date", () => {
    expect(aYearAfter("2026-03-15")).toBe("2027-03-15");
    expect(aYearAfter("2028-02-29")).toBe("2029-03-01");
  });
});

describe("the price that reopens a paused market", () => {
  it("picks the price at which the most shares change hands", () => {
    const bids = [
      { limitPriceCents: 5_000, units: 10 },
      { limitPriceCents: 4_800, units: 10 },
      { limitPriceCents: 4_500, units: 20 },
    ];
    const asks = [
      { limitPriceCents: 4_600, units: 15 },
      { limitPriceCents: 4_900, units: 10 },
    ];
    // From $46 to $48: 20 wanted, 15 offered, so 15 trade and 5 are left wanting. At $49: 10 wanted, 25 offered.
    // The buyers left over pull the price to the top of that run, whatever the last price was. At $48 the one
    // who misses out bid exactly $48. At $47 a buyer who bid more than the price would have been left out.
    expect(auctionPrice(bids, asks, 4_700)).toEqual({ priceCents: 4_800, units: 15 });
    expect(auctionPrice(bids, asks, null)).toEqual({ priceCents: 4_800, units: 15 });
    expect(auctionPrice(bids, asks, 1)).toEqual({ priceCents: 4_800, units: 15 });
  });

  it("goes to the lowest such price when sellers are the ones left over", () => {
    const bids = [
      { limitPriceCents: 4_900, units: 15 },
      { limitPriceCents: 4_600, units: 10 },
    ];
    const asks = [
      { limitPriceCents: 4_500, units: 10 },
      { limitPriceCents: 4_700, units: 10 },
      { limitPriceCents: 5_000, units: 20 },
    ];
    // From $47 to $49: 15 wanted, 20 offered. The seller who misses out asked exactly $47.
    for (const reference of [null, 4_800, 9_999]) {
      expect(auctionPrice(bids, asks, reference)).toEqual({ priceCents: 4_700, units: 15 });
    }
  });

  it("leaves the fewest shares unmatched when volumes tie", () => {
    const bids = [{ limitPriceCents: 5_000, units: 10 }];
    const asks = [
      { limitPriceCents: 4_000, units: 10 },
      { limitPriceCents: 4_500, units: 10 },
    ];
    // From $40 to $44.99 ten trade with nothing left over; from $45 the second seller is left unmatched.
    // Inside that run the price nearest the last one is taken, and the lowest when there is no last price.
    expect(auctionPrice(bids, asks, 5_000)).toEqual({ priceCents: 4_499, units: 10 });
    expect(auctionPrice(bids, asks, 4_200)).toEqual({ priceCents: 4_200, units: 10 });
    expect(auctionPrice(bids, asks, null)).toEqual({ priceCents: 4_000, units: 10 });
    // A last price of nothing is no price at all.
    expect(auctionPrice(bids, asks, 0)).toEqual({ priceCents: 4_000, units: 10 });
  });

  it("splits the cent between buyers left over below it and sellers left over above it by the last price", () => {
    const bids = [
      { limitPriceCents: 5_000, units: 10 },
      { limitPriceCents: 4_700, units: 5 },
    ];
    const asks = [
      { limitPriceCents: 4_000, units: 10 },
      { limitPriceCents: 4_701, units: 5 },
    ];
    // Up to $47.00: 15 wanted, 10 offered. From $47.01: 10 wanted, 15 offered. Ten trade either way with five left.
    expect(auctionPrice(bids, asks, 4_000)).toEqual({ priceCents: 4_700, units: 10 });
    expect(auctionPrice(bids, asks, 9_000)).toEqual({ priceCents: 4_701, units: 10 });
    expect(auctionPrice(bids, asks, null)).toEqual({ priceCents: 4_700, units: 10 });
  });

  it("settles on the reference price when it lies between the orders", () => {
    expect(auctionPrice([{ limitPriceCents: 5_000, units: 5 }], [{ limitPriceCents: 4_000, units: 5 }], 4_400)).toEqual({
      priceCents: 4_400,
      units: 5,
    });
  });

  it("finds no price when nobody will pay what sellers ask", () => {
    expect(auctionPrice([{ limitPriceCents: 4_000, units: 5 }], [{ limitPriceCents: 4_100, units: 5 }], 4_050)).toBeNull();
    expect(auctionPrice([], [{ limitPriceCents: 4_100, units: 5 }], null)).toBeNull();
    // An order for no shares is no order.
    expect(auctionPrice([{ limitPriceCents: 5_000, units: 0 }], [{ limitPriceCents: 4_000, units: 5 }], null)).toBeNull();
  });

  it("gives the price the rule gives when every cent is tried, and leaves nobody out who beat it", () => {
    const random = seeded(20261211);
    let crossed = 0;
    for (let round = 0; round < 6_000; round += 1) {
      // Books on ticks of one, five or 25 cents, over a narrow or a wide span, with some orders for no shares.
      const tick = [1, 1, 5, 25][round % 4]!;
      const span = [6, 20, 60][round % 3]!;
      const side = () =>
        Array.from({ length: Math.floor(random() * 7) }, () => ({
          limitPriceCents: 200 + Math.floor(random() * span) * tick,
          units: Math.floor(random() * (round % 7 === 0 ? 3 : 30)),
        }));
      const bids = side();
      const asks = side();
      const roll = random();
      const reference = roll < 0.15 ? null : roll < 0.2 ? 0 : 190 + Math.floor(random() * (span * tick + 20));
      const price = auctionPrice(bids, asks, reference);
      expect(price, JSON.stringify({ bids, asks, reference })).toEqual(auctionPriceAtEveryCent(bids, asks, reference === 0 ? null : reference));
      if (!price) continue;
      crossed += 1;
      // Fill each side best price first. Whoever is left with shares still wanted or still offered
      // must not have named a better price than the one that traded.
      const leftAfter = (orders: readonly AuctionOrder[], better: (order: AuctionOrder) => number) => {
        let toFill = price.units;
        return [...orders]
          .sort((a, b) => better(b) - better(a))
          .filter((order) => {
            const filled = Math.min(toFill, order.units);
            toFill -= filled;
            return order.units > filled;
          });
      };
      const buyersLeft = leftAfter(bids.filter((bid) => bid.limitPriceCents >= price.priceCents), (bid) => bid.limitPriceCents);
      const sellersLeft = leftAfter(asks.filter((ask) => ask.limitPriceCents <= price.priceCents), (ask) => -ask.limitPriceCents);
      expect(buyersLeft.filter((bid) => bid.limitPriceCents > price.priceCents), JSON.stringify({ bids, asks, reference, price })).toEqual([]);
      expect(sellersLeft.filter((ask) => ask.limitPriceCents < price.priceCents), JSON.stringify({ bids, asks, reference, price })).toEqual([]);
    }
    // Enough of the books crossed for the comparison to mean something.
    expect(crossed).toBeGreaterThan(2_000);
  });

  it("is not moved by orders that could not trade at any price", () => {
    const bids = [
      { limitPriceCents: 5_000, units: 10 },
      { limitPriceCents: 4_800, units: 10 },
    ];
    const asks = [
      { limitPriceCents: 4_600, units: 15 },
      { limitPriceCents: 4_900, units: 10 },
    ];
    const far = { bids: [...bids, { limitPriceCents: 3_000, units: 500 }], asks: [...asks, { limitPriceCents: 9_000, units: 500 }] };
    for (const reference of [null, 4_000, 4_700, 6_000]) {
      expect(auctionPrice(far.bids, far.asks, reference)).toEqual(auctionPrice(bids, asks, reference));
    }
  });
});

describe("a market order", () => {
  it("goes no more than 5% past the best price, stopping at the nearer cent where 5% falls between two", () => {
    expect(marketOrderLimit("buy", 7_000)).toBe(7_350);
    expect(marketOrderLimit("sell", 7_000)).toBe(6_650);
    // $0.33: 5% past is 34.65 cents for a buyer and 31.35 for a seller, so 34 and 32 are as far as an order goes.
    expect(marketOrderLimit("buy", 33)).toBe(34);
    expect(marketOrderLimit("sell", 33)).toBe(32);
    expect(marketOrderLimit("buy", 1)).toBe(1);
    expect(marketOrderLimit("sell", 1)).toBe(1);
    // Never past the band, and never short of the best price itself, at any price.
    for (let best = 1; best <= 30_000; best += 1) {
      const buy = marketOrderLimit("buy", best);
      const sell = marketOrderLimit("sell", best);
      expect(buy * 10_000 <= best * 10_500 && buy >= best && (buy + 1) * 10_000 > best * 10_500, `buy ${best}`).toBe(true);
      expect(sell * 10_000 >= best * 9_500 && sell <= best && (sell - 1) * 10_000 < best * 9_500, `sell ${best}`).toBe(true);
    }
  });

  it("does not take a best price more than 20% from the last one", () => {
    expect(marketOrderTooFar("buy", 12_000, 10_000)).toBe(false);
    expect(marketOrderTooFar("buy", 12_001, 10_000)).toBe(true);
    expect(marketOrderTooFar("sell", 8_000, 10_000)).toBe(false);
    expect(marketOrderTooFar("sell", 7_999, 10_000)).toBe(true);
    // A low price is never too far for a buyer, nor a high one for a seller.
    expect(marketOrderTooFar("buy", 1, 10_000)).toBe(false);
    expect(marketOrderTooFar("sell", 100_000_000, 10_000)).toBe(false);
  });

  it("is estimated by walking the book from the best price to the limit", () => {
    const asks = [
      { priceCents: 7_000, units: 2 },
      { priceCents: 7_200, units: 3 },
      { priceCents: 8_000, units: 5 },
    ];
    expect(sweepBook("buy", asks, 4, 7_350)).toEqual({ units: 4, valueCents: 2 * 7_000 + 2 * 7_200, averagePriceCents: 7_100, worstPriceCents: 7_200 });
    // Past the $73.50 limit the $80 offer is out of reach: five of ten trade.
    expect(sweepBook("buy", asks, 10, 7_350)).toEqual({ units: 5, valueCents: 2 * 7_000 + 3 * 7_200, averagePriceCents: 7_120, worstPriceCents: 7_200 });
    const bids = [
      { priceCents: 6_500, units: 1 },
      { priceCents: 6_000, units: 4 },
    ];
    expect(sweepBook("sell", bids, 3, 6_000)).toEqual({ units: 3, valueCents: 6_500 + 2 * 6_000, averagePriceCents: 6_167, worstPriceCents: 6_000 });
    expect(sweepBook("sell", bids, 3, 6_200)).toEqual({ units: 1, valueCents: 6_500, averagePriceCents: 6_500, worstPriceCents: 6_500 });
    expect(sweepBook("buy", [], 3, 9_999)).toEqual({ units: 0, valueCents: 0, averagePriceCents: null, worstPriceCents: null });
  });
});
