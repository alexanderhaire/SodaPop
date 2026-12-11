/**
 * The practice market on a horse's page: the box where a member buys or
 * sells, and the section with the book of waiting orders, the latest trades
 * and, for the stable and SodaPop, the pause.
 *
 * It runs only on sample data. Shares in a horse are securities, and a real
 * market in them needs a registered trading system (company plan, section 12).
 */

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ChartCandlestick, CirclePause, CirclePlay } from "lucide-react";
import { Link, useLocation } from "react-router";
import {
  INSIDER_LABELS,
  INSIDER_ROLES,
  ORDER_SOURCES,
  type InsiderKind,
  type InsiderRole,
  type MarketDto,
  type MarketOrderDto,
  type MarketTradeDto,
  type OfferingDetailDto,
  type OrderInput,
  type OrderSide,
} from "@sodapop/shared";
import { api } from "../lib/api.ts";
import { formatDate, formatDateTime, plural, usd2 } from "../lib/format.ts";
import { useSave, useSession } from "../lib/session.tsx";
import { Badge, Button, cx, ErrorNotice, LinkButton, MoneyField, Notice, NumberField, Segmented, SelectField, TableScroll, TD, TD_NUM, TextAreaField, TH, TH_NUM } from "./ui.tsx";

/** A horse's market, refreshed every ten seconds while it trades. */
export function useMarket(slug: string, invite: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["market", slug, invite],
    queryFn: () => api.get<MarketDto>(`/offerings/${slug}/market${invite ? `?invite=${encodeURIComponent(invite)}` : ""}`),
    enabled,
    refetchInterval: (query) => (query.state.data && query.state.data.state !== "off" ? 10_000 : false),
  });
}

/** Who traded, by what they do. Nobody is named. */
export function insiderWords(kind: InsiderKind): string {
  if (kind === "stable") return "The managing stable";
  if (kind === "sodapop_staff") return "SodaPop staff";
  return INSIDER_LABELS[kind];
}

/** The same, short enough for a line in the list of trades. */
const INSIDER_SHORT: Record<InsiderKind, string> = {
  stable: "the stable",
  sodapop_staff: "SodaPop staff",
  trainer: "the trainer's side",
  stable_staff: "stable staff",
  vet: "the vet",
  rider: "a rider's side",
  other: "someone who works with it",
};

/** "Dec 10, 2:06 PM", with the year only when it is not this year. */
function tradeTime(iso: string): string {
  const date = new Date(iso);
  const thisYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleString("en-US", { month: "short", day: "numeric", ...(thisYear ? {} : { year: "numeric" }), hour: "numeric", minute: "2-digit" });
}

export function orderLine(order: MarketOrderDto): string {
  const verb = order.side === "buy" ? "Buy" : "Sell";
  const limit =
    order.type === "market"
      ? `at the best prices on offer, ${order.side === "buy" ? "up to" : "down to"} ${usd2(order.limitPriceCents)}`
      : order.side === "buy"
        ? `at up to ${usd2(order.limitPriceCents)}`
        : `at ${usd2(order.limitPriceCents)} or more`;
  return `${verb} ${plural(order.units, "share")} ${limit}`;
}

export function orderProgress(order: MarketOrderDto): string {
  const average = order.averagePriceCents === null ? "" : `, at ${usd2(order.averagePriceCents)} on average`;
  if (order.status === "filled") return `All traded${average}`;
  if (order.status === "cancelled") {
    return order.unitsFilled > 0 ? `${order.unitsFilled} traded${average}, the rest cancelled` : (order.cancelReason ?? "Cancelled");
  }
  return order.unitsFilled > 0 ? `${order.unitsFilled} of ${order.units} traded${average}` : "Waiting for a match";
}

// --- the box beside the page ----------------------------------------------------------------------

