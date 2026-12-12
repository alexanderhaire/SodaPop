/**
 * What every part of the trading screens shares: how a horse's market is
 * named, the change over 24 hours, choices remembered in the browser, the
 * horses a member watches, and the dark page they all sit on.
 */

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ArrowDown, ArrowUp, LoaderCircle } from "lucide-react";
import { marketSymbol, type MarketDto, type MarketStatsDto, type MarketSummaryDto } from "@sodapop/shared";
import { api } from "../../lib/api.ts";
import { percentSigned, usd2 } from "../../lib/format.ts";
import { Button, cx } from "../ui.tsx";

/**
 * A horse's market named like a trading pair: its name in capitals, priced in
 * US dollars. The same name the market data API gives as a market's symbol.
 */
export const marketTicker = marketSymbol;

/**
 * Keys for a search box over a list of links: Enter opens the first link, the down arrow moves into the list, and
 * there the arrows move from link to link, up from the first back to the box.
 */
export function searchListKeys(list: RefObject<HTMLElement | null>, input: RefObject<HTMLInputElement | null>) {
  const links = () => [...(list.current?.querySelectorAll<HTMLAnchorElement>("a[href]") ?? [])];
  return {
    onInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
      if (event.key !== "Enter" && event.key !== "ArrowDown") return;
      const first = links()[0];
      if (!first) return;
      event.preventDefault();
      if (event.key === "Enter") first.click();
      else first.focus();
    },
    onListKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const all = links();
      const at = all.indexOf(document.activeElement as HTMLAnchorElement);
      if (at < 0) return;
      event.preventDefault();
      if (event.key === "ArrowDown") all[Math.min(at + 1, all.length - 1)]!.focus();
      else if (at === 0) input.current?.focus();
      else all[at - 1]!.focus();
    },
  };
}

/** Said to screen readers about a search box that searchListKeys drives. */
export const SEARCH_LIST_KEYS_HINT = "Enter opens the first horse listed, and the arrow keys move through the list.";

// --- sizes the pages around the phone's floating bar need ----------------------------------------

/**
 * How far the top of the floating bar sits above the bottom of the screen, as
 * a CSS length: its gap from the edge (21px, as on the reference screenshots,
 * or the phone's home bar if that is more) plus its height (62px, its
 * hairline included). Anything pinned above the bar, such as Buy and Sell,
 * sits on this.
 */
export const NAV_TOP = "calc(max(1.3125rem, env(safe-area-inset-bottom)) + 3.875rem)";

/** Bottom padding for a page under the floating bar, so its last lines scroll clear of it. */
export const NAV_CLEARANCE = "pb-[calc(max(1.3125rem,env(safe-area-inset-bottom))_+_3.875rem_+_1.5rem)]";

/** How often the book and the trades are fetched again while a market is open on screen. */
export const POLL_MS = 3_000;

/** How long a request for the market may take before it is given up, so one that hangs cannot stop the polls. */
export const REQUEST_TIMEOUT_MS = 10_000;

/** The markets, busiest first, as the front page, the list of horses and the trading screens share them. */
export function useMarkets(enabled = true) {
  return useQuery({
    queryKey: ["markets"],
    queryFn: ({ signal }) => api.get<MarketSummaryDto[]>("/markets", { signal, timeoutMs: REQUEST_TIMEOUT_MS }),
    enabled,
    refetchInterval: 15_000,
  });
}

/**
 * Figures that may be out of date, and a chart still loading a new span, are greyed out. They lose their colour but
 * not their contrast, so every word stays as easy to read (fading them back would take the faintest below 4.5:1).
 * With forced colours, where every word is already one colour, their words take the system's colour for text that
 * is out of use instead.
 */
export const FADE = "transition-[filter] duration-300 motion-reduce:transition-none";
export const FADED = "grayscale forced-colors:text-[GrayText] forced-colors:[&_*]:text-[GrayText]!";

const zonedFormats = new WeakMap<Intl.DateTimeFormatOptions, Map<string, Intl.DateTimeFormat>>();

/**
 * A US English date formatter for a time zone, made once for each set of
 * options and zone: making one costs far more than using it, and the lists
 * on these screens format a date on every row. Pass options kept in a
 * constant, as they are looked up by the object itself.
 */
