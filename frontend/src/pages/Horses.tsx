import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import type { OfferingSummaryDto } from "@sodapop/shared";
import { HorseTable, SortControls, tableLabel, type HorseTableRow, type TableSort } from "../components/HorseTable.tsx";
import { Page, PageHeader, useTitle } from "../components/Layout.tsx";
import { useMarkets } from "../components/trade/common.tsx";
import { useAllTimeHighs, useDayLines } from "../components/trade/LineChart.tsx";
import { Button, EmptyState, ErrorNotice, LinkButton, Segmented } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { isSortKey, sortChoice, sortRows, type SortKey } from "../lib/sorting.ts";
import { useSession } from "../lib/session.tsx";

type Filter = "all" | "live" | "active" | "wound_up";
const FILTERS: readonly Filter[] = ["all", "live", "active", "wound_up"];

/** Shares on sale from a stable lead the list, except where shares trade: there the horses that trade do. */
const ORDER: Record<string, number> = { live: 0, active: 1, wound_up: 2 };
const ORDER_TRADING: Record<string, number> = { active: 0, live: 1, wound_up: 2 };

/** What each filter lists, for a screen reader. */
const LISTS: Record<Filter, string> = {
  all: "Every horse",
  live: "Horses with shares on sale",
  active: "Horses racing",
  wound_up: "Horses that have ended",
};

export function Horses() {
  useTitle("Horses");
  // The filter and the order are kept in the address, as the news board keeps its own, so a link can open the list
  // on one (/horses?show=active&sort=marketCap) and going back returns to it.
  const [params, setParams] = useSearchParams();
  const asked = params.get("show");
  const filter: Filter = FILTERS.includes(asked as Filter) ? (asked as Filter) : "all";
  const askedSort = params.get("sort");
  const askedOrder = params.get("order");
  const sort: TableSort | null = isSortKey(askedSort)
    ? { key: askedSort, order: askedOrder === "asc" || askedOrder === "desc" ? askedOrder : sortChoice(askedSort).first }
    : null;
  const update = (change: (next: URLSearchParams) => void) => {
    const next = new URLSearchParams(params);
    change(next);
    setParams(next, { replace: true });
  };
  const setFilter = (value: Filter) => update((next) => (value === "all" ? next.delete("show") : next.set("show", value)));
  const chooseSort = (key: SortKey | null) =>
    update((next) => {
      if (key === null) {
        next.delete("sort");
        next.delete("order");
      } else {
        next.set("sort", key);
        next.set("order", sortChoice(key).first);
      }
    });
  // A column's heading orders the list by it; again, the other way.
  const sortBy = (key: SortKey) =>
    update((next) => {
      next.set("sort", key);
      next.set("order", sort?.key === key ? (sort.order === "asc" ? "desc" : "asc") : sortChoice(key).first);
    });
  const flip = () => sort && update((next) => next.set("order", sort.order === "asc" ? "desc" : "asc"));

  const offerings = useQuery({ queryKey: ["offerings"], queryFn: () => api.get<OfferingSummaryDto[]>("/offerings") });
  // Where shares trade, each horse that does shows its market's figures.
  const { platform } = useSession();
  const marketsQuery = useMarkets(platform.practiceMarket);
  const markets = marketsQuery.data ?? [];
  const marketOf = new Map(markets.map((market) => [market.slug, market]));
  const lines = useDayLines(markets);
  const highs = useAllTimeHighs(markets);
  const order = platform.practiceMarket ? ORDER_TRADING : ORDER;
  const all = [...(offerings.data ?? [])].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));
  const countOf = (status: Filter) => (status === "all" ? all.length : all.filter((offering) => offering.status === status).length);
  const shown = filter === "all" ? all : all.filter((offering) => offering.status === filter);
  const rows: HorseTableRow[] = shown.map((offering) => {
    const market = marketOf.get(offering.horse.slug);
    return { offering, market, line: market ? (lines.get(market.slug) ?? null) : null, athCents: market ? (highs.get(market.slug) ?? null) : null };
  });
  const sorted = sort ? sortRows(rows, sort.key, sort.order) : rows;
  // The markets' figures come with the list, so the rows do not change order as they arrive.
  const loading = offerings.isPending || (platform.practiceMarket && marketsQuery.isPending);

  return (
    <Page wide>
      <PageHeader eyebrow="The barn" title="Horses">
        <p>
          Each horse is listed by the stable that races it. Compare them by any figure, and open one to see the deal, the bills,
          and the books kept since the day its owners came in, including the horses that did not work out.
        </p>
      </PageHeader>

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <Segmented
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: `All (${countOf("all")})` },
            { value: "live", label: `Shares available (${countOf("live")})` },
            { value: "active", label: `Racing (${countOf("active")})` },
            { value: "wound_up", label: `Ended (${countOf("wound_up")})` },
          ]}
        />
        <SortControls
          sort={sort}
          onChoose={chooseSort}
          onFlip={flip}
          groups={platform.practiceMarket ? ["Market", "Horse", "Listing"] : ["Horse", "Listing"]}
          usual={platform.practiceMarket ? "Racing first" : "On sale first"}
        />
      </div>

      <div className="mt-6">
        <ErrorNotice error={offerings.error} />
        {loading && !offerings.error && <div className="h-[26rem] animate-pulse rounded-[0.875rem] border border-rule bg-term-panel/40" />}
        {!loading && offerings.isSuccess && shown.length === 0 && (
          <EmptyState
            title={all.length === 0 ? "No horses are listed yet" : "Nothing here right now"}
            action={
              all.length === 0 ? (
                <LinkButton to="/owners">List the first one</LinkButton>
              ) : (
                <Button variant="secondary" onClick={() => setFilter("all")}>
                  Show all horses
                </Button>
              )
            }
          >
            {all.length === 0
              ? "Stables list their horses here once SodaPop has reviewed them."
              : "Try another filter. Horses move from one list to the next as their offerings close."}
          </EmptyState>
        )}
        {!loading && shown.length > 0 && (
          <>
            <HorseTable rows={sorted} sort={sort} onSort={sortBy} markets={platform.practiceMarket} label={tableLabel(LISTS[filter], sort)} />
            <p className="mt-3 max-w-4xl text-[0.8125rem] leading-relaxed text-ink-faint">
              {platform.practiceMarket &&
                "Prices, changes, volumes and trades are the practice market’s over the past 24 hours, and the all-time high reaches back over the latest 300 days with trades. "}
              Market cap is the price of a share times every share in the horse: for a horse still on sale, the price on its listing.
            </p>
          </>
        )}
      </div>
    </Page>
  );
}
