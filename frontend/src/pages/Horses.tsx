import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import type { OfferingSummaryDto } from "@sodapop/shared";
import { HorseCard } from "../components/horse.tsx";
import { Page, PageHeader, useTitle } from "../components/Layout.tsx";
import { useMarkets } from "../components/trade/common.tsx";
import { Button, EmptyState, ErrorNotice, LinkButton, Segmented } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";

type Filter = "all" | "live" | "active" | "wound_up";
const FILTERS: readonly Filter[] = ["all", "live", "active", "wound_up"];

/** Shares on sale from a stable lead the list, except where shares trade: there the horses that trade do. */
const ORDER: Record<string, number> = { live: 0, active: 1, wound_up: 2 };
const ORDER_TRADING: Record<string, number> = { active: 0, live: 1, wound_up: 2 };

export function Horses() {
  useTitle("Horses");
  // The filter is kept in the address, as the news board keeps its own, so a link can open the list on one
  // (/horses?show=active) and going back returns to it.
  const [params, setParams] = useSearchParams();
  const asked = params.get("show");
  const filter: Filter = FILTERS.includes(asked as Filter) ? (asked as Filter) : "all";
  const setFilter = (next: Filter) => {
    const updated = new URLSearchParams(params);
    if (next === "all") updated.delete("show");
    else updated.set("show", next);
    setParams(updated, { replace: true });
  };
  const offerings = useQuery({ queryKey: ["offerings"], queryFn: () => api.get<OfferingSummaryDto[]>("/offerings") });
  // Where shares trade, each horse that does shows its price.
  const { platform } = useSession();
  const markets = useMarkets(platform.practiceMarket);
  const marketOf = new Map((markets.data ?? []).map((market) => [market.slug, market]));
  const order = platform.practiceMarket ? ORDER_TRADING : ORDER;
  const all = [...(offerings.data ?? [])].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));
  const countOf = (status: Filter) => (status === "all" ? all.length : all.filter((offering) => offering.status === status).length);
  const shown = filter === "all" ? all : all.filter((offering) => offering.status === filter);

  return (
    <Page>
      <PageHeader eyebrow="The barn" title="Horses">
        <p>
          Each horse is listed by the stable that races it. Open one to see the deal, the bills, and the books kept since the
          day its owners came in, including the horses that did not work out.
        </p>
      </PageHeader>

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

      <div className="mt-8">
        <ErrorNotice error={offerings.error} />
        {offerings.isPending && (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((index) => (
              <div key={index} className="sheet aspect-[4/5] animate-pulse bg-paper-deep/60" />
            ))}
          </div>
        )}
        {offerings.isSuccess && shown.length === 0 && (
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
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((offering) => (
            <HorseCard key={offering.id} offering={offering} market={marketOf.get(offering.horse.slug)} />
          ))}
        </div>
      </div>
    </Page>
  );
}
