/**
 * The viewer's own side of the trading screen: their orders in this horse,
 * waiting and finished, and the shares they hold. The desktop screen shows
 * them in tabs over a table; a phone shows each order as a card, in the tabs
 * under the book.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Link, useLocation } from "react-router";
import { ORDER_SOURCES, ORDER_TYPES, type MarketDto, type MarketOrderDto } from "@sodapop/shared";
import { api, errorMessage } from "../../lib/api.ts";
import { calendarZoneName, count, plural, usd2 } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { withNext } from "../member/next.ts";
import { cx, ErrorNotice, Notice } from "../ui.tsx";
import { marketTicker, zonedFormat } from "./common.tsx";

type Tab = "open" | "done" | "shares";

// --- an order in words ---------------------------------------------------------------------------

const PLACED: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };

/** When an order was placed, on SodaPop's calendar: "Dec 10, 3:49 PM". */
export function placedAt(iso: string): string {
  return zonedFormat(PLACED, calendarZoneName()).format(new Date(iso));
}

/** The price an order names: its limit, or for a market order the furthest it could go. */
export function priceWords(order: MarketOrderDto): string {
  if (order.type === "market") return `Market, ${order.side === "buy" ? "up to" : "down to"} ${usd2(order.limitPriceCents)}`;
  return usd2(order.limitPriceCents);
}

/** Where an order stands. */
export function statusWords(order: MarketOrderDto): string {
  if (order.status === "filled") return "Traded";
  if (order.status === "cancelled") return order.unitsFilled > 0 ? "Partly traded, rest cancelled" : "Cancelled";
  return order.unitsFilled > 0 ? "Partly traded, waiting" : "Waiting";
}

/** Who placed an order, when it was not placed on the website: "by AI assistant". */
function placedBy(order: MarketOrderDto): string | null {
  if (order.source === "web") return null;
  const name: string = ORDER_SOURCES[order.source];
  // A short form in capitals, such as "AI", stays as it is written.
  return `by ${/^[A-Z]{2}/.test(name) ? name : name.toLowerCase()}`;
}

/** Why an order was cancelled, when it was not the member who cancelled it. */
function cancelNote(order: MarketOrderDto): string | null {
  if (order.status !== "cancelled" || !order.cancelReason || order.cancelReason === "Cancelled by you.") return null;
  return order.cancelReason;
}

/** "the order to buy 2 shares at $80.00", and with `withHorse` " in Soda Pop" after it. */
function orderWords(order: MarketOrderDto, withHorse: boolean): string {
  return `the order to ${order.side} ${plural(order.units, "share")} at ${priceWords(order)}${withHorse ? ` in ${order.horseName}` : ""}`;
}

function cancelLabel(order: MarketOrderDto, withHorse: boolean): string {
  return `Cancel ${orderWords(order, withHorse)}`;
}

// --- cancelling ----------------------------------------------------------------------------------

/** A cancel the server refused, with the order it was for. */
interface Refusal {
  order: MarketOrderDto;
  error: unknown;
}

const without = (ids: ReadonlySet<string>, id: string): ReadonlySet<string> => new Set([...ids].filter((entry) => entry !== id));

/**
 * Cancelling the viewer's orders: one at a time, or every open one after a
 * question, for any list of them. Each list keeps its own. Each order's cancel
 * is followed on its own, so cancelling a second order before the first is
 * done never hides that the first is still on its way, or why it was refused.
 */
