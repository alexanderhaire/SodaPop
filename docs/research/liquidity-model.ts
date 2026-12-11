/**
 * The sums behind docs/market-design.md, as a model anyone can run again:
 *
 *   npx tsx docs/research/liquidity-model.ts
 *
 * It uses the same code the practice market would: the pool's ladder
 * (shared/src/pool.ts) and the single-price auction (shared/src/market.ts).
 * Everything about how members and horses behave is an assumption, set out
 * where it is used. Change one and run it again. The same seed gives the same
 * figures every time.
 */

import { auctionPrice, marketOrderLimit, sweepBook, type AuctionOrder } from "../../shared/src/market.ts";
import { centrePool, movePool, poolBuys, poolLadder, poolPriceCents, poolSells, type PoolLadderShape } from "../../shared/src/pool.ts";

// --- chance, repeatably ---------------------------------------------------------------------------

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
const bell = (random: () => number) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
function arrivals(random: () => number, aDay: number): number {
  const stop = Math.exp(-aDay);
  let count = 0;
  for (let product = random(); product > stop; product *= random()) count++;
  return count;
}
const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
const at = (values: readonly number[], share: number) => [...values].sort((a, b) => a - b)[Math.floor(share * (values.length - 1))] ?? 0;
const percent = (value: number, places = 1) => `${(value * 100).toFixed(places)}%`;
const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

// --- the horse: Soda Pop's figures from the sample data --------------------------------------------

/** A share's fair price to start with, 1,000 shares in all, and about $4,170 of bills a month between them. */
const FAIR = 9_050;
const BILLS_A_SHARE_A_DAY = 13.9;
const SHAPE: PoolLadderShape = { halfSpreadBps: 50, stepBps: 100, rungs: 12, tickCents: 25 };
/** What the pool starts with: a tenth of the horse's shares and the same again in money. */
const START = { units: 100, cashCents: 100 * FAIR };

// --- 1. what a pool quotes -----------------------------------------------------------------------

function quotes(): void {
  console.log("1. What a pool quotes, and what an order against it alone would pay\n");
  for (const [label, holdings, reach] of [
    ["200 shares and $18,100, reach 1", { units: 200, cashCents: 200 * FAIR }, 1],
    ["100 shares and $9,050, reach 5", START, 5],
    ["50 shares and $4,525, reach 10", { units: 50, cashCents: 50 * FAIR }, 10],
  ] as const) {
    const pool = centrePool(holdings, FAIR, reach);
    const ladder = poolLadder(pool, SHAPE);
    const show = (orders: readonly AuctionOrder[]) => orders.slice(0, 6).map((order) => `${order.units} at ${usd(order.limitPriceCents)}`).join(", ");
    console.log(`  ${label}`);
    console.log(`    offers: ${show(ladder.asks)}`);
    console.log(`    bids:   ${show(ladder.bids)}`);
    for (const units of [1, 5, 10, 25]) {
      const cost = (side: "buy" | "sell") => {
        const levels = (side === "buy" ? ladder.asks : ladder.bids).map((order) => ({ priceCents: order.limitPriceCents, units: order.units }));
        const sweep = sweepBook(side, levels, units, marketOrderLimit(side, levels[0]!.priceCents));
        return `${sweep.units} at ${usd(sweep.valueCents / Math.max(sweep.units, 1))} (${percent(sweep.valueCents / Math.max(sweep.units, 1) / FAIR - 1, 2)})`;
      };
      console.log(`    market order for ${String(units).padStart(2)}: buys ${cost("buy")}, sells ${cost("sell")}`);
    }
  }
}

// --- 2. a season for whoever funds the pool --------------------------------------------------------

interface Rules {
  name: string;
  reach: number;
  /** The pool's prices slide down each day by the horse's budgeted bills a share. */
  slides: boolean;
  /** The market pauses for a race and reopens at one price; the pool leaves the book while it is paused. */
  pauses: boolean;
  /** One more auction a week, which the pool's ladder takes part in. */
  weekly: boolean;
  /** Members' orders a day. */
  ordersADay: number;
  /** The share of race results that someone trades on before the market has paused. */
  leaks?: number;
  /** The most the pool trades one way between two auctions. */
  mostOneWay?: number;
}

