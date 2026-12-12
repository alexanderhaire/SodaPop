/**
 * Sample members who keep trading in the shares of each sample horse that
 * trades while someone watches a market, so the trading screen moves the way
 * a real market's does: a small trade every so often, and waiting orders that
 * follow a price that wanders, a step of the price apart on each side (a
 * quarter dollar in Soda Pop's market), with more shares further out, as in
 * a busy market's book.
 *
 * Each market is traded on its own (sampleMarkets.ts): its own sample
 * members, its own price, its own count of the day's trades and of the
 * six-hour span's, and its own records in the platform's state. Soda Pop's
 * records keep the names they have always had, so a site that has them
 * carries on; a later horse's have the horse's key added. One timer serves
 * them all: each round of it brings a turn in Soda Pop's market, and in each
 * of the others with a chance of its own, so a quieter market has fewer
 * turns. What follows is true of each market.
 *
 * They act only on a site showing sample data with the practice market on,
 * once the horse's sample history is in (demoMarket.ts), while its market is
 * not paused, and while someone has looked at a market in the last two
 * minutes. The routes the trading screen polls note each look, in memory only.
 *
 * Every order goes through the same order book and the same checks as a
 * member's. Only sample members nobody signs in as take part: never an
 * account offered on the sign-in page or the administrator's. A visitor's own
 * waiting order can trade when a sample member's order meets it, as in any
 * market, but only at a price inside the band they trade in (sampleBand). One
 * priced better than the fair price is taken a few shares at a time while the
 * six-hour span's allowance for that lasts (SPAN_BARGAIN_SHARES), and after
 * that only by the small trades at their usual pace. A sample member never
 * sells into a visitor's bid when that would leave them fewer shares than a
 * floor (FLOOR_SHARES), so one large bid cannot take all they hold.
 *
 * A visitor's order left where a side of the book cannot form around it, a bid
 * above the band or an offer below it, is cancelled once it has stood five
 * minutes (CLEAR_AFTER_MS), with a reason its owner reads among their orders:
 * this is a practice market, and its sample trading has to carry on. When the
 * book value jumps (a race result, a payout), the sample members' own orders
 * left far from the new price are taken away and placed again around it.
 * Whatever the market refuses is skipped until the next turn, and the sample
 * members are looked up afresh before it. SAMPLE_TRADERS=off stops them.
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
import { getState } from "../platform.ts";
import {
  cancelOrder,
  clearOrder,
  currentPause,
  marketAvailability,
  marketCandles,
  placeOrder,
  practiceMarketOn,
} from "../services/market.ts";
import { bookValuePerShare } from "../services/value.ts";
import { DEMO_ACCOUNTS, DEMO_LOGINS } from "./accounts.ts";
import { marketRecordKey, SAMPLE_MARKETS, SODA_POP, sampleMarketRow, type SampleMarket } from "./sampleMarkets.ts";

/**
 * The sample members who trade a horse's shares, none of them an account
 * visitors sign in with: the two who do most of it, the one who trades now
 * and then, and the horse's trainer where they own shares. In Soda Pop's
 * market those are Ana and Marcus; Priya, who is not accredited, so in the
 * shares' first year she only sells; and Reed, who trains the horse, and only
 * ever sells, and seldom.
 */
const tradersOf = (market: SampleMarket): string[] =>
  [...market.cast.regulars, market.cast.occasional, market.cast.trainer].filter((email): email is string => email !== null);

/** A look at a market keeps the sample members trading this long. */
export const WATCH_MS = 2 * 60_000;
/** The time between rounds of the timer, chosen afresh each time. A market's turn does one thing at most. */
export const TURN_MS = { least: 6_000, most: 20_000 };
/** The most trades sample members start in a day in Soda Pop's market; each other market has its own (sampleMarkets.ts). */
export const DAILY_CAP = SODA_POP.traders.dailyCap;
/**
 * The fair price stays between the book value less 4% and the book value plus 10%. The sample history's busy days
 * keep inside the same limits (busyPriceWithin, demoMarket.ts), so the sample members carry on from its last trade.
 */
export const PREMIUM = { lowest: -0.04, highest: 0.1 } as const;
/**
 * The premium it settles towards over hours of watching, as the sample history's does, and the one it starts
 * from when the last trade is no guide (FORGET_MS): Soda Pop's here; each other market has its own.
 */
export const USUAL_PREMIUM = SODA_POP.traders.usualPremium;
/** Their waiting orders stand up to this many steps of the price from the fair price. */
const FURTHEST_STEPS = 16;
/**
 * Prices on each side of the book they keep it at, each a step of the price from
 * the next: never fewer than 12 for long, as a rule 14, as many as the sample
 * history leaves (demoMarket.ts), and never more than 15. Only the prices
 * where one of their own orders waits, within reach of the fair price, count:
 * a visitor's order is not one of the steps, however near the price it stands.
 */
