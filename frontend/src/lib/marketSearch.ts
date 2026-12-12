import { marketSymbol } from "@sodapop/shared";

interface Searchable {
  slug: string;
  horseName: string;
  stableName: string;
}

/** How well a market answers a search, best first, or null when it does not. */
function rankOf(market: Searchable, wanted: string): number | null {
  const name = market.horseName.toLowerCase();
  const ticker = marketSymbol(market.slug).toLowerCase();
  if (name === wanted || ticker === wanted) return 0;
  if (name.startsWith(wanted) || ticker.startsWith(wanted)) return 1;
  if (name.split(/\s+/).some((word) => word.startsWith(wanted))) return 2;
  if (name.includes(wanted) || ticker.includes(wanted)) return 3;
  if (market.stableName.toLowerCase().includes(wanted)) return 4;
  return null;
}

/**
 * The markets a search finds, best first: the horse it names or whose ticker it is, then horses whose name or ticker
 * starts with it, then a word of a horse's name, then any other part of a name or ticker, and last the horses of a
 * stable whose name has it. Markets that answer equally well keep the list's own order.
 */
export function searchMarkets<T extends Searchable>(markets: readonly T[], search: string): T[] {
  const wanted = search.trim().toLowerCase();
  if (wanted === "") return [...markets];
  return markets
    .flatMap((market, index) => {
      const rank = rankOf(market, wanted);
      return rank === null ? [] : [{ market, rank, index }];
    })
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.market);
}