const INSIDER_CHOICES: { value: InsiderRole | "no" | ""; label: string }[] = [
  { value: "", label: "Choose an answer" },
  { value: "no", label: "No" },
  ...Object.entries(INSIDER_ROLES).map(([value, label]) => ({ value: value as InsiderRole, label })),
];

function Quote({ label, cents, hint }: { label: string; cents: number | null | undefined; hint?: string }) {
  return (
    <div>
      <dt className="text-xs text-ink-faint">{label}</dt>
      <dd className="figure mt-0.5 font-medium">{cents === null || cents === undefined ? "–" : usd2(cents)}</dd>
      {hint && <dd className="text-xs text-ink-faint">{hint}</dd>}
    </div>
  );
}

export function TradePanel({ offering, market }: { offering: OfferingDetailDto; market: MarketDto }) {
  const { ready } = useSession();
  const location = useLocation();
  const { viewer } = market;
  const bestBid = market.bids[0]?.priceCents ?? null;
  const bestAsk = market.asks[0]?.priceCents ?? null;
  const lastTrade = market.trades[0]?.priceCents ?? null;
  const suggested = (side: OrderSide) => (side === "buy" ? bestAsk : bestBid) ?? lastTrade ?? market.bookValuePerShareCents;

  const [side, setSide] = useState<OrderSide>(viewer.unitsOwned > 0 && viewer.buyBlocked ? "sell" : "buy");
  const [units, setUnits] = useState<number | null>(1);
  const [price, setPrice] = useState<number | null>(() => suggested("buy"));
  const [priceTouched, setPriceTouched] = useState(false);
  // People already known to work with the horse are not asked again.
  const knownRole = viewer.insider && viewer.insider !== "stable" && viewer.insider !== "sodapop_staff" ? viewer.insider : null;
  const askInsider = viewer.insider !== "stable" && viewer.insider !== "sodapop_staff";
  const [insider, setInsider] = useState<InsiderRole | "no" | "">(knownRole ?? "");
  const [placed, setPlaced] = useState<{ order: MarketOrderDto; unitsTraded: number; paused: boolean } | null>(null);

  const place = useSave((input: OrderInput) =>
    api.post<{ order: MarketOrderDto; unitsTraded: number }>(`/offerings/${offering.id}/orders`, input),
  );
  const cancel = useSave((orderId: string) => api.post<MarketOrderDto>(`/orders/${orderId}/cancel`, {}));

  useEffect(() => {
    if (!priceTouched) setPrice(suggested(side));
    // Suggest a price from the book until the member types their own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [side, bestBid, bestAsk]);

  const blocked = side === "buy" ? viewer.buyBlocked : viewer.sellBlocked;
  const free = viewer.unitsOwned - viewer.unitsOffered;
  const maxUnits = side === "sell" ? free : viewer.roomToBuy;
  const tooMany = units !== null && maxUnits !== null && units > maxUnits;
  const needsAnswer = side === "buy" && askInsider && insider === "";
  const canSend = !blocked && units !== null && units > 0 && !tooMany && price !== null && price > 0 && !needsAnswer;
  const open = viewer.orders.filter((order) => order.status === "open");
  const finished = viewer.orders.filter((order) => order.status !== "open").slice(0, 3);

  const submit = () => {
    if (!canSend || units === null || price === null) return;
    const paused = market.state === "paused";
    place.mutate(
      {
        side,
        units,
        limitPriceCents: price,
        ...(side === "buy" ? { insiderRole: insider === "no" || insider === "" ? null : insider } : {}),
      },
      { onSuccess: (result) => setPlaced({ ...result, paused }) },
    );
  };

  return (
    <aside className="sheet overflow-hidden shadow-sheet" aria-labelledby="trade-heading">
      <div className="border-b border-rule bg-paper/60 px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <p className="eyebrow text-ink-faint">Practice market</p>
          {market.state === "open" ? (
            <Badge tone="turf">
              <CirclePlay className="size-3" aria-hidden /> Open
            </Badge>
          ) : (
            <Badge tone="gold">
              <CirclePause className="size-3" aria-hidden /> Paused
            </Badge>
          )}
        </div>
        <h2 id="trade-heading" className="mt-1.5 font-display text-xl leading-snug font-semibold">
          Buy or sell shares in {offering.horse.name}
        </h2>
        <p className="mt-1 text-sm leading-snug text-ink-soft">Sample accounts only. No money changes hands.</p>
        <Link
          to={`/horses/${offering.horse.slug}/trade${location.search}`}
          className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-turf hover:underline"
        >
          <ChartCandlestick className="size-4" aria-hidden /> Open the trading screen
        </Link>
      </div>

      <div className="px-5 py-5">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
          <Quote label="Buyers offer up to" cents={bestBid} />
          <Quote label="Sellers ask from" cents={bestAsk} />
          <Quote label="Last trade" cents={lastTrade} />
          <Quote label="Book value" cents={market.bookValuePerShareCents} />
        </dl>

        {market.state === "paused" && market.pause && (
          <Notice tone="warning" className="mt-4" title="Trading is paused">
            <p>{market.pause.note}</p>
            <p className="mt-1">Orders placed now wait, and all trade at one price when it reopens.</p>
          </Notice>
        )}

        {!viewer.signedIn ? (
          <div className="mt-5">
            <p className="text-sm leading-relaxed text-ink-soft">Sign in with a sample account to place practice orders.</p>
            <LinkButton to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} className="mt-3 w-full">
              Sign in to trade
            </LinkButton>
          </div>
        ) : (
          <form
            className="mt-5"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <Segmented
              label="Buy or sell"
              value={side}
              onChange={(next) => {
                setSide(next);
                setPlaced(null);
                place.reset();
              }}
              options={[
                { value: "buy", label: "Buy" },
                { value: "sell", label: "Sell" },
              ]}
            />
            <p className="mt-3 text-sm text-ink-soft">
              You own {plural(viewer.unitsOwned, "share")}
              {viewer.unitsOffered > 0 && `, ${viewer.unitsOffered} offered for sale`}
              {side === "buy" && viewer.roomToBuy !== null && !viewer.buyBlocked && `. You may buy up to ${plural(viewer.roomToBuy, "more share")}`}.
            </p>

            {blocked ? (
              <Notice tone="info" className="mt-4">
                {blocked}
              </Notice>
            ) : (
              <>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <NumberField
                    label="Shares"
                    value={units}
                    onChange={setUnits}
                    error={tooMany ? `Up to ${maxUnits}` : undefined}
                  />
                  <MoneyField
                    label={side === "buy" ? "Highest price" : "Lowest price"}
                    value={price}
                    onChange={(next) => {
                      setPriceTouched(true);
                      setPrice(next);
                    }}
                  />
                </div>
                <p className="mt-2 text-xs leading-snug text-ink-faint">
                  {side === "buy"
                    ? "A share. You pay this or less. If no seller matches it, the order waits until one does or you cancel it."
                    : "A share. You get this or more. If no buyer matches it, the order waits until one does or you cancel it."}
                </p>
                {side === "buy" && askInsider && (
                  <SelectField
                    className="mt-4"
                    label={`Do you work with ${offering.horse.name}?`}
                    hint="The page shows trades by people who work with the horse, without names."
                    value={insider}
                    onChange={setInsider}
                    options={INSIDER_CHOICES}
                  />
                )}
                {side === "buy" && insider !== "" && insider !== "no" && (
                  <p className="mt-3 rounded-md bg-gold-soft/60 px-3 py-2 text-sm leading-snug">
                    People who work with a horse often hear news first. Trade only once everything you know about {offering.horse.name} has
                    been posted for everyone.
                  </p>
                )}
                {units !== null && price !== null && units > 0 && price > 0 && (
                  <p className="mt-4 flex items-baseline justify-between gap-3 border-t border-rule-soft pt-3 text-sm">
                    <span className="text-ink-soft">{side === "buy" ? "At most" : "At least"}</span>
                    <span className="figure font-medium">{usd2(units * price)}</span>
                  </p>
                )}
                <ErrorNotice error={place.error} className="mt-4" />
                <Button type="submit" className="mt-4 w-full" disabled={!canSend || !ready} busy={place.isPending}>
                  {side === "buy" ? "Place buy order" : "Place sell order"}
                </Button>
              </>
            )}
          </form>
        )}

        {placed && (
          <Notice tone={placed.unitsTraded > 0 ? "success" : "info"} className="mt-4">
            {placed.unitsTraded === placed.order.units
              ? `${placed.order.side === "buy" ? "Bought" : "Sold"} ${plural(placed.unitsTraded, "share")}${
                  placed.order.averagePriceCents ? ` at ${usd2(placed.order.averagePriceCents)} on average` : ""
                }.`
              : placed.unitsTraded > 0
                ? `${placed.unitsTraded} of ${plural(placed.order.units, "share")} traded. The rest wait in the book.`
                : placed.paused
                  ? "Your order is waiting for trading to reopen."
                  : "Your order is waiting in the book until someone matches it."}
          </Notice>
        )}

        {(open.length > 0 || finished.length > 0) && (
          <div className="mt-6">
            <h3 className="text-sm font-semibold">Your orders</h3>
            <ErrorNotice error={cancel.error} className="mt-2" />
            <ul className="mt-2 divide-y divide-rule-soft border-y border-rule-soft">
              {[...open, ...finished].map((order) => (
                <li key={order.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium">{orderLine(order)}</p>
                    <p className="text-xs text-ink-faint">
                      {orderProgress(order)}
                      {order.source !== "web" && ` · placed by ${ORDER_SOURCES[order.source].toLowerCase()}`}
                    </p>
                  </div>
                  {order.status === "open" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      busy={cancel.isPending && cancel.variables === order.id}
                      onClick={() => cancel.mutate(order.id)}
                      aria-label={`Cancel: ${orderLine(order)}`}
                    >
                      Cancel
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="mt-5 text-xs leading-relaxed text-ink-faint">
          Real shares in a horse can only change hands through a registered trading system. This one practises the rules on sample data.{" "}
          <a href="#market" className="font-semibold text-turf hover:underline">
            See the order book
          </a>
        </p>
      </div>
    </aside>
  );
}

// --- the section on the page ------------------------------------------------------------------------

function BookSide({ title, levels, side }: { title: string; levels: MarketDto["bids"]; side: OrderSide }) {
  const most = Math.max(...levels.map((level) => level.units), 1);
  return (
    <div className="min-w-0">
      <h3 className="mb-2 text-lg font-semibold">{title}</h3>
      {levels.length === 0 ? (
        <p className="border-y border-rule-soft py-3 text-sm text-ink-soft">{side === "buy" ? "Nobody is bidding." : "Nobody is selling."}</p>
      ) : (
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th scope="col" className={TH}>
                {side === "buy" ? "Up to" : "From"}
              </th>
              <th scope="col" className={TH_NUM}>
                Shares
              </th>
              <th scope="col" className={TH_NUM}>
                Orders
              </th>
            </tr>
          </thead>
          <tbody>
            {levels.map((level) => (
              <tr key={level.priceCents}>
                <td className={cx(TD, "figure relative")}>
                  <span
                    className="absolute inset-y-1 left-0 rounded-sm bg-paper-deep"
                    style={{ width: `${Math.max((level.units / most) * 100, 4)}%` }}
                    aria-hidden
                  />
                  <span className="relative">{usd2(level.priceCents)}</span>
                </td>
                <td className={TD_NUM}>{level.units.toLocaleString("en-US")}</td>
                <td className={TD_NUM}>{level.orders}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function TradeNote({ trade }: { trade: MarketTradeDto }) {
  const notes: string[] = [];
  if (trade.sellerInsider) notes.push(`Sold by ${INSIDER_SHORT[trade.sellerInsider]}`);
  if (trade.buyerInsider) notes.push(`Bought by ${INSIDER_SHORT[trade.buyerInsider]}`);
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {trade.auction && <Badge>Reopening auction</Badge>}
      {notes.map((note) => (
        <Badge key={note} tone="gold">
          {note}
        </Badge>
      ))}
    </span>
  );
}

function PauseControls({ offering, market }: { offering: OfferingDetailDto; market: MarketDto }) {
  const { viewer } = offering;
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState("");
  const pause = useSave((text: string) =>
    api.post(viewer.canManage && !viewer.isAdmin ? `/manage/offerings/${offering.id}/market/pause` : `/admin/offerings/${offering.id}/market/pause`, {
      note: text,
    }),
  );
  const lift = useSave((pauseId: string) => api.post(`/market/pauses/${pauseId}/lift`, {}));
  if (!viewer.canManage && !viewer.isAdmin) return null;

  const stored = market.pause?.id ? market.pause : null;
  const canLift = stored !== null && (viewer.isAdmin || stored.kind === "news");
  return (
    <div className="mb-8 rounded-md border border-rule bg-paper/60 px-4 py-4">
      <p className="text-sm font-semibold">{viewer.isAdmin ? "For SodaPop staff" : "For the stable"}</p>
      {canLift && stored ? (
        <>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            {stored.kind === "news"
              ? "Trading is paused for your news. Posting it on this page reopens trading. You can also reopen it now."
              : "SodaPop paused trading in this horse."}
          </p>
          <ErrorNotice error={lift.error} className="mt-3" />
          <Button size="sm" variant="secondary" className="mt-3" busy={lift.isPending} onClick={() => lift.mutate(stored.id!)}>
            Reopen trading
          </Button>
        </>
      ) : stored ? (
        <p className="mt-1 text-sm leading-relaxed text-ink-soft">SodaPop paused trading in this horse. Only SodaPop can reopen it.</p>
      ) : writing ? (
        <form
          className="mt-3"
          onSubmit={(event) => {
            event.preventDefault();
            pause.mutate(note.trim(), {
              onSuccess: () => {
                setWriting(false);
                setNote("");
              },
            });
          }}
        >
          <TextAreaField
            label="What is coming"
            hint={
              viewer.isAdmin
                ? "Shown on the horse's page while trading is paused."
                : "Shown on the horse's page while trading is paused. Posting the news reopens trading, at one price for every waiting order."
            }
            rows={2}
            value={note}
            onChange={setNote}
          />
          <ErrorNotice error={pause.error} className="mt-3" />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" type="submit" busy={pause.isPending} disabled={note.trim().length < 10}>
              Pause trading
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setWriting(false)}>
              Not now
            </Button>
          </div>
        </form>
      ) : (
        <>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">
            {viewer.isAdmin
              ? "Pause trading in this horse if something needs looking into."
              : "News that could move the price, such as a vet's report or a sale, should reach everyone at once. Pause trading before you post it."}
          </p>
          <Button size="sm" variant="secondary" className="mt-3" onClick={() => setWriting(true)}>
            Pause trading
          </Button>
        </>
      )}
    </div>
  );
}

export function MarketBoard({ offering, market }: { offering: OfferingDetailDto; market: MarketDto }) {
  const location = useLocation();
  const [allTrades, setAllTrades] = useState(false);
  const trades = allTrades ? market.trades : market.trades.slice(0, 12);
  const insiderTrades = market.trades.filter((trade) => trade.buyerInsider || trade.sellerInsider).length;

  return (
    <div>
      <PauseControls offering={offering} market={market} />

      {market.state === "paused" && market.pause && (
        <Notice tone="warning" className="mb-6" title={market.pause.kind === "race_day" ? "Paused for race day" : "Trading is paused"}>
          <p>{market.pause.note}</p>
          <p className="mt-1">
            Orders can still be placed and cancelled. When trading reopens, every order that can trade does, at the one price that trades
            the most shares.
          </p>
        </Notice>
      )}
      {market.insiderWindowClosed && market.state !== "paused" && (
        <Notice tone="info" className="mb-6" title="People who work with the horse cannot trade for now">
          The owners chose a race for {offering.horse.name} at {market.insiderWindowClosed.track} on {formatDate(market.insiderWindowClosed.raceDate)}.
          Until the result is posted, the stable, its staff, the trainer, the vet and the riders may not buy or sell.
        </Notice>
      )}

      <p className="mb-6 text-sm leading-relaxed text-ink-soft">
        <Link to={`/horses/${offering.horse.slug}/trade${location.search}`} className="inline-flex items-center gap-1.5 font-semibold text-turf hover:underline">
          <ChartCandlestick className="size-4" aria-hidden /> Open the trading screen
        </Link>{" "}
        for a price chart by the hour, the full order book and market orders.
      </p>

      <div className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
        <BookSide title="Buyers" levels={market.bids} side="buy" />
        <BookSide title="Sellers" levels={market.asks} side="sell" />
      </div>

      <div className="mt-10">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
          <h3 className="text-lg font-semibold">Latest trades</h3>
          {insiderTrades > 0 && (
            <p className="text-sm text-ink-faint">
              {plural(insiderTrades, "trade")} by people who work with the horse, marked below
            </p>
          )}
        </div>
        {market.trades.length === 0 ? (
          <p className="text-ink-soft">No trades yet.</p>
        ) : (
          <>
            <TableScroll label="Latest trades">
              <table className="w-full min-w-[24rem] border-collapse">
                <thead>
                  <tr>
                    <th scope="col" className={TH}>
                      When
                    </th>
                    <th scope="col" className={TH_NUM}>
                      Price
                    </th>
                    <th scope="col" className={TH_NUM}>
                      Shares
                    </th>
                    <th scope="col" className={TH}>
                      <span className="sr-only">Notes</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {trades.map((trade) => (
                    <tr key={trade.id}>
                      <td className={cx(TD, "whitespace-nowrap text-ink-soft")}>
                        <time dateTime={trade.tradedAt} title={formatDateTime(trade.tradedAt)}>
                          {tradeTime(trade.tradedAt)}
                        </time>
                      </td>
                      <td className={TD_NUM}>{usd2(trade.priceCents)}</td>
                      <td className={TD_NUM}>{trade.units.toLocaleString("en-US")}</td>
                      <td className={TD}>
                        <TradeNote trade={trade} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
            {market.trades.length > trades.length && (
              <Button size="sm" variant="ghost" className="mt-3" onClick={() => setAllTrades(true)}>
                Show {market.trades.length - trades.length} more
              </Button>
            )}
          </>
        )}
      </div>

      <div className="mt-10 grid gap-x-10 gap-y-4 text-sm leading-relaxed text-ink-soft sm:grid-cols-2">
        <p>
          <strong className="font-semibold text-ink">Who may buy.</strong> {market.rule}
        </p>
        <p>
          <strong className="font-semibold text-ink">How orders match.</strong> The best price goes first, and at the same price the
          earlier order. A trade happens at the price of the order that was waiting. Trading pauses on the day of a race the owners chose,
          and when the stable has news coming, until it is posted.
        </p>
        <p>
          <strong className="font-semibold text-ink">People who work with the horse</strong> say so when they buy. Their trades are marked
          by what they do. They cannot trade while trading is paused or a chosen race is pending, and take no part in the auction that
          reopens trading.
        </p>
        <p>
          <strong className="font-semibold text-ink">From an AI assistant.</strong> Members can connect Claude or another assistant to
          their account and trade from a chat.{" "}
          <Link to="/account#programs" className="font-semibold text-turf hover:underline">
            Connect an assistant
          </Link>
        </p>
      </div>
    </div>
  );
}