export const LEVELS = { fewest: 12, usual: 14, most: 15 } as const;
/**
 * The waiting orders one sample member keeps in a market. The two who do most
 * of the trading hold both sides between them (in Soda Pop's, Priya has no
 * shares left to offer, and Reed seldom sells), and each stays under the
 * market's limit with room for the trade that takes an order.
 */
const MOST_WAITING = 16;
/**
 * After this long without a turn, the fair price starts again: from the last trade when that price lies within
 * PREMIUM of the book value, and otherwise from the book value plus the usual premium. A trade far from the book
 * value, such as one between two visitors, is no guide to it. One only a few steps of the price past the range
 * (STALE_STEPS) still is: their own trades are a step or two past it while the fair price is at an end of its
 * range, and it starts again from that end.
 */
export const FORGET_MS = 10 * 60_000;
/** A sample member's bid this many steps of the price above the fair price, or offer as far below it, is out of date. */
const STALE_STEPS = 6;
/**
 * A visitor's order better than the fair price, and inside the band, is taken at most this many shares at a time
 * in Soda Pop's market, and in another in proportion to how much trades there (paced).
 */
const BARGAIN_SHARES = 10;
/**
 * And in one six-hour span the sample members' orders take at most this many shares from visitors' waiting orders
 * in such lots, in the same proportion. The count is of the span's trades themselves, so a restart or a second
 * server cannot start it again. Once it is spent, a visitor's order is met only by the small trades at their usual
 * pace (SPAN).
 */
export const SPAN_BARGAIN_SHARES = 30;
/**
 * A sample member never sells into a visitor's bid when that would leave them holding fewer shares than this in
 * all. Their own waiting offers are not held back by it, and neither is buying.
 */
export const FLOOR_SHARES = 40;
/** The sample members are looked up again once the kept list is this old, and at once after the market refuses one of their orders. */
export const MEMBERS_FRESH_MS = 5 * 60_000;
/**
 * A visitor's bid above the band, or offer below it, is cancelled once it has stood this long: nothing of it is
 * ever taken out there, and a side of the book cannot form around it.
 */
export const CLEAR_AFTER_MS = 5 * 60_000;
/** What its owner then reads on it. */
export const CLEARED_REASON =
  "Cancelled: it stood far from the prices this horse trades at. The practice market clears such orders so its sample trading can carry on.";
/** Their cancelled orders that never traded are cleared away once this old, at most once an hour. */
const PRUNE_AFTER = "3 days";
const PRUNE_EVERY_MS = 60 * 60_000;

/**
 * A number of shares that is Soda Pop's market's, in a market where `pace` times as much trades (sampleMarkets.ts):
 * never less than one.
 */
const paced = (shares: number, pace: number): number => Math.max(1, Math.round(shares * pace));

/**
 * The shares a waiting order holds `steps` steps of the price out from the top of its side, the top being the
 * first: more further out. In a market whose book holds `scale` times Soda Pop's, that many times as many.
 */
export function sharesAtStep(steps: number, scale = 1): number {
  return Math.max(1, Math.round((2 + Math.round(steps * 0.7)) * scale));
}

/**
 * The bars of shares traded under the chart's six-hour candles, the span a
 * phone shows first, look like the ones before them however long someone
 * watches. Each span gets a size of its own: a typical bar times a factor from
 * 0.8 to 1.4. The typical bar is measured once, the first time it is needed:
 * the 75th percentile of the 45 six-hour bars before that span (about as many
 * as a phone shows), which are the sample history's. It is kept with the
 * platform's state (TYPICAL_KEY), and every later span goes by the kept
 * figure, whether or not anyone watched in between, so it cannot creep up on
 * the sample members' own bars.
 *
 * A span counts only the shares in trades a sample member's order started, as
 * the day's limit does: what visitors trade between themselves, or take from
 * the sample members' waiting orders, leaves the pace as it was. The count
 * grows at the usual pace to 60% of the span's size; then the trades come at
 * least two minutes apart, spread over the rest of the span, and stop at the
 * size until the next span starts, while the waiting orders keep moving. A
 * span first seen part way through, with such shares already traded in it, may
 * still take 60 shares at the usual pace and 30 more slowly in Soda Pop's
 * market, and in another in proportion to how much trades there (paced). That
 * first look is kept with the platform's state (SPAN_KEY), so a server that
 * restarts, or a second one on the same database, carries on from it instead
 * of starting the count again.
 *
 * Each market has its own two records: Soda Pop's under SPAN_KEY and
 * TYPICAL_KEY themselves, as ever, and a later horse's under those names with
 * the horse's key added (sampleTraderKeys).
 */
