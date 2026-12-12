/**
 * The frame of the trading screens on a phone, laid out as in the reference
 * screenshots: a bar along the top (the menu, the market on screen with its
 * change over 24 hours, help and notifications) and a bar floating along the
 * bottom (Markets, Trade, Portfolio, History). A wide screen gets a plain bar
 * along the top instead. The sheets those buttons open are here too, with the
 * list of markets that the Markets page also shows.
 */

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  ArrowRightLeft,
  Bell,
  ChartPie,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CircleUserRound,
  Code,
  Coins,
  Globe,
  Info,
  List,
  LogIn,
  LogOut,
  Menu,
  Newspaper,
  Search,
  Settings,
  Star,
  TriangleAlert,
  Trophy,
  UserPlus,
} from "lucide-react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import {
  MARKET_ORDER_BAND_BPS,
  MARKET_ORDER_REFERENCE_BAND_BPS,
  MAX_OPEN_ORDERS_PER_HORSE,
  type MarketOrderDto,
  type MarketStatsDto,
  type MarketSummaryDto,
} from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { count, percentShort, percentSize, plural, usd2 } from "../../lib/format.ts";
import { searchMarkets } from "../../lib/marketSearch.ts";
import { useSession, useSignOut } from "../../lib/session.tsx";
import { Wordmark } from "../Layout.tsx";
import { withNext } from "../member/next.ts";
import { cx, ErrorNotice, Spinner } from "../ui.tsx";
import {
  dayChange,
  direction,
  FADE,
  FADED,
  lastMarketSlug,
  marketTicker,
  NAV_CLEARANCE,
  NAV_TOP,
  REQUEST_TIMEOUT_MS,
  SEARCH_LIST_KEYS_HINT,
  searchListKeys,
  useMarkets,
  useRemembered,
  useTerminalPage,
  useWatchlist,
  useWideScreen,
} from "./common.tsx";
import { Sheet, UnderlineTabs } from "./controls.tsx";
import { placedAt } from "./Orders.tsx";

export { NAV_CLEARANCE, NAV_TOP };

export { useMarkets };

/** A whole row gives a little under a finger, less than a button so its edges barely move, and darkens. */
const ROW_PRESS = "press [--press-scale:0.985] active:bg-term-raised/70";

/**
 * A round button in the bar along the top: 36px across, as on the reference,
 * with a rim lit along its top and bottom edges. Its ::before reaches 4px
 * further out, so the target a finger finds is 44px.
 */
const ROUND_BUTTON =
  "press relative grid size-9 shrink-0 cursor-pointer place-items-center rounded-full bg-term-line text-ink shadow-[inset_0_1px_0_color-mix(in_srgb,var(--color-ink)_16%,transparent),inset_0_-1px_0_color-mix(in_srgb,var(--color-ink)_9%,transparent)] before:absolute before:-inset-1 before:rounded-full hover:bg-rule";

// --- the change over 24 hours, on a small pill ------------------------------------------------------

/** The change over 24 hours in words, for a screen reader: "down 0.82% in 24 hours". */
function changeWords(stats: MarketStatsDto): string {
  const change = dayChange(stats);
  if (!change) return "no 24-hour change yet";
  const way = direction(change.cents);
  if (way === "flat") return "no change in 24 hours";
  return `${way} ${percentSize(change.percent)} in 24 hours`;
}

/**
 * The change over 24 hours as a percentage on a tinted pill: green with "+" when up, red with "−" when down. A change
 * too small to show as a figure reads "+<0.01%" here, where the words "under 0.01%" would push the horse's name out
 * of a phone's top bar; a screen reader gets the words. It greys out with the screen's other figures while they may
 * be out of date (`stale`).
 */
function ChangePill({ stats, stale = false, className }: { stats: MarketStatsDto; stale?: boolean; className?: string }) {
  const change = dayChange(stats);
  const way = direction(change?.cents);
  return (
    <span
      className={cx(
        "figure inline-flex shrink-0 items-center rounded px-1 text-[0.75rem] leading-4 whitespace-nowrap",
        way === "up" && "bg-term-buy/20 text-term-buy-text",
        way === "down" && "bg-term-sell/20 text-term-sell-text",
        way === "flat" && "bg-term-raised text-ink-soft",
        FADE,
        stale && FADED,
        className,
      )}
    >
      <span className="sr-only">{changeWords(stats)}</span>
      <span aria-hidden>{change ? percentShort(change.percent) : "–"}</span>
    </span>
  );
}