function season(seed: number, rules: Rules) {
  const random = seeded(seed);
  let pool = centrePool(START, FAIR, rules.reach);
  let fair = FAIR;
  let sold = 0; // net shares sold since the last auction; negative when it has bought
  let fromMembers = 0;
  let toTheQuick = 0;
  let wanted = 0;
  let filled = 0;
  let orders = 0;
  let unfilled = 0;
  let oneSided = 0;
  const shape = (): PoolLadderShape =>
    rules.mostOneWay === undefined ? SHAPE : { ...SHAPE, mostToSell: Math.max(rules.mostOneWay - sold, 0), mostToBuy: Math.max(rules.mostOneWay + sold, 0) };
  const sells = (units: number, price: number) => {
    pool = poolSells(pool, units, price);
    sold += units;
  };
  const buys = (units: number, price: number) => {
    pool = poolBuys(pool, units, price);
    sold -= units;
  };
  /** Anyone may take a rung that stands on the wrong side of the fair price: the pool's cost of being out of date. */
  const correct = () => {
    for (let guard = 0; guard < 1_000; guard++) {
      const { asks, bids } = poolLadder(pool, shape());
      const ask = asks[0];
      const bid = bids[0];
      if (ask && ask.limitPriceCents < fair) {
        toTheQuick += ask.units * (fair - ask.limitPriceCents);
        sells(ask.units, ask.limitPriceCents);
      } else if (bid && bid.limitPriceCents > fair) {
        toTheQuick += bid.units * (bid.limitPriceCents - fair);
        buys(bid.units, bid.limitPriceCents);
      } else break;
    }
  };
  /**
   * An auction, with enough bidders to bring it to the fair price: every rung of the pool's that stands
   * better than that price fills at that one price, so nothing is given away to whoever is quickest.
   */
  const auction = () => {
    const price = Math.max(Math.round(fair / SHAPE.tickCents) * SHAPE.tickCents, SHAPE.tickCents);
    // The limit on trading one way is for the hours between auctions: at one price for everyone it is not needed.
    const ladder = poolLadder(pool, { ...SHAPE, rungs: 60 });
    for (const ask of ladder.asks) if (ask.limitPriceCents <= price) sells(ask.units, price);
    for (const bid of ladder.bids) if (bid.limitPriceCents >= price) buys(bid.units, price);
    sold = 0;
  };
  // Eight starts a year. A win adds about $18 a share (the purse after the jockey, the trainer and the rest, and
  // a better price tag), a second $4.80, a third $2.40, a fourth or fifth $1; an unplaced run takes $1.50 off,
  // and one start in fifty ends in a layoff that takes $15 off.
  const raceDays = new Set([40, 85, 130, 175, 220, 265, 310, 350]);
  let slide = 0;
  for (let day = 1; day <= 364; day++) {
    fair = Math.max(500, fair - BILLS_A_SHARE_A_DAY + fair * 0.004 * bell(random));
    if (rules.slides) {
      // Whole cents: what is left over is carried to the next day.
      slide += BILLS_A_SHARE_A_DAY;
      const cents = Math.floor(slide);
      slide -= cents;
      pool = movePool(pool, Math.max(Math.round(poolPriceCents(pool)) - cents, 1));
    }
    if (raceDays.has(day)) {
      const draw = random();
      const result = draw < 0.16 ? 1_800 : draw < 0.32 ? 480 : draw < 0.44 ? 240 : draw < 0.6 ? 100 : draw < 0.98 ? -150 : -1_500;
      fair = Math.max(500, fair + result);
      if (rules.pauses) {
        // Someone who knows the result early trades before the pause, against the ladder as it stood.
        if (rules.leaks !== undefined && random() < rules.leaks) correct();
        auction();
      }
    }
    if (rules.weekly && day % 7 === 0) auction();
    correct();
    for (let order = arrivals(random, rules.ordersADay); order > 0; order--) {
      // A member's market order: 1 to 25 shares, either way, given up past their own tolerance of 0.5% to 6% from fair.
      const side = random() < 0.5 ? "buy" : "sell";
      const units = Math.min(1 + Math.floor(-Math.log(1 - random()) * 3.5), 25);
      const tolerance = 0.005 + 0.055 * random();
      const ladder = poolLadder(pool, shape());
      const levels = (side === "buy" ? ladder.asks : ladder.bids).map((rung) => ({ priceCents: rung.limitPriceCents, units: rung.units }));
      orders++;
      wanted += units;
      if (levels.length === 0) {
        unfilled++;
        continue;
      }
      const band = marketOrderLimit(side, levels[0]!.priceCents);
      const limit = side === "buy" ? Math.min(band, Math.floor(fair * (1 + tolerance))) : Math.max(band, Math.ceil(fair * (1 - tolerance)));
      let left = units;
      for (const level of levels) {
        if (left === 0 || (side === "buy" ? level.priceCents > limit : level.priceCents < limit)) break;
        const take = Math.min(left, level.units);
        if (side === "buy") sells(take, level.priceCents);
        else buys(take, level.priceCents);
        fromMembers += take * (side === "buy" ? level.priceCents - fair : fair - level.priceCents);
        left -= take;
      }
      filled += units - left;
      if (left === units) unfilled++;
      correct();
    }
    const ladder = poolLadder(pool, { ...SHAPE });
    if (ladder.asks.length === 0 || ladder.bids.length === 0) oneSided++;
  }
  const held = START.units * fair + START.cashCents;
  return {
    againstHolding: (pool.units * fair + pool.cashCents - held) / held,
    fromMembers: fromMembers / held,
    toTheQuick: toTheQuick / held,
    filled: filled / Math.max(wanted, 1),
    cost: filled > 0 ? fromMembers / filled / FAIR : 0,
    unfilled: unfilled / Math.max(orders, 1),
    oneSided: oneSided / 364,
    endUnits: pool.units,
  };
}

