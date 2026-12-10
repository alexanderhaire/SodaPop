/**
 * Sample members who keep trading in Soda Pop's shares while someone watches
 * a market, so the trading screen moves the way a real market's does: a small
 * trade every so often, and waiting orders that follow a price that wanders.
 *
 * They act only on a site showing sample data with the practice market on,
 * once the sample history is in (demoMarket.ts), while the market is not
 * paused, and while someone has looked at a market in the last two minutes.
 * The routes the trading screen polls note each look, in memory only.
 *
 * Every order goes through the same order book and the same checks as a
 * member's. Only sample members nobody signs in as take part: never an
 * account offered on the sign-in page or the administrator's. A visitor's own
 * waiting order can trade when a sample member's order meets it, as in any
 * market. Whatever the market refuses is skipped until the next turn.
 * SAMPLE_TRADERS=off stops them.
 */

import { addCalendarDays, MAX_OPEN_ORDERS_PER_HORSE, startOfDayIn, type OrderInput, type OrderSide } from "@sodapop/shared";
import { findUserById, type AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one, type Queryable, type Row } from "../db/index.ts";
import { calendarTimeZone, isoRequired, today } from "../lib/dates.ts";
import { HttpError } from "../lib/errors.ts";
import { findOfferingRow } from "../offerings/read.ts";
import { getState } from "../platform.ts";
import { cancelOrder, currentPause, marketAvailability, marketCandles, placeOrder, practiceMarketOn } from "../services/market.ts";
import { bookValuePerShare } from "../services/value.ts";
import { DEMO_ACCOUNTS, DEMO_LOGINS } from "./accounts.ts";

/** The horse they trade, and the sample members who do: none of them is an account visitors sign in with. */
const HORSE = "soda-pop";
const TRADERS = ["ana@sodapop.test", "marcus@sodapop.test", "priya@sodapop.test", "reed@sodapop.test"];
/** Reed trains the horse: he only ever sells, and seldom. */
const TRAINER = "reed@sodapop.test";
/** Priya is not accredited, so in the shares' first year she only sells. */
const PRIYA = "priya@sodapop.test";

/** A look at a market keeps the sample members trading this long. */
export const WATCH_MS = 2 * 60_000;
/** The time between turns, chosen afresh each time. Each turn does one thing at most. */
export const TURN_MS = { least: 6_000, most: 20_000 };
/** The most trades sample members start in a day. */
export const DAILY_CAP = 1_500;
/** The fair price stays between the book value less 4% and the book value plus 10%. */
export const PREMIUM = { lowest: -0.04, highest: 0.1 } as const;
/** The premium it settles towards over hours of watching, as the sample history's does. */
const USUAL_PREMIUM = 0.02;
/** Their waiting orders stand up to this many quarter dollars from the fair price. */
const FURTHEST_STEPS = 6;
const STEP = 25;
/** Prices on each side of the book they keep it at. */
const LEVELS = { fewest: 5, most: 7 } as const;
/** The waiting orders one sample member keeps, well under the market's limit. */
const MOST_WAITING = 8;
/** After this long without a turn, the fair price starts again from the last trade. */
const FORGET_MS = 10 * 60_000;

/**
 * The bars of shares traded under the chart's six-hour candles, the span a
 * phone shows first, stay in proportion however long someone watches. The
 * newest bar grows at the usual pace to 60% of the tallest of the 45 bars
 * before it (about as many as a phone shows). Then the trades come at least
 * two minutes apart, spread over the rest of the span, and stop at 90% of it
 * until the next span starts, while the waiting orders keep moving. Wherever
 * a span stood when they first traded in it, they may still add 60 shares at
 * the usual pace and 30 more slowly.
 */
const SPAN = { shown: 45, slow: 0.6, full: 0.9, freeShares: 60, slowShares: 30, hours: 6 } as const;
const SLOW_TRADE_GAP_MS = 2 * 60_000;

/** Where the chart's six-hour span holding `$2` starts, as marketCandles counts them: from midnight on SodaPop's calendar. */
const SPAN_START = `(date_trunc('day', $2::timestamptz AT TIME ZONE $3::text)
  + make_interval(hours => (floor(extract(hour FROM $2::timestamptz AT TIME ZONE $3::text) / 6) * 6)::int)) AT TIME ZONE $3::text`;

