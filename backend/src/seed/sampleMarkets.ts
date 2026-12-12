/**
 * The sample horses whose shares trade in the practice market: who trades
 * each one, how its sample history is shaped, how the sample members trade
 * it while someone watches, and where its records are kept.
 *
 * Soda Pop was the first, loaded with the first sample data; his records keep
 * the names they have had since the market began, so a site that already has
 * them carries on. The others were added later (moreHorses.ts): each has its
 * own records, named after Soda Pop's with the horse's key added, and its own
 * fixed sequence, so every sample site shows the same five histories.
 */

import type { Queryable, Row } from "../db/index.ts";
import { findOfferingRow } from "../offerings/read.ts";
import { getState } from "../platform.ts";
import { DEMO_ACCOUNTS } from "./accounts.ts";

/** How a horse's sample history is made (demoMarket.ts). */
export interface HistoryShape {
  /** Where the horse's sequence starts: the same history on every sample site. */
  seed: number;
  /** The price over the book value, as a part of it. It follows the horse's form. */
  premium: {
    /** When trading begins. */
    start: number;
    /** Where it settles when nothing happens. */
    rest: number;
    /** Where a win, a second or third place, and any other run send it. */
    won: number;
    placed: number;
    poor: number;
    /** How far it wanders in a day. */
    noise: number;
  };
  /** The months before the busy days: a few trades on some days. */
  quiet: {
    /** The chance of trades on a day, and in the three days after a race. */
    chance: number;
    afterRace: number;
    /** The most trades on such a day (one more than this, rounded down, at most). */
    trades: number;
    tradesAfterRace: number;
    /** The shares in a trade, against Soda Pop's one to six. */
    shares: number;
  };
  /** The busy days that lead up to today: orders through the day, around a price that wanders. */
  busy: {
    /** This many days before today, and today. */
    days: number;
    /** Minutes between orders: at least `gap`, and up to `gapSpread` more. */
    gap: number;
    gapSpread: number;
    /** How hard each order pulls the price towards the book value plus the premium. */
    pull: number;
    /** How far the price wanders with each order, as a part of it. */
    wander: number;
    /** The chance that an order takes one price, and one or two; the rest take three. */
    onePrice: number;
    twoPrices: number;
    /** The shares at each price, against Soda Pop's one to three. */
    shares: number;
    /** What the last day's trading adds to the price, as a part of it: a day that ends up, or down. */
    lastDay: number;
  };
}

export interface SampleMarket {
  /** The horse's slug as the seed asks for it, and the name its records are kept under. */
  key: string;
  name: string;
  /** The platform_state key of the mark its history keeps (demoMarket.ts). */
  mark: string;
  /** Members name round prices: this many cents apart. */
  step: number;
  cast: {
    /** The account visitors sign in as, where it trades in the quiet months and keeps a bid waiting. */
    visitor: string | null;
    /** The two sample members who do most of the trading. */
    regulars: readonly [string, string];
    /** A sample member who sells now and then. */
    occasional: string;
    /** The horse's trainer, where they own shares: their sales are marked as an insider's. */
    trainer: string | null;
    /** The account of the stable that manages the horse: its sales are marked too. */
    stable: string;
  };
  /** The orders left waiting when the history is in. */
  book: {
    /** The shares at each price, against Soda Pop's (sharesAtStep). */
    scale: number;
    /** The shares the stable offers, a tenth above the last price. */
    stableOffer: number;
  };
  history: HistoryShape;
  traders: TraderSettings;
}

/** How the sample members trade a horse's shares while someone watches (sampleTraders.ts). */
export interface TraderSettings {
  /** The chance that a round of their timer brings a turn in this market: every round in Soda Pop's, fewer in a quieter one. */
  turn: number;
  /** The most trades they start in a day. */
  dailyCap: number;
  /** The most shares in one of their small trades: one in Soda Pop's, more where a share costs less. */
  lot: number;
  /**
   * How much trades here against Soda Pop's market: the shares a six-hour span first seen part way through may
   * still take, and those taken from a visitor's order priced better than the fair price, are Soda Pop's times this.
   */
  pace: number;
  /** The premium over the book value the price settles towards over hours of watching. */
  usualPremium: number;
  /** How far the price wanders with each turn, as a part of it. */
  wander: number;
}