function seasons(): void {
  const runs = 200;
  console.log(`\n2. A season for whoever funds a pool of ${START.units} shares and ${usd(START.cashCents)} (${runs} seasons each)\n`);
  const busy = { ordersADay: 1.5 };
  const sets: Rules[] = [
    { name: "reach 1, nothing else", reach: 1, slides: false, pauses: false, weekly: false, ...busy },
    { name: "reach 5, nothing else", reach: 5, slides: false, pauses: false, weekly: false, ...busy },
    { name: "reach 5, slides with the bills", reach: 5, slides: true, pauses: false, weekly: false, ...busy },
    { name: "reach 5, slides, race pauses", reach: 5, slides: true, pauses: true, weekly: false, ...busy },
    { name: "the same with a weekly auction", reach: 5, slides: true, pauses: true, weekly: true, ...busy },
    { name: "reach 3, slides, pauses", reach: 3, slides: true, pauses: true, weekly: false, ...busy },
    { name: "reach 10, slides, pauses", reach: 10, slides: true, pauses: true, weekly: false, ...busy },
    { name: "reach 5, slides, pauses, quiet market", reach: 5, slides: true, pauses: true, weekly: false, ordersADay: 0.3 },
    { name: "reach 5, slides, pauses, 3 results in 10 leak", reach: 5, slides: true, pauses: true, weekly: false, ...busy, leaks: 0.3 },
    { name: "the same, 15 shares one way at most", reach: 5, slides: true, pauses: true, weekly: false, ...busy, leaks: 0.3, mostOneWay: 15 },
  ];

  for (const rules of sets) {
    const results = Array.from({ length: runs }, (_, index) => season((index + 1) * 7_919, rules));
    const column = (key: keyof (typeof results)[number]) => results.map((result) => result[key]);
    console.log(
      `  ${rules.name.padEnd(46)} against holding ${percent(mean(column("againstHolding"))).padStart(6)} (${percent(at(column("againstHolding"), 0.05))} to ${percent(at(column("againstHolding"), 0.95))})` +
        ` | from members ${percent(mean(column("fromMembers")))} | to the quick ${percent(mean(column("toTheQuick")))}` +
        ` | shares filled ${percent(mean(column("filled")), 0)} at ${percent(mean(column("cost")), 2)} | orders with nothing ${percent(mean(column("unfilled")))}` +
        ` | days one-sided ${percent(mean(column("oneSided")))} | ends with ${mean(column("endUnits")).toFixed(0)} shares`,
    );
  }
}

