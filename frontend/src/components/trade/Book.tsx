/**
 * The order book as a ladder (sellers above, buyers below, the spread between)
 * and the feed of the latest trades, for the trading screen.
 */

import { useEffect, useRef, type ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { InsiderKind, MarketDto, MarketLevelDto, MarketTradeDto, OrderSide } from "@sodapop/shared";
import { calendarDateOf, calendarZoneName, count, todayIso, usd2 } from "../../lib/format.ts";
import { cx } from "../ui.tsx";

const dollars = (cents: number) => (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Levels shown on each side of the ladder. */
const LEVELS = 11;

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

export function OrderBook({ market, onPrice, titled = true }: { market: MarketDto; onPrice: (cents: number) => void; titled?: boolean }) {
  const asks = market.asks.slice(0, LEVELS);
  const bids = market.bids.slice(0, LEVELS);
  const most = Math.max(...asks.map((level) => level.units), ...bids.map((level) => level.units), 1);
  const bestBid = bids[0]?.priceCents ?? null;
  const bestAsk = asks[0]?.priceCents ?? null;
  const spread = bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null;
  const last = market.stats.lastPriceCents;
  const previous = market.trades[1]?.priceCents ?? null;

  // The viewer's own waiting shares at each price.
  const mine = new Map<string, number>();
  for (const order of market.viewer.orders) {
    if (order.status !== "open" || order.type !== "limit") continue;
    const key = `${order.side}:${order.limitPriceCents}`;
    mine.set(key, (mine.get(key) ?? 0) + order.units - order.unitsFilled);
  }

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
            aria-label={`${usd2(level.priceCents)}, ${count(level.units)} shares ${side === "buy" ? "wanted" : "offered"}. Use this price for your order.`}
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
    <section aria-labelledby="book-heading" className="flex min-h-0 flex-col">
      <PanelTitle id="book-heading" hidden={!titled} aside={<span className="text-xs text-ink-faint">Pick a price for your order</span>}>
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

export function TradeFeed({ trades, titled = true }: { trades: readonly MarketTradeDto[]; titled?: boolean }) {
  // Trades that arrive while the screen is open glow once.
  const known = useRef<Set<string> | null>(null);
  const isNew = (id: string) => known.current !== null && !known.current.has(id);
  useEffect(() => {
    known.current = new Set(trades.map((trade) => trade.id));
  }, [trades]);
  const shown = trades.slice(0, 60);

  return (
    <section aria-labelledby="trades-heading" className="flex min-h-0 flex-1 flex-col">
      <PanelTitle id="trades-heading" hidden={!titled}>
        Latest trades
      </PanelTitle>
      {shown.length === 0 ? (
        <p className="px-3 py-3 text-sm text-ink-soft">No trades yet.</p>
      ) : (
        <div
          className="relative min-h-40 flex-1 basis-0 overflow-y-auto"
          tabIndex={0}
          role="region"
          aria-label="Latest trades, newest first"
        >
          <table className="w-full border-collapse">
            <thead className="sticky top-0 bg-card">
              <tr className="text-[0.7rem] font-semibold text-ink-faint">
                <th scope="col" className="py-1.5 pr-2 pl-3 text-left font-semibold">
                  Price (USD)
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                  Trade size
                </th>
                <th scope="col" className="py-1.5 pr-3 pl-2 text-right font-semibold">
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
                  <tr key={trade.id} className={cx(isNew(trade.id) && (down ? "flash-down" : "flash-up"))}>
                    <td className="py-[3px] pr-2 pl-3">
                      <span
                        className={cx(
                          "figure inline-flex items-center gap-1 text-[0.8rem] font-medium",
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
                    <td className="figure px-2 py-[3px] text-right text-[0.8rem]">
                      {count(trade.units)}
                      {note && (
                        <span className="ml-1 text-term-book-text" title={`Marked: ${note}`}>
                          <span aria-hidden>•</span>
                          <span className="sr-only">, {note}</span>
                        </span>
                      )}
                    </td>
                    <td className="py-[3px] pr-3 pl-2 text-right text-[0.75rem] whitespace-nowrap text-ink-soft">
                      <time dateTime={trade.tradedAt}>{tradeClock(trade.tradedAt)}</time>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t border-term-line px-3 py-1.5 text-[0.7rem] leading-snug text-ink-faint">
        <ArrowUp className="inline size-3 text-term-buy-text" aria-hidden /> a buyer took an offer ·{" "}
        <ArrowDown className="inline size-3 text-term-sell-text" aria-hidden /> a seller took a bid · A auction ·{" "}
        <span className="text-term-book-text">•</span> an insider
      </p>
    </section>
  );
}
