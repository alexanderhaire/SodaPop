/**
 * The member's orders in every horse on the practice market: the open ones,
 * still waiting in a book, which can be cancelled here, and the ones that
 * traded or were cancelled.
 */

import { useId, useState } from "react";
import { Link, Navigate } from "react-router";
import type { MarketOrderDto } from "@sodapop/shared";
import { useTitle } from "../components/Layout.tsx";
import { withNext } from "../components/member/next.ts";
import { TradeAppFrame, useMyOpenOrders, useMyOrders } from "../components/trade/AppChrome.tsx";
import { UnderlineTabs } from "../components/trade/controls.tsx";
import { CancelRefusals, OrderCard, useCancelOrders } from "../components/trade/Orders.tsx";
import { ErrorNotice, Spinner } from "../components/ui.tsx";
import { useSession } from "../lib/session.tsx";

/** The most orders the server sends back at once. */
const LATEST = 100;

type Tab = "open" | "done";

const newestFirst = (orders: readonly MarketOrderDto[]) => [...orders].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

function OrderLists() {
  const baseId = useId();
  const tabPrefix = `${baseId}-tab`;
  const panelId = `${baseId}-panel`;
  const [tab, setTab] = useState<Tab>("open");
  // The open orders come on their own, every one of them, as the latest hundred orders can leave out an older one still open.
  const openQuery = useMyOpenOrders(true);
  const allQuery = useMyOrders(true);
  const cancels = useCancelOrders();
  const open = newestFirst(openQuery.data ?? []);
  const done = newestFirst((allQuery.data ?? []).filter((order) => order.status !== "open"));
  const query = tab === "open" ? openQuery : allQuery;
  const shown = tab === "open" ? open : done;

  return (
    <div className="lg:overflow-hidden lg:rounded-xl lg:border lg:border-term-line lg:bg-term-panel">
      {/* The tabs stay in view under the bar along the top of a phone. */}
      <div className="sticky top-15 z-10 bg-term-bg lg:static lg:bg-term-panel">
        <UnderlineTabs
          label="Your orders"
          tabs={[
            { value: "open", label: "Open orders", count: open.length },
            { value: "done", label: "Order history" },
          ]}
          value={tab}
          onChange={setTab}
          idPrefix={tabPrefix}
          panelId={panelId}
        />
      </div>
      <div id={panelId} role="tabpanel" aria-labelledby={`${tabPrefix}-${tab}`} className="px-4">
        <CancelRefusals cancels={cancels} withHorse className="mt-3" />
        {query.isPending ? (
          <p className="py-6">
            <Spinner label="Loading your orders" />
          </p>
        ) : query.error && !query.data ? (
          <ErrorNotice error={query.error} className="my-4" />
        ) : shown.length === 0 ? (
          <p className="py-5 text-[0.9375rem] text-ink-soft">{tab === "open" ? "No open orders." : "No orders traded or cancelled yet."}</p>
        ) : (
          <ul className="divide-y divide-term-line">
            {shown.map((order) => (
              <li key={order.id}>
                <OrderCard
                  order={order}
                  showHorse
                  onCancel={order.status === "open" ? () => cancels.cancel(order) : undefined}
                  cancelling={cancels.isCancelling(order.id)}
                />
              </li>
            ))}
          </ul>
        )}
        {tab === "done" && !query.isPending && (allQuery.data?.length ?? 0) >= LATEST && (
          <p className="border-t border-term-line py-3 text-[0.8125rem] text-ink-faint">From your latest {LATEST} orders.</p>
        )}
      </div>
    </div>
  );
}

function SignedOut() {
  const button = "press inline-flex h-11 items-center rounded-xl px-5 text-[0.9375rem] font-semibold";
  return (
    <div className="mx-4 mt-4 rounded-xl border border-term-line bg-term-panel px-5 py-6 lg:mx-0 lg:mt-0">
      <p className="text-[0.9375rem] leading-relaxed text-ink-soft">
        Sign in to see your orders in every horse, and to cancel the ones still waiting.
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Link to={withNext("/login", "/orders")} className={`${button} bg-ink text-term-bg hover:bg-ink-soft`}>
          Sign in
        </Link>
        <Link to={withNext("/register", "/orders")} className={`${button} bg-term-raised text-ink hover:bg-term-line`}>
          Create an account
        </Link>
      </div>
    </div>
  );
}

export function History() {
  useTitle("Order history");
  const { ready, user, platform } = useSession();
  // Every order is an order on the market, so where shares do not trade there is nothing to list.
  if (ready && !platform.practiceMarket) return <Navigate to={user ? "/portfolio" : "/"} replace />;
  return (
    <TradeAppFrame title="Order history" active="history">
      <div className="mx-auto w-full max-w-3xl lg:px-6 lg:py-10">
        {/* On a phone the bar along the top shows the title, so the heading is for screen readers only. */}
        <h1 className="sr-only font-sans tracking-normal lg:not-sr-only lg:mb-5 lg:text-2xl lg:font-semibold">Order history</h1>
        {!ready ? (
          <p className="px-4 py-6">
            <Spinner />
          </p>
        ) : user ? (
          <OrderLists />
        ) : (
          <SignedOut />
        )}
      </div>
    </TradeAppFrame>
  );
}