// --- 3. a thin market: who gets to trade, how soon, how near the fair price -------------------------

interface Waiting {
  side: "buy" | "sell";
  limit: number;
  size: number;
  left: number;
  day: number;
  doneOn: number | null;
}

function thinMarket(seed: number, ordersADay: number, how: { book: boolean; weekly: boolean; pool: boolean }) {
  const random = seeded(seed);
  const patience = 14;
  let pool = centrePool(START, FAIR, 5);
  const book: Waiting[] = [];
  const everyone: Waiting[] = [];
  const trades: { price: number; units: number }[] = [];
  const fill = (order: Waiting, units: number, day: number) => {
    order.left -= units;
    if (order.left === 0) order.doneOn = day;
  };
  for (let day = 1; day <= 364; day++) {
    for (let index = book.length - 1; index >= 0; index--) if (day - book[index]!.day > patience || book[index]!.left === 0) book.splice(index, 1);
    for (let count = arrivals(random, ordersADay); count > 0; count--) {
      // Each member values a share at the fair price give or take 3%, and leaves a limit order at that for two weeks.
      const side = random() < 0.5 ? "buy" : "sell";
      const value = FAIR * (1 + 0.03 * bell(random));
      const limit = side === "buy" ? Math.floor(value / 25) * 25 : Math.ceil(value / 25) * 25;
      const size = Math.min(1 + Math.floor(-Math.log(1 - random()) * 3.5), 25);
      const order: Waiting = { side, limit, size, left: size, day, doneOn: null };
      everyone.push(order);
      for (let guard = 0; how.book && order.left > 0 && guard < 500; guard++) {
        const crosses = (price: number) => (side === "buy" ? price <= order.limit : price >= order.limit);
        const resting = book
          .filter((other) => other.side !== side && other.left > 0 && crosses(other.limit))
          .sort((a, b) => (side === "buy" ? a.limit - b.limit : b.limit - a.limit) || a.day - b.day)[0];
        const ladder = how.pool ? poolLadder(pool, SHAPE) : { asks: [], bids: [] };
        const rung = side === "buy" ? ladder.asks[0] : ladder.bids[0];
        const rungCrosses = rung !== undefined && crosses(rung.limitPriceCents);
        const memberFirst = resting && (!rungCrosses || (side === "buy" ? resting.limit <= rung.limitPriceCents : resting.limit >= rung.limitPriceCents));
        if (resting && memberFirst) {
          const units = Math.min(order.left, resting.left);
          fill(order, units, day);
          fill(resting, units, day);
          trades.push({ price: resting.limit, units });
        } else if (rung && rungCrosses) {
          const units = Math.min(order.left, rung.units);
          pool = side === "buy" ? poolSells(pool, units, rung.limitPriceCents) : poolBuys(pool, units, rung.limitPriceCents);
          fill(order, units, day);
          trades.push({ price: rung.limitPriceCents, units });
        } else break;
      }
      if (order.left > 0) book.push(order);
    }
    if (how.weekly && day % 7 === 0) {
      const waiting = book.filter((order) => order.left > 0);
      const bids = waiting.filter((order) => order.side === "buy");
      const asks = waiting.filter((order) => order.side === "sell");
      const asOrders = (orders: readonly Waiting[]) => orders.map((order) => ({ limitPriceCents: order.limit, units: order.left }));
      const found = auctionPrice(asOrders(bids), asOrders(asks), trades.at(-1)?.price ?? FAIR);
      if (found) {
        const share = (orders: Waiting[], best: (a: Waiting, b: Waiting) => number, takes: (order: Waiting) => boolean) => {
          let left = found.units;
          for (const order of orders.filter(takes).sort((a, b) => best(a, b) || a.day - b.day)) {
            const units = Math.min(order.left, left);
            if (units === 0) break;
            fill(order, units, day);
            left -= units;
          }
        };
        share(bids, (a, b) => b.limit - a.limit, (order) => order.limit >= found.priceCents);
        share(asks, (a, b) => a.limit - b.limit, (order) => order.limit <= found.priceCents);
        trades.push({ price: found.priceCents, units: found.units });
      }
    }
  }
  const settled = everyone.filter((order) => order.day <= 364 - patience);
  const shares = settled.reduce((sum, order) => sum + order.size, 0);
  const done = settled.filter((order) => order.doneOn !== null);
  const units = trades.reduce((sum, trade) => sum + trade.units, 0);
  return {
    filled: settled.reduce((sum, order) => sum + order.size - order.left, 0) / Math.max(shares, 1),
    sameDay: done.filter((order) => order.doneOn === order.day).length / Math.max(settled.length, 1),
    wait: mean(done.map((order) => order.doneOn! - order.day)),
    spread: Math.sqrt(trades.reduce((sum, trade) => sum + trade.units * (trade.price / FAIR - 1) ** 2, 0) / Math.max(units, 1)),
  };
}

