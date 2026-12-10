/**
 * The order book and the feed of the latest trades, for the trading screen.
 * The desktop screen shows the book as a ladder (sellers above, buyers below,
 * the spread between); a phone shows it side by side (bids on the left, asks
 * on the right, the best prices first), as the reference screenshots do.
 */

import { useId, useRef, type ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { InsiderKind, MarketDto, MarketLevelDto, MarketOrderDto, MarketTradeDto, OrderSide } from "@sodapop/shared";
import { calendarDateOf, calendarZoneName, count, plural, todayIso, usd2 } from "../../lib/format.ts";
import { cx } from "../ui.tsx";
import { useRowFlash, useWideScreen } from "./common.tsx";

const dollars = (cents: number) => (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Levels shown on each side of the ladder. */
const LEVELS = 11;

/** The viewer's own shares still waiting in the book, by side and price ("buy:9075"). */
function ownWaiting(orders: readonly MarketOrderDto[]): Map<string, number> {
  const mine = new Map<string, number>();
  for (const order of orders) {
    if (order.status !== "open" || order.type !== "limit") continue;
    const key = `${order.side}:${order.limitPriceCents}`;
    mine.set(key, (mine.get(key) ?? 0) + order.units - order.unitsFilled);
  }
  return mine;
}

/** ", 2 of them yours", for screen readers, after a level's size. */
function yoursWords(yours: number, units: number): string {
  if (yours <= 0) return "";
  if (yours >= units) return units === 1 ? ", yours" : ", all of them yours";
  return `, ${count(yours)} of them yours`;
}

/** What a price button in the book says to a screen reader. */
function priceLabel(level: MarketLevelDto, side: OrderSide, yours: number): string {
  return `${usd2(level.priceCents)}, ${plural(level.units, "share")} ${side === "buy" ? "wanted" : "offered"}${yoursWords(yours, level.units)}. Use this price for your order.`;
}

function PanelTitle({ id, children, aside, hidden }: { id: string; children: string; aside?: ReactNode; hidden?: boolean }) {
  // Inside tabs, the tab names the panel and the heading is for screen readers.
  if (hidden)
    return (
      <h2 id={id} className="sr-only">
        {children}
      </h2>
    );
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-term-line px-3 py-2">
      <h2 id={id} className="font-sans text-sm font-semibold tracking-normal">
        {children}
      </h2>
      {aside}
    </div>
  );
}

// --- the ladder, for the desktop screen ------------------------------------------------------------

export function OrderBook({ market, onPrice, titled = true }: { market: MarketDto; onPrice: (cents: number) => void; titled?: boolean }) {
  const headingId = useId();
  const asks = market.asks.slice(0, LEVELS);
  const bids = market.bids.slice(0, LEVELS);
  const most = Math.max(...asks.map((level) => level.units), ...bids.map((level) => level.units), 1);
  const bestBid = bids[0]?.priceCents ?? null;
  const bestAsk = asks[0]?.priceCents ?? null;
  const spread = bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null;
  const last = market.stats.lastPriceCents;
  const previous = market.trades[1]?.priceCents ?? null;
  const mine = ownWaiting(market.viewer.orders);

  const row = (level: MarketLevelDto, side: OrderSide) => {
    const share = Math.max((level.units / most) * 100, 3);
    const yours = mine.get(`${side}:${level.priceCents}`) ?? 0;
    const tint = side === "buy" ? "rgb(43 181 160 / 0.12)" : "rgb(201 74 82 / 0.14)";
    return (
      <tr
        key={`${side}${level.priceCents}`}
        className="group"
        style={{ backgroundImage: `linear-gradient(to left, ${tint} ${share}%, transparent ${share}%)` }}
      >
        <td className="figure py-0 pr-2 pl-3 text-left text-[0.8rem]">{count(level.units)}</td>
        <td className="px-2 py-0 text-right">
          <button
            type="button"
            onClick={() => onPrice(level.priceCents)}
            className={cx(
              "figure -mx-1 cursor-pointer rounded px-1 py-[3px] text-right text-[0.8rem] font-medium hover:bg-paper-deep",
              side === "buy" ? "text-term-buy-text" : "text-term-sell-text",
            )}
            aria-label={priceLabel(level, side, yours)}
          >
            {dollars(level.priceCents)}
          </button>
        </td>
        <td className="figure py-0 pr-3 pl-2 text-right text-[0.8rem] text-ink-soft">
          {yours > 0 ? count(yours) : <span aria-hidden>–</span>}
        </td>
      </tr>
    );
  };

  return (
    <section aria-labelledby={headingId} className="flex min-h-0 flex-col">
      <PanelTitle id={headingId} hidden={!titled} aside={<span className="text-xs text-ink-faint">Pick a price for your order</span>}>
        Order book
      </PanelTitle>
      <table className="w-full border-collapse">
        <thead>
          <tr className="text-[0.7rem] font-semibold text-ink-faint">
            <th scope="col" className="py-1.5 pr-2 pl-3 text-left font-semibold">
              Market size
            </th>
            <th scope="col" className="px-2 py-1.5 text-right font-semibold">
              Price (USD)
            </th>
            <th scope="col" className="py-1.5 pr-3 pl-2 text-right font-semibold">
              My size
            </th>
          </tr>
        </thead>
        <tbody>
          <tr className="sr-only">
            <th scope="rowgroup" colSpan={3}>
              Sellers&rsquo; prices, the best one last
            </th>
          </tr>
          {asks.length === 0 ? (
            <tr>
              <td colSpan={3} className="px-3 py-2 text-xs text-ink-soft">
                Nobody is selling.
              </td>
            </tr>
          ) : (
            [...asks].reverse().map((level) => row(level, "sell"))
          )}
        </tbody>
        <tbody>
          <tr className="border-y border-term-line bg-term-raised">
            <td colSpan={3} className="px-3 py-1.5">
              <span className="flex items-baseline justify-between gap-3">
                <span className="flex items-baseline gap-1.5">
                  <span className="text-xs text-ink-faint">Last</span>
                  <span
                    className={cx(
                      "figure text-sm font-semibold",
                      last !== null && previous !== null && last > previous && "text-term-buy-text",
                      last !== null && previous !== null && last < previous && "text-term-sell-text",
                    )}
                  >
                    {last === null ? "–" : usd2(last)}
                  </span>
                </span>
                <span className="text-xs text-ink-faint">
                  Spread{" "}
                  <span className="figure text-ink-soft">
                    {spread === null ? "–" : `${usd2(spread)} (${((spread / ((bestBid! + bestAsk!) / 2)) * 100).toFixed(2)}%)`}
                  </span>
                </span>
              </span>
            </td>
          </tr>
        </tbody>
        <tbody>
          <tr className="sr-only">
            <th scope="rowgroup" colSpan={3}>
              Buyers&rsquo; prices, the best one first
            </th>
          </tr>
          {bids.length === 0 ? (
            <tr>
              <td colSpan={3} className="px-3 py-2 text-xs text-ink-soft">
                Nobody is bidding.
              </td>
            </tr>
          ) : (
            bids.map((level) => row(level, "buy"))
          )}
        </tbody>
      </table>
      {(market.asks.length > LEVELS || market.bids.length > LEVELS) && (
        <p className="px-3 pt-1.5 text-xs text-ink-faint">The {LEVELS} best prices on each side. The depth chart shows them all.</p>
      )}
    </section>
  );
}

// --- side by side, for a phone ---------------------------------------------------------------------

/**
 * How the side-by-side book divides its width, in percent: each half holds an
 * amount and a price, and the halves meet in the middle, where the depth bars
 * start. The amount is the wider, for its heading.
 */
const AMOUNT_WIDTH = 32;
const PRICE_WIDTH = 50 - AMOUNT_WIDTH;

/**
 * The depth bars: dark tints of the buy and sell colours. Over the page's
 * colour the figures written on them keep at least 5:1 (the sell price on the
 * sell tint is the lowest, at 5.2:1).
 */
const BID_TINT = "rgb(43 181 160 / 0.24)";
const ASK_TINT = "rgb(201 74 82 / 0.32)";

/**
 * Text sizes of the side-by-side book and of the trades on a phone. The
 * reference screenshots set the book smaller than the figures above it: its
 * digits stand about 8.4px tall and its headings' capitals 7px, which this
 * font reaches at about 11.5px and 10px. These sizes are within a pixel of
 * that, at 12px and 11px; a wide screen sets its own (lg:).
 */
const HEAD_TEXT = "text-[0.6875rem]";
const FIGURE_TEXT = "text-xs";

/** A dot by an amount where the viewer's own orders wait. */
function OwnDot() {
  return <span aria-hidden className="mr-1.5 inline-block size-1.5 shrink-0 rounded-full bg-ink align-middle" />;
}

/**
 * The order book side by side: bids on the left, asks on the right, the best
 * prices first and facing each other in the middle, where the bars of depth
 * start. Each price is a button that puts it on the order ticket.
 */
export function PairBook({
  market,
  onPrice,
  levels = 14,
  label,
}: {
  market: MarketDto;
  onPrice: (cents: number) => void;
  levels?: number;
  label?: string;
}) {
  const bids = market.bids.slice(0, levels);
  const asks = market.asks.slice(0, levels);
  const most = Math.max(...bids.map((level) => level.units), ...asks.map((level) => level.units), 1);
  const mine = ownWaiting(market.viewer.orders);
  const yoursAt = (level: MarketLevelDto, side: OrderSide) => mine.get(`${side}:${level.priceCents}`) ?? 0;
  const anyYours = bids.some((level) => yoursAt(level, "buy") > 0) || asks.some((level) => yoursAt(level, "sell") > 0);
  const rows = Math.max(bids.length, asks.length, 1);
  // A level whose amount changed, or that just appeared, glows once in its side's colour.
  const table = useRef<HTMLTableElement>(null);
  const levelKey = (level: MarketLevelDto, side: OrderSide) => `${side}:${level.priceCents}`;
  useRowFlash(table, [
    ...bids.map((level) => [levelKey(level, "buy"), level.units] as const),
    ...asks.map((level) => [levelKey(level, "sell"), level.units] as const),
  ]);
  const glow = (level: MarketLevelDto, side: OrderSide) => ({
    "data-flash": levelKey(level, side),
    "data-flash-tone": side === "buy" ? "up" : "down",
  });

  const amountCell = (level: MarketLevelDto | undefined, side: OrderSide) => {
    if (!level) return <td className="p-0" />;
    const yours = yoursAt(level, side);
    return (
      <td
        {...glow(level, side)}
        className={cx("figure p-0 whitespace-nowrap text-ink", FIGURE_TEXT, side === "buy" ? "pl-4 text-left" : "pr-4 text-right")}
      >
        {yours > 0 && <OwnDot />}
        {count(level.units)}
        {yours > 0 && <span className="sr-only">{yoursWords(yours, level.units)}</span>}
      </td>
    );
  };

  const priceCell = (level: MarketLevelDto | undefined, side: OrderSide) => {
    if (!level) return <td className="p-0" />;
    // The bar's length is a share of the half, measured from the middle; it runs on under the amount.
    const share = Math.max(level.units / most, 0.02);
    return (
      <td {...glow(level, side)} className="relative p-0">
        <span
          aria-hidden
          className={cx("pointer-events-none absolute inset-y-px -z-10", side === "buy" ? "right-0" : "left-0")}
          style={{ width: `${((share * 50) / PRICE_WIDTH) * 100}%`, backgroundColor: side === "buy" ? BID_TINT : ASK_TINT }}
        />
        <button
          type="button"
          onClick={() => onPrice(level.priceCents)}
          aria-label={priceLabel(level, side, yoursAt(level, side))}
          className={cx(
            // Under a finger the price lights up instead of shrinking, so the columns stay still.
            "figure press-tint block h-6 w-full cursor-pointer leading-6 whitespace-nowrap -outline-offset-2 hover:underline",
            FIGURE_TEXT,
            side === "buy" ? "pr-1.5 text-right text-term-buy-text" : "pl-1.5 text-left text-term-sell-text",
          )}
        >
          {dollars(level.priceCents)}
        </button>
      </td>
    );
  };

  const empty = (side: OrderSide) => (
    <td colSpan={2} className="px-4 py-0 text-center text-[0.8125rem] leading-6 text-ink-soft">
      {side === "buy" ? "Nobody is bidding." : "Nobody is selling."}
    </td>
  );

  const head = cx("pt-1.5 pb-1 align-bottom leading-tight font-normal text-ink-faint", HEAD_TEXT);

  return (
    <div>
      <table ref={table} className="isolate w-full table-fixed border-collapse">
        <caption className="sr-only">{label ?? "Order book: bids on the left, asks on the right, best prices first"}</caption>
        <colgroup>
          <col style={{ width: `${AMOUNT_WIDTH}%` }} />
          <col style={{ width: `${PRICE_WIDTH}%` }} />
          <col style={{ width: `${PRICE_WIDTH}%` }} />
          <col style={{ width: `${AMOUNT_WIDTH}%` }} />
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className={cx(head, "pr-0.5 pl-3 text-left")}>
              <span className="sr-only">Bid </span>Amount (shares)
            </th>
            <th scope="col" className={cx(head, "pr-0.5 text-right")}>
              Bid (USD)
            </th>
            <th scope="col" className={cx(head, "pl-0.5 text-left")}>
              Ask (USD)
            </th>
            <th scope="col" className={cx(head, "pr-3 pl-0.5 text-right")}>
              <span className="sr-only">Ask </span>Amount (shares)
            </th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, index) => {
            const bid = bids[index];
            const ask = asks[index];
            return (
              <tr key={index} className="h-6">
                {index === 0 && bids.length === 0 ? (
                  empty("buy")
                ) : (
                  <>
                    {amountCell(bid, "buy")}
                    {priceCell(bid, "buy")}
                  </>
                )}
                {index === 0 && asks.length === 0 ? (
                  empty("sell")
                ) : (
                  <>
                    {priceCell(ask, "sell")}
                    {amountCell(ask, "sell")}
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {(anyYours || market.bids.length > levels || market.asks.length > levels) && (
        <div className="space-y-1 px-4 pt-2.5 text-[0.8125rem] leading-snug text-ink-soft">
          {anyYours && (
            <p className="flex items-center">
              <OwnDot />
              Your own orders are waiting here.
            </p>
          )}
          {(market.bids.length > levels || market.asks.length > levels) && <p>The {levels} best prices on each side.</p>}
        </div>
      )}
    </div>
  );
}

// --- the latest trades -------------------------------------------------------------------------

const INSIDER_WORDS: Record<InsiderKind, string> = {
  stable: "the stable",
  sodapop_staff: "SodaPop staff",
  trainer: "the trainer's side",
  stable_staff: "stable staff",
  vet: "the vet",
  rider: "a rider's side",
  other: "someone who works with the horse",
};

function tradeClock(iso: string): string {
  const zone = calendarZoneName();
  if (calendarDateOf(iso) === todayIso())
    return new Date(iso).toLocaleTimeString("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" });
  return new Date(iso).toLocaleDateString("en-US", { timeZone: zone, month: "short", day: "numeric" });
}

function insiderNote(trade: MarketTradeDto): string | null {
  const notes: string[] = [];
  if (trade.sellerInsider) notes.push(`sold by ${INSIDER_WORDS[trade.sellerInsider]}`);
  if (trade.buyerInsider) notes.push(`bought by ${INSIDER_WORDS[trade.buyerInsider]}`);
  return notes.length > 0 ? notes.join(", ") : null;
}

/**
 * The latest trades, newest first. On the desktop screen they scroll inside
 * their panel; on a phone they run on with the page, the latest forty.
 */
export function TradeFeed({ trades, titled = true }: { trades: readonly MarketTradeDto[]; titled?: boolean }) {
  const wide = useWideScreen();
  const headingId = useId();
  const shown = trades.slice(0, wide ? 60 : 40);
  // A trade that arrives while the screen is open glows once, in the colour of the side that took.
  const table = useRef<HTMLTableElement>(null);
  useRowFlash(
    table,
    shown.map((trade) => [trade.id, 1] as const),
  );
  // A phone sets the trades as it sets the book; the desktop screen keeps them small, in a panel.
  const head = cx("py-1.5 font-normal lg:text-[0.7rem] lg:font-semibold", HEAD_TEXT);
  const cell = cx("py-0 lg:py-[3px] lg:text-[0.8rem]", FIGURE_TEXT);

  return (
    <section aria-labelledby={headingId} className="flex min-h-0 flex-1 flex-col">
      <PanelTitle id={headingId} hidden={!titled}>
        Latest trades
      </PanelTitle>
      {shown.length === 0 ? (
        <p className="px-4 py-3 text-sm text-ink-soft lg:px-3">No trades yet.</p>
      ) : (
        <div
          className="relative lg:min-h-40 lg:flex-1 lg:basis-0 lg:overflow-y-auto"
          // Only a box that scrolls needs to take focus, so a keyboard can scroll it.
          {...(wide ? { tabIndex: 0, role: "region", "aria-label": "Latest trades, newest first" } : {})}
        >
          <table ref={table} className="w-full border-collapse">
            {!wide && <caption className="sr-only">Latest trades, newest first</caption>}
            <thead className="lg:sticky lg:top-0 lg:bg-card">
              <tr className="text-ink-faint">
                <th scope="col" className={cx(head, "pr-2 pl-4 text-left lg:pl-3")}>
                  Price (USD)
                </th>
                <th scope="col" className={cx(head, "px-2 text-right")}>
                  Amount (shares)
                </th>
                <th scope="col" className={cx(head, "pr-4 pl-2 text-right lg:pr-3")}>
                  Time
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((trade) => {
                const note = insiderNote(trade);
                const up = trade.takerSide === "buy";
                const down = trade.takerSide === "sell";
                return (
                  <tr key={trade.id} data-flash={trade.id} data-flash-tone={up ? "up" : down ? "down" : "none"} className="h-6 lg:h-auto">
                    <td className={cx(cell, "pr-2 pl-4 lg:pl-3")}>
                      <span
                        className={cx(
                          "figure inline-flex items-center gap-1 lg:font-medium",
                          up ? "text-term-buy-text" : down ? "text-term-sell-text" : "text-ink-soft",
                        )}
                      >
                        {up ? (
                          <ArrowUp className="size-3" aria-hidden />
                        ) : down ? (
                          <ArrowDown className="size-3" aria-hidden />
                        ) : (
                          <span className="w-3 text-center text-[0.65rem] font-bold" aria-hidden>
                            A
                          </span>
                        )}
                        <span className="sr-only">
                          {up ? "A buyer took an offer at" : down ? "A seller took a bid at" : "Reopening auction at"}
                        </span>
                        {dollars(trade.priceCents)}
                      </span>
                    </td>
                    <td className={cx(cell, "figure px-2 text-right")}>
                      {/* The insider's dot hangs in the gap after the figure, so the figures stay in line. */}
                      <span className="relative">
                        {count(trade.units)}
                        {note && (
                          <span className="absolute left-full ml-0.5 text-term-book-text" title={`Marked: ${note}`}>
                            <span aria-hidden>•</span>
                            <span className="sr-only">, {note}</span>
                          </span>
                        )}
                      </span>
                    </td>
                    <td
                      className={cx(
                        "py-0 pr-4 pl-2 text-right whitespace-nowrap text-ink-soft lg:py-[3px] lg:pr-3 lg:text-[0.75rem]",
                        FIGURE_TEXT,
                      )}
                    >
                      <time dateTime={trade.tradedAt}>{tradeClock(trade.tradedAt)}</time>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-1 border-t border-term-line px-4 py-2 text-xs leading-snug text-ink-faint lg:mt-0 lg:px-3 lg:py-1.5 lg:text-[0.7rem]">
        <ArrowUp className="inline size-3 text-term-buy-text" aria-hidden /> a buyer took an offer ·{" "}
        <ArrowDown className="inline size-3 text-term-sell-text" aria-hidden /> a seller took a bid · A auction ·{" "}
        <span className="text-term-book-text">•</span> an insider
      </p>
    </section>
  );
}
