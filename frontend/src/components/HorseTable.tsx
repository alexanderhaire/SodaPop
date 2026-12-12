/**
 * Every horse as a row in a screener: its colours, name and market, a line of
 * its past day, and a column for each figure people compare horses by (price,
 * change, market cap, volume, trades, owners, all-time high, book value,
 * stable, trainer, age, record and earnings). Each column's heading puts the
 * list in order by it, and again the other way; a menu above offers every
 * order, those without a column of their own included, whose figures then
 * show in a column after the change. On a narrow screen the table scrolls
 * sideways, the horse's column staying in view.
 */

import { useEffect, useRef, type ReactNode } from "react";
import { ArrowDown, ArrowDownWideNarrow, ArrowUp, ArrowUpNarrowWide, ChevronsUpDown } from "lucide-react";
import { Link, useNavigate } from "react-router";
import type { MarketSummaryDto, OfferingSummaryDto } from "@sodapop/shared";
import { percentShort, recordLine, usd2, usdCompact } from "../lib/format.ts";
import type { PriceLine } from "../lib/priceLine.ts";
import { SORTS, sortChoice, sortFigure, sortValue, type SortKey, type SortOrder, type SortRow } from "../lib/sorting.ts";
import { SilksIcon } from "./Silks.tsx";
import { marketTicker } from "./trade/common.tsx";
import { ChoiceMenu } from "./trade/controls.tsx";
import { Sparkline } from "./trade/LineChart.tsx";
import { cx } from "./ui.tsx";

export interface HorseTableRow extends SortRow {
  offering: OfferingSummaryDto;
  market?: MarketSummaryDto | undefined;
  /** The horse's past day, where its shares trade. */
  line?: PriceLine | null | undefined;
}

export interface TableSort {
  key: SortKey;
  order: SortOrder;
}

interface Column {
  id: string;
  label: string;
  /** Said in full to a screen reader where the heading is short: "Change over 24 hours". */
  words?: string;
  sort?: SortKey;
  align: "left" | "right";
  /** Shown only where shares trade. */
  market?: boolean;
  cell: (row: HorseTableRow) => ReactNode;
}

const DASH = (
  <>
    <span aria-hidden>–</span>
    <span className="sr-only">none</span>
  </>
);

const orNone = (text: string | null) => text ?? DASH;

function changeCell(row: HorseTableRow) {
  const value = sortValue(row, "change");
  if (typeof value !== "number") return DASH;
  return <span className={value > 0 ? "text-term-buy-text" : value < 0 ? "text-term-sell-text" : "text-ink-soft"}>{percentShort(value)}</span>;
}

/**
 * The highest price, with a bar of how near the last price stands to it. As wide before the prices come as after, so
 * the columns past it do not move when they do.
 */
function highCell(row: HorseTableRow) {
  const high = row.athCents ?? null;
  const last = row.market?.stats.lastPriceCents ?? null;
  if (high === null) return <span className="inline-flex min-w-[7.5rem] justify-end">{DASH}</span>;
  const near = last === null ? 0 : Math.min(Math.max(last / high, 0), 1);
  return (
    <span className="inline-flex min-w-[7.5rem] items-center justify-end gap-2.5">
      <span className="relative h-1 w-12 overflow-hidden rounded-full bg-term-line" aria-hidden>
        <span className="absolute inset-y-0 left-0 rounded-full bg-term-buy-text" style={{ width: `${Math.round(near * 100)}%` }} />
      </span>
      {usd2(high)}
    </span>
  );
}

const COLUMNS: readonly Column[] = [
  { id: "price", label: "Price", sort: "price", align: "right", cell: (row) => orNone(sortFigure(row, "price")) },
  { id: "change", label: "Change 24h", words: "Change over 24 hours", sort: "change", align: "right", market: true, cell: changeCell },
  { id: "marketCap", label: "Market cap", sort: "marketCap", align: "right", cell: (row) => orNone(sortFigure(row, "marketCap")) },
  {
    id: "volume",
    label: "Volume 24h",
    words: "Volume over 24 hours",
    sort: "volume",
    align: "right",
    market: true,
    cell: (row) => orNone(sortFigure(row, "volume")),
  },
  {
    id: "trades",
    label: "Trades 24h",
    words: "Trades over 24 hours",
    sort: "trades",
    align: "right",
    market: true,
    cell: (row) => orNone(sortFigure(row, "trades")),
  },
  { id: "owners", label: "Owners", sort: "owners", align: "right", cell: (row) => orNone(sortFigure(row, "owners")) },
  { id: "ath", label: "All-time high", sort: "ath", align: "right", market: true, cell: highCell },
  {
    id: "bookValue",
    label: "Book value",
    sort: "bookValue",
    align: "right",
    market: true,
    cell: (row) => {
      const text = sortFigure(row, "bookValue");
      return text === null ? DASH : <span className="text-term-book-text">{text}</span>;
    },
  },
  { id: "stable", label: "Stable", sort: "stable", align: "left", cell: (row) => row.offering.stable.name },
  { id: "trainer", label: "Trainer", sort: "trainer", align: "left", cell: (row) => row.offering.horse.trainerName },
  { id: "age", label: "Age", sort: "age", align: "right", cell: (row) => orNone(sortFigure(row, "age")) },
  {
    id: "record",
    label: "Record",
    words: "Career record: starts, then wins, seconds and thirds",
    sort: "wins",
    align: "right",
    cell: (row) => recordLine(row.offering.horse.record),
  },
  { id: "earnings", label: "Earnings", sort: "earnings", align: "right", cell: (row) => usdCompact(row.offering.horse.record.earningsCents) },
];

