/**
 * The viewer's own side of the trading screen: their orders in this horse,
 * waiting and finished, and the shares they hold.
 */

import { useState, type KeyboardEvent } from "react";
import { Link, useLocation } from "react-router";
import { ORDER_SOURCES, type MarketDto, type MarketOrderDto } from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { calendarZoneName, count, usd2 } from "../../lib/format.ts";
import { useSave } from "../../lib/session.tsx";
import { withNext } from "../member/next.ts";
import { cx, ErrorNotice } from "../ui.tsx";

type Tab = "open" | "done";

function placedAt(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: calendarZoneName(),
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function priceWords(order: MarketOrderDto): string {
  if (order.type === "market") return `Market, ${order.side === "buy" ? "up to" : "down to"} ${usd2(order.limitPriceCents)}`;
  return usd2(order.limitPriceCents);
}

function statusWords(order: MarketOrderDto): string {
  if (order.status === "filled") return "Traded";
  if (order.status === "cancelled") return order.unitsFilled > 0 ? "Partly traded, rest cancelled" : "Cancelled";
  return order.unitsFilled > 0 ? "Partly traded, waiting" : "Waiting";
}

export function MyOrders({ market, horseName }: { market: MarketDto; horseName: string }) {
  const location = useLocation();
  const [tab, setTab] = useState<Tab>("open");
  const cancel = useSave((orderId: string) => api.post<MarketOrderDto>(`/orders/${orderId}/cancel`, {}));
  // One at a time, so each is cancelled or the first refusal stops the rest and says why.
  const cancelAll = useSave(async (orderIds: string[]) => {
    for (const orderId of orderIds) await api.post<MarketOrderDto>(`/orders/${orderId}/cancel`, {});
  });
  const [confirming, setConfirming] = useState(false);
  const { viewer } = market;
  const open = viewer.orders.filter((order) => order.status === "open");
  const done = viewer.orders.filter((order) => order.status !== "open");
  const rows = tab === "open" ? open : done;
  const tabs: { value: Tab; label: string; count?: number }[] = [
    { value: "open", label: "Open orders", count: open.length },
    { value: "done", label: "Finished orders" },
  ];

  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = tab === "open" ? "done" : "open";
    setTab(next);
    document.getElementById(`orders-tab-${next}`)?.focus();
  };

  const last = market.stats.lastPriceCents;
  const th = "px-3 py-1.5 text-left text-[0.7rem] font-semibold tracking-wide text-ink-faint uppercase";
  const td = "border-t border-term-line px-3 py-2 text-[0.8rem] align-top";
  const num = `${td} figure text-right whitespace-nowrap`;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section aria-labelledby="orders-heading" className="min-w-0">
        <div className="flex flex-wrap items-end justify-between gap-x-4 border-b border-term-line px-3">
          <h2 id="orders-heading" className="sr-only">
            Your orders in {horseName}
          </h2>
          <div role="tablist" aria-label={`Your orders in ${horseName}`} className="flex gap-4" onKeyDown={onTabKey}>
            {tabs.map((entry) => (
              <button
                key={entry.value}
                id={`orders-tab-${entry.value}`}
                type="button"
                role="tab"
                aria-selected={tab === entry.value}
                aria-controls="orders-panel"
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
            <div className="flex items-center gap-2 py-1.5 text-xs">
              {confirming ? (
                <>
                  <span className="text-ink-soft">Cancel all {open.length} waiting orders?</span>
                  <button
                    type="button"
                    className="cursor-pointer rounded px-2 py-0.5 font-semibold text-term-sell-text ring-1 ring-term-sell/60 hover:bg-cherry-soft disabled:opacity-50"
                    disabled={cancelAll.isPending}
                    onClick={() =>
                      cancelAll.mutate(
                        open.map((order) => order.id),
                        { onSettled: () => setConfirming(false) },
                      )
                    }
                  >
                    {cancelAll.isPending ? "Cancelling…" : "Yes, cancel them"}
                  </button>
                  <button
                    type="button"
                    className="cursor-pointer rounded px-2 py-0.5 font-semibold text-ink-soft ring-1 ring-rule hover:text-ink"
                    onClick={() => setConfirming(false)}
                  >
                    Keep them
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="cursor-pointer rounded px-2 py-0.5 font-semibold text-ink-soft ring-1 ring-rule hover:text-ink hover:ring-ink-faint"
                  onClick={() => setConfirming(true)}
                >
                  Cancel all
                </button>
              )}
            </div>
          )}
        </div>
        <div id="orders-panel" role="tabpanel" aria-labelledby={`orders-tab-${tab}`}>
          <ErrorNotice error={cancel.error ?? cancelAll.error} className="mx-3 mt-3" />
          {!viewer.signedIn ? (
            <p className="px-3 py-4 text-sm text-ink-soft">
              <Link to={withNext("/login", location.pathname + location.search)} className="font-semibold text-turf hover:underline">
                Sign in
              </Link>{" "}
              to see your orders.
            </p>
          ) : rows.length === 0 ? (
            <p className="px-3 py-4 text-sm text-ink-soft">{tab === "open" ? "No orders waiting." : "No finished orders yet."}</p>
          ) : (
            <div
              className="relative overflow-x-auto"
              tabIndex={0}
              role="region"
              aria-label={tab === "open" ? "Open orders" : "Finished orders"}
            >
              <table className="w-full min-w-[44rem] border-collapse">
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
                      <th scope="col" className={th}>
                        <span className="sr-only">Cancel</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((order) => (
                    <tr key={order.id}>
                      <td className={cx(td, "whitespace-nowrap text-ink-soft")}>
                        <time dateTime={order.createdAt}>{placedAt(order.createdAt)}</time>
                        {order.source !== "web" && (
                          <span className="block text-[0.7rem] text-ink-faint">by {ORDER_SOURCES[order.source].toLowerCase()}</span>
                        )}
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
                        {order.status === "cancelled" && order.cancelReason && order.cancelReason !== "Cancelled by you." && (
                          <span className="block max-w-[22rem] text-[0.7rem] leading-snug text-ink-faint">{order.cancelReason}</span>
                        )}
                      </td>
                      {tab === "open" && (
                        <td className={cx(td, "text-right")}>
                          <button
                            type="button"
                            className="cursor-pointer rounded px-2 py-0.5 text-xs font-semibold text-ink-soft ring-1 ring-rule hover:text-ink hover:ring-ink-faint disabled:opacity-50"
                            disabled={cancel.isPending && cancel.variables === order.id}
                            onClick={() => cancel.mutate(order.id)}
                            aria-label={`Cancel the order to ${order.side} ${count(order.units)} at ${priceWords(order)}`}
                          >
                            Cancel
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <section aria-labelledby="position-heading" className="border-t border-term-line px-3 py-2 lg:border-t-0 lg:border-l">
        <h2 id="position-heading" className="font-sans text-sm font-semibold tracking-normal">
          Your shares in {horseName}
        </h2>
        {viewer.signedIn ? (
          <dl className="mt-2 space-y-1 text-[0.8rem]">
            {[
              ["Owned", count(viewer.unitsOwned)],
              ["Offered for sale", count(viewer.unitsOffered)],
              ["Bidding for", count(viewer.unitsBid)],
              ["At the last price", last === null ? "–" : usd2(viewer.unitsOwned * last)],
              ["At book value", market.bookValuePerShareCents === null ? "–" : usd2(viewer.unitsOwned * market.bookValuePerShareCents)],
            ].map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-soft">{label}</dt>
                <dd className="figure">{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="mt-2 text-sm text-ink-soft">Sign in to see the shares you hold.</p>
        )}
      </section>
    </div>
  );
}