export function useCancelOrders() {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [refusals, setRefusals] = useState<readonly Refusal[]>([]);
  // One at a time, so each is cancelled or the first refusal stops the rest and says why.
  const all = useSave(async (orderIds: readonly string[]) => {
    for (const orderId of orderIds) await api.post<MarketOrderDto>(`/orders/${orderId}/cancel`, {});
  });
  const [confirming, setConfirming] = useState(false);
  const cancel = async (order: MarketOrderDto) => {
    // A new cancel clears what the ones before it were told; a refusal still on its way shows when it comes.
    setRefusals([]);
    setPending((current) => new Set(current).add(order.id));
    try {
      await api.post<MarketOrderDto>(`/orders/${order.id}/cancel`, {});
      // "Cancelling…" lasts until the lists show the order gone.
      await queryClient.invalidateQueries();
    } catch (error) {
      setRefusals((current) => [...current.filter((entry) => entry.order.id !== order.id), { order, error }]);
    } finally {
      setPending((current) => without(current, order.id));
    }
  };
  return {
    cancel: (order: MarketOrderDto) => void cancel(order),
    /** True while this order's cancel is on its way. */
    isCancelling: (orderId: string) => pending.has(orderId),
    /** True while "Cancel all" waits for a yes or a no. */
    confirming,
    setConfirming,
    cancelAll: (orderIds: readonly string[]) => {
      setRefusals([]);
      all.mutate(orderIds, { onSettled: () => setConfirming(false) });
    },
    cancellingAll: all.isPending,
    /** The cancels refused since the last one started, each with its order. */
    refusals,
    /** Why "Cancel all" stopped, if it did. */
    allError: all.error,
  };
}

export type OrderCancels = ReturnType<typeof useCancelOrders>;

/** Why cancels were refused, each naming its order, as the order may be gone from the list by the time the answer comes. */
export function CancelRefusals({
  cancels,
  withHorse = false,
  className,
}: {
  cancels: OrderCancels;
  withHorse?: boolean;
  className?: string;
}) {
  if (cancels.refusals.length === 0 && !cancels.allError) return null;
  return (
    <div className={cx("space-y-2", className)}>
      {cancels.refusals.map(({ order, error }) => (
        <Notice key={order.id} tone="danger">
          Could not cancel {orderWords(order, withHorse)}. {errorMessage(error)}
        </Notice>
      ))}
      <ErrorNotice error={cancels.allError} />
    </div>
  );
}

/**
 * "Cancel all", then a question with two answers, so no order goes by one
 * stray tap. Focus moves to the safe answer when the question appears, and
 * back to "Cancel all" when it goes.
 */
function CancelAll({ orderIds, cancels, size }: { orderIds: readonly string[]; cancels: OrderCancels; size: "small" | "large" }) {
  const questionId = useId();
  const askButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  useEffect(() => {
    if (cancels.confirming) keepButton.current?.focus();
    else if (wasConfirming.current) askButton.current?.focus();
    wasConfirming.current = cancels.confirming;
  }, [cancels.confirming]);

  const button = cx(
    "press cursor-pointer font-semibold disabled:cursor-not-allowed disabled:opacity-50",
    size === "large" ? "h-10 rounded-lg px-3.5 text-sm" : "min-h-6 rounded px-2 text-xs",
  );
  if (!cancels.confirming) {
    return (
      <button
        ref={askButton}
        type="button"
        onClick={() => cancels.setConfirming(true)}
        className={cx(
          button,
          size === "large"
            ? "bg-term-raised text-ink hover:bg-term-line"
            : "text-ink-soft ring-1 ring-rule hover:text-ink hover:ring-ink-faint",
        )}
      >
        Cancel all
      </button>
    );
  }
  return (
    <div role="group" aria-labelledby={questionId} className="flex flex-wrap items-center gap-2">
      <span id={questionId} className={cx("text-ink-soft", size === "large" && "w-full text-[0.9375rem]")}>
        Cancel all {orderIds.length} open orders?
      </span>
      <button
        type="button"
        className={cx(button, "text-term-sell-text ring-1 ring-term-sell/60 hover:bg-cherry-soft")}
        disabled={cancels.cancellingAll}
        onClick={() => cancels.cancelAll(orderIds)}
      >
        {cancels.cancellingAll ? "Cancelling…" : "Yes, cancel them"}
      </button>
      <button
        ref={keepButton}
        type="button"
        className={cx(button, "text-ink-soft ring-1 ring-rule hover:text-ink")}
        onClick={() => cancels.setConfirming(false)}
      >
        Keep them
      </button>
    </div>
  );
}

// --- pieces shared by the lists ------------------------------------------------------------------

function SignInLine({ what, className }: { what: "orders" | "shares"; className?: string }) {
  const location = useLocation();
  return (
    <p className={cx("text-ink-soft", className)}>
      <Link
        to={withNext("/login", location.pathname + location.search)}
        className="font-semibold text-turf underline underline-offset-2 hover:text-turf-deep active:opacity-70"
      >
        Sign in
      </Link>{" "}
      to see your {what}.
    </p>
  );
}