const SPAN = { shown: 45, typical: 0.75, least: 0.8, most: 1.4, slow: 0.6, freeShares: 60, slowShares: 30, hours: 6 } as const;
const SLOW_TRADE_GAP_MS = 2 * 60_000;
export const SPAN_KEY = "sample_traders_span";
export const TYPICAL_KEY = "sample_traders_typical";

/** Where a market's first look at its six-hour span, and its typical bar, are kept in the platform's state. */
export function sampleTraderKeys(market: SampleMarket): { span: string; typical: string } {
  return { span: marketRecordKey(SPAN_KEY, market), typical: marketRecordKey(TYPICAL_KEY, market) };
}

/**
 * The bar a span stops at (full), and where the trades there slow down (slow): see SPAN. `pace` is the market's
 * (sampleMarkets.ts): Soda Pop's is 1.
 */
export function spanLimits(span: { from: number; size: number }, pace = 1): { slow: number; full: number } {
  const partWay = span.from > 0;
  const free = paced(SPAN.freeShares, pace);
  return {
    slow: Math.max(Math.floor(span.size * SPAN.slow), partWay ? span.from + free : 0),
    full: Math.max(span.size, partWay ? span.from + free + paced(SPAN.slowShares, pace) : 0),
  };
}

/** A typical bar among `bars` (SPAN.typical); with none, as much as a span first seen part way through may take. */
export function typicalBar(bars: readonly number[], pace = 1): number {
  if (bars.length === 0) return paced(SPAN.freeShares, pace) + paced(SPAN.slowShares, pace);
  const sorted = [...bars].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * SPAN.typical)]!;
}

/** Where the chart's six-hour span holding `$2` starts, as marketCandles counts them: from midnight on SodaPop's calendar. */
const SPAN_START = `(date_trunc('day', $2::timestamptz AT TIME ZONE $3::text)
  + make_interval(hours => (floor(extract(hour FROM $2::timestamptz AT TIME ZONE $3::text) / 6) * 6)::int)) AT TIME ZONE $3::text`;

/**
 * The prices sample members trade at and ask: the fair price's limits around
 * the book value, and as far again as their orders stand from it. Nothing of
 * a visitor's is taken outside it, so nobody's order puts a price far from
 * the book value on the chart through them. It never starts below one step
 * of the price: at a book value of a few dollars no order of theirs is priced
 * at zero or less. `step` is the market's, in cents: Soda Pop's quarter
 * dollar unless another is given.
 */