const ANA = "ana@sodapop.test";
const MARCUS = "marcus@sodapop.test";
const PRIYA = "priya@sodapop.test";

/** The first sample market, as it has been since the market began. */
export const SODA_POP: SampleMarket = {
  key: "soda-pop",
  name: "Soda Pop",
  mark: "demo_market",
  step: 25,
  cast: { visitor: DEMO_ACCOUNTS.member, regulars: [ANA, MARCUS], occasional: PRIYA, trainer: "reed@sodapop.test", stable: DEMO_ACCOUNTS.stable },
  book: { scale: 1, stableOffer: 10 },
  history: {
    seed: 20_261_210,
    premium: { start: 0.03, rest: 0.02, won: 0.14, placed: 0.07, poor: -0.03, noise: 0.025 },
    quiet: { chance: 0.42, afterRace: 0.85, trades: 2.6, tradesAfterRace: 4, shares: 1 },
    busy: { days: 21, gap: 10, gapSpread: 44, pull: 0.02, wander: 0.0011, onePrice: 0.1, twoPrices: 0.9, shares: 1, lastDay: 0 },
  },
  traders: { turn: 1, dailyCap: 1_500, lot: 1, pace: 1, usualPremium: 0.02, wander: 0.0006 },
};

/** Where a later horse keeps a record that Soda Pop keeps under `base`. */
const keyed = (base: string, key: string) => `${base}:${key}`;

/**
 * The markets added later. Each closed about three months ago, so its history
 * is shorter than Soda Pop's, and its busy days are fewer and slower: a few
 * hundred trades each, so a first start stays quick on a database server.
 * Their shares were sold under rules that let anyone who passes the buyer's
 * checks trade them at once, so every member can.
 */
export const MORE_MARKETS: readonly SampleMarket[] = [
  {
    // Risen: a win two weeks ago lifted what the horse is worth and what members pay over it.
    key: "cherry-cola",
    name: "Cherry Cola",
    mark: keyed(SODA_POP.mark, "cherry-cola"),
    step: 25,
    cast: { visitor: null, regulars: [ANA, MARCUS], occasional: PRIYA, trainer: null, stable: DEMO_ACCOUNTS.stable },
    book: { scale: 1.4, stableOffer: 15 },
    history: {
      seed: 20_261_211,
      premium: { start: 0.02, rest: 0.02, won: 0.06, placed: 0.04, poor: -0.02, noise: 0.012 },
      quiet: { chance: 0.4, afterRace: 0.8, trades: 2.4, tradesAfterRace: 3.4, shares: 1.5 },
      busy: { days: 10, gap: 50, gapSpread: 85, pull: 0.3, wander: 0.0028, onePrice: 0.2, twoPrices: 0.92, shares: 2.2, lastDay: 0.045 },
    },
    traders: { turn: 0.6, dailyCap: 600, lot: 3, pace: 1, usualPremium: 0.07, wander: 0.0007 },
  },
  {
    // Fallen: he has dropped into cheaper claiming races, and each lower price tag took some of his value.
    key: "root-beer-float",
    name: "Root Beer Float",
    mark: keyed(SODA_POP.mark, "root-beer-float"),
    step: 10,
    cast: { visitor: null, regulars: [MARCUS, ANA], occasional: PRIYA, trainer: null, stable: DEMO_ACCOUNTS.secondStable },
    book: { scale: 2.2, stableOffer: 25 },
    history: {
      seed: 20_261_212,
      premium: { start: 0.02, rest: 0.01, won: 0.08, placed: 0.04, poor: 0.005, noise: 0.012 },
      quiet: { chance: 0.38, afterRace: 0.8, trades: 2.4, tradesAfterRace: 3.4, shares: 1.6 },
      busy: { days: 10, gap: 55, gapSpread: 90, pull: 0.3, wander: 0.003, onePrice: 0.2, twoPrices: 0.92, shares: 3, lastDay: -0.04 },
    },
    traders: { turn: 0.5, dailyCap: 500, lot: 5, pace: 1.3, usualPremium: -0.02, wander: 0.0007 },
  },
  {
    // Flat and quiet: a steady horse whose place cheques about cover his bills, and few orders in a day.
    key: "sarsaparilla",
    name: "Sarsaparilla",
    mark: keyed(SODA_POP.mark, "sarsaparilla"),
    step: 25,
    cast: { visitor: null, regulars: [ANA, MARCUS], occasional: PRIYA, trainer: null, stable: DEMO_ACCOUNTS.stable },
    book: { scale: 0.8, stableOffer: 8 },
    history: {
      seed: 20_261_213,
      premium: { start: 0.01, rest: 0.01, won: 0.05, placed: 0.02, poor: 0, noise: 0.004 },
      quiet: { chance: 0.26, afterRace: 0.6, trades: 1.8, tradesAfterRace: 2.6, shares: 1 },
      busy: { days: 10, gap: 110, gapSpread: 150, pull: 0.3, wander: 0.0009, onePrice: 0.85, twoPrices: 0.99, shares: 1.2, lastDay: 0 },
    },
    traders: { turn: 0.25, dailyCap: 150, lot: 1, pace: 0.2, usualPremium: 0.02, wander: 0.0003 },
  },
  {
    // Lively: the stable's best horse and its least predictable; more orders, and a price that moves further.
    key: "lemon-lime",
    name: "Lemon Lime",
    mark: keyed(SODA_POP.mark, "lemon-lime"),
    step: 50,
    cast: { visitor: null, regulars: [MARCUS, ANA], occasional: PRIYA, trainer: null, stable: DEMO_ACCOUNTS.secondStable },
    book: { scale: 0.6, stableOffer: 6 },
    history: {
      seed: 20_261_214,
      premium: { start: 0.03, rest: 0.01, won: 0.08, placed: 0.02, poor: -0.03, noise: 0.02 },
      quiet: { chance: 0.5, afterRace: 0.9, trades: 2.8, tradesAfterRace: 4, shares: 0.7 },
      busy: { days: 10, gap: 40, gapSpread: 66, pull: 0.25, wander: 0.0045, onePrice: 0.12, twoPrices: 0.85, shares: 1, lastDay: 0.06 },
    },
    traders: { turn: 0.8, dailyCap: 800, lot: 2, pace: 0.8, usualPremium: 0.06, wander: 0.0012 },
  },
];

