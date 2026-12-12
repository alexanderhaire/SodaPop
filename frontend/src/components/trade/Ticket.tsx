/**
 * The order ticket on the trading screen: buy or sell, a limit or a market
 * order, how many shares, and what the order would do against the book as it
 * stands, before it is sent.
 */

import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { useLocation } from "react-router";
import {
  INSIDER_ROLES,
  MARKET_ORDER_BAND_BPS,
  MARKET_ORDER_REFERENCE_BAND_BPS,
  marketOrderLimit,
  marketOrderTooFar,
  sweepBook,
  type InsiderRole,
  type MarketDto,
  type MarketOrderDto,
  type OfferingDetailDto,
  type OrderInput,
  type OrderSide,
  type OrderType,
} from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { plural, usd2 } from "../../lib/format.ts";
import { useSave, useSession } from "../../lib/session.tsx";
import { withNext } from "../member/next.ts";
import { cx, ErrorNotice, LinkButton, MoneyField, Notice, NumberField, SelectField } from "../ui.tsx";

export interface TicketState {
  side: OrderSide;
  type: OrderType;
  priceCents: number | null;
  /** Set once the member types or picks a price, so the book no longer suggests one when they change side. */
  priceChosen: boolean;
}

const INSIDER_CHOICES: { value: InsiderRole | "no" | ""; label: string }[] = [
  { value: "", label: "Choose an answer" },
  { value: "no", label: "No" },
  ...Object.entries(INSIDER_ROLES).map(([value, label]) => ({ value: value as InsiderRole, label })),
];

const BAND = `${MARKET_ORDER_BAND_BPS / 100}%`;
const FAR = `${MARKET_ORDER_REFERENCE_BAND_BPS / 100}%`;

/** A price the book suggests for a side: what it would trade against now. */
export function suggestedPrice(market: MarketDto, side: OrderSide): number | null {
  const best = side === "buy" ? market.asks[0]?.priceCents : market.bids[0]?.priceCents;
  return best ?? market.stats.lastPriceCents ?? market.bookValuePerShareCents;
}

function Line({ label, children, strong }: { label: string; children: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5">
      <dt className="text-ink-soft">{label}</dt>
      <dd className={cx("figure text-right", strong && "font-semibold")}>{children}</dd>
    </div>
  );
}

function outcome(order: MarketOrderDto, unitsTraded: number, paused: boolean): string {
  const verb = order.side === "buy" ? "Bought" : "Sold";
  // One share has a price, not an average.
  const average = order.averagePriceCents === null ? "" : ` at ${usd2(order.averagePriceCents)}${unitsTraded === 1 ? "" : " on average"}`;
  if (unitsTraded > 0 && order.status === "filled") return `${verb} ${plural(unitsTraded, "share")}${average}.`;
  if (unitsTraded > 0 && order.status === "cancelled")
    return `${verb} ${plural(unitsTraded, "share")}${average}. ${order.cancelReason ?? ""}`.trim();
  if (unitsTraded > 0) {
    const rest = order.units - order.unitsFilled;
    return `${unitsTraded} of ${plural(order.units, "share")} traded${average}. ${rest === 1 ? "The other share waits" : `The other ${rest} wait`} in the book.`;
  }
  if (order.status === "cancelled") return order.cancelReason ?? "Nothing traded, and the order was cancelled.";
  return paused ? "Your order is waiting for trading to reopen." : "Your order is waiting in the book until someone matches it.";
}