/** On a wide screen the Trade column stays at the right edge, the figures passing under it. */
const HELD_RIGHT = "lg:sticky lg:right-0 lg:z-[1] lg:bg-term-bg lg:shadow-[-1px_0_0_var(--color-term-line)]";

/** Where the horse stands, under its name: its market, or why it has none. */
function standing(row: HorseTableRow): string {
  if (row.market) return row.market.state === "paused" ? `${marketTicker(row.offering.horse.slug)} · Paused` : marketTicker(row.offering.horse.slug);
  if (row.offering.status === "live") return "Shares on sale";
  if (row.offering.status === "wound_up") return "Ended";
  return "Racing";
}

function SortHeading({
  column,
  sort,
  onSort,
  className,
}: {
  column: Column;
  sort: TableSort | null;
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const active = column.sort !== undefined && sort?.key === column.sort;
  const Arrow = active ? (sort.order === "asc" ? ArrowUp : ArrowDown) : ChevronsUpDown;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.order === "asc" ? "ascending" : "descending") : undefined}
      className={cx(
        "px-3 py-2.5 text-[0.75rem] font-semibold whitespace-nowrap text-ink-faint",
        column.align === "right" ? "text-right" : "text-left",
        className,
      )}
    >
      {column.sort ? (
        <button
          type="button"
          onClick={() => onSort(column.sort!)}
          className={cx(
            "-mx-1 inline-flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 hover:text-ink",
            column.align === "right" && "flex-row-reverse",
            active && "text-ink",
          )}
        >
          {column.words ? (
            <>
              <span aria-hidden>{column.label}</span>
              <span className="sr-only">{column.words}</span>
            </>
          ) : (
            column.label
          )}
          <Arrow className={cx("size-3.5 shrink-0", !active && "opacity-40")} aria-hidden />
        </button>
      ) : (
        column.label
      )}
    </th>
  );
}