/**
 * The prices sample members trade at and ask: the fair price's limits around
 * the book value, and as far again as their orders stand from it.
 */
export function sampleBand(bookValueCents: number): { lowCents: number; highCents: number } {
  return {
    lowCents: Math.floor((bookValueCents * (1 + PREMIUM.lowest)) / STEP) * STEP - FURTHEST_STEPS * STEP,
    highCents: Math.ceil((bookValueCents * (1 + PREMIUM.highest)) / STEP) * STEP + FURTHEST_STEPS * STEP,
  };
}

// --- who is watching ----------------------------------------------------------------------------

let lastLook = 0;

/** Someone looked at a market. Called by the routes the trading screen polls; it only notes the time. */
export function noteMarketView(at: number = Date.now()): void {
  if (at > lastLook) lastLook = at;
}

/** When someone last looked at a market, in milliseconds since 1970; 0 if nobody has since the server started. */
export function lastMarketView(): number {
  return lastLook;
}

// --- one turn ---------------------------------------------------------------------------------------

export interface SampleTraderState {
  /** The price their orders gather around. It wanders, and is drawn back towards the book value plus the premium. */
  fairCents: number | null;
  /** The premium over the book value the fair price is drawn back to. It drifts, within PREMIUM. */
  premium: number;
  lastTurnAt: number;
  /** The sample members who trade, found at the first turn. */
  members: AuthUser[] | null;
  /** The six-hour span they trade in: when it starts, the shares traded in it when they first did, and the tallest bar before it. */
  span: { start: string; from: number; tallest: number } | null;
  /** Once the span's bar is tall, the soonest the next trade may be, in milliseconds since 1970. */
  nextTradeAt: number;
}

export function newSampleTraderState(): SampleTraderState {
  return { fairCents: null, premium: 0, lastTurnAt: 0, members: null, span: null, nextTradeAt: 0 };
}

export interface TickOptions {
  /** When the turn happens, in milliseconds since 1970. */
  now?: number;
  /** Numbers from 0 up to 1, as Math.random gives. */
  random?: () => number;
  dailyCap?: number;
}

export type TickResult =
  | {
      acted: false;
      reason:
        | "switched off"
        | "nobody watching"
        | "no practice market"
        | "no sample history"
        | "not trading"
        | "paused"
        | "no sample members"
        | "enough for today"
        | "nothing to do"
        | "refused";
    }
  | { acted: true; action: "trade" | "quote" | "move" | "tidy"; side: OrderSide; priceCents: number; units: number; memberId: string };

const rest = (reason: Extract<TickResult, { acted: false }>["reason"]): TickResult => ({ acted: false, reason });

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** The sample members, leaving out anyone who signs in to the sample site, and anyone on SodaPop's staff. */
async function findSampleMembers(ctx: AppContext): Promise<AuthUser[]> {
  const visitors = new Set<string>([...Object.values(DEMO_ACCOUNTS), ...DEMO_LOGINS.map((login) => login.email)]);
  if (ctx.config.adminEmail) visitors.add(ctx.config.adminEmail);
  const members: AuthUser[] = [];
  for (const email of TRADERS.filter((candidate) => !visitors.has(candidate))) {
    const found = await one(ctx.db, `SELECT id FROM users WHERE email = $1 AND role = 'member'`, [email]);
    const user = found ? await findUserById(ctx.db, found.id) : null;
    if (user) members.push(user);
  }
  return members;
}

interface Waiting {
  id: string;
  userId: string;
  side: OrderSide;
  priceCents: number;
  left: number;
}

/**
 * How the six-hour span the chart's newest bar counts stands against the bars
 * before it (SPAN): trades go at the usual pace ("free"), a few minutes apart
 * ("slow"), or wait for the next span ("full").
 */