function thinMarkets(): void {
  console.log("\n3. A thin market: limit orders at each member's own value, left for two weeks (200 years each)\n");
  for (const ordersADay of [0.3, 1, 3]) {
    for (const [name, how] of [
      ["the book alone", { book: true, weekly: false, pool: false }],
      ["a weekly auction alone", { book: false, weekly: true, pool: false }],
      ["the book and a pool", { book: true, weekly: false, pool: true }],
    ] as const) {
      const results = Array.from({ length: 200 }, (_, index) => thinMarket((index + 1) * 104_729 + Math.round(ordersADay * 10), ordersADay, how));
      const column = (key: keyof (typeof results)[number]) => mean(results.map((result) => result[key]));
      console.log(
        `  ${String(ordersADay).padStart(3)} orders a day, ${name.padEnd(22)} shares traded ${percent(column("filled"), 0)} | orders done the day they arrive ${percent(column("sameDay"), 0)}` +
          ` | wait when done ${column("wait").toFixed(1)} days | prices within ${percent(column("spread"), 2)} of fair`,
      );
    }
  }
}

// --- 4. scoring forecasts, and points for standing in the book ------------------------------------

/** The Brier score turned so that higher is better: 1 for certainty that proved right, 0 for certainty that proved wrong. */
const score = (forecast: number, happened: boolean) => 1 - (forecast - (happened ? 1 : 0)) ** 2;

