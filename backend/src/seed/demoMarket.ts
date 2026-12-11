/**
 * Sample trades in Soda Pop's shares, so the practice market and the chart on
 * his page have a history to show.
 *
 * It runs once, on a site showing sample data, including a site seeded before
 * the market existed: the sample stables and horses are loaded only into an
 * empty database, so this keeps its own mark in platform_state. Every trade
 * goes through the same order book the site uses, then is dated back to a time
 * in the past, so each one passed the same checks a member's order does.
 *
 * Months of quiet trading, a few trades on some days, lead up to three busy
 * weeks: from about 7 in the morning to 11 at night in New York, orders that
 * mostly take two prices at once, around a price that wanders the way a
 * market's does. The market is quiet most of the time and busy now and then,
 * with more orders, larger ones and a price that moves further. So the chart
 * has candles with bodies and wicks at every span, and bars of shares traded
 * that are mostly low with a few tall ones. From then on, sample members keep
 * trading while someone watches (sampleTraders.ts).
 *
 * While a run goes on, the mark names it and says when it last finished a
 * step, by the database's clock. Each step (one trade, or one order that takes
 * several prices) is a transaction of its own that first renews that time, so
 * a step is kept whole or not at all, and only the run named in the mark can
 * take one. A step whose orders met any order but its own, such as a member's,
 * is undone whole (members cannot place orders while a run goes on, but one
 * may have been waiting already). A server that stops part way, as one
 * restarted during its first run does, leaves that time to grow old. A later
 * start then takes the run over: it keeps the history made so far and carries
 * on from just after its last trade, from the market as it stands, up to a
 * few minutes ago; then it puts the day's waiting orders in the book and marks
 * the history done, so the sample members trade. One start at a time can hold
 * the run, also with two servers on one database. On the embedded database
 * only one server can have the data open, so a run that this server is not
 * making stopped with the server before, and is taken over at once; on a
 * database server it may be another server's, so it is taken over once it
 * has gone unheard for a few minutes. A run this server gave up on, when a
 * step failed (as when the database connection dropped), is taken over at once
 * by its next try, on either database. Earlier code marked a run "started",
 * with no time; one of those is judged by the market's own record of its
 * latest order.
 */

import { addCalendarDays, startOfDayIn, valueOn, type OrderInput, type OrderSide } from "@sodapop/shared";
import { findUserById, type AuthUser } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { one, type Db, type Queryable } from "../db/index.ts";
import { calendarDate, calendarTimeZone, today } from "../lib/dates.ts";
import { newId } from "../lib/security.ts";
import { findOfferingRow } from "../offerings/read.ts";
import { getState } from "../platform.ts";
import { cancelOrder, currentPause, placeOrder, practiceMarketOn } from "../services/market.ts";
import { loadValueHistory } from "../services/value.ts";
import { DEMO_ACCOUNTS } from "./accounts.ts";
import { LEVELS, sharesAtStep } from "./sampleTraders.ts";

const MARK = "demo_market";
/** A run not heard from for this long stopped part way: the server running it ended. */
const STOPPED_AFTER = "3 minutes";

/** The busy weeks: this many days before today, and today. */
const BUSY_DAYS = 21;
/** The busy hours, in minutes after midnight in New York: about 7 in the morning to 11 at night. */
const BUSY_OPENS = 7 * 60;
const BUSY_CLOSES = 23 * 60;

