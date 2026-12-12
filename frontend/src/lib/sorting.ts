/**
 * The orders a list of horses can be put in: by its market's figures where its
 * shares trade, by the horse's own record, or by its listing while a stable
 * sells shares in it. A row carries the market, the listing or both, and the
 * highest price its shares have traded at where that is known. A row without
 * the figure asked for goes after every row with it, whichever way the list
 * runs, and rows that tie keep the order they came in: the server's, busiest
 * first.
 */

import type { MarketSummaryDto, OfferingSummaryDto } from "@sodapop/shared";
import { count, formatDate, horseAge, percentShort, percentSize, usd2, usdCompact } from "./format.ts";

export interface SortRow {
  market?: MarketSummaryDto | undefined;
  offering?: OfferingSummaryDto | undefined;
  /** The highest price the shares have traded at, where it is known. */
  athCents?: number | null | undefined;
}

export type SortOrder = "asc" | "desc";
export type SortGroup = "Market" | "Horse" | "Listing";

export const SORT_KEYS = [
  "volume",
  "change",
  "price",
  "marketCap",
  "trades",
  "shares",
  "owners",
  "ath",
  "bookValue",
  "vsBook",
  "spread",
  "name",
  "stable",
  "trainer",
  "age",
  "wins",
  "winRate",
  "earnings",
  "listed",
  "taken",
  "closing",
] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export interface SortChoice {
  key: SortKey;
  /** As a menu and a column heading name it: "Market cap". */
  label: string;
  group: SortGroup;
  /** The way the list runs when this order is first chosen. */
  first: SortOrder;
  /** Which way the list runs, in words: "Highest first". */
  words: Record<SortOrder, string>;
}

const NUMBERS = { desc: "Highest first", asc: "Lowest first" };
const WORDS = { asc: "A to Z", desc: "Z to A" };

export const SORTS: readonly SortChoice[] = [
  { key: "volume", label: "Volume", group: "Market", first: "desc", words: NUMBERS },
  { key: "change", label: "Change", group: "Market", first: "desc", words: NUMBERS },
  { key: "price", label: "Price", group: "Market", first: "desc", words: NUMBERS },
  { key: "marketCap", label: "Market cap", group: "Market", first: "desc", words: NUMBERS },
  { key: "trades", label: "Trades", group: "Market", first: "desc", words: NUMBERS },
  { key: "shares", label: "Shares traded", group: "Market", first: "desc", words: NUMBERS },
  { key: "owners", label: "Owners", group: "Market", first: "desc", words: NUMBERS },
  { key: "ath", label: "All-time high", group: "Market", first: "desc", words: NUMBERS },
  { key: "bookValue", label: "Book value", group: "Market", first: "desc", words: NUMBERS },
  { key: "vsBook", label: "Price to book", group: "Market", first: "desc", words: NUMBERS },
  { key: "spread", label: "Spread", group: "Market", first: "asc", words: NUMBERS },
  { key: "name", label: "Name", group: "Horse", first: "asc", words: WORDS },
  { key: "stable", label: "Stable", group: "Horse", first: "asc", words: WORDS },
  { key: "trainer", label: "Trainer", group: "Horse", first: "asc", words: WORDS },
  { key: "age", label: "Age", group: "Horse", first: "asc", words: { asc: "Youngest first", desc: "Oldest first" } },
  { key: "wins", label: "Wins", group: "Horse", first: "desc", words: NUMBERS },
  { key: "winRate", label: "Win rate", group: "Horse", first: "desc", words: NUMBERS },
  { key: "earnings", label: "Earnings", group: "Horse", first: "desc", words: NUMBERS },
  { key: "listed", label: "Date listed", group: "Listing", first: "desc", words: { desc: "Newest first", asc: "Oldest first" } },
  { key: "taken", label: "Shares taken", group: "Listing", first: "desc", words: NUMBERS },
  { key: "closing", label: "Closing date", group: "Listing", first: "asc", words: { asc: "Soonest first", desc: "Latest first" } },
];

export function sortChoice(key: SortKey): SortChoice {
  return SORTS.find((choice) => choice.key === key)!;
}

export function isSortKey(value: unknown): value is SortKey {
  return typeof value === "string" && (SORT_KEYS as readonly string[]).includes(value);
}