export function HorseTable({
  rows,
  sort,
  onSort,
  markets,
  label,
}: {
  /** In the order to show them. */
  rows: readonly HorseTableRow[];
  sort: TableSort | null;
  onSort: (key: SortKey) => void;
  /** Whether shares trade on this site; where they do not, the market's columns are left out. */
  markets: boolean;
  /** What the table lists, for a screen reader: "Horses racing, by market cap, highest first". */
  label: string;
}) {
  const navigate = useNavigate();
  const shown = COLUMNS.filter((column) => markets || !column.market);
  // An order without a column of its own shows its figures in one after the change.
  if (sort && !shown.some((column) => column.sort === sort.key)) {
    const choice = sortChoice(sort.key);
    const extra: Column = { id: `by-${sort.key}`, label: choice.label, sort: sort.key, align: "right", cell: (row) => orNone(sortFigure(row, sort.key)) };
    const after = shown.findIndex((column) => column.id === (markets ? "change" : "price"));
    shown.splice(after + 1, 0, extra);
  }
  const horse: Column = { id: "horse", label: "Horse", sort: "name", align: "left", cell: () => null };

  // The table is wider than most screens: when the order changes, the column it goes by is brought into view, clear of
  // the horse's column on the left and the Trade column held on the right.
  const scroller = useRef<HTMLDivElement>(null);
  const sortKey = sort?.key;
  useEffect(() => {
    const box = scroller.current;
    const heading = box?.querySelector<HTMLElement>("thead th[aria-sort]");
    const first = box?.querySelector<HTMLElement>("thead th:first-child");
    if (!box || !heading || !first || heading === first) return;
    const last = box.querySelector<HTMLElement>("thead th:last-child");
    const held = last && last !== heading && getComputedStyle(last).position === "sticky" ? last.offsetWidth : 0;
    const view = box.getBoundingClientRect();
    const cell = heading.getBoundingClientRect();
    const from = view.left + first.offsetWidth;
    const to = view.right - held;
    const by = cell.left < from ? cell.left - from - 16 : cell.right > to ? cell.right - to + 16 : 0;
    if (by === 0) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollBy({ left: by, behavior: still ? "auto" : "smooth" });
  }, [sortKey]);

  return (
    <div ref={scroller} className="overflow-x-auto rounded-[0.875rem] border border-rule bg-term-bg">
      <table className="w-full min-w-max border-collapse text-[0.875rem]" aria-label={label}>
        <thead>
          <tr className="border-b border-term-line">
            <SortHeading
              column={horse}
              sort={sort}
              onSort={onSort}
              className="sticky left-0 z-[2] bg-term-bg shadow-[1px_0_0_var(--color-term-line)] sm:pl-4"
            />
            {markets && (
              <th scope="col" className="px-3 py-2.5 text-left text-[0.75rem] font-semibold whitespace-nowrap text-ink-faint">
                Past day
              </th>
            )}
            {shown.map((column) => (
              <SortHeading key={column.id} column={column} sort={sort} onSort={onSort} />
            ))}
            {markets && (
              <th scope="col" className={cx("px-3 py-2.5", HELD_RIGHT)}>
                <span className="sr-only">Trade</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const { horse: animal, stable } = row.offering;
            const page = `/horses/${animal.slug}`;
            return (
              <tr
                key={row.offering.id}
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest("a, button")) return;
                  navigate(page);
                }}
                className="group cursor-pointer border-t border-term-line first:border-t-0 hover:bg-term-panel"
              >
                <th
                  scope="row"
                  className="sticky left-0 z-[1] bg-term-bg px-3 py-2.5 text-left font-normal shadow-[1px_0_0_var(--color-term-line)] group-hover:bg-term-panel sm:pl-4"
                >
                  <span className="flex items-center gap-3">
                    <SilksIcon silks={stable.silks} className="h-8 w-auto shrink-0" />
                    <span className="min-w-0">
                      <Link
                        to={page}
                        className="block max-w-[8.5rem] truncate font-semibold text-ink hover:underline sm:max-w-[12rem]"
                      >
                        {animal.name}
                      </Link>
                      <span className="block max-w-[8.5rem] truncate text-[0.75rem] text-ink-faint sm:max-w-[12rem]">{standing(row)}</span>
                    </span>
                  </span>
                </th>
                {markets && (
                  <td className="px-3 py-2">
                    {row.market ? <Sparkline line={row.line ?? null} width={96} height={32} filled /> : DASH}
                  </td>
                )}
                {shown.map((column) => (
                  <td
                    key={column.id}
                    className={cx(
                      "px-3 py-2.5 whitespace-nowrap",
                      column.align === "right" ? "figure text-right" : "max-w-[11rem] truncate text-left",
                      column.sort === sort?.key ? "text-ink" : "text-ink-soft",
                    )}
                  >
                    {column.cell(row)}
                  </td>
                ))}
                {markets && (
                  <td className={cx("px-3 py-2 pr-4 text-right group-hover:bg-term-panel", HELD_RIGHT)}>
                    {row.market && (
                      <Link
                        to={`${page}/trade`}
                        className="inline-flex h-8 items-center rounded-full border border-rule px-3 text-[0.8125rem] font-bold whitespace-nowrap text-ink hover:border-ink-faint hover:bg-term-raised"
                      >
                        Trade<span className="sr-only"> {animal.name}</span>
                      </Link>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The menu of every order, and a button that turns the list the other way. */
export function SortControls({
  sort,
  onChoose,
  onFlip,
  groups,
  usual,
}: {
  sort: TableSort | null;
  /** A key, or null for the list's usual order. */
  onChoose: (key: SortKey | null) => void;
  onFlip: () => void;
  /** The orders offered, by their group. */
  groups: readonly ("Market" | "Horse" | "Listing")[];
  /** What the list's own order is called: "Usual order". */
  usual: string;
}) {
  type Value = SortKey | "usual";
  const choices = [
    { value: "usual" as Value, label: usual },
    ...SORTS.filter((choice) => groups.includes(choice.group)).map((choice) => ({ value: choice.key as Value, label: choice.label, group: choice.group })),
  ];
  const words = sort ? sortChoice(sort.key).words : null;
  const Way = sort?.order === "asc" ? ArrowUpNarrowWide : ArrowDownWideNarrow;
  return (
    <div role="group" aria-label="Order" className="flex items-center gap-1.5">
      <span className="text-[0.8125rem] text-ink-faint" aria-hidden>
        Sort by
      </span>
      <ChoiceMenu<Value>
        label={sort ? sortChoice(sort.key).label : usual}
        name="Sort by"
        choices={choices}
        value={sort?.key ?? "usual"}
        onChoose={(value) => onChoose(value === "usual" ? null : value)}
        align="right"
      />
      {sort && words && (
        <button
          type="button"
          onClick={onFlip}
          aria-label={`${words[sort.order]}. Show ${words[sort.order === "asc" ? "desc" : "asc"].toLowerCase()}`}
          className="press relative inline-flex h-7 cursor-pointer items-center gap-1 rounded-md bg-term-panel px-2 text-[0.6875rem] font-semibold whitespace-nowrap text-ink select-none before:absolute before:inset-x-0 before:-inset-y-1.5 hover:bg-term-raised lg:text-xs"
        >
          <Way className="size-3.5 shrink-0" aria-hidden />
          {words[sort.order]}
        </button>
      )}
    </div>
  );
}

/** The table's label for a screen reader: what it lists and in what order. */
export function tableLabel(what: string, sort: TableSort | null): string {
  if (!sort) return what;
  const choice = sortChoice(sort.key);
  return `${what}, by ${choice.label.toLowerCase()}, ${choice.words[sort.order].toLowerCase()}`;
}