export function zonedFormat(options: Intl.DateTimeFormatOptions, timeZone: string): Intl.DateTimeFormat {
  let byZone = zonedFormats.get(options);
  if (!byZone) {
    byZone = new Map();
    zonedFormats.set(options, byZone);
  }
  let format = byZone.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { ...options, timeZone });
    byZone.set(timeZone, format);
  }
  return format;
}

/** A choice on the trading screens remembered in the browser, such as the span of each candle. */
export function useRemembered<T extends string>(key: string, allowed: readonly T[], fallback: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = window.localStorage.getItem(`sodapop.trade.${key}`);
      return allowed.includes(stored as T) ? (stored as T) : fallback;
    } catch {
      return fallback;
    }
  });
  const remember = useCallback(
    (next: T) => {
      setValue(next);
      try {
        window.localStorage.setItem(`sodapop.trade.${key}`, next);
      } catch {
        // A browser that keeps nothing still works, without remembering.
      }
    },
    [key],
  );
  return [value, remember];
}

/** The trading screens' page colour (styles.css, --color-term-bg), for the browser's own bars too. */
const TERMINAL_THEME_COLOR = "#0a0b0d";
/** How many trading pages are open, and the colour the rest of the site gives the browser's bars (index.html). */
let terminalPages = 0;
let siteThemeColor: string | null = null;

/**
 * The page is dark to its edges, overscroll included, while it is open, and
 * so are the bars a phone's browser draws around it (theme-color). Leaving
 * for the rest of the site gives them back their colour.
 */
export function useTerminalPage() {
  useEffect(() => {
    const root = document.documentElement;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (terminalPages === 0) siteThemeColor = meta?.content ?? null;
    terminalPages += 1;
    root.classList.add("terminal-page");
    if (meta) meta.content = TERMINAL_THEME_COLOR;
    return () => {
      terminalPages -= 1;
      if (terminalPages > 0) return;
      root.classList.remove("terminal-page");
      if (meta && siteThemeColor !== null) meta.content = siteThemeColor;
    };
  }, []);
}

/** The change over 24 hours, in cents and as a percentage; null without a price a day ago. */
export function dayChange(stats: MarketStatsDto): { cents: number; percent: number } | null {
  if (stats.lastPriceCents === null || stats.priceDayAgoCents === null || stats.priceDayAgoCents === 0) return null;
  const cents = stats.lastPriceCents - stats.priceDayAgoCents;
  return { cents, percent: (cents / stats.priceDayAgoCents) * 100 };
}

/** Which way a change went, for its colour and its words. */
export function direction(cents: number | null | undefined): "up" | "down" | "flat" {
  if (!cents) return "flat";
  return cents > 0 ? "up" : "down";
}

/**
 * The 24-hour change in dollars and as a percentage, with an arrow. A change too small to show as a percentage
 * reads "+$0.01 (under 0.01%)": the dollars keep the sign and the arrow.
 */
export function Change({ stats, className }: { stats: MarketStatsDto; className?: string }) {
  const change = dayChange(stats);
  if (!change) return <span className={cx("text-ink-faint", className)}>–</span>;
  const way = direction(change.cents);
  const sign = way === "up" ? "+" : way === "down" ? "−" : "";
  return (
    <span
      className={cx(
        "figure inline-flex items-center gap-0.5",
        way === "up" && "text-term-buy-text",
        way === "down" && "text-term-sell-text",
        way === "flat" && "text-ink-soft",
        className,
      )}
    >
      {way === "up" && <ArrowUp className="size-3.5" aria-hidden />}
      {way === "down" && <ArrowDown className="size-3.5" aria-hidden />}
      <span className="sr-only">{way === "up" ? "Up" : way === "down" ? "Down" : "No change,"}</span>
      {sign}
      {usd2(Math.abs(change.cents))} ({percentSigned(change.percent)})
    </span>
  );
}

/** The 24-hour change as a percentage alone, as a list of markets shows it. */
export function ChangePercent({ stats, className }: { stats: MarketStatsDto; className?: string }) {
  const change = dayChange(stats);
  if (!change) return <span className={cx("text-sm text-ink-faint", className)}>–</span>;
  const way = direction(change.cents);
  return (
    <span
      className={cx(
        "figure text-sm",
        way === "up" && "text-term-buy-text",
        way === "down" && "text-term-sell-text",
        way === "flat" && "text-ink-soft",
        className,
      )}
    >
      <span className="sr-only">{way === "up" ? "Up " : way === "down" ? "Down " : "No change, "}</span>
      {percentSigned(change.percent, true)}
    </span>
  );
}