export function Ticket({
  offering,
  market,
  state,
  onState,
  roomy = false,
}: {
  offering: OfferingDetailDto;
  market: MarketDto;
  state: TicketState;
  onState: (next: Partial<TicketState>) => void;
  /** In a card of its own on a wide screen: more room around it, and the order it would place as its title. */
  roomy?: boolean;
}) {
  const { ready } = useSession();
  const location = useLocation();
  const resultId = useId();
  const { viewer } = market;
  const { side, type, priceCents } = state;
  const horse = offering.horse.name;
  const bestBid = market.bids[0]?.priceCents ?? null;
  const bestAsk = market.asks[0]?.priceCents ?? null;
  const mid = bestBid !== null && bestAsk !== null ? Math.round((bestBid + bestAsk) / 2) : null;
  const paused = market.state === "paused";

  const [units, setUnits] = useState<number | null>(1);
  // People already known to work with the horse are not asked again.
  const knownRole = viewer.insider && viewer.insider !== "stable" && viewer.insider !== "sodapop_staff" ? viewer.insider : null;
  const askInsider = viewer.insider !== "stable" && viewer.insider !== "sodapop_staff";
  const [insider, setInsider] = useState<InsiderRole | "no" | "">(knownRole ?? "");
  const [placed, setPlaced] = useState<{ order: MarketOrderDto; unitsTraded: number; paused: boolean } | null>(null);

  const place = useSave((input: OrderInput) =>
    api.post<{ order: MarketOrderDto; unitsTraded: number }>(`/offerings/${offering.id}/orders`, input),
  );

  // A different side is a different order: the last one's result and error go.
  useEffect(() => {
    setPlaced(null);
    place.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [side]);

  // The price is taken from the book once, when the ticket opens with none (and again when the member changes side or
  // taps a price in the book), and never changes by itself after that, so it stays put while the member fills in the rest.
  const missingPrice = !state.priceChosen && priceCents === null && suggestedPrice(market, side) !== null;
  useEffect(() => {
    if (missingPrice) onState({ priceCents: suggestedPrice(market, side) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingPrice]);

  const blocked = side === "buy" ? viewer.buyBlocked : viewer.sellBlocked;
  const free = Math.max(viewer.unitsOwned - viewer.unitsOffered, 0);
  const maxUnits = side === "sell" ? free : viewer.roomToBuy;
  const tooMany = units !== null && maxUnits !== null && units > maxUnits;
  const noRoom = side === "sell" ? "All your shares are already in waiting orders." : "You cannot buy more shares in this horse now.";
  const needsAnswer = side === "buy" && askInsider && insider === "";

  // What the order would meet now. The book can change before it arrives.
  const opposite = side === "buy" ? market.asks : market.bids;
  const best = opposite[0]?.priceCents ?? null;
  const band = best === null ? null : marketOrderLimit(side, best);
  const reach = type === "market" ? band : priceCents;
  // Whether the shares this order would take, best price first, come to one of the viewer's own orders. The
  // book does not say whose order comes first at a price, so a price the viewer also waits at counts as theirs.
  // Nothing trades while trading is paused, so then any of theirs within reach is in the way.
  const mine = new Set(
    viewer.orders.filter((order) => order.status === "open" && order.side !== side).map((order) => order.limitPriceCents),
  );
  const firstMine = opposite.findIndex((level) => mine.has(level.priceCents));
  const ownInTheWay = ((): { priceCents: number; before: number } | null => {
    if (reach === null || units === null || units <= 0 || firstMine === -1) return null;
    const level = opposite[firstMine]!;
    if (side === "buy" ? level.priceCents > reach : level.priceCents < reach) return null;
    const before = paused ? 0 : opposite.slice(0, firstMine).reduce((sum, ahead) => sum + ahead.units, 0);
    return before >= units ? null : { priceCents: level.priceCents, before };
  })();
  // What the order would trade now: with other members only. While trading is paused that is nothing: every order
  // waits, and trades at one price when trading reopens.
  const others = firstMine === -1 ? opposite : opposite.slice(0, firstMine);
  const sweep =
    !paused && units !== null && units > 0 && reach !== null && reach > 0 ? sweepBook(side, others, units, reach) : null;

  // A market order is measured against the last price as well: one far-off order alone in the book is not taken.
  const measure =
    market.stats.lastPriceCents !== null
      ? { cents: market.stats.lastPriceCents, words: "the last price" }
      : market.bookValuePerShareCents !== null
        ? { cents: market.bookValuePerShareCents, words: "the value on the books" }
        : null;
  const tooFar = type === "market" && best !== null && measure !== null && marketOrderTooFar(side, best, measure.cents);
  const marketRefused = type === "market" && (paused || best === null || tooFar);
  const canSend =
    !blocked &&
    !marketRefused &&
    units !== null &&
    units > 0 &&
    !tooMany &&
    !needsAnswer &&
    (type === "market" || (priceCents !== null && priceCents > 0));

  const submit = () => {
    if (!canSend || units === null) return;
    const wasPaused = paused;
    // The box shows what this order did, or why it was refused, not the last one's result as well.
    setPlaced(null);
    place.mutate(
      {
        side,
        type,
        units,
        ...(type === "limit" && priceCents !== null ? { limitPriceCents: priceCents } : {}),
        ...(side === "buy" ? { insiderRole: insider === "no" || insider === "" ? null : insider } : {}),
      },
      { onSuccess: (result) => setPlaced({ ...result, paused: wasPaused }) },
    );
  };

  const choose = (next: Partial<TicketState>) => {
    onState(next);
    setPlaced(null);
    place.reset();
  };

  // The other side's price from the book, unless the member chose a price.
  const chooseSide = (value: OrderSide) =>
    choose({ side: value, ...(state.priceChosen || value === side ? {} : { priceCents: suggestedPrice(market, value) }) });
  const chooseType = (value: TicketState["type"]) => choose({ type: value });

  /**
   * The arrow keys move the choice along a group of radio buttons, and focus with it: only the chosen one is in the
   * tab order, as in any group of radio buttons.
   */
  const radioKeys =
    <T extends string>(values: readonly T[], current: T, pick: (value: T) => void) =>
    (event: KeyboardEvent<HTMLDivElement>) => {
      const step =
        event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
      if (step === 0) return;
      event.preventDefault();
      const next = values[(values.indexOf(current) + step + values.length) % values.length]!;
      pick(next);
      event.currentTarget.querySelector<HTMLElement>(`[data-value="${next}"]`)?.focus();
    };

  const sideButton = (value: OrderSide, label: string) => {
    const active = side === value;
    return (
      <button
        type="button"
        role="radio"
        aria-checked={active}
        tabIndex={active ? 0 : -1}
        data-value={value}
        onClick={() => chooseSide(value)}
        className={cx(
          "flex-1 cursor-pointer rounded-md py-2 text-sm font-semibold transition-colors",
          active && value === "buy" && "bg-term-buy text-term-panel",
          active && value === "sell" && "bg-term-sell text-white",
          // With forced colours the chosen side takes the system's colours for a selection.
          active && "forced-colors:bg-[Highlight] forced-colors:text-[HighlightText] forced-colors:forced-color-adjust-none",
          !active && "text-ink-soft hover:bg-paper-deep hover:text-ink",
        )}
      >
        {label}
      </button>
    );
  };

  return (
    <section aria-labelledby="ticket-heading" className="flex flex-col">
      <div className={cx("flex items-baseline justify-between gap-3 border-b border-term-line", roomy ? "px-5 pt-4 pb-3" : "px-3 py-2")}>
        <h2
          id="ticket-heading"
          className={cx("font-sans tracking-normal", roomy ? "text-[1.0625rem] font-bold [overflow-wrap:anywhere]" : "text-sm font-semibold")}
        >
          {roomy ? `${side === "buy" ? "Buy" : "Sell"} ${horse}` : "Place an order"}
        </h2>
        <span className="shrink-0 text-xs text-ink-faint">Practice, no money</span>
      </div>

      <div className={roomy ? "px-5 pt-4 pb-5" : "px-3 py-3"}>
        <div
          role="radiogroup"
          aria-label="Buy or sell"
          onKeyDown={radioKeys(["buy", "sell"] as const, side, chooseSide)}
          className="flex gap-1 rounded-lg bg-term-bg p-1"
        >
          {sideButton("buy", "Buy")}
          {sideButton("sell", "Sell")}
        </div>

        <div
          role="radiogroup"
          aria-label="Kind of order"
          onKeyDown={radioKeys(["limit", "market"] as const, type, chooseType)}
          className="mt-3 flex gap-4 border-b border-term-line text-sm"
        >
          {(["limit", "market"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={type === value}
              tabIndex={type === value ? 0 : -1}
              data-value={value}
              onClick={() => chooseType(value)}
              className={cx(
                "-mb-px cursor-pointer border-b-2 pb-1.5 font-semibold",
                // With forced colours an unchosen kind's line takes the page's colour, or it would show like the chosen one's.
                type === value
                  ? "border-ink text-ink forced-colors:border-[CanvasText]"
                  : "border-transparent text-ink-faint hover:text-ink forced-colors:border-[Canvas]",
              )}
            >
              {value === "limit" ? "Limit" : "Market"}
            </button>
          ))}
        </div>

        {!viewer.signedIn ? (
          <div className="mt-4">
            <p className="text-sm leading-relaxed text-ink-soft">Sign in with a sample account to place practice orders.</p>
            <LinkButton to={withNext("/login", location.pathname + location.search)} className="mt-3 w-full">
              Sign in to trade
            </LinkButton>
          </div>
        ) : (
          <form
            className="mt-3"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <p className="text-xs leading-relaxed text-ink-soft">
              You own {plural(viewer.unitsOwned, "share")}
              {viewer.unitsOffered > 0 && `, ${viewer.unitsOffered} offered`}
              {side === "buy" &&
                viewer.roomToBuy !== null &&
                !viewer.buyBlocked &&
                `. You may buy up to ${plural(viewer.roomToBuy, "more share")}`}
              .
            </p>

            {blocked ? (
              <Notice tone="info" className="mt-3">
                {blocked}
              </Notice>
            ) : (
              <>
                {type === "limit" ? (
                  <>
                    <MoneyField
                      className="mt-3"
                      label="Limit price (USD)"
                      hint={side === "buy" ? "The most you will pay a share." : "The least you will take a share."}
                      value={priceCents}
                      onChange={(next) => choose({ priceCents: next, priceChosen: true })}
                    />
                    <div className="mt-1.5 flex gap-1.5" role="group" aria-label="Use a price from the book">
                      {[
                        { label: "Bid", cents: bestBid, words: "the best bid" },
                        { label: "Mid", cents: mid, words: "the price halfway between the best bid and the best ask" },
                        { label: "Ask", cents: bestAsk, words: "the best ask" },
                      ].map((choice) => (
                        <button
                          key={choice.label}
                          type="button"
                          disabled={choice.cents === null}
                          onClick={() => choice.cents !== null && choose({ priceCents: choice.cents, priceChosen: true })}
                          className="flex-1 cursor-pointer rounded border border-rule px-2 py-1 text-xs font-semibold text-ink-soft hover:border-ink-faint hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                          // The name starts with the word on the button.
                          aria-label={
                            choice.cents === null ? `${choice.label}: none` : `${choice.label}: use ${choice.words}, ${usd2(choice.cents)}`
                          }
                        >
                          {choice.label}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="mt-3 rounded-md border border-rule bg-term-bg px-3 py-2 text-xs leading-relaxed text-ink-soft">
                    {paused ? (
                      <>Trading is paused, so a market order cannot trade now. A limit order waits, and trades when trading reopens.</>
                    ) : best === null ? (
                      <>
                        {side === "buy" ? "Nobody is selling" : "Nobody is bidding"} right now, so a market order has nothing to trade with.
                        A limit order waits in the book.
                      </>
                    ) : tooFar && measure ? (
                      <>
                        The {side === "buy" ? "lowest price on offer" : "highest bid"} is {usd2(best)}, more than {FAR}{" "}
                        {side === "buy" ? "above" : "below"} {measure.words} ({usd2(measure.cents)}). A market order does not trade that
                        far from it. A limit order trades at the price you name.
                      </>
                    ) : (
                      <>
                        Trades at once at the best prices on offer, from {usd2(best)}, going no more than {BAND}{" "}
                        {side === "buy" ? "above" : "below"} it ({usd2(band!)}). Whatever cannot trade at once is cancelled.
                      </>
                    )}
                  </div>
                )}

                <NumberField
                  className="mt-3"
                  label="Amount (shares)"
                  value={units}
                  onChange={(next) => {
                    setUnits(next);
                    setPlaced(null);
                  }}
                  error={!tooMany ? undefined : maxUnits === 0 ? noRoom : `Up to ${maxUnits}`}
                />
                {maxUnits !== null && maxUnits > 0 && (
                  <div
                    className="mt-1.5 flex gap-1.5"
                    role="group"
                    aria-label={side === "sell" ? "Part of your shares" : "Part of what you may buy"}
                  >
                    {[25, 50, 75, 100].map((part) => (
                      <button
                        key={part}
                        type="button"
                        onClick={() => {
                          setUnits(Math.max(Math.floor((maxUnits * part) / 100), 1));
                          setPlaced(null);
                        }}
                        className="flex-1 cursor-pointer rounded border border-rule px-2 py-1 text-xs font-semibold text-ink-soft hover:border-ink-faint hover:text-ink"
                        aria-label={`${part === 100 ? "Max: all" : `${part}%`} of ${side === "sell" ? `your ${plural(maxUnits, "free share")}` : `the ${plural(maxUnits, "share")} you may buy`}`}
                      >
                        {part === 100 ? "Max" : `${part}%`}
                      </button>
                    ))}
                  </div>
                )}

                {side === "buy" && askInsider && (
                  <SelectField
                    className="mt-3"
                    label={`Do you work with ${horse}?`}
                    hint="Trades by people who work with the horse are marked, without names."
                    value={insider}
                    onChange={setInsider}
                    options={INSIDER_CHOICES}
                  />
                )}
                {side === "buy" && insider !== "" && insider !== "no" && (
                  <p className="mt-2 rounded-md bg-gold-soft px-3 py-2 text-xs leading-snug">
                    People who work with a horse often hear news first. Trade only once everything you know about {horse} has been posted
                    for everyone.
                  </p>
                )}

                {units !== null && units > 0 && !marketRefused && (
                  <dl className="mt-3 border-t border-term-line pt-2 text-xs">
                    {type === "market"
                      ? sweep && (
                          <>
                            <Line label="Trades now">
                              {sweep.units < units ? `${sweep.units} of ${units}` : plural(sweep.units, "share")}
                            </Line>
                            <Line label="Average price, about">
                              {sweep.averagePriceCents === null ? "–" : usd2(sweep.averagePriceCents)}
                            </Line>
                            <Line label={side === "buy" ? "You pay, about" : "You get, about"} strong>
                              {usd2(sweep.valueCents)}
                            </Line>
                          </>
                        )
                      : priceCents !== null &&
                        priceCents > 0 && (
                          <>
                            {paused ? (
                              // During a pause the estimate promises no trade: all the shares wait.
                              <Line label="Waits for trading to reopen">{plural(units, "share")}</Line>
                            ) : (
                              <>
                                <Line label="Trades now">
                                  {sweep && sweep.units > 0
                                    ? `${plural(sweep.units, "share")} at about ${usd2(sweep.averagePriceCents!)}`
                                    : "None"}
                                </Line>
                                <Line label="Waits in the book">{plural(units - (sweep?.units ?? 0), "share")}</Line>
                              </>
                            )}
                            <Line label={side === "buy" ? "At most" : "At least"} strong>
                              {usd2(units * priceCents)}
                            </Line>
                          </>
                        )}
                  </dl>
                )}
                {type === "market" && sweep && units !== null && sweep.units < units && !marketRefused && (
                  <p className="mt-2 text-xs leading-snug text-gold">
                    Only {plural(sweep.units, "share")} {sweep.units === 1 ? "is" : "are"} {side === "buy" ? "offered" : "wanted"} within{" "}
                    {BAND} of the best price. {units - sweep.units === 1 ? "The other share" : `The other ${units - sweep.units}`} would be
                    cancelled.
                  </p>
                )}
                {ownInTheWay && (
                  <p className="mt-2 text-xs leading-snug text-gold">
                    This order could reach your own {side === "buy" ? "sell" : "buy"} order at {usd2(ownInTheWay.priceCents)}, and you
                    cannot trade with yourself. Cancel that one first
                    {ownInTheWay.before > 0 && `, or trade ${plural(ownInTheWay.before, "share")} or fewer`}.
                  </p>
                )}

                <ErrorNotice error={place.error} className="mt-3" />
                <button
                  type="submit"
                  className={cx(
                    "mt-3 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-md px-4 py-2.5 text-[0.95rem] font-semibold transition-colors",
                    "disabled:cursor-not-allowed disabled:opacity-50",
                    side === "buy" ? "bg-term-buy text-term-panel hover:bg-term-buy-text" : "bg-term-sell text-white hover:bg-[#b8434b]",
                  )}
                  disabled={!canSend || !ready || place.isPending}
                  aria-busy={place.isPending || undefined}
                  aria-describedby={needsAnswer ? `${resultId}-why` : undefined}
                >
                  {place.isPending && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
                  {side === "buy" ? `Buy ${horse}` : `Sell ${horse}`}
                </button>
                {needsAnswer && (
                  <p id={`${resultId}-why`} className="mt-1.5 text-center text-xs text-ink-faint">
                    Say whether you work with {horse} to place the order.
                  </p>
                )}
              </>
            )}
          </form>
        )}

        <div id={resultId} aria-live="polite">
          {placed && (
            <Notice tone={placed.unitsTraded > 0 ? "success" : "info"} className="mt-3">
              {outcome(placed.order, placed.unitsTraded, placed.paused)}
            </Notice>
          )}
        </div>

        <p className="mt-4 text-[0.7rem] leading-relaxed text-ink-faint">
          A practice market on sample data: sample accounts, and no money changes hands. Real shares in a horse can only change hands
          through a registered trading system.
        </p>
      </div>
    </section>
  );
}
