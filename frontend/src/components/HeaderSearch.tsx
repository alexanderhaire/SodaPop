/**
 * The header's search for a horse. As you type it lists the horses whose
 * shares trade, each with its price, then the horses a stable is listing,
 * and opens the one chosen: a market's trading screen, or a listing's page.
 * Enter opens the first, the arrow keys move through the list, and Escape
 * closes it.
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { Link, useLocation } from "react-router";
import type { OfferingSummaryDto, Silks } from "@sodapop/shared";
import { api } from "../lib/api.ts";
import { usd, usd2 } from "../lib/format.ts";
import { searchMarkets } from "../lib/marketSearch.ts";
import { SilksIcon } from "./Silks.tsx";
import { SEARCH_LIST_KEYS_HINT, searchListKeys, useMarkets } from "./trade/common.tsx";
import { cx } from "./ui.tsx";

interface Found {
  slug: string;
  horseName: string;
  stableName: string;
  to: string;
  /** Beside the name: a market's price, or what a listing is. */
  aside: string;
  silks: Silks | null;
}

/** The most horses the list shows at once. */
const MOST = 8;

export function HeaderSearch({ className }: { className?: string }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const baseId = useId();
  const { pathname } = useLocation();
  const markets = useMarkets(open);
  const offerings = useQuery({
    queryKey: ["offerings"],
    queryFn: () => api.get<OfferingSummaryDto[]>("/offerings"),
    enabled: open,
  });
  const keys = searchListKeys(list, input);

  // Opening a horse closes the list and clears the box.
  useEffect(() => {
    setOpen(false);
    setText("");
  }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const silksOf = new Map((offerings.data ?? []).map((offering) => [offering.horse.slug, offering.stable.silks]));
  const trading = new Set((markets.data ?? []).map((market) => market.slug));
  const everything: Found[] = [
    ...(markets.data ?? []).map((market) => ({
      slug: market.slug,
      horseName: market.horseName,
      stableName: market.stableName,
      to: `/horses/${market.slug}/trade`,
      aside: market.stats.lastPriceCents === null ? "No trades yet" : usd2(market.stats.lastPriceCents),
      silks: silksOf.get(market.slug) ?? null,
    })),
    ...(offerings.data ?? [])
      .filter((offering) => offering.status === "live" && !trading.has(offering.horse.slug))
      .map((offering) => ({
        slug: offering.horse.slug,
        horseName: offering.horse.name,
        stableName: offering.stable.name,
        to: `/horses/${offering.horse.slug}`,
        aside: `${usd(offering.unitPriceCents)} a share`,
        silks: offering.stable.silks,
      })),
  ];
  const found = searchMarkets(everything, text).slice(0, MOST);
  const loading = markets.isPending || offerings.isPending;

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      setOpen(false);
      return;
    }
    if (!open) setOpen(true);
    keys.onInputKeyDown(event);
  };
  const onListKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (event.key === "Escape") {
      setOpen(false);
      input.current?.focus();
      return;
    }
    keys.onListKeyDown(event);
  };

  return (
    <div ref={box} className={cx("relative", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-[1.125rem] -translate-y-1/2 text-ink-faint" aria-hidden />
      <label htmlFor={`${baseId}-input`} className="sr-only">
        Search horses
      </label>
      <span id={`${baseId}-keys`} className="sr-only">
        {SEARCH_LIST_KEYS_HINT}
      </span>
      <input
        ref={input}
        id={`${baseId}-input`}
        type="search"
        autoComplete="off"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onInputKeyDown}
        aria-describedby={`${baseId}-keys`}
        aria-expanded={open}
        aria-controls={open ? `${baseId}-list` : undefined}
        placeholder="Search horses"
        className="h-10 w-full rounded-[0.625rem] border border-rule bg-term-bg pr-3 pl-9.5 text-sm text-ink outline-none placeholder:text-ink-faint focus:border-ink-faint"
      />
      {open && (
        <div
          id={`${baseId}-list`}
          className="absolute top-full left-0 z-40 mt-1.5 w-[21rem] max-w-[calc(100vw-2rem)] rounded-xl border border-rule bg-term-panel p-1.5 shadow-2xl"
        >
          {loading && everything.length === 0 ? (
            <p className="px-2.5 py-2 text-sm text-ink-soft">Loading the horses…</p>
          ) : found.length === 0 ? (
            <p className="px-2.5 py-2 text-sm text-ink-soft">
              {text.trim() ? <>No horse matches &ldquo;{text.trim()}&rdquo;.</> : "No horses yet."}
            </p>
          ) : (
            <ul ref={list} onKeyDown={onListKeyDown}>
              {found.map((entry) => (
                <li key={entry.to}>
                  <Link
                    to={entry.to}
                    className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg px-2 py-2 leading-tight hover:bg-term-raised focus-visible:bg-term-raised"
                  >
                    {entry.silks ? (
                      <SilksIcon silks={entry.silks} className="h-[1.625rem] w-auto" />
                    ) : (
                      <span className="block h-[1.625rem] w-6" aria-hidden />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-ink">{entry.horseName}</span>
                      <span className="block truncate text-xs text-ink-faint">{entry.stableName}</span>
                    </span>
                    <span className="figure text-[0.8125rem] font-semibold whitespace-nowrap text-ink-soft">{entry.aside}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