/** The same sequence every time, so every sample site has the same history. */
function sequence(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

/** Members name round prices: to the quarter dollar. */
const quarter = (cents: number) => Math.max(Math.round(cents / 25) * 25, 25);

// --- the mark -----------------------------------------------------------------------------------------

/** The mark while a run goes on: which run, and when it started and last finished a step. */
interface Run {
  run: string;
  startedAt: string;
  beatAt: string;
}

const isRun = (mark: unknown): mark is Run => typeof mark === "object" && mark !== null && typeof (mark as Run).run === "string";

/** The runs this server is making now. */
const making = new Set<string>();
/** The runs this server began and gave up on when a step failed, as when the database connection dropped: stopped. */
const abandoned = new Set<string>();

/** A new run's mark, named by $2. */
const RUN_MARK = `jsonb_build_object('run', $2::text, 'startedAt', now(), 'beatAt', now())`;

/** Change the mark to `next` (SQL, with `param` as $2) if it is still `seen`. True when this call changed it. */
async function swapMark(db: Queryable, seen: unknown, next: string, param: unknown): Promise<boolean> {
  const changed =
    seen === null
      ? await db.query(`INSERT INTO platform_state (key, value) VALUES ($1, ${next}) ON CONFLICT (key) DO NOTHING RETURNING key`, [
          MARK,
          param,
        ])
      : await db.query(`UPDATE platform_state SET value = ${next} WHERE key = $1 AND value = $3::jsonb RETURNING key`, [
          MARK,
          param,
          JSON.stringify(seen),
        ]);
  return changed.length > 0;
}

/** Mark that there is nothing to make, if the mark is still `seen`. */
const markNothing = (db: Queryable, seen: unknown, why: "no horse to trade" | "no sample members") =>
  swapMark(db, seen, "$2::jsonb", JSON.stringify(why));

/**
 * Whether the run the mark shows stopped part way. One this server gave up on,
 * at once. On the embedded database, which one server at a time has open, any
 * run this server is not making. Otherwise, one not heard from for
 * STOPPED_AFTER; a run of earlier code, marked "started", is judged by the
 * latest order, trade or cancellation in the horse's market.
 */
async function runStopped(db: Db, mark: unknown, offeringId: string | null): Promise<boolean> {
  if (isRun(mark) && abandoned.has(mark.run)) return true;
  if (db.kind === "pglite") return !(isRun(mark) && making.has(mark.run));
  const found = isRun(mark)
    ? await one(
        db,
        `SELECT (value->>'beatAt')::timestamptz < now() - $3::interval AS stopped FROM platform_state WHERE key = $1 AND value->>'run' = $2`,
        [MARK, mark.run, STOPPED_AFTER],
      )
    : await one(
        db,
        `SELECT COALESCE(MAX(created_at) < now() - $2::interval, true) AS stopped
           FROM audit_log WHERE entity_id = $1 AND action IN ('market.order', 'market.trade', 'market.cancel')`,
        [offeringId ?? "", STOPPED_AFTER],
      );
  return found?.stopped === true;
}

/** Thrown in a run that another start has taken over, after this one went unheard for too long. */
class RunTakenOver extends Error {}

/** Thrown to undo a step whose orders met an order that is not its own. */
class MetAnotherOrder extends Error {}

/** Undo the step (MetAnotherOrder) if any of `own` traded with an order outside them. */
async function ownTradesOnly(db: Queryable, own: readonly string[]): Promise<void> {
  const others = await db.query(
    `SELECT 1 FROM market_trades WHERE (buy_order_id = ANY($1::uuid[]) OR sell_order_id = ANY($1::uuid[]))
        AND NOT (buy_order_id = ANY($1::uuid[]) AND sell_order_id = ANY($1::uuid[])) LIMIT 1`,
    [own],
  );
  if (others.length > 0) throw new MetAnotherOrder();
}

/**
 * One step of a run, in a transaction: it first renews the run's mark, and
 * does nothing if the mark names another run. On Postgres the mark's row stays
 * locked until the step is done, so a start taking the run over waits for it.
 */
async function inRun<T>(ctx: AppContext, run: string, work: (step: AppContext) => Promise<T>): Promise<T> {
  return ctx.db.tx(async (tx) => {
    const ours = await tx.query(
      `UPDATE platform_state SET value = jsonb_set(value, '{beatAt}', to_jsonb(now())) WHERE key = $1 AND value->>'run' = $2 RETURNING key`,
      [MARK, run],
    );
    if (ours.length === 0) throw new RunTakenOver();
    return work({ ...ctx, db: joined(ctx.db.kind, tx) });
  });
}

/**
 * The database inside a step's transaction, for code that starts its own, as
 * placing or cancelling an order does: that becomes a savepoint, so a refused
 * order undoes only its own writes, as it would on its own.
 */
function joined(kind: Db["kind"], tx: Queryable): Db {
  let savepoints = 0;
  return {
    kind,
    query: tx.query.bind(tx),
    exec: tx.exec.bind(tx),
    async tx<T>(fn: (inner: Queryable) => Promise<T>): Promise<T> {
      savepoints += 1;
      const name = `seed_step_${savepoints}`;
      await tx.query(`SAVEPOINT ${name}`);
      try {
        const result = await fn(tx);
        await tx.query(`RELEASE SAVEPOINT ${name}`);
        return result;
      } catch (error) {
        await tx.query(`ROLLBACK TO SAVEPOINT ${name}`);
        throw error;
      }
    },
    async close() {
      // The step's transaction ends with the step.
    },
  };
}

/** An order nobody took leaves no trace: it was never a member's order. */
async function forget(db: Queryable, orderId: string): Promise<void> {
  await db.query(`DELETE FROM market_orders WHERE id = $1 AND units_filled = 0`, [orderId]);
  await db.query(`DELETE FROM audit_log WHERE action = 'market.order' AND detail->>'orderId' = $1`, [orderId]);
}

// --- the run --------------------------------------------------------------------------------------------

/** Members' orders are refused with this while a run is not done (demoMarketUnderWay). */
export const SAMPLE_TRADES_UNDER_WAY = "The practice market opens once its sample trades are in, usually within a few minutes.";

/**
 * Whether the mark names a run that is not done: one under way, here or on
 * another server on the same database, or one that stopped part way and has
 * not been taken over yet. A start that finds one looks again now and then
 * (server.ts), and takes it over once it has stopped. Meanwhile members'
 * orders are refused (SAMPLE_TRADES_UNDER_WAY): the run's trades would meet
 * them.
 */
export async function demoMarketUnderWay(db: Queryable): Promise<boolean> {
  const mark = await getState<unknown>(db, MARK);
  return mark === "started" || isRun(mark);
}

/**
 * Make the sample history, or finish one a stopped server began. True when
 * this call put it in place; false when there was nothing to do, nothing to
 * make, or another start holds the run.
 */
export async function seedDemoMarket(ctx: AppContext): Promise<boolean> {
  const { db } = ctx;
  if (!(await practiceMarketOn(db, ctx.config))) return false;
  const mark = await getState<unknown>(db, MARK);
  // Done (true), or nothing to make ("no horse to trade", "no sample members").
  if (mark !== null && mark !== "started" && !isRun(mark)) return false;

  const row = await findOfferingRow(db, { slug: "soda-pop" });
  // A run under way, here or on another server on the same database, is left to go on.
  if (mark !== null && !(await runStopped(db, mark, row?.id ?? null))) return false;
  if (!row || row.status !== "active" || !row.closed_at) {
    await markNothing(db, mark, "no horse to trade");
    return false;
  }
  // A paused market would hold the orders instead of matching them. Try again at the next start.
  if (await currentPause(db, row.id)) return false;

  const person = async (email: string): Promise<AuthUser | null> => {
    const found = await one(db, `SELECT id FROM users WHERE email = $1`, [email]);
    return found ? findUserById(db, found.id) : null;
  };
  const [sam, ana, marcus, priya, reed, dana] = await Promise.all(
    [DEMO_ACCOUNTS.member, "ana@sodapop.test", "marcus@sodapop.test", "priya@sodapop.test", "reed@sodapop.test", DEMO_ACCOUNTS.stable].map(
      person,
    ),
  );
  // Priya is not an accredited investor, and in their first year Soda Pop's shares resell only to those who are.
  const buyers = [sam, ana, marcus].filter((user): user is AuthUser => user != null);
  const members = [ana, marcus, priya, sam].filter((user): user is AuthUser => user != null);
  // The busy weeks are other members' trading: the account visitors sign in with keeps a short history.
  const busyBuyers = [ana, marcus].filter((user): user is AuthUser => user != null);
  if (buyers.length === 0 || members.length < 2) {
    await markNothing(db, mark, "no sample members");
    return false;
  }
  const history = await loadValueHistory(db, row);
  if (!history) return false;

  /** Whether this carries on a run of this server's that failed (runStopped), rather than another server's. */
  const ownRun = isRun(mark) && abandoned.has(mark.run);
  const run = newId();
  if (!(await swapMark(db, mark, RUN_MARK, run))) return false;
  making.add(run);
  const startedAt = Date.now();
  /** One step of this run (inRun). */
  const runStep = <T>(work: (step: AppContext) => Promise<T>) => inRun(ctx, run, work);

  /**
   * Orders waiting in the book today, on both sides of the last price: the
   * other members' at each quarter dollar, more shares at each price further
   * out, as many prices a side as they keep while they trade
   * (sampleTraders.ts). Ana and Marcus take turns at each price, as they do
   * most of the busy weeks' trading; an offer to sell goes to the other one
   * when the first has too few shares left to offer, and is smaller when
   * neither has enough. The member visitors sign in as bids, and the stable
   * offers a few, further off, where the trading does not reach (each once).
   * An order that would meet one already waiting, which can only be a
   * member's, is left out. Then the mark says the history is in, and the
   * sample members start trading.
   */
  const openTheBook = (lastPrice: number) =>
    runStep(async (step) => {
      if (lastPrice > 0) {
        const top = quarter(lastPrice);
        const distances = Array.from({ length: LEVELS.usual }, (_, index) => index + 1);
        const held = await step.db.query(
          `SELECT h.user_id, h.units - COALESCE((SELECT SUM(o.units - o.units_filled) FROM market_orders o
                    WHERE o.offering_id = h.offering_id AND o.user_id = h.user_id AND o.status = 'open' AND o.side = 'sell'), 0) AS free
             FROM holdings h WHERE h.offering_id = $1`,
          [row.id],
        );
        const unoffered = new Map<string, number>(held.map((holding) => [holding.user_id as string, Number(holding.free)] as const));
        const left = (user: AuthUser | null | undefined) => (user ? (unoffered.get(user.id) ?? 0) : 0);
        const offer = (distance: number): [AuthUser | null | undefined, OrderInput] => {
          const wanted = sharesAtStep(distance);
          const [first, second] = distance % 2 === 1 ? [marcus, ana] : [ana, marcus];
          const user = left(first) >= wanted ? first : left(second) >= wanted ? second : left(first) >= left(second) ? first : second;
          const units = Math.min(wanted, left(user));
          if (user) unoffered.set(user.id, left(user) - units);
          return [units > 0 ? user : null, { side: "sell", units, limitPriceCents: top + 25 * distance }];
        };
        // A run of earlier code that stopped just after placing them left these two waiting already.
        const theirs = await step.db.query(`SELECT user_id, side FROM market_orders WHERE offering_id = $1 AND status = 'open'`, [row.id]);
        const unless = (user: AuthUser | null | undefined, side: "buy" | "sell") =>
          user && !theirs.some((order) => order.user_id === user.id && order.side === side) ? user : null;
        const waiting: [AuthUser | null | undefined, OrderInput][] = [
          [unless(sam, "buy"), { side: "buy", units: 2, limitPriceCents: quarter(lastPrice * 0.97), insiderRole: null }],
          ...distances.map((distance): [AuthUser | null | undefined, OrderInput] => [
            distance % 2 === 1 ? ana : marcus,
            { side: "buy", units: sharesAtStep(distance), limitPriceCents: top - 25 * distance, insiderRole: null },
          ]),
          ...distances.map(offer),
          [unless(dana, "sell"), { side: "sell", units: 10, limitPriceCents: quarter(lastPrice * 1.1) }],
        ];
        for (const [user, order] of waiting) {
          if (!user) continue;
          try {
            await step.db.tx(async () => {
              if ((await placeOrder(step, user, row.id, order, "web")).unitsTraded > 0) throw new MetAnotherOrder();
            });
          } catch {
            // Someone who may not take part now simply has no order waiting.
          }
        }
      }
      await step.db.query(`UPDATE platform_state SET value = 'true'::jsonb WHERE key = $1`, [MARK]);
    });

  try {
    /** Where a stopped run's history ends: this run carries on just after it. */
    let stoppedAt: Date | null = null;
    let lastPrice = 0;
    if (mark !== null) {
      // A run of earlier code could stop with orders of the sample members nobody signs in as still waiting: they
      // never were members' orders. (The member visitors sign in as, and the stable, keep theirs.)
      const sampleMembers = [ana, marcus, priya, reed].filter((user): user is AuthUser => user != null);
      await runStep(async (step) => {
        const left = await step.db.query(
          `SELECT id, user_id, units_filled FROM market_orders WHERE offering_id = $1 AND status = 'open' AND user_id = ANY($2::uuid[])`,
          [row.id, sampleMembers.map((user) => user.id)],
        );
        for (const order of left) {
          if (Number(order.units_filled) === 0) await forget(step.db, order.id);
          else await cancelOrder(step, sampleMembers.find((user) => user.id === order.user_id)!, order.id);
        }
      });
      // The history the stopped run made stays as it is; this run goes on from its last trade, at its price.
      const kept = await one(
        db,
        `SELECT price_cents, traded_at FROM market_trades WHERE offering_id = $1 ORDER BY traded_at DESC, seq DESC LIMIT 1`,
        [row.id],
      );
      if (kept) {
        stoppedAt = new Date(kept.traded_at);
        lastPrice = Number(kept.price_cents);
      }
    }

    const races = history.events.filter((event) => event.kind === "race");
    const random = sequence(20_261_210);
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
    /** Close to a bell curve, from the same sequence: mean 0, spread 1. */
    const gauss = () => (random() + random() + random() + random() - 2) * Math.sqrt(3);
    // Reed trains the horse and Dana's stable manages it: their sales are marked as insiders'.

    /**
     * One trade at `price`, dated `at`. One side's order waited in the book and the
     * other side's met it; which one arrived second took the trade.
     */
    const trade = async (
      buyer: AuthUser,
      seller: AuthUser,
      units: number,
      price: number,
      at: Date,
      buyerWaited: boolean,
    ): Promise<boolean> => {
      if (buyer.id === seller.id) return false;
      const bid: OrderInput = { side: "buy", units, limitPriceCents: price, insiderRole: null };
      const ask: OrderInput = { side: "sell", units, limitPriceCents: price };
      const [first, firstOrder, second, secondOrder] = buyerWaited ? [buyer, bid, seller, ask] : [seller, ask, buyer, bid];
      return runStep(async (step) => {
        let waited;
        try {
          waited = await placeOrder(step, first, row.id, firstOrder, "web");
        } catch {
          return false;
        }
        let met;
        try {
          met = await placeOrder(step, second, row.id, secondOrder, "web");
        } catch {
          await forget(step.db, waited.order.id);
          return false;
        }
        await ownTradesOnly(step.db, [waited.order.id, met.order.id]);
        const made = await one(
          step.db,
          `SELECT id, buy_order_id, sell_order_id FROM market_trades WHERE ${buyerWaited ? "buy_order_id" : "sell_order_id"} = $1 ORDER BY seq DESC LIMIT 1`,
          [waited.order.id],
        );
        if (!made) {
          await forget(step.db, waited.order.id);
          return false;
        }
        const placedAt = new Date(at.getTime() - Math.round(2 + random() * 60) * 60_000);
        await step.db.query(`UPDATE market_trades SET traded_at = $2 WHERE id = $1`, [made.id, at]);
        await step.db.query(
          `UPDATE market_orders SET created_at = $2, closed_at = CASE WHEN status = 'open' THEN NULL ELSE $3::timestamptz END WHERE id = $1`,
          [waited.order.id, placedAt, at],
        );
        await step.db.query(
          `UPDATE market_orders SET created_at = $2, closed_at = CASE WHEN status = 'open' THEN NULL ELSE $2::timestamptz END WHERE id = $1`,
          [buyerWaited ? made.sell_order_id : made.buy_order_id, at],
        );
        return true;
      }).catch((error: unknown) => {
        if (error instanceof MetAnotherOrder) return false;
        throw error;
      });
    };

    /**
     * In the busy weeks: orders that other members had waiting a quarter dollar
     * apart, and one member's order that takes them all at `at`, so a trade at
     * each price. A member who may not take part now is left out, and nothing is
     * left waiting afterwards. Returns the trades made, in the order they were.
     */
    const sweep = (
      taker: AuthUser,
      side: OrderSide,
      makers: { user: AuthUser; units: number; priceCents: number }[],
      at: Date,
    ): Promise<{ buyerId: string; sellerId: string; units: number; priceCents: number }[]> =>
      runStep(async (step) => {
        const waiting: { id: string; user: AuthUser }[] = [];
        let units = 0;
        let reach = 0;
        for (const maker of makers) {
          const order: OrderInput =
            side === "buy"
              ? { side: "sell", units: maker.units, limitPriceCents: maker.priceCents }
              : { side: "buy", units: maker.units, limitPriceCents: maker.priceCents, insiderRole: null };
          try {
            const placed = await placeOrder(step, maker.user, row.id, order, "web");
            waiting.push({ id: placed.order.id, user: maker.user });
            units += maker.units;
            reach = maker.priceCents;
          } catch {
            // This member may not trade now.
          }
        }
        if (waiting.length === 0) return [];
        let takerOrderId: string | null = null;
        try {
          const order: OrderInput =
            side === "buy" ? { side, units, limitPriceCents: reach, insiderRole: null } : { side, units, limitPriceCents: reach };
          takerOrderId = (await placeOrder(step, taker, row.id, order, "web")).order.id;
        } catch {
          // Nobody took the waiting orders: they are cleared away below.
        }
        await ownTradesOnly(step.db, takerOrderId ? [...waiting.map((order) => order.id), takerOrderId] : waiting.map((order) => order.id));
        const made = takerOrderId
          ? await step.db.query(
              `UPDATE market_trades SET traded_at = $2 WHERE ${side === "buy" ? "buy_order_id" : "sell_order_id"} = $1
               RETURNING buyer_user_id, seller_user_id, units, price_cents, seq`,
              [takerOrderId, at],
            )
          : [];
        // The waiting orders went in a few minutes before they traded, after the trade before them.
        for (const order of waiting) {
          const placedAt = new Date(at.getTime() - (1 + Math.floor(random() * 6)) * 60_000);
          await step.db.query(
            `UPDATE market_orders SET created_at = $2, closed_at = CASE WHEN status = 'open' THEN NULL ELSE $3::timestamptz END WHERE id = $1`,
            [order.id, placedAt, at],
          );
        }
        if (takerOrderId) {
          waiting.push({ id: takerOrderId, user: taker });
          await step.db.query(
            `UPDATE market_orders SET created_at = $2, closed_at = CASE WHEN status = 'open' THEN NULL ELSE $2::timestamptz END WHERE id = $1`,
            [takerOrderId, at],
          );
        }
        // Whatever did not trade: an order with nothing filled was never placed; one partly filled was cancelled then.
        const left = await step.db.query(
          `SELECT id, user_id, units_filled FROM market_orders WHERE id = ANY($1::uuid[]) AND status = 'open'`,
          [waiting.map((order) => order.id)],
        );
        for (const order of left) {
          if (Number(order.units_filled) === 0) {
            await forget(step.db, order.id);
            continue;
          }
          const owner = waiting.find((candidate) => candidate.id === order.id)!.user;
          await cancelOrder(step, owner, order.id);
          await step.db.query(`UPDATE market_orders SET closed_at = $2 WHERE id = $1`, [order.id, at]);
        }
        return made
          .sort((a, b) => Number(a.seq) - Number(b.seq))
          .map((trade) => ({
            buyerId: trade.buyer_user_id,
            sellerId: trade.seller_user_id,
            units: Number(trade.units),
            priceCents: Number(trade.price_cents),
          }));
      }).catch((error: unknown) => {
        if (error instanceof MetAnotherOrder) return [];
        throw error;
      });

    // The premium over the book value follows his form: a win lifts it, a poor run lowers it. A run that carries on
    // a stopped one starts from the premium its last trade shows.
    const firstDay = stoppedAt ? calendarDate(stoppedAt) : addCalendarDays(calendarDate(row.closed_at), 9);
    const bookOn = (day: string) => valueOn(history.points, day)?.perShareCents ?? history.points[0]!.perShareCents;
    let premium = stoppedAt ? Math.min(Math.max(lastPrice / bookOn(firstDay) - 1, -0.1), 0.2) : 0.03;
    let target = premium;
    const lastDay = today();
    const busyFrom = addCalendarDays(lastDay, -BUSY_DAYS);
    const now = Date.now();
    let trades = 0;

    // The busy weeks' price wanders around the book value plus the premium; each member's shares are kept count of,
    // so nobody offers shares they have already sold.
    let fair = 0;
    const owned = new Map<string, number>();
    const shares = (user: AuthUser) => owned.get(user.id) ?? 0;
    const startingShares = new Map<string, number>();
    /** Of Ana and Marcus, the one who has sold more of what they held when the busy weeks began, most of the time. */
    const lighter = (list: readonly AuthUser[]) => {
      const [first, second] = list;
      if (!first || !second) return first;
      const share = (user: AuthUser) => shares(user) / Math.max(startingShares.get(user.id) ?? 1, 1);
      const [less, more] = share(first) <= share(second) ? [first, second] : [second, first];
      return random() < 0.65 ? less : more;
    };
    const heavier = (list: readonly AuthUser[]) => {
      const choice = lighter(list);
      return list.length === 2 ? list.find((user) => user !== choice)! : choice;
    };
    /**
     * Now and then a seller is Priya, or someone who works with the horse, while they keep a few shares; mostly it is
     * Ana or Marcus.
     */
    const seller = (notThis: AuthUser | null, units: number): AuthUser | undefined => {
      const roll = random();
      const occasional = roll < 0.012 ? dana : roll < 0.03 ? reed : roll < 0.09 ? priya : null;
      if (occasional && occasional.id !== notThis?.id && shares(occasional) >= units + 8) return occasional;
      const regulars = busyBuyers.filter((user) => user.id !== notThis?.id && shares(user) >= units);
      return regulars.length > 1 ? heavier(regulars) : regulars[0];
    };

    /**
     * How busy the market is: set afresh for each six hours, as the chart's
     * six-hour candles count them from midnight in New York, and leaning on the
     * six hours before, so quiet stretches and busy ones each last a while. Most
     * spans are quiet, with an order every half hour or so for a share or two
     * at each price. A busy span brings orders more often, larger ones, and a
     * price that moves further, so the bars of shares traded under the chart
     * are mostly low, with a few tall ones where the price moved hard.
     */
    let mood = 0;
    let heat = 1;
    let heatSpan = "";

    const busyDay = async (day: string, book: number) => {
      if (busyBuyers.length < 2) return;
      if (owned.size === 0) {
        const held = await db.query(`SELECT user_id, units FROM holdings WHERE offering_id = $1`, [row.id]);
        for (const holding of held) owned.set(holding.user_id, Number(holding.units));
        for (const user of busyBuyers) startingShares.set(user.id, shares(user));
      }
      const anchor = book * (1 + premium);
      if (fair === 0) fair = lastPrice > 0 ? lastPrice : anchor;
      const midnight = startOfDayIn(calendarTimeZone(), day).getTime();
      // On a day the clocks change, the hours after 2 in the morning are an hour nearer or further from midnight.
      const shift = startOfDayIn(calendarTimeZone(), addCalendarDays(day, 1)).getTime() - midnight - 86_400_000;
      for (
        let minute = BUSY_OPENS + Math.floor(random() * 12);
        minute < BUSY_CLOSES;
        minute += Math.max(4, Math.round((10 + random() * 44) / heat ** 0.4))
      ) {
        const at = new Date(midnight + shift + minute * 60_000);
        if (at.getTime() > now - 5 * 60_000) break;
        if (stoppedAt && at <= stoppedAt) continue;
        const span = `${day} ${Math.floor(minute / 360)}`;
        if (span !== heatSpan) {
          heatSpan = span;
          mood = 0.6 * mood + 0.8 * gauss();
          heat = Math.exp(0.7 * mood);
        }
        fair += 0.02 * (anchor - fair) + fair * 0.0011 * Math.sqrt(heat) * gauss();
        const buying = random() < 0.5;
        const roll = random();
        const prices = roll < 0.1 ? 1 : roll < 0.9 ? 2 : 3;
        /** The shares at one price: one to three in a quiet span, more in a busy one. */
        const size = () => Math.max(1, Math.round(heat ** 0.9 * (1 + random() * 1.6)));
        // Buyers take the asks just above the price, sellers the bids just below it.
        const first = buying ? Math.ceil((fair + random() * 12) / 25) * 25 : Math.floor((fair - random() * 12) / 25) * 25;
        const makers: { user: AuthUser; units: number; priceCents: number }[] = [];
        let taker: AuthUser | undefined;
        if (buying) {
          taker = lighter(busyBuyers)!;
          const offered = new Map<string, number>();
          for (let step = 0; step < prices; step += 1) {
            const units = size();
            const from = seller(taker, units);
            if (!from || shares(from) - (offered.get(from.id) ?? 0) < units) continue;
            offered.set(from.id, (offered.get(from.id) ?? 0) + units);
            makers.push({ user: from, units, priceCents: first + 25 * step });
          }
        } else {
          const sizes = Array.from({ length: prices }, size);
          const units = sizes.reduce((sum, value) => sum + value, 0);
          taker = seller(null, units + prices);
          if (!taker) continue;
          const bidders = busyBuyers.filter((user) => user.id !== taker!.id);
          let left = Math.min(units, shares(taker));
          for (let step = 0; step < prices && left > 0; step += 1) {
            const units = step === prices - 1 ? left : Math.min(left, sizes[step]!);
            const from = bidders.length > 1 ? lighter(bidders)! : bidders[0];
            if (!from) break;
            makers.push({ user: from, units, priceCents: first - 25 * step });
            left -= units;
          }
        }
        if (makers.length === 0 || !taker || first <= 25 * prices) continue;
        const made = await sweep(taker, buying ? "buy" : "sell", makers, at);
        for (const done of made) {
          owned.set(done.buyerId, (owned.get(done.buyerId) ?? 0) + done.units);
          owned.set(done.sellerId, (owned.get(done.sellerId) ?? 0) - done.units);
          trades += 1;
          lastPrice = done.priceCents;
        }
      }
    };

    for (let day = firstDay; day <= lastDay; day = addCalendarDays(day, 1)) {
      // The server answers requests between days: on the embedded database, whose every step finishes without waiting,
      // a first run would otherwise hold them all for the half minute it takes.
      await new Promise((resolve) => setImmediate(resolve));
      const ranThatDay = races.find((race) => race.date === day);
      if (ranThatDay) {
        const won = ranThatDay.text.startsWith("Won");
        const placedWell = /^(2nd|3rd)/.test(ranThatDay.text);
        target = won ? 0.14 : placedWell ? 0.07 : -0.03;
      }
      const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
      const lately = day >= busyFrom;
      const busy = races.some((race) => race.date < day && race.date >= addCalendarDays(day, -3));
      if (!lately && (weekday === 0 || random() > (busy ? 0.85 : 0.42))) continue;

      premium += 0.18 * (target - premium) + (random() - 0.5) * 0.025;
      target += (0.02 - target) * 0.03;
      const book = bookOn(day);
      if (lately) {
        await busyDay(day, book);
        continue;
      }
      // Before the busy weeks, a few trades a day, at times through the working day in New York.
      const minutes: number[] = [];
      const count = 1 + Math.floor(random() * (busy ? 4 : 2.6));
      for (let index = 0; index < count; index += 1) minutes.push(13 * 60 + Math.floor(random() * 10 * 60));
      minutes.sort((a, b) => a - b);
      let drift = 0;
      for (const minute of minutes) {
        const at = new Date(`${day}T00:00:00Z`);
        at.setUTCMinutes(minute);
        if (at.getTime() > now - 5 * 60_000) break;
        if (stoppedAt && at <= stoppedAt) continue;
        drift += (random() - 0.5) * 0.014 - drift * 0.12;
        const price = quarter(book * (1 + premium + drift + (random() - 0.5) * 0.008));
        const buyer = pick(buyers);
        // Mostly members selling to each other; now and then the stable or the trainer.
        const roll = random();
        const insider = roll < 0.08 ? dana : roll < 0.12 ? reed : null;
        const others = members.filter((user) => user.id !== buyer.id);
        const seller = insider && insider.id !== buyer.id ? insider : pick(others);
        const units = 1 + Math.floor(random() * 6);
        if (await trade(buyer, seller, units, price, at, random() < 0.5)) {
          trades += 1;
          lastPrice = price;
        }
      }
    }

    await openTheBook(lastPrice);
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    console.log(
      stoppedAt
        ? `[seed] finished the sample trades in Soda Pop's shares that ${ownRun ? "this server's last try" : "a stopped server"} began: ${trades} more, in ${seconds} seconds; orders are waiting in the book`
        : `[seed] ${trades} sample trades in Soda Pop's shares (practice market), in ${seconds} seconds`,
    );
    return stoppedAt !== null || trades > 0;
  } catch (error) {
    if (!(error instanceof RunTakenOver)) {
      // Nothing of this run goes on after this: the next try here takes it over at once (runStopped).
      abandoned.add(run);
      throw error;
    }
    console.log("[seed] another server took over the sample trades because this one stopped checking in for a few minutes; this one stops");
    return false;
  } finally {
    making.delete(run);
  }
}
