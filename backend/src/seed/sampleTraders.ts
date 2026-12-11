/**
 * Sample members who keep trading in Soda Pop's shares while someone watches
 * a market, so the trading screen moves the way a real market's does: a small
 * trade every so often, and waiting orders that follow a price that wanders,
 * a quarter dollar apart on each side, with more shares further out, as in a
 * busy market's book.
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
 * market, and one priced better than the fair price is taken soon, unless it
 * stands far outside the prices they trade at (bargainReach). When the
 * book value jumps (a race result, a payout), their orders left far from the
 * new price are taken away and placed again around it. Whatever the market
 * refuses is skipped until the next turn. SAMPLE_TRADERS=off stops them.
 *
 * Their cancelled orders that never traded are cleared away once a few days
 * old (pruneSampleOrders), so a market watched for months does not fill the
 * database with them.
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
const FURTHEST_STEPS = 16;
const STEP = 25;
/**
 * Prices on each side of the book they keep it at, each a quarter dollar from
 * the next: never fewer than 12 for long, as a rule 14, as many as the sample
 * history leaves (demoMarket.ts), and never more than 15. Only the prices
 * within reach of the fair price count: an order far off, such as the
 * stable's, is not one of the steps.
 */
export const LEVELS = { fewest: 12, usual: 14, most: 15 } as const;
/**
 * The waiting orders one sample member keeps. Ana and Marcus hold both sides
 * between them (Priya has no shares left to offer, and Reed seldom sells), and
 * each stays under the market's limit with room for the trade that takes an
 * order.
 */
const MOST_WAITING = 16;
/** After this long without a turn, the fair price starts again from the last trade. */
const FORGET_MS = 10 * 60_000;
/** A sample member's bid this many quarter dollars above the fair price, or offer as far below it, is out of date. */
const STALE_STEPS = 6;
/** A visitor's order better than the fair price is taken at most this many shares at a time. */
const BARGAIN_SHARES = 10;
/** And only this far beyond the band at most, as a share of its edge (bargainReach). */
const BARGAIN_REACH = 0.1;
/** Their cancelled orders that never traded are cleared away once this old, at most once an hour. */
const PRUNE_AFTER = "3 days";
const PRUNE_EVERY_MS = 60 * 60_000;

/** The shares a waiting order holds `steps` quarter dollars out from the top of its side, the top being the first: more further out. */
export function sharesAtStep(steps: number): number {
  return 2 + Math.round(steps * 0.7);
}

/**
 * The bars of shares traded under the chart's six-hour candles, the span a
 * phone shows first, look like the ones before them however long someone
 * watches. Each span gets a size of its own: a typical bar, the 75th
 * percentile of the 45 bars before it (about as many as a phone shows), times
 * a factor from 0.8 to 1.4. The newest bar grows at the usual pace to 60% of
 * that size; then the trades come at least two minutes apart, spread over the
 * rest of the span, and stop at the size until the next span starts, while the
 * waiting orders keep moving. A span first seen part way through, with shares
 * already traded in it, may still take 60 shares at the usual pace and 30 more
 * slowly. While someone watches from one span to the next, the typical bar is
 * carried over instead of measured again, so it does not creep up on the
 * sample members' own bars. That first look is kept with the platform's state
 * (SPAN_KEY), so a server that restarts, or a second one on the same
 * database, carries on from it instead of starting the count again.
 */
const SPAN = { shown: 45, typical: 0.75, least: 0.8, most: 1.4, slow: 0.6, freeShares: 60, slowShares: 30, hours: 6 } as const;
const SLOW_TRADE_GAP_MS = 2 * 60_000;
export const SPAN_KEY = "sample_traders_span";

/** The bar a span stops at (full), and where the trades there slow down (slow): see SPAN. */
export function spanLimits(span: { from: number; size: number }): { slow: number; full: number } {
  const partWay = span.from > 0;
  return {
    slow: Math.max(Math.floor(span.size * SPAN.slow), partWay ? span.from + SPAN.freeShares : 0),
    full: Math.max(span.size, partWay ? span.from + SPAN.freeShares + SPAN.slowShares : 0),
  };
}

/** A typical bar among `bars` (SPAN.typical); with none, as much as a span first seen part way through may take. */
export function typicalBar(bars: readonly number[]): number {
  if (bars.length === 0) return SPAN.freeShares + SPAN.slowShares;
  const sorted = [...bars].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * SPAN.typical)]!;
}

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