// --- rows that glow when they change --------------------------------------------------------------

/**
 * A row's glow at its brightest: the buy colour, the sell colour, or the ink, faint. Figures in the buy or sell colour
 * keep 4.5:1 over it at its brightest, on either screen; one over a bar of depth glows fainter ("up-text", "down-text").
 */
const GLOW = {
  up: "rgb(43 181 160 / 0.3)",
  down: "rgb(201 74 82 / 0.3)",
  "up-text": "rgb(43 181 160 / 0.12)",
  "down-text": "rgb(201 74 82 / 0.1)",
  none: "rgb(245 247 250 / 0.12)",
} as const;

/** How long a row glows after it changes. */
const ROW_FLASH_MS = 600;

/**
 * Rows that changed since the last poll glow once, for 600ms, as an
 * exchange's book and trades do: a level of the book whose amount changed or
 * that just appeared, or a trade that just arrived. `rows` pairs each row's
 * key with what it shows. The elements to light up inside `container` carry
 * the key in `data-flash`, and `data-flash-tone` ("up", "down" or "none")
 * picks the colour. The rows seen first do not glow, nor rows on a tab that
 * is hidden, and nothing glows for a reader who asked for less motion. Each
 * glow is one animation on the element, with no timer to clear and no state
 * to set.
 */
export function useRowFlash(container: RefObject<HTMLElement | null>, rows: readonly (readonly [key: string, shows: string | number])[]) {
  const seen = useRef<ReadonlyMap<string, string | number> | null>(null);
  const signature = rows.map(([key, shows]) => `${key}=${shows}`).join("|");
  useEffect(() => {
    const now = new Map(rows);
    const before = seen.current;
    seen.current = now;
    const box = container.current;
    // A table on a hidden tab has no boxes on screen.
    if (!before || !box || box.getClientRects().length === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const [key, shows] of now) {
      if (before.get(key) === shows) continue;
      for (const element of box.querySelectorAll<HTMLElement>(`[data-flash="${CSS.escape(key)}"]`)) {
        const tone = element.dataset.flashTone;
        const glow = tone && tone in GLOW ? GLOW[tone as keyof typeof GLOW] : GLOW.none;
        element.animate([{ backgroundColor: glow }, { backgroundColor: "transparent" }], { duration: ROW_FLASH_MS, easing: "ease-out" });
      }
    }
    // Runs when what the rows show changes, not each time the screen draws.
  }, [signature, container]);
}

// --- the horses a member watches ------------------------------------------------------------------
//
// Kept in this browser only, like the other choices on these screens. Every
// part of the page that shows a star reads the same list, so they agree.

const WATCH_KEY = "sodapop.trade.watchlist";
const watchers = new Set<() => void>();
let watchCache: { raw: string | null; slugs: readonly string[] } = { raw: null, slugs: [] };
// Used when the browser keeps nothing: the list then lasts while the page is open.
let watchMemory: readonly string[] = [];

function readWatchlist(): readonly string[] {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(WATCH_KEY);
  } catch {
    return watchMemory;
  }
  if (raw !== watchCache.raw) {
    let slugs: string[] = [];
    try {
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) slugs = parsed.filter((entry): entry is string => typeof entry === "string");
    } catch {
      slugs = [];
    }
    watchCache = { raw, slugs };
  }
  return watchCache.slugs;
}

function writeWatchlist(slugs: readonly string[]) {
  watchMemory = slugs;
  try {
    window.localStorage.setItem(WATCH_KEY, JSON.stringify(slugs));
  } catch {
    // Kept in memory only.
  }
  for (const notify of watchers) notify();
}

function subscribeWatchlist(notify: () => void): () => void {
  watchers.add(notify);
  // Another tab changed the list.
  const onStorage = (event: StorageEvent) => {
    if (event.key === WATCH_KEY) notify();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    watchers.delete(notify);
    window.removeEventListener("storage", onStorage);
  };
}