/** A ratio as a percentage, or nothing where it cannot be had. */
function percentOf(part: number | null | undefined, whole: number | null | undefined): number | null {
  if (part === null || part === undefined || whole === null || whole === undefined || whole === 0) return null;
  const percent = (part / whole) * 100;
  return Number.isFinite(percent) ? percent : null;
}

/** The price a share: the last trade where the shares trade, the price on the listing while a stable sells them. */
function priceOf({ market, offering }: SortRow): number | null {
  if (market) return market.stats.lastPriceCents;
  return offering?.status === "live" ? offering.unitPriceCents : null;
}

/** The figure a row is put in order by, or null where it has none. */
export function sortValue(row: SortRow, key: SortKey): number | string | null {
  const { market, offering } = row;
  const stats = market?.stats;
  const record = offering?.horse.record;
  const selling = offering?.status === "live" ? offering : undefined;
  switch (key) {
    case "volume":
      return stats?.volume24hCents ?? null;
    case "change":
      return stats && stats.lastPriceCents !== null ? percentOf(stats.lastPriceCents - (stats.priceDayAgoCents ?? 0), stats.priceDayAgoCents) : null;
    case "price":
      return priceOf(row);
    case "marketCap": {
      const price = priceOf(row);
      return price === null || !offering ? null : price * offering.unitsTotal;
    }
    case "trades":
      return stats?.trades24h ?? null;
    case "shares":
      return stats?.volume24hUnits ?? null;
    case "owners":
      return offering?.progress.ownersCount ?? null;
    case "ath":
      return row.athCents ?? null;
    case "bookValue":
      return market?.bookValuePerShareCents ?? null;
    case "vsBook": {
      const book = market?.bookValuePerShareCents ?? null;
      const last = stats?.lastPriceCents ?? null;
      return last === null || book === null ? null : percentOf(last - book, book);
    }
    case "spread": {
      const bid = market?.bestBidCents ?? null;
      const ask = market?.bestAskCents ?? null;
      return bid === null || ask === null ? null : percentOf(ask - bid, (ask + bid) / 2);
    }
    case "name":
      return market?.horseName ?? offering?.horse.name ?? null;
    case "stable":
      return market?.stableName ?? offering?.stable.name ?? null;
    case "trainer":
      return offering?.horse.trainerName ?? null;
    case "age":
      return offering ? horseAge(offering.horse.foaledYear) : null;
    case "wins":
      return record?.wins ?? null;
    case "winRate":
      return record ? percentOf(record.wins, record.starts) : null;
    case "earnings":
      return record?.earningsCents ?? null;
    case "listed":
      return offering?.wentLiveAt ? Date.parse(offering.wentLiveAt) : null;
    case "taken":
      return selling ? percentOf(selling.progress.unitsReserved + selling.progress.unitsFunded, selling.progress.unitsOffered) : null;
    case "closing":
      return selling?.closesOn ? Date.parse(`${selling.closesOn}T00:00:00Z`) : null;
  }
}

const COLLATOR = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** The rows in the order asked, as a new list. */
export function sortRows<T extends SortRow>(rows: readonly T[], key: SortKey, order: SortOrder): T[] {
  const way = order === "asc" ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, value: sortValue(row, key) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) return a.value === b.value ? a.index - b.index : a.value === null ? 1 : -1;
      const compared =
        typeof a.value === "number" && typeof b.value === "number" ? a.value - b.value : COLLATOR.compare(String(a.value), String(b.value));
      return compared === 0 ? a.index - b.index : compared * way;
    })
    .map(({ row }) => row);
}

/** The figure a row is put in order by, written short enough for a narrow column; null where it has none. */
export function sortFigure(row: SortRow, key: SortKey): string | null {
  const value = sortValue(row, key);
  if (value === null) return null;
  if (typeof value === "string") return value;
  switch (key) {
    case "volume":
    case "marketCap":
    case "earnings":
      return usdCompact(value);
    case "price":
    case "ath":
    case "bookValue":
      return usd2(value);
    case "change":
    case "vsBook":
      return percentShort(value);
    case "spread":
      return percentSize(value);
    case "winRate":
    case "taken":
      return `${Math.round(value)}%`;
    case "listed":
      return formatDate(row.offering?.wentLiveAt);
    case "closing":
      return formatDate(row.offering?.closesOn);
    default:
      return count(value);
  }
}