/** A label over its figure, in an order card or among the viewer's shares. */
function Figure({ label, children, valueClass }: { label: string; children: ReactNode; valueClass?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.8125rem] text-ink-faint">{label}</dt>
      <dd className={cx("mt-0.5 text-[0.9375rem] leading-snug text-ink", valueClass)}>{children}</dd>
    </div>
  );
}

/** What the viewer holds in this horse and has waiting in the book. */
function shareFigures(market: MarketDto): [label: string, value: string][] {
  const { viewer } = market;
  const last = market.stats.lastPriceCents;
  return [
    ["Owned", count(viewer.unitsOwned)],
    ["Offered for sale", count(viewer.unitsOffered)],
    ["Bidding for", count(viewer.unitsBid)],
    ["At the last price", last === null ? "–" : usd2(viewer.unitsOwned * last)],
    ["At book value", market.bookValuePerShareCents === null ? "–" : usd2(viewer.unitsOwned * market.bookValuePerShareCents)],
  ];
}

// --- for a phone, and for lists of orders ------------------------------------------------------------

/**
 * One order as a compact block: which side and kind, then its figures, and a
 * Cancel button while it waits (when the list can cancel). With `showHorse`
 * it names the horse's market and links to it, for lists across horses.
 */
export function OrderCard({
  order,
  showHorse = false,
  onCancel,
  cancelling = false,
}: {
  order: MarketOrderDto;
  showHorse?: boolean;
  onCancel?: () => void;
  cancelling?: boolean;
}) {
  const buy = order.side === "buy";
  const average = order.unitsFilled > 0 ? order.averagePriceCents : null;
  const note = cancelNote(order);
  const by = placedBy(order);
  return (
    <div className="@container py-3">
      <div className="flex items-start justify-between gap-3">
        <p className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-2 text-[0.9375rem]">
          <span className={cx("font-semibold", buy ? "text-term-buy-text" : "text-term-sell-text")}>{buy ? "Buy" : "Sell"}</span>
          <span className="text-ink-soft">{ORDER_TYPES[order.type]}</span>
          {showHorse && (
            <Link
              to={`/horses/${order.horseSlug}/trade`}
              className="press min-w-0 font-semibold text-ink underline-offset-2 hover:underline active:opacity-70"
            >
              {marketTicker(order.horseSlug)} <span className="font-normal text-ink-soft">{order.horseName}</span>
            </Link>
          )}
        </p>
        {onCancel && order.status === "open" && (
          <button
            type="button"
            onClick={onCancel}
            disabled={cancelling}
            aria-label={cancelLabel(order, showHorse)}
            className="press h-9 shrink-0 cursor-pointer rounded-lg bg-term-raised px-3.5 text-sm font-semibold text-ink hover:bg-term-line disabled:cursor-not-allowed disabled:opacity-60"
          >
            {cancelling ? "Cancelling…" : "Cancel"}
          </button>
        )}
      </div>
      <dl className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-2.5 @md:grid-cols-3 @4xl:grid-cols-5">
        <Figure label="Price" valueClass="figure">
          {priceWords(order)}
        </Figure>
        <Figure label="Amount" valueClass="figure">
          {plural(order.units, "share")}
        </Figure>
        <Figure label="Traded">
          <span className="figure">{count(order.unitsFilled)}</span>
          {average !== null && (
            <span className="text-ink-soft">
              {" "}
              at <span className="figure">{usd2(average)}</span> on average
            </span>
          )}
        </Figure>
        <Figure label="Status">
          {statusWords(order)}
          {note && <span className="mt-0.5 block text-[0.8125rem] text-ink-faint">{note}</span>}
        </Figure>
        <Figure label="Placed">
          <time dateTime={order.createdAt} className="figure">
            {placedAt(order.createdAt)}
          </time>
          {by && <span className="block text-[0.8125rem] text-ink-faint">{by}</span>}
        </Figure>
      </dl>
    </div>
  );
}