/** The horses this browser watches, by slug, and a way to star or unstar one. */
export function useWatchlist(): { slugs: readonly string[]; watching: (slug: string) => boolean; toggle: (slug: string) => void } {
  const slugs = useSyncExternalStore(subscribeWatchlist, readWatchlist, () => [] as readonly string[]);
  const watching = useCallback((slug: string) => slugs.includes(slug), [slugs]);
  const toggle = useCallback((slug: string) => {
    const now = readWatchlist();
    writeWatchlist(now.includes(slug) ? now.filter((entry) => entry !== slug) : [...now, slug]);
  }, []);
  return { slugs, watching, toggle };
}

// --- the screen's width and the last market opened ---------------------------------------------------

/** The width at which the trading screen shows its desktop layout: Tailwind's `lg`. */
const WIDE = "(min-width: 1024px)";

function subscribeWide(notify: () => void): () => void {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

/**
 * A phone on its side, or any screen this short below the desktop layout's width: too short for the bars that stay
 * on screen in portrait. The phone screen then keeps only its top bar at the top, and Buy and Sell sit under the
 * chart instead of over the page.
 */
const SHORT = "(max-height: 500px)";

function subscribeShort(notify: () => void): () => void {
  const query = window.matchMedia(SHORT);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

/** True on a screen 500px tall or less, such as a phone on its side. */
export function useShortScreen(): boolean {
  return useSyncExternalStore(
    subscribeShort,
    () => window.matchMedia(SHORT).matches,
    () => false,
  );
}

/**
 * True on a screen wide enough for the desktop layout. The trading screen
 * renders one layout or the other, never both, so ids stay unique and only
 * one chart measures itself.
 */
export function useWideScreen(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}

const EXTRA_WIDE = "(min-width: 1280px)";

function subscribeExtraWide(notify: () => void): () => void {
  const query = window.matchMedia(EXTRA_WIDE);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

/** True on a screen wide enough for the order book to stand beside the chart, not under it. */
export function useExtraWideScreen(): boolean {
  return useSyncExternalStore(
    subscribeExtraWide,
    () => window.matchMedia(EXTRA_WIDE).matches,
    () => true,
  );
}

/** Trading, or paused, in a pill beside a horse's name. */
export function StatePill({ state }: { state: MarketSummaryDto["state"] | MarketDto["state"] }) {
  return (
    <span
      className={cx(
        "rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap",
        state === "paused" ? "border-term-book/50 text-term-book-text" : "border-term-buy/45 text-term-buy-text",
      )}
    >
      {state === "paused" ? "Paused" : "Trading"}
    </span>
  );
}

/** One of a market's figures, its label over it, as the figures under a chart are set. */
export function Stat({ label, children, tone }: { label: string; children: ReactNode; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.78125rem] whitespace-nowrap text-ink-faint">{label}</dt>
      <dd className={cx("figure mt-0.5 text-[0.9375rem] font-semibold whitespace-nowrap", tone ?? "text-ink")}>{children}</dd>
    </div>
  );
}

const LAST_KEY = "sodapop.trade.last";

/** Note the horse whose market was opened last, so the Trade button can return to it. */
export function rememberLastMarket(slug: string) {
  try {
    window.localStorage.setItem(LAST_KEY, slug);
  } catch {
    // Not remembered.
  }
}

/** The horse whose market was opened last in this browser, if any. */
export function lastMarketSlug(): string | null {
  try {
    const slug = window.localStorage.getItem(LAST_KEY);
    return slug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ? slug : null;
  } catch {
    return null;
  }
}

/** A glow on a figure when it changes, in the direction it moved. */
export function useFlash(value: number | null): { direction: "up" | "down"; key: number } | null {
  const previous = useRef(value);
  const [flash, setFlash] = useState<{ direction: "up" | "down"; key: number } | null>(null);
  useEffect(() => {
    if (previous.current !== null && value !== null && value !== previous.current) {
      setFlash({ direction: value > previous.current ? "up" : "down", key: Date.now() });
    }
    previous.current = value;
  }, [value]);
  return flash;
}

/** Asks again for something that could not be loaded, turning while the answer is on its way. */
export function TryAgain({ retry, size, className }: { retry: () => Promise<unknown>; size?: "sm" | "md"; className?: string }) {
  const [trying, setTrying] = useState(false);
  return (
    <Button
      variant="secondary"
      size={size}
      className={className}
      // Not disabled while it turns, so keyboard focus stays on it.
      aria-busy={trying || undefined}
      onClick={() => {
        if (trying) return;
        setTrying(true);
        void retry().finally(() => setTrying(false));
      }}
    >
      {trying && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      Try again
    </Button>
  );
}