async function spanPace(
  db: Queryable,
  offeringId: string,
  state: SampleTraderState,
  now: number,
): Promise<{ pace: "free" | "slow" | "full"; untilFull: number; endsAt: number }> {
  const current = await one(
    db,
    `WITH span AS (SELECT ${SPAN_START} AS start)
     SELECT span.start, (SELECT COALESCE(SUM(units), 0) FROM market_trades WHERE offering_id = $1 AND traded_at >= span.start) AS units
       FROM span`,
    [offeringId, new Date(now), calendarTimeZone()],
  );
  if (!current) return { pace: "free", untilFull: 0, endsAt: now };
  const start = isoRequired(current.start);
  const units = Number(current.units);
  if (state.span?.start !== start) {
    const before = (await marketCandles(db, offeringId, "6h"))
      .filter((candle) => Date.parse(candle.start) < Date.parse(start))
      .slice(-SPAN.shown);
    state.span = { start, from: units, tallest: Math.max(0, ...before.map((candle) => candle.units)) };
    state.nextTradeAt = 0;
  }
  const { from, tallest } = state.span;
  const full = Math.max(Math.floor(tallest * SPAN.full), from + SPAN.freeShares + SPAN.slowShares);
  const slow = Math.max(Math.floor(tallest * SPAN.slow), from + SPAN.freeShares);
  return {
    pace: units >= full ? "full" : units >= slow ? "slow" : "free",
    untilFull: full - units,
    endsAt: Date.parse(start) + SPAN.hours * 3_600_000,
  };
}

/** The book's prices on one side, best first, each with its waiting orders in the order they trade. */
function levelsOf(orders: readonly Waiting[], side: OrderSide): { priceCents: number; orders: Waiting[] }[] {
  const byPrice = new Map<number, Waiting[]>();
  for (const order of orders) if (order.side === side) byPrice.set(order.priceCents, [...(byPrice.get(order.priceCents) ?? []), order]);
  return [...byPrice.entries()]
    .sort(([a], [b]) => (side === "buy" ? b - a : a - b))
    .map(([priceCents, list]) => ({ priceCents, orders: list }));
}

/**
 * One turn of the sample members' trading: at most one action, in Soda Pop's
 * market. Mostly a one-share trade at the best price on the other side, as
 * often as the chart's newest bar of shares traded allows (SPAN); otherwise a
 * waiting order added, moved to where the price is now, or taken away so the
 * book keeps 5 to 7 prices on each side. Time and randomness can be passed in.
 */