function scoring(): void {
  console.log("\n4. Scoring forecasts\n");
  for (const chance of [0.1, 0.25, 0.6]) {
    const best = (rule: (forecast: number, happened: boolean) => number) => {
      let top = -Infinity;
      let found = 0;
      for (let forecast = 0.01; forecast < 0.995; forecast += 0.01) {
        const expected = chance * rule(forecast, true) + (1 - chance) * rule(forecast, false);
        if (expected > top) [top, found] = [expected, forecast];
      }
      return found.toFixed(2);
    };
    const linear = (forecast: number, happened: boolean) => (happened ? forecast : 1 - forecast);
    console.log(`  true chance ${chance}: the forecast that scores best is ${best(score)} under the squared rule and ${best(linear)} under points for the chance given to what happened`);
  }

  const random = seeded(7);
  const members = 50;
  const races = 40;
  const leagues = 4_000;
  for (const push of [1, 1.5, 2.5]) {
    let first = 0;
    let pushed = 0;
    let honest = 0;
    for (let league = 0; league < leagues; league++) {
      const totals = new Array<number>(members).fill(0);
      for (let race = 0; race < races; race++) {
        const chance = 0.05 + 0.45 * random();
        const happened = random() < chance;
        for (let member = 0; member < members; member++) {
          let forecast = Math.min(0.99, Math.max(0.01, chance + 0.05 * (random() - 0.5)));
          if (member === 0) {
            // The first member pushes every forecast towards certainty.
            const odds = (forecast / (1 - forecast)) ** push;
            forecast = odds / (1 + odds);
          }
          totals[member]! += score(forecast, happened);
        }
      }
      if (totals.indexOf(Math.max(...totals)) === 0) first++;
      pushed += totals[0]! / races;
      honest += totals[1]! / races;
    }
    console.log(
      `  one member of ${members} pushes forecasts towards certainty (x${push}): mean score ${(pushed / leagues).toFixed(4)} against ${(honest / leagues).toFixed(4)} for an honest one, and tops the table in ${percent(first / leagues)} of seasons (an even chance is ${percent(1 / members)})`,
    );
  }

  const chance = seeded(11);
  for (const [label, usual] of [["wins the race (one runner in eight)", 0.125], ["finishes in the first three (three in eight)", 0.375]] as const) {
    for (const forecasts of [40, 160, 400, 800]) {
      const passes = { knows: 0, half: 0, guesses: 0 };
      const trials = 2_000;
      for (let trial = 0; trial < trials; trial++) {
        const margins = { knows: [] as number[], half: [] as number[], guesses: [] as number[] };
        for (let index = 0; index < forecasts; index++) {
          const around = (z: number) => {
            const odds = (usual / (1 - usual)) * Math.exp(z);
            return odds / (1 + odds);
          };
          const draw = () => (chance() + chance() + chance() + chance() - 2) * 1.73;
          const form = draw();
          const happened = chance() < around(form);
          const margin = (forecast: number) => score(forecast, happened) - score(usual, happened);
          margins.knows.push(margin(around(form)));
          margins.half.push(margin(around(0.5 * (0.5 * form + 0.87 * draw()))));
          margins.guesses.push(margin(around(draw())));
        }
        for (const who of ["knows", "half", "guesses"] as const) {
          const values = margins[who];
          const average = mean(values);
          const deviation = Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
          if (deviation > 0 && average / (deviation / Math.sqrt(values.length)) > 1.645) passes[who]++;
        }
      }
      console.log(
        `  ${label}, ${String(forecasts).padStart(3)} forecasts: shown to beat the usual chance, at 19 to 1 against luck: ${percent(passes.knows / trials, 0)} of members who know the true chances, ${percent(passes.half / trials, 0)} who know half of what matters, ${percent(passes.guesses / trials)} who guess`,
      );
    }
  }

  console.log("\n   Points for standing in the book: the lower of a member's bid score and offer score, each the sum of");
  console.log("   shares (25 at most) times (1 - distance / 3%) squared\n");
  const weight = (distance: number) => (distance >= 0.03 ? 0 : (1 - distance / 0.03) ** 2);
  const sideScore = (orders: readonly { units: number; distance: number }[]) => Math.min(orders.reduce((sum, order) => sum + order.units, 0), 25) * (orders[0] ? weight(orders[0].distance) : 0);
  const points = (bids: readonly { units: number; distance: number }[], asks: readonly { units: number; distance: number }[]) => Math.min(sideScore(bids), sideScore(asks));
  const line = (label: string, value: number) => console.log(`  ${label.padEnd(66)} ${value.toFixed(2)}`);
  line("10 shares each side, 0.5% from the middle", points([{ units: 10, distance: 0.005 }], [{ units: 10, distance: 0.005 }]));
  line("10 shares each side, 2% from the middle", points([{ units: 10, distance: 0.02 }], [{ units: 10, distance: 0.02 }]));
  line("100 shares on one side only, 0.1% from the middle", points([{ units: 100, distance: 0.001 }], []));
  line("the first line split between two accounts, 5 and 5", 2 * points([{ units: 5, distance: 0.005 }], [{ units: 5, distance: 0.005 }]));
  line("60 shares each side in one account (over the 25 that count)", points([{ units: 60, distance: 0.005 }], [{ units: 60, distance: 0.005 }]));
  line("the same 60 split between three accounts", 3 * points([{ units: 20, distance: 0.005 }], [{ units: 20, distance: 0.005 }]));
}

const only = process.argv[2];
if (!only || only === "1") quotes();
if (!only || only === "2") seasons();
if (!only || only === "3") thinMarkets();
if (!only || only === "4") scoring();