/** A horse's first letter in a circle, where a market or an order is listed. */
function Initial({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={cx(
        "grid size-9 shrink-0 place-items-center rounded-full bg-term-raised text-[0.9375rem] font-semibold text-ink ring-1 ring-term-line ring-inset",
        className,
      )}
      aria-hidden
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

// --- the list of markets ------------------------------------------------------------------------------

type ListTab = "all" | "watchlist";

/**
 * Every horse whose shares trade here, with a search and a watchlist. Each
 * row opens the horse's trading screen; its star keeps the horse on the
 * watchlist, in this browser. Shown in the Markets sheet and on the Markets page.
 */
export function MarketList({
  currentSlug,
  onNavigate,
  headClassName,
}: {
  /** The market on screen, marked as the current page. */
  currentSlug?: string;
  /** Called when a market is opened, so a sheet can close. */
  onNavigate?: () => void;
  /** Classes for the search and tabs above the list, such as to keep them in view. */
  headClassName?: string;
}) {
  const baseId = useId();
  const searchId = `${baseId}-search`;
  const tabPrefix = `${baseId}-tab`;
  const panelId = `${baseId}-panel`;
  const [search, setSearch] = useState("");
  const [tab, setTab] = useRemembered<ListTab>("marketList", ["all", "watchlist"], "all");
  const watchlist = useWatchlist();
  const query = useMarkets();
  const markets = query.data ?? [];
  const watched = markets.filter((market) => watchlist.watching(market.slug));
  const wanted = search.trim().toLowerCase();
  const shown = searchMarkets(tab === "watchlist" ? watched : markets, search);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const keys = searchListKeys(listRef, inputRef);

  let body: ReactNode;
  if (query.isPending) {
    body = (
      <p className="px-4 py-6">
        <Spinner label="Loading the markets" />
      </p>
    );
  } else if (query.error && !query.data) {
    body = <ErrorNotice error={query.error} className="m-4" />;
  } else if (markets.length === 0) {
    body = <p className="px-4 py-6 text-[0.9375rem] text-ink-soft">No horse&rsquo;s shares trade here right now.</p>;
  } else if (tab === "watchlist" && watched.length === 0) {
    body = <p className="px-4 py-6 text-[0.9375rem] text-ink-soft">Star a horse to keep it here.</p>;
  } else if (shown.length === 0) {
    body = <p className="px-4 py-6 text-[0.9375rem] text-ink-soft">No horse matches.</p>;
  } else {
    body = (
      <ul className="py-1">
        {shown.map((market) => {
          const current = market.slug === currentSlug;
          const watching = watchlist.watching(market.slug);
          return (
            <li key={market.offeringId} className={cx("flex items-center", current && "bg-term-raised/60")}>
              <Link
                to={`/horses/${market.slug}/trade`}
                aria-current={current ? "page" : undefined}
                onClick={onNavigate}
                className={cx(
                  "flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-2 pl-4 -outline-offset-2 hover:bg-term-raised/40",
                  ROW_PRESS,
                )}
              >
                <Initial name={market.horseName} />
                {/* The ticker and the names wrap rather than being cut short, so wider text spacing loses none of them. */}
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 text-[0.9375rem] font-semibold text-ink [overflow-wrap:anywhere]">
                      {marketTicker(market.slug)}
                    </span>
                    {market.state === "paused" && (
                      <span className="shrink-0 rounded bg-term-raised px-1 text-[0.75rem] leading-[1.125rem] font-semibold text-ink-soft">
                        Paused
                      </span>
                    )}
                  </span>
                  <span className="block text-[0.8125rem] text-ink-faint [overflow-wrap:anywhere]">
                    {market.horseName} · {market.stableName}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span className="figure text-[0.9375rem] leading-tight text-ink">
                    {market.stats.lastPriceCents === null ? (
                      <>
                        <span className="sr-only">No trades yet</span>
                        <span aria-hidden>–</span>
                      </>
                    ) : (
                      usd2(market.stats.lastPriceCents)
                    )}
                  </span>
                  <ChangePill stats={market.stats} />
                </span>
              </Link>
              <button
                type="button"
                aria-pressed={watching}
                aria-label={`Watch ${market.horseName}`}
                onClick={() => watchlist.toggle(market.slug)}
                className={cx(
                  "press mr-2 grid size-10 shrink-0 cursor-pointer place-items-center rounded-full -outline-offset-2 hover:bg-term-raised",
                  watching ? "text-ink" : "text-ink-faint hover:text-ink",
                )}
              >
                <Star className="size-5" fill={watching ? "currentColor" : "none"} aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div>
      <div className={headClassName}>
        <div className="px-4 pt-3 pb-2">
          <label htmlFor={searchId} className="sr-only">
            Search the markets
          </label>
          <span id={`${searchId}-keys`} className="sr-only">
            {SEARCH_LIST_KEYS_HINT}
          </span>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" aria-hidden />
            <input
              ref={inputRef}
              id={searchId}
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={keys.onInputKeyDown}
              aria-describedby={`${searchId}-keys`}
              placeholder="Search horses"
              autoComplete="off"
              className="h-10 w-full rounded-lg border border-term-line bg-term-raised pr-3 pl-9 text-[0.9375rem] text-ink placeholder:text-ink-faint"
            />
          </div>
        </div>
        <UnderlineTabs
          label="Markets to show"
          tabs={[
            { value: "all", label: "All" },
            { value: "watchlist", label: "Watchlist", count: watched.length },
          ]}
          value={tab}
          onChange={setTab}
          idPrefix={tabPrefix}
          panelId={panelId}
        />
      </div>
      <p role="status" className="sr-only">
        {wanted === "" || query.isPending ? "" : shown.length === 1 ? "1 horse matches" : `${count(shown.length)} horses match`}
      </p>
      <div ref={listRef} id={panelId} role="tabpanel" aria-labelledby={`${tabPrefix}-${tab}`} onKeyDown={keys.onListKeyDown}>
        {body}
      </div>
    </div>
  );
}

function MarketSheet({ open, onClose, currentSlug }: { open: boolean; onClose: () => void; currentSlug: string }) {
  return (
    <Sheet open={open} onClose={onClose} title="Markets" placement="full">
      <MarketList currentSlug={currentSlug} onNavigate={onClose} headClassName="sticky top-0 z-10 bg-term-panel" />
    </Sheet>
  );
}

// --- the menu ------------------------------------------------------------------------------------------

const MENU_ROW = cx(
  "flex h-12 w-full cursor-pointer items-center gap-3 px-4 text-left text-[0.9375rem] font-semibold -outline-offset-2",
  ROW_PRESS,
);

function MenuSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { ready, user } = useSession();
  const signOut = useSignOut();
  const navigate = useNavigate();
  const location = useLocation();
  const here = location.pathname + location.search;
  const links: { to: string; label: string; icon: typeof Globe }[] = [
    { to: "/", label: "Markets", icon: Globe },
    { to: "/horses", label: "Horses", icon: Trophy },
    { to: "/portfolio", label: "My shares", icon: ChartPie },
    { to: "/orders", label: "Orders", icon: List },
    ...(user ? [{ to: "/account", label: "Account settings", icon: CircleUserRound }] : []),
    { to: "/news", label: "News", icon: Newspaper },
    { to: "/developers", label: "API and assistants", icon: Code },
    { to: "/economics", label: "How the money works", icon: Coins },
    { to: "/risks", label: "Risks", icon: TriangleAlert },
    { to: "/about", label: "About SodaPop", icon: Info },
  ];

  const account = !ready ? null : user ? (
    <div className="py-1">
      <p className="truncate px-4 pt-2 pb-1 text-[0.8125rem] text-ink-faint">Signed in as {user.fullName}</p>
      <button
        type="button"
        disabled={signOut.isPending}
        onClick={() =>
          signOut.mutate(undefined, {
            onSuccess: () => {
              onClose();
              navigate("/");
            },
          })
        }
        className={cx(MENU_ROW, "text-ink hover:bg-term-raised disabled:cursor-not-allowed disabled:opacity-60")}
      >
        <LogOut className="size-5 text-ink-soft" aria-hidden />
        {signOut.isPending ? "Signing out…" : "Sign out"}
      </button>
      <ErrorNotice error={signOut.error} className="mx-4 mb-2" />
    </div>
  ) : (
    <div className="py-1">
      <Link to={withNext("/login", here)} onClick={onClose} className={cx(MENU_ROW, "text-ink hover:bg-term-raised")}>
        <LogIn className="size-5 text-ink-soft" aria-hidden />
        Sign in
      </Link>
      <Link to={withNext("/register", here)} onClick={onClose} className={cx(MENU_ROW, "text-ink hover:bg-term-raised")}>
        <UserPlus className="size-5 text-ink-soft" aria-hidden />
        Create an account
      </Link>
    </div>
  );

  return (
    <Sheet open={open} onClose={onClose} title="Menu" placement="left" footer={account}>
      <p className="px-4 pt-3 pb-2 text-[0.8125rem] leading-snug text-ink-faint">
        A practice market on sample data. No money changes hands.
      </p>
      <nav aria-label="Site">
        <ul className="pb-2">
          {links.map((link) => (
            <li key={link.to}>
              <NavLink
                to={link.to}
                end
                onClick={onClose}
                className={({ isActive }) => cx(MENU_ROW, "text-ink hover:bg-term-raised", isActive && "bg-term-raised")}
              >
                <link.icon className="size-5 text-ink-soft" aria-hidden />
                {link.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </Sheet>
  );
}

// --- how the market works ------------------------------------------------------------------------------

function HelpTopic({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="font-sans text-[0.9375rem] font-semibold tracking-normal text-ink">{title}</h3>
      <p className="mt-1 text-[0.9375rem] leading-relaxed text-ink-soft">{children}</p>
    </div>
  );
}

function HelpSheet({ open, onClose, horseLink }: { open: boolean; onClose: () => void; horseLink?: string | undefined }) {
  const linkClass = cx(
    "-mx-4 flex min-h-11 items-center justify-between gap-3 px-4 text-[0.9375rem] font-semibold text-ink hover:underline",
    ROW_PRESS,
  );
  return (
    <Sheet open={open} onClose={onClose} title="How this market works">
      <div className="space-y-4 px-4 py-4">
        <HelpTopic title="Practice only">
          This market runs on sample data. No money changes hands, and no real shares are bought or sold.
        </HelpTopic>
        <HelpTopic title="Limit orders">
          A limit order names your price: the most you will pay, or the least you will take. It trades at that price or better, and waits in
          the order book as an open order until it trades or you cancel it. You can have up to {MAX_OPEN_ORDERS_PER_HORSE} open orders in
          one horse. With that many open, a new order still goes through when all of it trades at once.
        </HelpTopic>
        <HelpTopic title="Bids and asks">
          A bid is a price a buyer is waiting to pay, and an ask, or offer, a price a seller is waiting to take. The best bid is the highest
          and the best ask the lowest; the gap between them is the spread.
        </HelpTopic>
        <HelpTopic title="Market orders">
          A market order takes the best prices on offer at once, going no more than {MARKET_ORDER_BAND_BPS / 100}% past the best one.
          Whatever does not trade at once is cancelled, never left waiting. When the best price is itself more than{" "}
          {MARKET_ORDER_REFERENCE_BAND_BPS / 100}% from the last price, a market order is refused: a limit order trades at the price you
          name.
        </HelpTopic>
        <HelpTopic title="Which order trades first">The best price trades first. At the same price, the order placed first does.</HelpTopic>
        <HelpTopic title="Your own orders">
          You cannot trade with yourself. An order that would meet one of your own waiting orders is refused, so cancel that one first.
        </HelpTopic>
        <HelpTopic title="Pauses">
          Trading pauses on race day for a race the owners chose, until the result is posted or, at the latest, the end of the next day, and
          when the stable says news is coming, until the news is posted. SodaPop can pause trading too. While it is paused only limit orders
          can be placed. They wait, and trading reopens with an auction: every order that can trade does, at one price. People who work with
          the horse cannot trade while a race the owners chose is pending or trading is paused, and take no part in that auction.
        </HelpTopic>
        <HelpTopic title="Payouts and calls for more money">
          A payout goes to those who own the shares on the day it is declared, so a share bought afterwards comes without it: the bids
          waiting that day are cancelled. A call for more money is owed by the owners on the day it goes out, and an owner cannot sell
          until their part is paid: the offers waiting that day are cancelled. Each cancelled order says why. Place it again at a price
          that allows for the payout or the call.
        </HelpTopic>
        <HelpTopic title="Who may buy">
          That depends on how the shares were first sold. Shares sold under Regulation Crowdfunding, for example, can be resold in their
          first year only to accredited investors. Buyers pass the same checks as in the offering, and sellers can sell only shares they own
          and have not already offered.
        </HelpTopic>
      </div>
      <ul className="border-t border-term-line px-4 py-1">
        <li>
          <Link to="/risks" onClick={onClose} className={linkClass}>
            Risks of owning a racehorse
            <ChevronRight className="size-4 shrink-0 text-ink-soft" aria-hidden />
          </Link>
        </li>
        {horseLink && (
          <li>
            <Link to={horseLink} onClick={onClose} className={linkClass}>
              About this horse
              <ChevronRight className="size-4 shrink-0 text-ink-soft" aria-hidden />
            </Link>
          </li>
        )}
      </ul>
    </Sheet>
  );
}

// --- the member's orders, and the ones that traded since they last looked ------------------------------

/** Every order of the signed-in member, in every horse: the latest hundred, newest first. */
export function useMyOrders(enabled: boolean) {
  return useQuery({
    queryKey: ["my-orders", "all"],
    // Each request gives up after a while, and stops when react-query no longer needs it, as the trading screen's do.
    queryFn: ({ signal }) => api.get<MarketOrderDto[]>("/orders?which=all", { signal, timeoutMs: REQUEST_TIMEOUT_MS }),
    enabled,
    refetchInterval: 15_000,
  });
}

/** The signed-in member's open orders, in every horse, however long ago they were placed. */
export function useMyOpenOrders(enabled: boolean) {
  return useQuery({
    queryKey: ["my-orders", "open"],
    queryFn: ({ signal }) => api.get<MarketOrderDto[]>("/orders", { signal, timeoutMs: REQUEST_TIMEOUT_MS }),
    enabled,
    refetchInterval: 15_000,
  });
}

// The trades a member has seen are kept in this browser, for each member, so
// signing in as someone else on the same browser starts afresh for them.
const SEEN_KEY = "sodapop.trade.seenFills";
const SEEN_LIMIT = 300;
const seenListeners = new Set<() => void>();
// Used when the browser keeps nothing: what was seen then lasts while the page is open.
const seenMemory = new Map<string, string>();

function readSeen(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return seenMemory.get(key) ?? null;
  }
}

function writeSeen(key: string, keys: readonly string[]) {
  const raw = JSON.stringify(keys.slice(0, SEEN_LIMIT));
  seenMemory.set(key, raw);
  try {
    window.localStorage.setItem(key, raw);
  } catch {
    // Kept in memory only.
  }
  for (const notify of seenListeners) notify();
}

function subscribeSeen(notify: () => void): () => void {
  seenListeners.add(notify);
  // Another tab opened its notifications.
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(SEEN_KEY)) notify();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    seenListeners.delete(notify);
    window.removeEventListener("storage", onStorage);
  };
}

/** The trades seen before, or null when nothing was ever kept. */
function parseSeen(raw: string | null): ReadonlySet<string> | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((entry): entry is string => typeof entry === "string")) : null;
  } catch {
    return null;
  }
}

/** An order that traded, with the shares traded so far: more of the same order trading later is news again. */
const fillKey = (order: MarketOrderDto) => `${order.id}:${order.unitsFilled}`;
/** When an order last changed: when it finished, or when it was placed while it still waits. */
const tradedAt = (order: MarketOrderDto) => order.closedAt ?? order.createdAt;

/**
 * The member's orders that traded, newest first, and which of those trades
 * are new since they last opened their notifications. The first time, every
 * trade so far counts as seen, so only later ones are news.
 */
export function useOrderAlerts() {
  const { ready, user } = useSession();
  const query = useMyOrders(Boolean(user));
  const storageKey = user ? `${SEEN_KEY}.${user.id}` : null;
  const raw = useSyncExternalStore(
    subscribeSeen,
    () => (storageKey ? readSeen(storageKey) : null),
    () => null,
  );
  const seen = useMemo(() => parseSeen(raw), [raw]);
  const traded = useMemo(
    () => (query.data ?? []).filter((order) => order.unitsFilled > 0).sort((a, b) => Date.parse(tradedAt(b)) - Date.parse(tradedAt(a))),
    [query.data],
  );
  const keys = useMemo(() => traded.map(fillKey), [traded]);
  const loaded = query.isSuccess;
  useEffect(() => {
    if (storageKey && loaded && seen === null) writeSeen(storageKey, keys);
  }, [storageKey, loaded, seen, keys]);
  const unseenKeys = useMemo(() => (seen ? keys.filter((key) => !seen.has(key)) : []), [keys, seen]);
  const markSeen = useCallback(() => {
    if (!storageKey) return;
    const now = new Set(keys);
    const before = parseSeen(readSeen(storageKey)) ?? new Set<string>();
    writeSeen(storageKey, [...keys, ...[...before].filter((key) => !now.has(key))]);
  }, [storageKey, keys]);
  return {
    /** False until the session is known. */
    ready,
    signedIn: Boolean(user),
    /** The latest thirty orders that traded, in full or in part. */
    orders: traded.slice(0, 30),
    /** Trades not seen yet, as `${orderId}:${sharesTraded}`. */
    unseenKeys,
    /** Count every trade so far as seen. */
    markSeen,
    isPending: query.isPending,
    error: query.error,
  };
}

export type OrderAlerts = ReturnType<typeof useOrderAlerts>;

/** One order that traded, in words: "Bought 2 shares of Soda Pop at $90.50 on average". */
function alertWords(order: MarketOrderDto): string {
  const buy = order.side === "buy";
  const at = order.averagePriceCents === null ? "" : ` at ${usd2(order.averagePriceCents)}${order.unitsFilled > 1 ? " on average" : ""}`;
  if (order.status === "filled") return `${buy ? "Bought" : "Sold"} ${plural(order.units, "share")} of ${order.horseName}${at}`;
  if (order.status === "open") {
    return `${count(order.unitsFilled)} of ${plural(order.units, "share")} ${buy ? "bought" : "sold"} so far in ${order.horseName}${at ? `,${at}` : ""}`;
  }
  return `${buy ? "Bought" : "Sold"} ${count(order.unitsFilled)} of ${plural(order.units, "share")} of ${order.horseName}${at}; the rest of the order was cancelled`;
}

/**
 * The orders that traded, newest first, each linking to its horse's market.
 * The sheet builds this only while it is open or sliding out, so the list is
 * not made again on every poll while nobody can see it.
 */
function AlertsList({ alerts, fresh, onClose }: { alerts: OrderAlerts; fresh: ReadonlySet<string>; onClose: () => void }) {
  const location = useLocation();
  if (!alerts.ready || (alerts.signedIn && alerts.isPending)) {
    return (
      <p className="px-4 py-6">
        <Spinner label="Loading your orders" />
      </p>
    );
  }
  if (!alerts.signedIn) {
    return (
      <p className="px-4 py-5 text-[0.9375rem] text-ink-soft">
        <Link
          to={withNext("/login", location.pathname + location.search)}
          onClick={onClose}
          className="font-semibold text-ink underline underline-offset-2 active:opacity-70"
        >
          Sign in
        </Link>{" "}
        to see when your orders trade.
      </p>
    );
  }
  if (alerts.error && alerts.orders.length === 0) return <ErrorNotice error={alerts.error} className="m-4" />;
  if (alerts.orders.length === 0) return <p className="px-4 py-5 text-[0.9375rem] text-ink-soft">None of your orders has traded yet.</p>;
  return (
    <ul className="py-1">
      {alerts.orders.map((order) => {
        const at = tradedAt(order);
        return (
          <li key={order.id}>
            <Link
              to={`/horses/${order.horseSlug}/trade`}
              onClick={onClose}
              className={cx("flex items-start gap-3 px-4 py-3 -outline-offset-2 hover:bg-term-raised/40", ROW_PRESS)}
            >
              <Initial name={order.horseName} className="mt-0.5" />
              <span className="min-w-0 flex-1">
                <span className="block text-[0.9375rem] leading-snug text-ink">
                  {fresh.has(fillKey(order)) && (
                    <>
                      <span className="inline-block rounded bg-ink px-1 align-[0.0625rem] text-[0.75rem] leading-4 font-semibold text-term-bg">
                        New
                      </span>{" "}
                    </>
                  )}
                  {alertWords(order)}
                </span>
                <span className="mt-0.5 block text-[0.8125rem] text-ink-faint">
                  {order.status === "open" && "Placed "}
                  <time dateTime={at}>{placedAt(at)}</time> · {marketTicker(order.horseSlug)}
                </span>
              </span>
              <ChevronRight className="mt-2.5 size-4 shrink-0 text-ink-faint" aria-hidden />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function AlertsSheet({ open, onClose, alerts }: { open: boolean; onClose: () => void; alerts: OrderAlerts }) {
  // The trades that were news when the sheet opened, or that arrived while it is open, marked "New" until it closes.
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const { unseenKeys, markSeen } = alerts;
  const unseen = unseenKeys.join(" ");
  useEffect(() => {
    if (!open) {
      setFresh((current) => (current.size === 0 ? current : new Set()));
      return;
    }
    if (unseenKeys.length === 0) return;
    setFresh((current) => new Set([...current, ...unseenKeys]));
    markSeen();
    // Runs when the sheet opens, and again when more trades arrive while it is open.
  }, [open, unseen]);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Notifications"
      footer={
        alerts.signedIn ? (
          <Link
            to="/orders"
            onClick={onClose}
            className={cx(
              "flex min-h-12 items-center justify-between gap-3 px-4 text-[0.9375rem] font-semibold text-ink -outline-offset-2 hover:bg-term-raised/40",
              ROW_PRESS,
            )}
          >
            See all your orders
            <ChevronRight className="size-4 text-ink-soft" aria-hidden />
          </Link>
        ) : undefined
      }
    >
      <AlertsList alerts={alerts} fresh={fresh} onClose={onClose} />
    </Sheet>
  );
}

// --- the bar along the top of a phone --------------------------------------------------------------------

type SheetName = "menu" | "markets" | "help" | "alerts";

/**
 * The bar along the top of a phone screen, 60px tall: the menu at the
 * left; in the middle the market on screen with its change over 24 hours,
 * which opens the list of markets (or, without a market, the page's title);
 * help and notifications at the right. The page makes it stick to the top.
 */
export function PhoneTopBar({
  market,
  title,
  horseLink,
}: {
  /** The market on screen; `stale` while its figures may be out of date, which greys its change out. */
  market?: { slug: string; horseName: string; stableName: string; stats: MarketStatsDto; stale?: boolean } | null;
  /** Shown in the middle when there is no market. Visual only: the page has the same words in its h1. */
  title?: string;
  /** The horse's page, for a link in the help. */
  horseLink?: string;
}) {
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const close = useCallback(() => setSheet(null), []);
  const alerts = useOrderAlerts();
  const unseen = alerts.unseenKeys.length;
  const ticker = market ? marketTicker(market.slug) : "";

  return (
    <>
      <header className="grid h-15 grid-cols-[1fr_auto_1fr] items-center gap-2 bg-term-bg px-4 max-[389px]:gap-1.5 max-[389px]:px-3">
        <div className="flex">
          <button type="button" aria-label="Menu" aria-haspopup="dialog" onClick={() => setSheet("menu")} className={ROUND_BUTTON}>
            <Menu className="size-[1.125rem]" aria-hidden />
          </button>
        </div>
        <div className="flex min-w-0 justify-center">
          {market ? (
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setSheet("markets")}
              className="press relative flex h-9 min-w-0 cursor-pointer items-center gap-1.5 rounded-full px-2 before:absolute before:inset-x-0 before:-inset-y-1 before:rounded-full hover:bg-term-raised max-[389px]:gap-1 max-[389px]:px-1"
            >
              {/* The name comes from the text inside and starts with what the button shows: the ticker (14px, as on the
                  reference, where its capitals stand 10px tall), then the change in words (the pill reads it so; its
                  figures are 10px here, as on the reference, and 12px in the list of markets), then the horse and where
                  the button leads. Under 360px the pill is left to screen readers, so the whole ticker fits: the price
                  just below shows the same change. */}
              <span className="truncate text-sm font-semibold text-ink">{ticker}</span>
              <span className="sr-only">, </span>
              <ChangePill stats={market.stats} stale={market.stale} className="text-[0.625rem]! max-[360px]:sr-only" />
              <span className="sr-only">, {market.horseName}. Markets</span>
              <ChevronDown className="size-4 shrink-0 text-ink" strokeWidth={2.5} aria-hidden />
            </button>
          ) : title ? (
            <p className="truncate text-[1.0625rem] font-semibold text-ink" aria-hidden>
              {title}
            </p>
          ) : null}
        </div>
        <div className="flex justify-end gap-2 max-[389px]:gap-1.5">
          <button
            type="button"
            aria-label="How this market works"
            aria-haspopup="dialog"
            onClick={() => setSheet("help")}
            className={ROUND_BUTTON}
          >
            <CircleHelp className="size-[0.9375rem]" strokeWidth={2.25} aria-hidden />
          </button>
          <button
            type="button"
            aria-label={unseen > 0 ? `Notifications, ${count(unseen)} new` : "Notifications"}
            aria-haspopup="dialog"
            onClick={() => setSheet("alerts")}
            className={ROUND_BUTTON}
          >
            <Bell className="size-[0.9375rem]" strokeWidth={2.25} aria-hidden />
            {unseen > 0 && (
              <span className="absolute top-2.5 right-2.5 size-1 rounded-full bg-term-sell-text ring-[1.5px] ring-term-line" aria-hidden />
            )}
          </button>
        </div>
      </header>
      <MenuSheet open={sheet === "menu"} onClose={close} />
      {market && <MarketSheet open={sheet === "markets"} onClose={close} currentSlug={market.slug} />}
      <HelpSheet open={sheet === "help"} onClose={close} horseLink={horseLink} />
      <AlertsSheet open={sheet === "alerts"} onClose={close} alerts={alerts} />
    </>
  );
}

// --- the bar floating along the bottom of a phone ---------------------------------------------------------

type NavItem = "markets" | "trade" | "portfolio" | "history";

/**
 * Markets, Trade, Portfolio and History, on a bar floating over the bottom
 * of a phone screen while the page scrolls under it. The bar is glass, as on
 * the reference: a grey between term-line and ink at 65%, which over the
 * page's black reads as the reference's grey, lets about a third of what
 * scrolls under it show through, a little more vivid and blurred only 4px,
 * so rows passing under stay readable as soft shapes. Over the brightest
 * thing that can pass under it (a green order button on a short phone) its
 * labels keep better than 4.5:1. Trade goes back to the market opened last.
 * Hidden on a wide screen; pages pad their bottom with NAV_CLEARANCE to clear
 * it.
 */
export function BottomNav({ active }: { active: NavItem | null }) {
  const location = useLocation();
  const onTrade = /^\/horses\/[^/]+\/trade$/.test(location.pathname);
  const last = lastMarketSlug();
  const markets = useMarkets(!onTrade && !last);
  const first = markets.data?.[0]?.slug;
  const tradeTo = onTrade
    ? location.pathname + location.search
    : last
      ? `/horses/${last}/trade`
      : first
        ? `/horses/${first}/trade`
        : "/";
  const items: { value: NavItem; to: string; label: string; icon: typeof Globe }[] = [
    { value: "markets", to: "/", label: "Markets", icon: Globe },
    { value: "trade", to: tradeTo, label: "Trade", icon: ArrowRightLeft },
    { value: "portfolio", to: "/portfolio", label: "Portfolio", icon: ChartPie },
    { value: "history", to: "/orders", label: "Orders", icon: List },
  ];
  return (
    <nav aria-label="Trading" className="fixed inset-x-5 bottom-[max(1.3125rem,env(safe-area-inset-bottom))] z-30 lg:hidden">
      {/* Solid where the blur cannot be drawn or the phone asks for less transparency: unblurred, text passing
          under the bar would leave its labels at about 3:1. */}
      <ul className="flex h-[3.875rem] rounded-full border border-ink/10 bg-[color-mix(in_srgb,var(--color-ink)_18%,var(--color-term-line))]/65 px-2.5 py-[3px] shadow-[0_8px_24px_rgb(0_0_0/0.45)] inset-shadow-2xs inset-shadow-ink/12 backdrop-blur-xs backdrop-saturate-150 [@media(prefers-reduced-transparency:reduce)]:bg-term-raised [@supports_not_((backdrop-filter:blur(0))_or_(-webkit-backdrop-filter:blur(0)))]:bg-term-raised">
        {items.map((item) => {
          const current = item.value === active;
          return (
            <li key={item.value} className="flex flex-1">
              <Link
                to={item.to}
                aria-current={current ? "page" : undefined}
                className={cx(
                  "press relative isolate flex flex-1 flex-col items-center justify-center gap-1.5 rounded-full pt-1 text-[0.625rem] leading-3 font-semibold text-ink",
                  // The current item sits on a darker pill, 5px inside the bar's edge, that reaches 6px past its quarter of the bar on
                  // either side, as on the reference; the pill takes no taps, so each item's target stays its quarter.
                  "before:pointer-events-none before:absolute before:inset-y-px before:-inset-x-1.5 before:-z-10 before:rounded-full",
                  // With forced colours, where the darker pill cannot show, the current item is ringed instead.
                  current
                    ? "before:bg-term-bg/70 forced-colors:before:border-2 forced-colors:before:border-[CanvasText]"
                    : "hover:before:bg-term-bg/30",
                )}
              >
                <item.icon className="size-[1.375rem]" aria-hidden />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

// --- the bar along the top of a wide screen -----------------------------------------------------------------

/**
 * The trading screens' bar on a wide screen: SodaPop, the site's main links
 * in the order the rest of the site shows them, and the member's own.
 */
export function DesktopTopBar({ horseLink }: { horseLink?: string | null }) {
  const { ready, user, platform } = useSession();
  const location = useLocation();
  // Until the site's settings arrive the bar takes it that shares trade, as they do wherever this bar is linked to.
  const sharesTrade = !ready || platform.practiceMarket;
  const onTrade = /^\/horses\/[^/]+\/trade$/.test(location.pathname);
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    cx(
      "rounded px-2 py-1.5 text-sm font-semibold whitespace-nowrap hover:bg-term-raised hover:text-ink",
      isActive ? "bg-term-raised text-ink" : "text-ink-soft",
    );
  return (
    <header className="border-b border-term-line bg-term-panel">
      <div className="flex h-12 items-center gap-2 px-3">
        <Link to="/" aria-label="SodaPop home" className="mr-2 shrink-0 [&_.font-brand]:text-[1.2rem]">
          <Wordmark />
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1">
          {sharesTrade && (
            <NavLink to="/" end className={linkClass}>
              Markets
            </NavLink>
          )}
          {sharesTrade &&
            (onTrade ? (
              <Link to={location.pathname + location.search} aria-current="page" className={linkClass({ isActive: true })}>
                Trade
              </Link>
            ) : (
              <Link to="/trade" className={linkClass({ isActive: false })}>
                Trade
              </Link>
            ))}
          <NavLink to="/horses" end className={linkClass}>
            Horses
          </NavLink>
          <NavLink to="/news" end className={linkClass}>
            News
          </NavLink>
          <NavLink to="/developers" end className={linkClass}>
            API
          </NavLink>
        </nav>
        {sharesTrade && (
          <span className="ml-2 hidden rounded-full border border-term-book/50 px-2 py-0.5 text-[0.7rem] font-semibold whitespace-nowrap text-term-book-text xl:inline">
            Practice market
          </span>
        )}
        <nav aria-label="Yours" className="ml-auto flex items-center gap-1">
          {horseLink && (
            <Link to={horseLink} className={linkClass({ isActive: false })}>
              Horse page
            </Link>
          )}
          {ready && user && (
            <>
              <NavLink to="/portfolio" end className={linkClass}>
                My shares
              </NavLink>
              {sharesTrade && (
                <NavLink to="/orders" end className={linkClass}>
                  Orders
                </NavLink>
              )}
              <NavLink
                to="/account"
                end
                className={(state) => cx(linkClass(state), "inline-flex items-center gap-1.5")}
                aria-label={`Account settings, ${user.fullName}`}
                title="Account settings"
              >
                <Settings className="size-4" aria-hidden />
                {user.fullName.split(" ")[0]}
              </NavLink>
            </>
          )}
          {ready && !user && (
            <>
              <Link to={withNext("/login", location.pathname + location.search)} className={linkClass({ isActive: false })}>
                Sign in
              </Link>
              <Link
                to={withNext("/register", location.pathname + location.search)}
                className="rounded bg-ink px-2.5 py-1.5 text-sm font-semibold whitespace-nowrap text-term-bg hover:brightness-90"
              >
                Create account
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

// --- the frame of the Markets and History pages ---------------------------------------------------------------

/**
 * A dark page laid out like the trading screen: on a phone the bar along the
 * top (showing `title`) and the floating bar along the bottom; on a wide
 * screen the desktop bar. The page puts its own h1 inside `children`.
 */
export function TradeAppFrame({ title, active, children }: { title: string; active: "markets" | "history"; children: ReactNode }) {
  useTerminalPage();
  const wide = useWideScreen();
  // Each page opens at its top, as the site's other pages do.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);
  return (
    <div className="terminal flex min-h-dvh flex-col bg-term-bg">
      <a
        href="#app-main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-ink focus:px-3 focus:py-2 focus:text-term-bg"
      >
        Skip to content
      </a>
      {wide ? (
        <DesktopTopBar />
      ) : (
        <div className="sticky top-0 z-20 bg-term-bg">
          <PhoneTopBar title={title} />
        </div>
      )}
      <main id="app-main" className={cx("w-full flex-1", !wide && NAV_CLEARANCE)}>
        {children}
      </main>
      {!wide && <BottomNav active={active} />}
    </div>
  );
}