export async function sampleTradersTick(ctx: AppContext, state: SampleTraderState, options: TickOptions = {}): Promise<TickResult> {
  const now = options.now ?? Date.now();
  const random = options.random ?? Math.random;
  const { db } = ctx;
  if (!ctx.config.sampleTraders) return rest("switched off");
  if (now - lastLook > WATCH_MS) return rest("nobody watching");
  if (!(await practiceMarketOn(db, ctx.config))) return rest("no practice market");
  if ((await getState(db, "demo_market")) !== true) return rest("no sample history");
  const row = await findOfferingRow(db, { slug: HORSE });
  const day = today(new Date(now));
  const availability = row ? marketAvailability(row, true, day) : null;
  if (!row || !availability?.on || !availability.rule) return rest("not trading");
  if (await currentPause(db, row.id)) return rest("paused");

  state.members ??= await findSampleMembers(ctx);
  const members = state.members;
  if (members.length < 2) return rest("no sample members");
  const ids = members.map((member) => member.id);

  // A trade counts against the day's limit when a sample member's order took it.
  const counted = await one(
    db,
    `SELECT COUNT(*) AS n FROM market_trades
      WHERE offering_id = $1 AND traded_at >= $2 AND traded_at < $3 AND NOT auction
        AND CASE taker_side WHEN 'buy' THEN buyer_user_id ELSE seller_user_id END = ANY($4::uuid[])`,
    [row.id, startOfDayIn(calendarTimeZone(), day), startOfDayIn(calendarTimeZone(), addCalendarDays(day, 1)), ids],
  );
  if (Number(counted?.n ?? 0) >= (options.dailyCap ?? DAILY_CAP)) return rest("enough for today");

  const book = await bookValuePerShare(db, row);
  if (!book || book <= 0) return rest("not trading");
  const band = sampleBand(book);
  const [open, held, last] = await Promise.all([
    db.query(
      `SELECT id, user_id, side, limit_price_cents, units - units_filled AS units_left FROM market_orders
        WHERE offering_id = $1 AND status = 'open' ORDER BY seq`,
      [row.id],
    ),
    db.query(`SELECT user_id, units FROM holdings WHERE offering_id = $1 AND user_id = ANY($2::uuid[])`, [row.id, ids]),
    one(db, `SELECT price_cents FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC, seq DESC LIMIT 1`, [row.id]),
  ]);
  const orders: Waiting[] = open.map((order: Row) => ({
    id: order.id,
    userId: order.user_id,
    side: order.side,
    priceCents: Number(order.limit_price_cents),
    left: Number(order.units_left),
  }));
  const owned = new Map<string, number>(held.map((holding: Row) => [holding.user_id as string, Number(holding.units)] as const));
  const waitingOf = (member: AuthUser) => orders.filter((order) => order.userId === member.id);
  const free = (member: AuthUser) =>
    (owned.get(member.id) ?? 0) - waitingOf(member).reduce((sum, order) => (order.side === "sell" ? sum + order.left : sum), 0);

  // The fair price: drawn back towards the book value plus a premium that drifts within its limits, and wandering.
  const gauss = () => (random() + random() + random() + random() - 2) * Math.sqrt(3);
  if (state.fairCents === null || now - state.lastTurnAt > FORGET_MS) {
    const from = last ? Number(last.price_cents) : book;
    state.premium = clamp(from / book - 1, PREMIUM.lowest, PREMIUM.highest);
    state.fairCents = book * (1 + state.premium);
  }
  state.lastTurnAt = now;
  state.premium = clamp(state.premium + 0.002 * (USUAL_PREMIUM - state.premium) + gauss() * 0.0004, PREMIUM.lowest, PREMIUM.highest);
  const fair = clamp(
    state.fairCents + 0.01 * (book * (1 + state.premium) - state.fairCents) + state.fairCents * 0.0006 * gauss(),
    book * (1 + PREMIUM.lowest),
    book * (1 + PREMIUM.highest),
  );
  state.fairCents = fair;

  // Who may do what. Buyers pass the resale rule's checks as the market will see them; Reed only sells.
  const mayBuy = (member: AuthUser) =>
    member.email !== TRAINER &&
    member.kycStatus === "verified" &&
    (availability.rule!.buyers === "anyone" || member.accreditationStatus !== "not_provided");
  const roomToWait = (member: AuthUser) => waitingOf(member).length < MOST_WAITING;
  /** Mostly the member who holds fewer shares buys and the one who holds more sells; Priya and Reed seldom. */
  const choose = (candidates: AuthUser[], side: OrderSide): AuthUser | undefined => {
    const weighted = candidates.map((member) => {
      const shares = owned.get(member.id) ?? 0;
      const lean = side === "buy" ? 1 / (1 + shares / 100) : 0.25 + shares / 100;
      const seldom = member.email === TRAINER ? 0.08 : member.email === PRIYA ? 0.3 : 1;
      return { member, weight: lean * seldom };
    });
    const total = weighted.reduce((sum, entry) => sum + entry.weight, 0);
    let roll = random() * total;
    for (const entry of weighted) {
      roll -= entry.weight;
      if (roll <= 0) return entry.member;
    }
    return weighted.at(-1)?.member;
  };

  const bids = levelsOf(orders, "buy");
  const asks = levelsOf(orders, "sell");
  const ours = (side: OrderSide) => orders.filter((order) => order.side === side && ids.includes(order.userId));

  /** Place one sample member's order; a refusal ends the turn quietly. Only ever for a sample member. */
  const place = async (member: AuthUser, input: OrderInput): Promise<boolean> => {
    if (!ids.includes(member.id)) return false;
    try {
      await placeOrder(ctx, member, row.id, input, "web");
      return true;
    } catch (error) {
      if (error instanceof HttpError) return false;
      throw error;
    }
  };
  const withdraw = async (order: Waiting): Promise<boolean> => {
    const member = members.find((candidate) => candidate.id === order.userId);
    if (!member) return false;
    try {
      await cancelOrder(ctx, member, order.id);
      return true;
    } catch (error) {
      if (error instanceof HttpError) return false;
      throw error;
    }
  };

  const inBand = (price: number) => price >= band.lowCents && price <= band.highCents;
  const levelsOn = (side: OrderSide) => (side === "buy" ? bids : asks);
  const distance = (order: Waiting) => Math.abs(order.priceCents - fair);
  /** Take an order out of the book as this turn sees it, once it has been cancelled. */
  const forgetOrder = (order: Waiting) => {
    orders.splice(orders.indexOf(order), 1);
    const left = levelsOf(orders, order.side);
    levelsOn(order.side).splice(0, levelsOn(order.side).length, ...left);
  };

  /**
   * A price for a waiting order: from the fair price outwards a quarter dollar at a time, never meeting the other
   * side. Where the book is short of prices, the nearest one nobody waits at; otherwise mostly near the top.
   */
  const priceFor = (side: OrderSide, fillGap: boolean): number | undefined => {
    const top =
      side === "buy"
        ? Math.min(Math.floor(fair / STEP) * STEP, (asks[0]?.priceCents ?? Number.POSITIVE_INFINITY) - STEP)
        : Math.max(Math.ceil(fair / STEP) * STEP, (bids[0]?.priceCents ?? 0) + STEP);
    const choices = Array.from({ length: FURTHEST_STEPS + 1 }, (_, steps) => top + (side === "buy" ? -steps : steps) * STEP).filter(inBand);
    const taken = new Set(levelsOn(side).map((level) => level.priceCents));
    if (fillGap) return choices.find((price) => !taken.has(price)) ?? choices[0];
    let price: number | undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      price = choices[Math.floor(random() * (random() * 0.6 + 0.4) * choices.length)];
      if (price !== undefined && !taken.has(price)) break;
    }
    return price;
  };

  /**
   * A sample member's new waiting order. One who already has as many waiting as they keep takes away the one
   * furthest from the price first: they replace it.
   */
  const addOrder = async (side: OrderSide, price: number, member: AuthUser, wanted: number, moved: boolean): Promise<TickResult> => {
    let action: "quote" | "move" = moved ? "move" : "quote";
    const mine = waitingOf(member);
    if (mine.length >= MOST_WAITING) {
      // An offer to sell they replace with one on the same side, so its shares are free to offer again.
      const sameSide = mine.filter((order) => order.side === side);
      const furthest = [...(sameSide.length > 0 ? sameSide : mine)].sort((a, b) => distance(b) - distance(a))[0]!;
      if (!(await withdraw(furthest))) return rest("refused");
      forgetOrder(furthest);
      action = "move";
    }
    const units = side === "sell" ? Math.min(wanted, free(member)) : wanted;
    if (units < 1) return rest("nothing to do");
    const input: OrderInput =
      side === "buy" ? { side, units, limitPriceCents: price, insiderRole: null } : { side, units, limitPriceCents: price };
    if (!(await place(member, input))) return rest("refused");
    return { acted: true, action, side, priceCents: price, units, memberId: member.id };
  };
  /** Who may add a waiting order on a side: buyers who pass the checks, or sellers with shares not yet offered or an offer to move. */
  const mayWait = (member: AuthUser, side: OrderSide) =>
    side === "buy"
      ? mayBuy(member)
      : free(member) >= 1 || (!roomToWait(member) && waitingOf(member).some((order) => order.side === "sell"));

  // A side short of prices gets a new order at the nearest empty one; one at the fewest, now and then.
  const short = Math.min(bids.length, asks.length);
  if (short < LEVELS.fewest || (short < LEVELS.most && random() < 0.2)) {
    const side: OrderSide = bids.length <= asks.length ? "buy" : "sell";
    const price = priceFor(side, true);
    const member = choose(
      members.filter((candidate) => mayWait(candidate, side)),
      side,
    );
    if (price === undefined || !member) return rest("nothing to do");
    return addOrder(side, price, member, 2 + Math.floor(random() * 7), false);
  }

  // A side with too many prices loses the sample members' order furthest from the top.
  const crowded = bids.length > LEVELS.most ? "buy" : asks.length > LEVELS.most ? "sell" : null;
  if (crowded && random() < 0.5) {
    const furthest = ours(crowded).sort((a, b) => distance(b) - distance(a))[0];
    if (furthest) {
      if (!(await withdraw(furthest))) return rest("refused");
      return {
        acted: true,
        action: "tidy",
        side: crowded,
        priceCents: furthest.priceCents,
        units: furthest.left,
        memberId: furthest.userId,
      };
    }
  }

  // A small trade at the best price on the other side, leaning the way the fair price has moved: one share, and no
  // more often than keeps the newest six-hour bar of shares traded in proportion with the bars before it (SPAN).
  // Otherwise the turn moves a waiting order (below).
  const span = random() < 0.62 ? await spanPace(db, row.id, state, now) : null;
  if (span && (span.pace === "free" || (span.pace === "slow" && now >= state.nextTradeAt))) {
    const mid = (bids[0]!.priceCents + asks[0]!.priceCents) / 2;
    const buying = random() < clamp(0.5 + (0.12 * (fair - mid)) / STEP, 0.15, 0.85);
    const level = buying ? asks[0]! : bids[0]!;
    if (!inBand(level.priceCents)) return rest("nothing to do");
    // It meets the first order waiting at that price, and no further, so it never reaches the member's own.
    const counter = level.orders[0]!;
    const member = choose(
      members.filter(
        (candidate) =>
          candidate.id !== counter.userId &&
          waitingOf(candidate).length < MAX_OPEN_ORDERS_PER_HORSE - 2 &&
          (buying ? mayBuy(candidate) : free(candidate) >= 1),
      ),
      buying ? "buy" : "sell",
    );
    if (!member) return rest("nothing to do");
    // One share: every waiting order has one left, and a seller here has one not yet offered.
    const units = 1;
    const input: OrderInput = buying
      ? { side: "buy", units, limitPriceCents: level.priceCents, insiderRole: null }
      : { side: "sell", units, limitPriceCents: level.priceCents };
    if (!(await place(member, input))) return rest("refused");
    if (span.pace === "slow") {
      // The shares left before the bar is full, spread over the time left in the span, give or take a quarter.
      const gap = Math.max(SLOW_TRADE_GAP_MS, (span.endsAt - now) / Math.max(span.untilFull - 1, 1));
      state.nextTradeAt = now + Math.round(gap * (0.75 + random() * 0.5));
    }
    return { acted: true, action: "trade", side: input.side, priceCents: level.priceCents, units, memberId: member.id };
  }

  // One of their waiting orders moves to where the price is now: one of those furthest from it.
  const theirs = [...ours("buy"), ...ours("sell")].sort((a, b) => distance(b) - distance(a));
  const moving = theirs[Math.floor(random() * Math.min(theirs.length, 3))];
  if (!moving) return rest("nothing to do");
  const owner = members.find((member) => member.id === moving.userId)!;
  if (!(await withdraw(moving))) return rest("refused");
  forgetOrder(moving);
  const price = priceFor(moving.side, random() < 0.5);
  if (price === undefined)
    return { acted: true, action: "tidy", side: moving.side, priceCents: moving.priceCents, units: moving.left, memberId: owner.id };
  return addOrder(moving.side, price, owner, moving.left, true);
}

// --- the timer ----------------------------------------------------------------------------------------

/**
 * Start the sample members' turns: one every 6 to 20 seconds, each after the
 * one before has finished. The timer never keeps the process alive.
 */
export function startSampleTraders(ctx: AppContext): { stop(): void } {
  const state = newSampleTraderState();
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  let lastComplaint = 0;
  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(turn, TURN_MS.least + Math.floor(Math.random() * (TURN_MS.most - TURN_MS.least)));
    timer.unref();
  };
  const turn = async () => {
    timer = null;
    try {
      await sampleTradersTick(ctx, state);
    } catch (error) {
      // Something other than the market saying no, such as the database going away: say so now and then, and go on.
      if (!stopped && Date.now() - lastComplaint > 10 * 60_000) {
        lastComplaint = Date.now();
        console.error("[market] sample members' trading failed", error);
      }
    }
    schedule();
  };
  schedule();
  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}
