/**
 * The news board: everything the stables post about their horses, newest
 * first, the moment it is posted. Owners read it at the same time as everyone
 * else. Notes kept to owners, and horses offered by invitation, are not here.
 */

import { useInfiniteQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { UPDATE_KINDS, type BoardPageDto, type UpdateKind } from "@sodapop/shared";
import { Page, PageHeader, useTitle } from "../components/Layout.tsx";
import { Badge, Button, EmptyState, ErrorNotice, LinkButton, Segmented } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { formatDateTime } from "../lib/format.ts";

type Kind = Exclude<UpdateKind, "owners_note">;
type Filter = Kind | "all";

const KINDS = (Object.keys(UPDATE_KINDS) as UpdateKind[]).filter((kind): kind is Kind => kind !== "owners_note");
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  // "News" would read oddly as one filter on the news board.
  ...KINDS.map((kind) => ({ value: kind, label: kind === "general" ? "General" : UPDATE_KINDS[kind] })),
];
const isFilter = (value: string | null): value is Filter => value === "all" || KINDS.some((kind) => kind === value);

/** The board refreshes itself this often while it is open. */
const REFRESH_MS = 60_000;

export function News() {
  useTitle("News");
  const [params, setParams] = useSearchParams();
  const kindParam = params.get("kind");
  const kind: Filter = isFilter(kindParam) ? kindParam : "all";
  const horse = params.get("horse");

  const board = useInfiniteQuery({
    queryKey: ["board", kind, horse],
    queryFn: ({ pageParam }) => {
      const search = new URLSearchParams();
      if (kind !== "all") search.set("kind", kind);
      if (horse) search.set("horse", horse);
      if (pageParam) search.set("before", pageParam);
      const query = search.toString();
      return api.get<BoardPageDto>(`/board${query ? `?${query}` : ""}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    refetchInterval: REFRESH_MS,
  });
  const items = board.data?.pages.flatMap((page) => page.items) ?? [];
  const horseName = horse ? (items.find((item) => item.horse.slug === horse)?.horse.name ?? null) : null;

  const setFilter = (next: Filter) => {
    const updated = new URLSearchParams(params);
    if (next === "all") updated.delete("kind");
    else updated.set("kind", next);
    setParams(updated, { replace: true });
  };
  const everyHorse = kind === "all" ? "/news" : `/news?kind=${kind}`;

  return (
    <Page>
      <PageHeader eyebrow="News board" title="News from the stables">
        <p>
          Everything the stables post about their horses, newest first, at the moment they post it. Owners read it here at the
          same time as everyone else. People who work with a horse can hear news sooner, so each horse&rsquo;s page shows how much
          of it they hold.
        </p>
      </PageHeader>

      <Segmented label="Kind of news" value={kind} onChange={setFilter} options={FILTERS} size="sm" />

      {horse && (
        <p className="mt-5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span>
            Showing news about <strong>{horseName ?? "one horse"}</strong>.
          </span>
          <Link to={everyHorse} className="text-sm font-semibold text-turf hover:underline">
            Show every horse
          </Link>
        </p>
      )}

      <div className="mt-8">
        <ErrorNotice error={board.error} />
        {board.isPending && (
          <div className="max-w-3xl space-y-8" aria-hidden>
            {[0, 1, 2].map((index) => (
              <div key={index} className="h-28 animate-pulse rounded-md bg-paper-deep/60" />
            ))}
          </div>
        )}
        {board.isSuccess && items.length === 0 && (
          <EmptyState
            title={kind === "all" && !horse ? "Nothing has been posted yet" : "Nothing here yet"}
            action={
              kind === "all" && !horse ? (
                <LinkButton to="/horses">See the horses</LinkButton>
              ) : (
                <LinkButton to="/news" variant="secondary">
                  Show all news
                </LinkButton>
              )
            }
          >
            {kind === "all" && !horse
              ? "Stables post news here once their horses are listed."
              : "No news of this kind has been posted. Try another filter."}
          </EmptyState>
        )}
        {items.length > 0 && (
          <ol className="max-w-3xl space-y-9">
            {items.map((item) => (
              <li key={item.id} className="border-l-2 border-rule pl-5">
                <div className="flex flex-wrap items-center gap-2 text-sm text-ink-faint">
                  <Badge tone={item.kind === "race_result" ? "gold" : "neutral"}>{UPDATE_KINDS[item.kind]}</Badge>
                  <time dateTime={item.postedAt}>{formatDateTime(item.postedAt)}</time>
                </div>
                <h2 className="mt-2 text-xl leading-snug font-semibold">{item.title}</h2>
                <p className="mt-1 text-sm">
                  <Link to={`/horses/${item.horse.slug}`} className="font-semibold text-turf hover:underline">
                    {item.horse.name}
                  </Link>
                  <span className="text-ink-faint"> · </span>
                  <Link to={`/stables/${item.stable.slug}`} className="text-ink-soft hover:underline">
                    {item.stable.name}
                  </Link>
                </p>
                <p className="prose-plain mt-2.5 max-w-2xl">{item.body}</p>
              </li>
            ))}
          </ol>
        )}
        {board.hasNextPage && (
          <Button variant="secondary" className="mt-10" busy={board.isFetchingNextPage} onClick={() => board.fetchNextPage()}>
            Show older news
          </Button>
        )}
      </div>

      <p className="mt-14 max-w-2xl border-t border-rule pt-5 text-sm leading-relaxed text-ink-faint">
        Programs can read the same news, at the same moment, from <code>/data/v1/news</code> or the <code>get_news</code> tool on
        SodaPop&rsquo;s MCP server. Notes a stable keeps to its owners, and horses offered by invitation, are not on the board.
      </p>
    </Page>
  );
}