/** The phone's "Open orders" tab: the viewer's orders waiting in this horse's book, each with Cancel. */
export function OpenOrdersPanel({ market, horseName }: { market: MarketDto; horseName: string }) {
  const cancels = useCancelOrders();
  const headingId = useId();
  const { viewer } = market;
  if (!viewer.signedIn) return <SignInLine what="orders" className="px-4 py-4 text-[0.9375rem]" />;
  const open = viewer.orders.filter((order) => order.status === "open");
  return (
    <section aria-labelledby={headingId} className="px-4">
      <h2 id={headingId} className="sr-only">
        Your open orders in {horseName}
      </h2>
      <CancelRefusals cancels={cancels} className="mt-3" />
      {open.length === 0 ? (
        <p className="py-4 text-[0.9375rem] text-ink-soft">No open orders.</p>
      ) : (
        <>
          {open.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-term-line py-3">
              {!cancels.confirming && <p className="text-[0.9375rem] text-ink-soft">{plural(open.length, "open order")}</p>}
              <CancelAll orderIds={open.map((order) => order.id)} cancels={cancels} size="large" />
            </div>
          )}
          <ul className="divide-y divide-term-line">
            {open.map((order) => (
              <li key={order.id}>
                <OrderCard order={order} onCancel={() => cancels.cancel(order)} cancelling={cancels.isCancelling(order.id)} />
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="border-t border-term-line py-1">
        <Link
          to="/orders"
          className="press inline-flex min-h-10 items-center gap-1 text-[0.9375rem] font-semibold text-ink hover:underline"
        >
          See all your orders
          <ChevronRight className="size-4 text-ink-soft" aria-hidden />
        </Link>
      </p>
    </section>
  );
}

/** The phone's "My shares" tab: what the viewer holds in this horse and has waiting in the book. */
export function SharesPanel({ market }: { market: MarketDto }) {
  if (!market.viewer.signedIn) return <SignInLine what="shares" className="px-4 py-4 text-[0.9375rem]" />;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 px-4 py-4">
      {shareFigures(market).map(([label, value]) => (
        <Figure key={label} label={label} valueClass="figure">
          {value}
        </Figure>
      ))}
    </dl>
  );
}

// --- for the desktop screen ------------------------------------------------------------------------

export function MyOrders({ market, horseName }: { market: MarketDto; horseName: string }) {
  const baseId = useId();
  const tabId = (value: Tab) => `${baseId}-tab-${value}`;
  const panelId = `${baseId}-panel`;
  const headingId = `${baseId}-heading`;
  const [tab, setTab] = useState<Tab>("open");
  const cancels = useCancelOrders();
  const { viewer } = market;
  const open = viewer.orders.filter((order) => order.status === "open");
  const done = viewer.orders.filter((order) => order.status !== "open");
  const rows = tab === "open" ? open : done;
  const tabs: { value: Tab; label: string; count?: number }[] = [
    { value: "open", label: "Open orders", count: open.length },
    { value: "done", label: "Order history" },
    { value: "shares", label: "Shares" },
  ];

  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const order: Tab[] = ["open", "done", "shares"];
    const next = order[(order.indexOf(tab) + (event.key === "ArrowRight" ? 1 : 2)) % 3]!;
    setTab(next);
    document.getElementById(tabId(next))?.focus();
  };

  const th = "px-3 py-1.5 text-left text-[0.7rem] font-semibold tracking-wide text-ink-faint uppercase";
  const td = "border-t border-term-line px-3 py-2 text-[0.8rem] align-top";
  const num = `${td} figure text-right whitespace-nowrap`;

  return (
    <div>
      <section aria-labelledby={headingId} className="min-w-0">
        <div className="flex flex-wrap items-end justify-between gap-x-4 border-b border-term-line px-3">
          <h2 id={headingId} className="sr-only">
            Your orders in {horseName}
          </h2>
          <div role="tablist" aria-label={`Your orders in ${horseName}`} className="flex gap-4" onKeyDown={onTabKey}>
            {tabs.map((entry) => (
              <button
                key={entry.value}
                id={tabId(entry.value)}
                type="button"
                role="tab"
                aria-selected={tab === entry.value}
                aria-controls={panelId}
                tabIndex={tab === entry.value ? 0 : -1}
                onClick={() => setTab(entry.value)}
                className={cx(
                  "-mb-px cursor-pointer border-b-2 py-2 text-sm font-semibold",
                  tab === entry.value ? "border-ink text-ink" : "border-transparent text-ink-faint hover:text-ink",
                )}
              >
                {entry.label}
                {entry.count !== undefined && entry.count > 0 && <span className="figure ml-1.5 text-xs text-ink-soft">{entry.count}</span>}
              </button>
            ))}
          </div>
          {viewer.signedIn && tab === "open" && open.length > 1 && (
            <div className="py-1.5 text-xs">
              <CancelAll orderIds={open.map((order) => order.id)} cancels={cancels} size="small" />
            </div>
          )}
        </div>
        <div id={panelId} role="tabpanel" aria-labelledby={tabId(tab)}>
          <CancelRefusals cancels={cancels} className="mx-3 mt-3" />
          {!viewer.signedIn ? (
            <SignInLine what={tab === "shares" ? "shares" : "orders"} className="px-3 py-4 text-sm" />
          ) : tab === "shares" ? (
            <dl className="grid grid-cols-2 gap-x-8 gap-y-3 px-3 py-3 text-[0.8rem] sm:grid-cols-3 lg:grid-cols-5">
              {shareFigures(market).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-ink-faint">{label}</dt>
                  <dd className="figure mt-0.5">{value}</dd>
                </div>
              ))}
            </dl>
          ) : rows.length === 0 ? (
            <p className="px-3 py-4 text-sm text-ink-soft">{tab === "open" ? "No open orders." : "No orders traded or cancelled yet."}</p>
          ) : (
            <div
              className="relative overflow-x-auto"
              tabIndex={0}
              role="region"
              aria-label={tab === "open" ? "Open orders" : "Order history"}
            >
              {/* Beside the chart the table may be narrower than its figures: it scrolls sideways then, and Cancel stays at
                  its right edge. */}
              <table className="w-full min-w-[37.5rem] border-collapse">
                <thead>
                  <tr>
                    <th scope="col" className={th}>
                      Placed
                    </th>
                    <th scope="col" className={th}>
                      Side
                    </th>
                    <th scope="col" className={th}>
                      Price
                    </th>
                    <th scope="col" className={`${th} text-right`}>
                      Shares
                    </th>
                    <th scope="col" className={`${th} text-right`}>
                      Traded
                    </th>
                    <th scope="col" className={`${th} text-right`}>
                      Average
                    </th>
                    <th scope="col" className={th}>
                      Status
                    </th>
                    {tab === "open" && (
                      <th scope="col" className={cx(th, "sticky right-0 bg-term-panel")}>
                        <span className="sr-only">Cancel</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((order) => {
                    const note = cancelNote(order);
                    const by = placedBy(order);
                    return (
                      <tr key={order.id}>
                        <td className={cx(td, "whitespace-nowrap text-ink-soft")}>
                          <time dateTime={order.createdAt}>{placedAt(order.createdAt)}</time>
                          {by && <span className="block text-[0.7rem] text-ink-faint">{by}</span>}
                        </td>
                        <td className={cx(td, "font-semibold", order.side === "buy" ? "text-term-buy-text" : "text-term-sell-text")}>
                          {order.side === "buy" ? "Buy" : "Sell"}
                        </td>
                        <td className={cx(td, "figure whitespace-nowrap")}>{priceWords(order)}</td>
                        <td className={num}>{count(order.units)}</td>
                        <td className={num}>{count(order.unitsFilled)}</td>
                        <td className={num}>{order.averagePriceCents === null ? "–" : usd2(order.averagePriceCents)}</td>
                        <td className={cx(td, "text-ink-soft")}>
                          {statusWords(order)}
                          {note && <span className="block max-w-[22rem] text-[0.7rem] leading-snug text-ink-faint">{note}</span>}
                        </td>
                        {tab === "open" && (
                          <td className={cx(td, "sticky right-0 bg-term-panel text-right")}>
                            <button
                              type="button"
                              className="min-h-6 cursor-pointer rounded px-2 text-xs font-semibold text-ink-soft ring-1 ring-rule hover:text-ink hover:ring-ink-faint disabled:opacity-50"
                              disabled={cancels.isCancelling(order.id)}
                              onClick={() => cancels.cancel(order)}
                              aria-label={cancelLabel(order, false)}
                            >
                              Cancel
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