export function sampleBand(bookValueCents: number, step: number = SODA_POP.step): { lowCents: number; highCents: number } {
  return {
    lowCents: Math.max(step, Math.floor((bookValueCents * (1 + PREMIUM.lowest)) / step) * step - FURTHEST_STEPS * step),
    highCents: Math.ceil((bookValueCents * (1 + PREMIUM.highest)) / step) * step + FURTHEST_STEPS * step,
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

interface SpanStart {
  start: string;
  /** Shares traded in the span when they first looked at it. */
  from: number;
  /** The typical bar it was measured against: the kept figure (TYPICAL_KEY). */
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
  /** The sample members who trade: looked up at the first turn, and again as MEMBERS_FRESH_MS says. */
  members: AuthUser[] | null;
  /** When they were looked up, in milliseconds since 1970. */
  membersAt: number;
  /** The six-hour span they trade in: when it starts, the shares traded in it when they first looked, and its size (SPAN). */
  span: SpanStart | null;
  /** Once the span's bar is tall, the soonest the next trade may be, in milliseconds since 1970. */
  nextTradeAt: number;
}

export function newSampleTraderState(): SampleTraderState {
  return { fairCents: null, premium: 0, lastTurnAt: 0, members: null, membersAt: 0, span: null, nextTradeAt: 0 };
}

export interface TickOptions {
  /** When the turn happens, in milliseconds since 1970. */
  now?: number;
  /** Numbers from 0 up to 1, as Math.random gives. */
  random?: () => number;
  /** The most trades they start in a day, in place of the market's own. */
  dailyCap?: number;
  /** The market the turn is in: Soda Pop's unless another is named. */
  market?: SampleMarket;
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
  | {
      acted: true;
      action: "trade" | "quote" | "move" | "tidy";
      side: OrderSide;
      priceCents: number;
      units: number;
      /** Whose order it was: a sample member's, or, when a far-off order was cleared away, the visitor's. */
      memberId: string;
    };

const rest = (reason: Extract<TickResult, { acted: false }>["reason"]): TickResult => ({ acted: false, reason });

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/**
 * The sample members who trade in `markets`, each once, leaving out anyone who signs in to the sample site, and
 * anyone on SodaPop's staff.
 */
async function findSampleMembers(ctx: AppContext, markets: readonly SampleMarket[]): Promise<AuthUser[]> {
  const visitors = new Set<string>([...Object.values(DEMO_ACCOUNTS), ...DEMO_LOGINS.map((login) => login.email)]);
  if (ctx.config.adminEmail) visitors.add(ctx.config.adminEmail);
  const members: AuthUser[] = [];
  for (const email of [...new Set(markets.flatMap(tradersOf))].filter((candidate) => !visitors.has(candidate))) {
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
  /** When it was placed, in milliseconds since 1970. */
  placedAt: number;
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

/** A typical bar as kept, if it is one a span can be sized by. */
const typicalRecord = (kept: unknown): number | null => (typeof kept === "number" && Number.isFinite(kept) && kept >= 1 ? kept : null);

/**
 * The typical bar every span of a market is sized by (SPAN): the kept figure,
 * or, the first time it is needed, a typical bar among the six-hour bars
 * before the span starting at `start`, which is then kept. When two servers
 * measure at once, the first to record it wins and both go by its figure.
 */
async function keptTypical(db: Queryable, market: SampleMarket, offeringId: string, start: string): Promise<number> {
  const key = sampleTraderKeys(market).typical;
  const kept = typicalRecord(await getState(db, key));
  if (kept !== null) return kept;
  const measured = Math.max(
    1,
    typicalBar(
      (await marketCandles(db, offeringId, "6h"))
        .filter((candle) => Date.parse(candle.start) < Date.parse(start))
        .slice(-SPAN.shown)
        .map((candle) => candle.units),
      market.traders.pace,
    ),
  );
  // Only a figure that is no use, such as one written by hand, is replaced.
  await db.query(
    `INSERT INTO platform_state (key, value) VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
      WHERE NOT (CASE WHEN jsonb_typeof(platform_state.value) = 'number'
                      THEN (platform_state.value #>> '{}')::numeric >= 1 ELSE false END)`,
    [key, JSON.stringify(measured)],
  );
  return typicalRecord(await getState(db, key)) ?? measured;
}

/**
 * The first look at a market's six-hour span starting at `start`, when it
 * held `units` shares in trades the sample members' orders started: kept with
 * the platform's state, and taken from there when a server has already looked
 * at this span. When two look at once, the first to record it wins and both
 * go by its record.
 */
async function firstLook(
  db: Queryable,
  market: SampleMarket,
  offeringId: string,
  start: string,
  units: number,
  random: () => number,
): Promise<SpanStart> {
  const key = sampleTraderKeys(market).span;
  const kept = spanRecord(await getState<Partial<SpanStart>>(db, key));
  if (kept?.start === start) return kept;
  const typical = await keptTypical(db, market, offeringId, start);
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
    [key, JSON.stringify(look)],
  );
  if (recorded.length > 0) return look;
  const theirs = spanRecord(await getState<Partial<SpanStart>>(db, key));
  return theirs?.start === start ? theirs : look;
}

/**
 * How the six-hour span the chart's newest bar counts stands against the bars
 * before it (SPAN): trades go at the usual pace ("free"), a few minutes apart
 * ("slow"), or wait for the next span ("full"). It counts the shares in trades
 * the sample members' orders (`ids`) started, and no others; `fromVisitors`
 * is how many of those shares came from visitors' waiting orders, against the
 * span's allowance for that (SPAN_BARGAIN_SHARES, in the market's proportion).
 */
async function spanPace(
  db: Queryable,
  market: SampleMarket,
  offeringId: string,
  ids: readonly string[],
  state: SampleTraderState,
  now: number,
  random: () => number,
): Promise<{ pace: "free" | "slow" | "full"; untilFull: number; endsAt: number; fromVisitors: number }> {
  const current = await one(
    db,
    `WITH span AS (SELECT ${SPAN_START} AS start),
          theirs AS (
            SELECT trade.units, CASE trade.taker_side WHEN 'buy' THEN trade.seller_user_id ELSE trade.buyer_user_id END AS met
              FROM market_trades trade, span
             WHERE trade.offering_id = $1 AND trade.traded_at >= span.start AND NOT trade.auction
               AND CASE trade.taker_side WHEN 'buy' THEN trade.buyer_user_id ELSE trade.seller_user_id END = ANY($4::uuid[]))
     SELECT span.start,
            (SELECT COALESCE(SUM(units), 0) FROM theirs) AS units,
            (SELECT COALESCE(SUM(units), 0) FROM theirs WHERE NOT (met = ANY($4::uuid[]))) AS from_visitors
       FROM span`,
    [offeringId, new Date(now), calendarTimeZone(), ids],
  );
  // With no count to go by, no lot is taken from a visitor's order.
  if (!current) return { pace: "free", untilFull: 0, endsAt: now, fromVisitors: paced(SPAN_BARGAIN_SHARES, market.traders.pace) };
  const start = isoRequired(current.start);
  const units = Number(current.units);
  if (state.span?.start !== start) {
    state.span = await firstLook(db, market, offeringId, start, units, random);
    state.nextTradeAt = 0;
  }
  const { slow, full } = spanLimits(state.span, market.traders.pace);
  return {
    pace: units >= full ? "full" : units >= slow ? "slow" : "free",
    untilFull: full - units,
    endsAt: Date.parse(start) + SPAN.hours * 3_600_000,
    fromVisitors: Number(current.from_visitors),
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
 * One turn of the sample members' trading in one market, Soda Pop's unless
 * another is named: at most one action. `state` is that market's own, and no
 * other's. First the housekeeping: a visitor's order that has stood too long
 * where a side of the book cannot form around it is cleared away
 * (CLEAR_AFTER_MS). Then mostly a small trade at the best price on the other
 * side (one share in Soda Pop's market), as often as the six-hour span's
 * count of such trades allows (SPAN); otherwise a waiting order added, moved
 * to where the price is now, or taken away so the book keeps 12 to 15 prices
 * of their own on each side, a step of the price apart. Time and randomness
 * can be passed in.
 */
export async function sampleTradersTick(ctx: AppContext, state: SampleTraderState, options: TickOptions = {}): Promise<TickResult> {
  const now = options.now ?? Date.now();
  const random = options.random ?? Math.random;
  const market = options.market ?? SODA_POP;
  /** The step between prices, in cents; the members who seldom trade; and how this market is traded (sampleMarkets.ts). */
  const { step } = market;
  const { trainer, occasional } = market.cast;
  const { pace, lot, usualPremium, wander } = market.traders;
  const { db } = ctx;
  if (!ctx.config.sampleTraders) return rest("switched off");
  if (now - lastLook > WATCH_MS) return rest("nobody watching");
  if (!(await practiceMarketOn(db, ctx.config))) return rest("no practice market");
  if ((await getState(db, market.mark)) !== true) return rest("no sample history");
  const row = await sampleMarketRow(db, market);
  const day = today(new Date(now));
  const availability = row ? marketAvailability(row, true, day) : null;
  if (!row || !availability?.on || !availability.rule) return rest("not trading");
  if (await currentPause(db, row.id)) return rest("paused");

  // The sample members, looked up again once the kept list is five minutes old, and at once after a refusal (below):
  // when one's standing changes, such as their accreditation, they stop acting on what it was.
  if (!state.members || now - state.membersAt > MEMBERS_FRESH_MS) {
    state.members = await findSampleMembers(ctx, [market]);
    state.membersAt = now;
  }
  const members = state.members;
  if (members.length < 2) return rest("no sample members");
  const ids = members.map((member) => member.id);
  /** The market refused one of their orders: the turn ends, and the next looks them up afresh. */
  const refused = (): TickResult => {
    state.members = null;
    return rest("refused");
  };

  const book = await bookValuePerShare(db, row);
  if (!book || book <= 0) return rest("not trading");
  const band = sampleBand(book, step);
  const [open, held, last] = await Promise.all([
    db.query(
      `SELECT id, user_id, side, limit_price_cents, units - units_filled AS units_left, created_at FROM market_orders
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
    placedAt: new Date(order.created_at).getTime(),
  }));

  // Housekeeping. A visitor's order left where a side of the book cannot form around it, a bid above the band or an
  // offer below it, is cancelled once it has stood five minutes: one each turn, the one placed first. Nothing of a
  // visitor's is ever taken out there, so without this one far-off order would stop the sample trading for as long
  // as it stood. The sample history's own two visitor orders go the same way once the book value has moved past them.
  const stray = orders.find(
    (order) =>
      !ids.includes(order.userId) &&
      (order.side === "buy" ? order.priceCents > band.highCents : order.priceCents < band.lowCents) &&
      now - order.placedAt >= CLEAR_AFTER_MS,
  );
  if (stray) {
    if (await clearOrder(ctx, stray.id, CLEARED_REASON)) {
      return { acted: true, action: "tidy", side: stray.side, priceCents: stray.priceCents, units: stray.left, memberId: stray.userId };
    }
    // It traded or was cancelled in the meantime, so it is not in the book any more.
    orders.splice(orders.indexOf(stray), 1);
  }

  // A trade counts against the day's limit when a sample member's order took it.
  const counted = await one(
    db,
    `SELECT COUNT(*) AS n FROM market_trades
      WHERE offering_id = $1 AND traded_at >= $2 AND traded_at < $3 AND NOT auction
        AND CASE taker_side WHEN 'buy' THEN buyer_user_id ELSE seller_user_id END = ANY($4::uuid[])`,
    [row.id, startOfDayIn(calendarTimeZone(), day), startOfDayIn(calendarTimeZone(), addCalendarDays(day, 1)), ids],
  );
  if (Number(counted?.n ?? 0) >= (options.dailyCap ?? market.traders.dailyCap)) return rest("enough for today");

  const owned = new Map<string, number>(held.map((holding: Row) => [holding.user_id as string, Number(holding.units)] as const));
  const waitingOf = (member: AuthUser) => orders.filter((order) => order.userId === member.id);
  const free = (member: AuthUser) =>
    (owned.get(member.id) ?? 0) - waitingOf(member).reduce((sum, order) => (order.side === "sell" ? sum + order.left : sum), 0);

  // The fair price: drawn back towards the book value plus a premium that drifts within its limits, and wandering.
  const gauss = () => (random() + random() + random() + random() - 2) * Math.sqrt(3);
  if (state.fairCents === null || now - state.lastTurnAt > FORGET_MS) {
    // It starts again from the last trade only when that is a price it could have had, or one a few steps of the price
    // past the range, as a trade of their own is while the fair price is at an end of it: then from that end. One
    // far from the book value, as after a trade between two visitors or a jump in the book value, is no guide
    // (FORGET_MS).
    const lastCents = last ? Number(last.price_cents) : null;
    const guide =
      lastCents !== null &&
      lastCents >= book * (1 + PREMIUM.lowest) - STALE_STEPS * step &&
      lastCents <= book * (1 + PREMIUM.highest) + STALE_STEPS * step;
    state.premium = guide ? clamp(lastCents / book - 1, PREMIUM.lowest, PREMIUM.highest) : usualPremium;
    state.fairCents = book * (1 + state.premium);
  }
  state.lastTurnAt = now;
  state.premium = clamp(state.premium + 0.002 * (usualPremium - state.premium) + gauss() * 0.0004, PREMIUM.lowest, PREMIUM.highest);
  const fair = clamp(
    state.fairCents + 0.01 * (book * (1 + state.premium) - state.fairCents) + state.fairCents * wander * gauss(),
    book * (1 + PREMIUM.lowest),
    book * (1 + PREMIUM.highest),
  );
  state.fairCents = fair;

  // Who may do what. Buyers pass the resale rule's checks as the market will see them; the horse's trainer only sells.
  const mayBuy = (member: AuthUser) =>
    member.email !== trainer &&
    member.kycStatus === "verified" &&
    (availability.rule!.buyers === "anyone" || member.accreditationStatus !== "not_provided");
  const roomToWait = (member: AuthUser) => waitingOf(member).length < MOST_WAITING;
  /** Mostly the member who holds fewer shares buys and the one who holds more sells; the occasional member and the trainer seldom. */
  const choose = (candidates: AuthUser[], side: OrderSide): AuthUser | undefined => {
    const weighted = candidates.map((member) => {
      const shares = owned.get(member.id) ?? 0;
      const lean = side === "buy" ? 1 / (1 + shares / 100) : 0.25 + shares / 100;
      const seldom = member.email === trainer ? 0.08 : member.email === occasional ? 0.3 : 1;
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
   * The prices on a side where a sample member's own order waits, within reach of the fair price: the book's steps
   * are counted there. A visitor's order is never one of them, so visitors' orders near the price cannot make the
   * side look full and have the sample members take their own away.
   */
  const reached = (side: OrderSide) =>
    levelsOn(side).filter(
      (level) =>
        Math.abs(level.priceCents - fair) <= (FURTHEST_STEPS + 1) * step && level.orders.some((order) => ids.includes(order.userId)),
    );

  /** The best price a new waiting order on a side may have: at the fair price, and never meeting the other side. */
  const topOf = (side: OrderSide) =>
    side === "buy"
      ? Math.min(Math.floor(fair / step) * step, (asks[0]?.priceCents ?? Number.POSITIVE_INFINITY) - step)
      : Math.max(Math.ceil(fair / step) * step, (bids[0]?.priceCents ?? 0) + step);
  /** The shares that wait at a price: more the further out from the top of its side it is (sharesAtStep). */
  const usualShares = (side: OrderSide, price: number) =>
    sharesAtStep(Math.max(1, 1 + Math.round((side === "buy" ? topOf(side) - price : price - topOf(side)) / step)), market.book.scale);
  /** As many, give or take one (more where the book holds more), so the sizes are not all alike. */
  const sharesFor = (side: OrderSide, price: number) =>
    Math.max(1, usualShares(side, price) + Math.round((random() - 0.5) * 2 * Math.max(1, market.book.scale)));

  /** Where a new waiting order goes: from the top of its side outwards a step of the price at a time, the nearest price nobody waits at. */
  const gapOn = (side: OrderSide): number | undefined => {
    const top = topOf(side);
    const taken = new Set(levelsOn(side).map((level) => level.priceCents));
    for (let steps = 0; steps <= FURTHEST_STEPS; steps += 1) {
      const price = top + (side === "buy" ? -steps : steps) * step;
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
      if (!(await withdraw(furthest))) return refused();
      forgetOrder(furthest);
      action = "move";
    }
    const units = side === "sell" ? Math.min(wanted, free(member)) : wanted;
    if (units < 1) return rest("nothing to do");
    const input: OrderInput =
      side === "buy" ? { side, units, limitPriceCents: price, insiderRole: null } : { side, units, limitPriceCents: price };
    if (!(await place(member, input))) return refused();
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
    order.side === "buy" ? order.priceCents > fair + STALE_STEPS * step : order.priceCents < fair - STALE_STEPS * step;
  const stale = [...ours("buy"), ...ours("sell")]
    .filter((order) => wrongSide(order) || !inBand(order.priceCents))
    .sort((a, b) => Number(wrongSide(b)) - Number(wrongSide(a)) || distance(b) - distance(a));
  const outdated = stale[0];
  if (outdated && (wrongSide(outdated) || random() < 0.5)) {
    if (!(await withdraw(outdated))) return refused();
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
  // side has no room, as while a visitor's order far from the price stands in its way, the turn goes on below.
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
      if (!(await withdraw(furthest))) return refused();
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

  /**
   * The shares a sample member may sell to the waiting bid `counter`: those they have not yet offered, and into a
   * visitor's bid no more than leaves them their floor (FLOOR_SHARES).
   */
  const mayGive = (member: AuthUser, counter: Waiting) =>
    ids.includes(counter.userId) ? free(member) : Math.min(free(member), (owned.get(member.id) ?? 0) - FLOOR_SHARES);
  /** A sample member who may take the first order waiting at `level`, buying from it or selling to it. */
  const takerFor = (level: { orders: Waiting[] }, buying: boolean) => {
    const counter = level.orders[0]!;
    return choose(
      members.filter(
        (candidate) =>
          candidate.id !== counter.userId &&
          waitingOf(candidate).length < MAX_OPEN_ORDERS_PER_HORSE - 2 &&
          (buying ? mayBuy(candidate) : mayGive(candidate, counter) >= 1),
      ),
      buying ? "buy" : "sell",
    );
  };
  /** Take the first order waiting at `level`: an order at its price for at most what that order has left, so it meets that one only. */
  const take = async (level: { priceCents: number; orders: Waiting[] }, buying: boolean, member: AuthUser, most: number) => {
    const counter = level.orders[0]!;
    const units = Math.max(1, Math.min(most, counter.left, buying ? most : mayGive(member, counter)));
    const input: OrderInput = buying
      ? { side: "buy", units, limitPriceCents: level.priceCents, insiderRole: null }
      : { side: "sell", units, limitPriceCents: level.priceCents };
    if (!(await place(member, input))) return refused();
    return { acted: true, action: "trade", side: input.side, priceCents: level.priceCents, units, memberId: member.id } as const;
  };

  /** How the six-hour span stands, read at most once a turn. */
  let spanRead: ReturnType<typeof spanPace> | null = null;
  const spanNow = () => (spanRead ??= spanPace(db, market, row.id, ids, state, now, random));

  // A visitor's order priced better than the fair price, an offer below it or a bid above it, and inside the band,
  // is taken a few shares at a time, as it would be in any market: such as the stable's offer once a win lifts the
  // price past it. Such lots have an allowance for each six-hour span (SPAN_BARGAIN_SHARES), whatever the span's
  // own count holds; once it is spent the order is met only by the small trades below, at their pace. Outside the
  // band nothing of a visitor's is taken at all: there it is cleared away instead (the housekeeping above).
  const [bestBid, bestAsk] = [bids[0], asks[0]];
  const bargain =
    bestAsk && bestAsk.priceCents < fair && inBand(bestAsk.priceCents) && !ids.includes(bestAsk.orders[0]!.userId)
      ? { level: bestAsk, buying: true }
      : bestBid && bestBid.priceCents > fair && inBand(bestBid.priceCents) && !ids.includes(bestBid.orders[0]!.userId)
        ? { level: bestBid, buying: false }
        : null;
  if (bargain && random() < 0.7) {
    const allowed = paced(SPAN_BARGAIN_SHARES, pace) - (await spanNow()).fromVisitors;
    const member = allowed > 0 ? takerFor(bargain.level, bargain.buying) : undefined;
    if (member) {
      return take(bargain.level, bargain.buying, member, Math.min(allowed, 1 + Math.floor(random() * paced(BARGAIN_SHARES, pace))));
    }
  }

  // A small trade at the best price on the other side, leaning the way the fair price has moved: one share in Soda
  // Pop's market, up to the market's lot in another, and no more often than keeps the six-hour span's count of such
  // shares in proportion with the bars before it (SPAN). Otherwise the turn moves a waiting order (below).
  const span = random() < 0.62 && (bestBid || bestAsk) ? await spanNow() : null;
  if (span && (span.pace === "free" || (span.pace === "slow" && now >= state.nextTradeAt))) {
    const buying =
      bestBid && bestAsk
        ? random() < clamp(0.5 + (0.12 * (fair - (bestBid.priceCents + bestAsk.priceCents) / 2)) / step, 0.15, 0.85)
        : !bestBid;
    const level = buying ? bestAsk! : bestBid!;
    // It meets the first order waiting at that price, and no further, so it never reaches the member's own.
    const member = inBand(level.priceCents) ? takerFor(level, buying) : undefined;
    if (member) {
      // One share, or a few where the market's lot is more: every waiting order has one left, and a seller here has
      // one they may sell to it; neither gives more than it has.
      const traded = await take(level, buying, member, lot > 1 ? 1 + Math.floor(random() * lot) : 1);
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
  // Out of line by three shares in Soda Pop's book, and by as much in proportion where the book holds more or fewer.
  const resize = !filling && misfit !== undefined && misfit.off >= Math.max(2, Math.round(3 * market.book.scale)) && random() < 0.5;
  const moving = filling ?? (resize ? misfit.order : ends[ends.length > 1 && random() < 0.35 ? 1 : 0]);
  if (!moving) return rest("nothing to do");
  const owner = ownerOf(moving);
  if (!(await withdraw(moving))) return refused();
  forgetOrder(moving);
  const price = resize ? moving.priceCents : gapOn(moving.side);
  if (price === undefined) {
    return { acted: true, action: "tidy", side: moving.side, priceCents: moving.priceCents, units: moving.left, memberId: owner.id };
  }
  return addOrder(moving.side, price, owner, sharesFor(moving.side, price), true);
}

// --- every market's turn ------------------------------------------------------------------------------

/** Each market's own state, by its horse's key (sampleMarkets.ts). */
export type SampleTraderStates = Map<string, SampleTraderState>;

export function newSampleTraderStates(): SampleTraderStates {
  return new Map(SAMPLE_MARKETS.map((market) => [market.key, newSampleTraderState()]));
}

/**
 * One round of the timer: a turn in Soda Pop's market, and in each of the
 * others with the chance its settings give, so a quieter market has fewer;
 * one market after another, each with its own state and its own records.
 * The answer is what was done in each market that had a turn, by the horse's
 * key. A market whose turn fails does not take the others' away: the first
 * failure is thrown once all have had theirs.
 */
export async function sampleTradersRound(
  ctx: AppContext,
  states: SampleTraderStates,
  options: Omit<TickOptions, "market"> = {},
): Promise<Map<string, TickResult>> {
  const random = options.random ?? Math.random;
  const results = new Map<string, TickResult>();
  const failures: unknown[] = [];
  for (const market of SAMPLE_MARKETS) {
    if (market.traders.turn < 1 && random() >= market.traders.turn) continue;
    let state = states.get(market.key);
    if (!state) {
      state = newSampleTraderState();
      states.set(market.key, state);
    }
    try {
      results.set(market.key, await sampleTradersTick(ctx, state, { ...options, market }));
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) throw failures[0];
  return results;
}

// --- clearing away ----------------------------------------------------------------------------------

/**
 * Clear away the sample members' own cancelled orders that never traded, in
 * every market, with the log lines of their placing and cancelling, once they
 * are a few days old (PRUNE_AFTER): every move of a waiting order leaves one,
 * and nobody looks back at them. Orders that traded, and everyone else's,
 * stay. The answer is the number of orders cleared away.
 */
export async function pruneSampleOrders(ctx: AppContext): Promise<number> {
  if (!(await practiceMarketOn(ctx.db, ctx.config))) return 0;
  const ids = (await findSampleMembers(ctx, SAMPLE_MARKETS)).map((member) => member.id);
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
 * Start the sample members' turns, on one timer for every market: a round
 * every 6 to 20 seconds, each after the one before has finished
 * (sampleTradersRound), and the clearing away at most once an hour. The timer
 * never keeps the process alive.
 */
export function startSampleTraders(ctx: AppContext): { stop(): void } {
  const states = newSampleTraderStates();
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
      await sampleTradersRound(ctx, states);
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