/**
 * The prices at which a visitor's order better than the fair price is taken:
 * the band, and 10% beyond each of its edges. Further off, such as an offer at
 * $1, it waits untaken, so nobody's order puts a price far from the book value
 * on the chart.
 */
export function bargainReach(bookValueCents: number): { lowCents: number; highCents: number } {
  const band = sampleBand(bookValueCents);
  return { lowCents: Math.ceil(band.lowCents * (1 - BARGAIN_REACH)), highCents: Math.floor(band.highCents * (1 + BARGAIN_REACH)) };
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

interface SpanStart {
  start: string;
  /** Shares traded in the span when they first looked at it. */
  from: number;
  /** The typical bar it was measured against (SPAN), carried over to the next span while someone watches. */
  typical: number;
  /** The bar it stops at, before any allowance for a span first seen part way through: the typical bar times a factor. */
  size: number;
}

export interface SampleTraderState {
  /** The price their orders gather around. It wanders, and is drawn back towards the book value plus the premium. */
  fairCents: number | null;
  /** The premium over the book value the fair price is drawn back to. It drifts, within PREMIUM. */
  premium: number;
  lastTurnAt: number;
  /** The sample members who trade, found at the first turn. */
  members: AuthUser[] | null;
  /** The six-hour span they trade in: when it starts, the shares traded in it when they first looked, and its size (SPAN). */
  span: SpanStart | null;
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

/** A span's record as kept, if it is whole. */
function spanRecord(kept: Partial<SpanStart> | null): SpanStart | null {
  return kept &&
    typeof kept.start === "string" &&
    typeof kept.from === "number" &&
    typeof kept.typical === "number" &&
    typeof kept.size === "number"
    ? { start: kept.start, from: kept.from, typical: kept.typical, size: kept.size }
    : null;
}

/**
 * The first look at the six-hour span starting at `start`, when it held
 * `units` shares traded: kept with the platform's state, and taken from there
 * when a server has already looked at this span. When two look at once, the
 * first to record it wins and both go by its record.
 */
async function firstLook(db: Queryable, offeringId: string, start: string, units: number, random: () => number): Promise<SpanStart> {
  const kept = spanRecord(await getState<Partial<SpanStart>>(db, SPAN_KEY));
  if (kept?.start === start) return kept;
  // The span before this one was looked at: someone has been watching, so its typical bar still holds. (Spans are
  // six hours, or five or seven on the days the clocks change.)
  const gap = kept ? Date.parse(start) - Date.parse(kept.start) : Number.POSITIVE_INFINITY;
  const typical =
    kept && gap > 0 && gap <= (SPAN.hours + 1) * 3_600_000
      ? kept.typical
      : typicalBar(
          (await marketCandles(db, offeringId, "6h"))
            .filter((candle) => Date.parse(candle.start) < Date.parse(start))
            .slice(-SPAN.shown)
            .map((candle) => candle.units),
        );
  const look: SpanStart = {
    start,
    from: units,
    typical,
    size: Math.max(1, Math.round(typical * (SPAN.least + random() * (SPAN.most - SPAN.least)))),
  };
  // Only a later span replaces the one recorded.
  const recorded = await db.query(
    `INSERT INTO platform_state (key, value) VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
      WHERE COALESCE((platform_state.value->>'start')::timestamptz < (EXCLUDED.value->>'start')::timestamptz, true)
     RETURNING key`,
    [SPAN_KEY, JSON.stringify(look)],
  );
  if (recorded.length > 0) return look;
  const theirs = spanRecord(await getState<Partial<SpanStart>>(db, SPAN_KEY));
  return theirs?.start === start ? theirs : look;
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
  random: () => number,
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
    state.span = await firstLook(db, offeringId, start, units, random);
    state.nextTradeAt = 0;
  }
  const { slow, full } = spanLimits(state.span);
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
 * book keeps 12 to 15 prices on each side, a quarter dollar apart. Time and
 * randomness can be passed in.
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

  /** The prices on a side within reach of the fair price, where the book's steps are counted. */
  const reached = (side: OrderSide) => levelsOn(side).filter((level) => Math.abs(level.priceCents - fair) <= (FURTHEST_STEPS + 1) * STEP);

  /** The best price a new waiting order on a side may have: at the fair price, and never meeting the other side. */
  const topOf = (side: OrderSide) =>
    side === "buy"
      ? Math.min(Math.floor(fair / STEP) * STEP, (asks[0]?.priceCents ?? Number.POSITIVE_INFINITY) - STEP)
      : Math.max(Math.ceil(fair / STEP) * STEP, (bids[0]?.priceCents ?? 0) + STEP);
  /** The shares that wait at a price: more the further out from the top of its side it is (sharesAtStep). */
  const usualShares = (side: OrderSide, price: number) =>
    sharesAtStep(Math.max(1, 1 + Math.round((side === "buy" ? topOf(side) - price : price - topOf(side)) / STEP)));
  /** As many, give or take one, so the sizes are not all alike. */
  const sharesFor = (side: OrderSide, price: number) => Math.max(1, usualShares(side, price) + Math.round((random() - 0.5) * 2));

  /** Where a new waiting order goes: from the top of its side outwards a quarter dollar at a time, the nearest price nobody waits at. */
  const gapOn = (side: OrderSide): number | undefined => {
    const top = topOf(side);
    const taken = new Set(levelsOn(side).map((level) => level.priceCents));
    for (let steps = 0; steps <= FURTHEST_STEPS; steps += 1) {
      const price = top + (side === "buy" ? -steps : steps) * STEP;
      if (inBand(price) && !taken.has(price)) return price;
    }
    return undefined;
  };

  /**
   * A sample member's new waiting order. One who already has as many waiting as they keep takes away the one
   * furthest from the price first: they replace it.
   */
  const addOrder = async (side: OrderSide, price: number, member: AuthUser, wanted: number, moved: boolean): Promise<TickResult> => {
    let action: "quote" | "move" = moved ? "move" : "quote";
    const mine = waitingOf(member);
    if (mine.length >= MOST_WAITING) {
      // Their order furthest from the price on either side, so a side short of prices gains one even when their orders
      // crowd the other. An offer to sell, when they have no shares not yet offered, replaces one of their offers, so
      // its shares are free to offer again.
      const offers = mine.filter((order) => order.side === "sell");
      const pool = side === "sell" && free(member) < 1 && offers.length > 0 ? offers : mine;
      const furthest = [...pool].sort((a, b) => distance(b) - distance(a))[0]!;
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

  // Their orders left behind when the price moved a long way, as when the book value jumps after a race or a payout:
  // outside the band, or a bid well above the fair price or an offer well below it. One goes each turn, first those
  // in the way of the other side (a bid there would meet such an offer), so the book can form again around the price.
  const wrongSide = (order: Waiting) =>
    order.side === "buy" ? order.priceCents > fair + STALE_STEPS * STEP : order.priceCents < fair - STALE_STEPS * STEP;
  const stale = [...ours("buy"), ...ours("sell")]
    .filter((order) => wrongSide(order) || !inBand(order.priceCents))
    .sort((a, b) => Number(wrongSide(b)) - Number(wrongSide(a)) || distance(b) - distance(a));
  const outdated = stale[0];
  if (outdated && (wrongSide(outdated) || random() < 0.5)) {
    if (!(await withdraw(outdated))) return rest("refused");
    return {
      acted: true,
      action: "tidy",
      side: outdated.side,
      priceCents: outdated.priceCents,
      units: outdated.left,
      memberId: outdated.userId,
    };
  }

  // A side short of prices gets a new order at the nearest empty one: always below the fewest, now and then below the
  // usual. Someone with room for another order places it, so the book gains a price instead of moving one. When the
  // side has no room, as when a visitor's order far from the price stands in its way, the turn goes on below.
  const [bidSteps, askSteps] = [reached("buy").length, reached("sell").length];
  const short = Math.min(bidSteps, askSteps);
  if (short < LEVELS.fewest || (short < LEVELS.usual && random() < 0.2)) {
    const shorter: OrderSide = bidSteps <= askSteps ? "buy" : "sell";
    const other: OrderSide = shorter === "buy" ? "sell" : "buy";
    for (const side of Math.max(bidSteps, askSteps) < LEVELS.fewest ? [shorter, other] : [shorter]) {
      const price = gapOn(side);
      const able = members.filter((candidate) => mayWait(candidate, side));
      const roomy = able.filter(roomToWait);
      const member = choose(roomy.length > 0 ? roomy : able, side);
      if (price !== undefined && member) return addOrder(side, price, member, sharesFor(side, price), false);
    }
  }

  // A side with too many prices loses the sample members' order furthest from the top.
  const crowded = bidSteps > LEVELS.most ? "buy" : askSteps > LEVELS.most ? "sell" : null;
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

  /** A sample member who may take the first order waiting at `level`, buying from it or selling to it. */
  const takerFor = (level: { orders: Waiting[] }, buying: boolean) => {
    const counter = level.orders[0]!;
    return choose(
      members.filter(
        (candidate) =>
          candidate.id !== counter.userId &&
          waitingOf(candidate).length < MAX_OPEN_ORDERS_PER_HORSE - 2 &&
          (buying ? mayBuy(candidate) : free(candidate) >= 1),
      ),
      buying ? "buy" : "sell",
    );
  };
  /** Take the first order waiting at `level`: an order at its price for at most what that order has left, so it meets that one only. */
  const take = async (level: { priceCents: number; orders: Waiting[] }, buying: boolean, member: AuthUser, most: number) => {
    const units = Math.max(1, Math.min(most, level.orders[0]!.left, buying ? most : free(member)));
    const input: OrderInput = buying
      ? { side: "buy", units, limitPriceCents: level.priceCents, insiderRole: null }
      : { side: "sell", units, limitPriceCents: level.priceCents };
    if (!(await place(member, input))) return rest("refused");
    return { acted: true, action: "trade", side: input.side, priceCents: level.priceCents, units, memberId: member.id } as const;
  };

  // A visitor's order priced better than the fair price, an offer below it or a bid above it, is taken soon, a few
  // shares at a time, as it would be in any market: such as what is left of a large sale after it took every bid, or
  // the stable's offer once a win lifts the price past it. Whatever the newest bar of shares traded holds, but only
  // within reach of the band (bargainReach).
  const [bestBid, bestAsk] = [bids[0], asks[0]];
  const reach = bargainReach(book);
  const withinReach = (price: number) => price >= reach.lowCents && price <= reach.highCents;
  const bargain =
    bestAsk && bestAsk.priceCents < fair && withinReach(bestAsk.priceCents) && !ids.includes(bestAsk.orders[0]!.userId)
      ? { level: bestAsk, buying: true }
      : bestBid && bestBid.priceCents > fair && withinReach(bestBid.priceCents) && !ids.includes(bestBid.orders[0]!.userId)
        ? { level: bestBid, buying: false }
        : null;
  if (bargain && random() < 0.7) {
    const member = takerFor(bargain.level, bargain.buying);
    if (member) return take(bargain.level, bargain.buying, member, 1 + Math.floor(random() * BARGAIN_SHARES));
  }

  // A small trade at the best price on the other side, leaning the way the fair price has moved: one share, and no
  // more often than keeps the newest six-hour bar of shares traded in proportion with the bars before it (SPAN).
  // Otherwise the turn moves a waiting order (below).
  const span = random() < 0.62 && (bestBid || bestAsk) ? await spanPace(db, row.id, state, now, random) : null;
  if (span && (span.pace === "free" || (span.pace === "slow" && now >= state.nextTradeAt))) {
    const buying =
      bestBid && bestAsk
        ? random() < clamp(0.5 + (0.12 * (fair - (bestBid.priceCents + bestAsk.priceCents) / 2)) / STEP, 0.15, 0.85)
        : !bestBid;
    const level = buying ? bestAsk! : bestBid!;
    // It meets the first order waiting at that price, and no further, so it never reaches the member's own.
    const member = inBand(level.priceCents) ? takerFor(level, buying) : undefined;
    if (member) {
      // One share: every waiting order has one left, and a seller here has one not yet offered.
      const traded = await take(level, buying, member, 1);
      if (traded.acted && span.pace === "slow") {
        // The shares left before the bar is full, spread over the time left in the span, give or take a quarter.
        const gap = Math.max(SLOW_TRADE_GAP_MS, (span.endsAt - now) / Math.max(span.untilFull - 1, 1));
        state.nextTradeAt = now + Math.round(gap * (0.75 + random() * 0.5));
      }
      return traded;
    }
  }

  // One of their waiting orders moves to where the price is now: the one furthest from it on a side, to the nearest
  // price nobody waits at, so the steps between stay filled. A price left empty inside a side, as when trades take
  // the last shares at its top, is filled first. Otherwise, about half the time, the order whose size is most out of
  // line with how far out it now stands is placed again at its price, with about as many shares as wait there: as
  // the price moves, sizes still grow outwards. Else mostly the furthest on the side further from the price moves.
  const theirs = [...ours("buy"), ...ours("sell")];
  const ownerOf = (order: Waiting) => members.find((member) => member.id === order.userId)!;
  const ends = (["buy", "sell"] as const)
    .map((side) => ours(side).sort((a, b) => distance(b) - distance(a))[0])
    .filter((order): order is Waiting => order !== undefined)
    .sort((a, b) => distance(b) - distance(a));
  const filling = ends.find((order) => {
    const gap = gapOn(order.side);
    return gap !== undefined && (order.side === "buy" ? gap > order.priceCents : gap < order.priceCents);
  });
  const misfit = theirs
    .map((order) => ({ order, usual: usualShares(order.side, order.priceCents) }))
    // An offer to sell grows only as far as its member's shares not yet offered allow.
    .filter(({ order, usual }) => order.side === "buy" || order.left > usual || free(ownerOf(order)) + order.left >= usual)
    .map(({ order, usual }) => ({ order, off: Math.abs(usual - order.left) }))
    .sort((a, b) => b.off - a.off)[0];
  const resize = !filling && misfit !== undefined && misfit.off >= 3 && random() < 0.5;
  const moving = filling ?? (resize ? misfit.order : ends[ends.length > 1 && random() < 0.35 ? 1 : 0]);
  if (!moving) return rest("nothing to do");
  const owner = ownerOf(moving);
  if (!(await withdraw(moving))) return rest("refused");
  forgetOrder(moving);
  const price = resize ? moving.priceCents : gapOn(moving.side);
  if (price === undefined) {
    return { acted: true, action: "tidy", side: moving.side, priceCents: moving.priceCents, units: moving.left, memberId: owner.id };
  }
  return addOrder(moving.side, price, owner, sharesFor(moving.side, price), true);
}

// --- clearing away ----------------------------------------------------------------------------------

/**
 * Clear away the sample members' own cancelled orders that never traded, with
 * the log lines of their placing and cancelling, once they are a few days old
 * (PRUNE_AFTER): every move of a waiting order leaves one, and nobody looks
 * back at them. Orders that traded, and everyone else's, stay. Returns the
 * orders cleared away.
 */
export async function pruneSampleOrders(ctx: AppContext): Promise<number> {
  if (!(await practiceMarketOn(ctx.db, ctx.config))) return 0;
  const ids = (await findSampleMembers(ctx)).map((member) => member.id);
  if (ids.length === 0) return 0;
  const [cleared] = await ctx.db.query(
    `WITH gone AS (
       DELETE FROM market_orders
        WHERE id IN (SELECT id FROM market_orders
                      WHERE user_id = ANY($1::uuid[]) AND status = 'cancelled' AND units_filled = 0 AND closed_at < now() - $2::interval
                      LIMIT 20000)
          AND NOT EXISTS (SELECT 1 FROM market_trades t WHERE t.buy_order_id = market_orders.id OR t.sell_order_id = market_orders.id)
       RETURNING id, created_at, closed_at),
     logged AS (
       DELETE FROM audit_log
        WHERE action IN ('market.order', 'market.cancel') AND actor_user_id = ANY($1::uuid[])
          AND created_at BETWEEN (SELECT MIN(created_at) FROM gone) - interval '1 hour' AND (SELECT MAX(closed_at) FROM gone) + interval '1 hour'
          AND detail->>'orderId' IN (SELECT id::text FROM gone)
       RETURNING id)
     SELECT (SELECT COUNT(*) FROM gone) AS orders, (SELECT COUNT(*) FROM logged) AS lines`,
    [ids, PRUNE_AFTER],
  );
  return Number(cleared?.orders ?? 0);
}

// --- the timer ----------------------------------------------------------------------------------------

/**
 * Start the sample members' turns: one every 6 to 20 seconds, each after the
 * one before has finished, and the clearing away at most once an hour. The
 * timer never keeps the process alive.
 */
export function startSampleTraders(ctx: AppContext): { stop(): void } {
  const state = newSampleTraderState();
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  let lastComplaint = 0;
  let lastPrune = 0;
  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(turn, TURN_MS.least + Math.floor(Math.random() * (TURN_MS.most - TURN_MS.least)));
    timer.unref();
  };
  const turn = async () => {
    timer = null;
    try {
      if (Date.now() - lastPrune >= PRUNE_EVERY_MS) {
        lastPrune = Date.now();
        await pruneSampleOrders(ctx);
      }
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