/** Every sample market, Soda Pop's first. */
export const SAMPLE_MARKETS: readonly SampleMarket[] = [SODA_POP, ...MORE_MARKETS];

/**
 * The platform_state key of a record each market keeps for itself: Soda Pop's
 * under `base`, the name it has always had, and a later horse's under that
 * name with the horse's key added.
 */
export const marketRecordKey = (base: string, market: SampleMarket): string =>
  market.key === SODA_POP.key ? base : keyed(base, market.key);

/**
 * The platform_state record of the horses added after the first sample data:
 * each one's key with the offering it is, once it is wholly in. A horse is
 * added once, and found by this record rather than by its slug, which a
 * listing a visitor made could have taken first.
 */
export const MORE_HORSES_KEY = "demo_more_horses";
export type MoreHorses = Record<string, string>;

/**
 * The mark of a later horse whose history is still to come (demoMarket.ts).
 * It is written in the step that adds the horse (moreHorses.ts), so there is
 * no moment when the horse is there and a member's order in it is taken: the
 * history's own orders would meet that order. Where a horse was added before
 * that was so, the start that makes the histories writes it first.
 */
export const HISTORY_TO_COME = "to come";

/** The mark of the later horse kept under `key`, or null if no later horse is. */
export const markOfLaterHorse = (key: string): string | null => MORE_MARKETS.find((market) => market.key === key)?.mark ?? null;

/** The offering whose shares trade in `market`, or null while its horse is not there. */
export async function sampleMarketRow(db: Queryable, market: SampleMarket): Promise<Row | null> {
  if (market.key === SODA_POP.key) return findOfferingRow(db, { slug: market.key });
  const made = await getState<MoreHorses>(db, MORE_HORSES_KEY);
  const id = made?.[market.key];
  return typeof id === "string" ? findOfferingRow(db, { id }) : null;
}
