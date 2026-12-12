import { describe, expect, it } from "vitest";
import type { MarketSummaryDto, OfferingSummaryDto } from "@sodapop/shared";
import { isSortKey, SORT_KEYS, sortChoice, sortFigure, sortRows, sortValue, type SortRow } from "../src/lib/sorting.ts";

const thisYear = new Date().getFullYear();

/** A market with the figures given and quiet ones for the rest. */
function market(slug: string, figures: Partial<MarketSummaryDto["stats"]> & Partial<Omit<MarketSummaryDto, "stats">> = {}): MarketSummaryDto {
  const { lastPriceCents = 10_000, priceDayAgoCents = 10_000, volume24hCents = 0, volume24hUnits = 0, trades24h = 0, ...rest } = figures;
  return {
    offeringId: `id-${slug}`,
    slug,
    horseName: slug,
    stableName: "Stable",
    state: "open",
    bestBidCents: null,
    bestAskCents: null,
    bookValuePerShareCents: null,
    ...rest,
    stats: {
      lastPriceCents,
      lastTradedAt: null,
      priceDayAgoCents,
      high24hCents: null,
      low24hCents: null,
      volume24hUnits,
      volume24hCents,
      trades24h,
    },
  };
}

/** A listing with the parts the orders read; the rest of it is never looked at. */
function offering(
  slug: string,
  {
    status = "active",
    unitPriceCents = 10_000,
    unitsTotal = 1_000,
    trainerName = "Trainer",
    stableName = "Stable",
    foaledYear = thisYear - 4,
    starts = 10,
    wins = 2,
    earningsCents = 100_000,
    ownersCount = 5,
    wentLiveAt = null,
    closesOn = null,
    unitsOffered = 100,
    unitsReserved = 0,
    unitsFunded = 0,
  }: {
    status?: OfferingSummaryDto["status"];
    unitPriceCents?: number;
    unitsTotal?: number;
    trainerName?: string;
    stableName?: string;
    foaledYear?: number;
    starts?: number;
    wins?: number;
    earningsCents?: number;
    ownersCount?: number;
    wentLiveAt?: string | null;
    closesOn?: string | null;
    unitsOffered?: number;
    unitsReserved?: number;
    unitsFunded?: number;
  } = {},
): OfferingSummaryDto {
  return {
    id: `offering-${slug}`,
    status,
    unitPriceCents,
    unitsTotal,
    closesOn,
    wentLiveAt,
    horse: { slug, name: slug, trainerName, foaledYear, record: { starts, wins, seconds: 0, thirds: 0, earningsCents } },
    stable: { name: stableName },
    progress: { ownersCount, unitsOffered, unitsReserved, unitsFunded },
  } as unknown as OfferingSummaryDto;
}

const slugs = (rows: readonly SortRow[]) => rows.map((row) => row.market?.slug ?? row.offering?.horse.slug);

describe("sortRows", () => {
  const rows: SortRow[] = [
    { market: market("a", { volume24hCents: 500 }) },
    { market: market("b", { volume24hCents: 9_000 }) },
    { market: market("c", { volume24hCents: 1_200 }) },
  ];

  it("puts the rows in the order asked, either way, and leaves the list it was given as it was", () => {
    expect(slugs(sortRows(rows, "volume", "desc"))).toEqual(["b", "c", "a"]);
    expect(slugs(sortRows(rows, "volume", "asc"))).toEqual(["a", "c", "b"]);
    expect(slugs(rows)).toEqual(["a", "b", "c"]);
  });

  it("puts a row without the figure after every row with it, whichever way the list runs", () => {
    const mixed: SortRow[] = [
      { offering: offering("listing", { status: "live" }) },
      { market: market("quiet", { priceDayAgoCents: null }) },
      { market: market("up", { lastPriceCents: 11_000 }) },
      { market: market("down", { lastPriceCents: 9_000 }) },
    ];
    expect(slugs(sortRows(mixed, "change", "desc"))).toEqual(["up", "down", "listing", "quiet"]);
    expect(slugs(sortRows(mixed, "change", "asc"))).toEqual(["down", "up", "listing", "quiet"]);
  });

  it("keeps rows that tie in the order they came, which is busiest first from the server", () => {
    const tied: SortRow[] = [
      { market: market("first", { stableName: "Same" }) },
      { market: market("second", { stableName: "Same" }) },
      { market: market("third", { stableName: "Other" }) },
    ];
    expect(slugs(sortRows(tied, "stable", "asc"))).toEqual(["third", "first", "second"]);
    expect(slugs(sortRows(tied, "stable", "desc"))).toEqual(["first", "second", "third"]);
  });

  it("orders words without regard to case, and numbers in them as numbers", () => {
    const named: SortRow[] = [
      { market: market("x", { stableName: "stable 10" }) },
      { market: market("y", { stableName: "Stable 9" }) },
      { market: market("z", { stableName: "Apple Barn" }) },
    ];
    expect(slugs(sortRows(named, "stable", "asc"))).toEqual(["z", "y", "x"]);
  });
});

describe("sortValue", () => {
  const racing: SortRow = {
    market: market("racing", {
      lastPriceCents: 22_950,
      priceDayAgoCents: 22_650,
      bookValuePerShareCents: 21_360,
      bestBidCents: 22_850,
      bestAskCents: 22_900,
      volume24hCents: 3_872_350,
      volume24hUnits: 168,
      trades24h: 140,
    }),
    offering: offering("racing", { unitsTotal: 400, starts: 11, wins: 3, ownersCount: 5 }),
    athCents: 25_000,
  };

  it("reads a market's figures, and the change over the past day as a percentage", () => {
    expect(sortValue(racing, "price")).toBe(22_950);
    expect(sortValue(racing, "volume")).toBe(3_872_350);
    expect(sortValue(racing, "shares")).toBe(168);
    expect(sortValue(racing, "trades")).toBe(140);
    expect(sortValue(racing, "bookValue")).toBe(21_360);
    expect(sortValue(racing, "ath")).toBe(25_000);
    expect(sortValue(racing, "change")).toBeCloseTo(1.3245, 3);
  });

  it("values every share in the horse at the last price, and measures the price against the book value and the spread against the middle", () => {
    expect(sortValue(racing, "marketCap")).toBe(22_950 * 400);
    expect(sortValue(racing, "vsBook")).toBeCloseTo(((22_950 - 21_360) / 21_360) * 100, 6);
    expect(sortValue(racing, "spread")).toBeCloseTo((50 / 22_875) * 100, 6);
  });

  it("reads the horse: its trainer, age, wins, how often it wins and what it has earned", () => {
    expect(sortValue(racing, "trainer")).toBe("Trainer");
    expect(sortValue(racing, "age")).toBe(4);
    expect(sortValue(racing, "wins")).toBe(3);
    expect(sortValue(racing, "winRate")).toBeCloseTo((3 / 11) * 100, 6);
    expect(sortValue(racing, "earnings")).toBe(100_000);
    expect(sortValue(racing, "owners")).toBe(5);
  });

  it("prices a listing at its price a share, and a horse that has ended at nothing", () => {
    const listing: SortRow = { offering: offering("listing", { status: "live", unitPriceCents: 46_800, unitsTotal: 60 }) };
    const ended: SortRow = { offering: offering("ended", { status: "wound_up" }) };
    expect(sortValue(listing, "price")).toBe(46_800);
    expect(sortValue(listing, "marketCap")).toBe(46_800 * 60);
    expect(sortValue(listing, "change")).toBeNull();
    expect(sortValue(ended, "price")).toBeNull();
    expect(sortValue(ended, "marketCap")).toBeNull();
  });

  it("has no figure where a figure cannot be had: no trades yet, no starts, nothing to measure against", () => {
    const untraded: SortRow = {
      market: market("untraded", { lastPriceCents: null, priceDayAgoCents: null, bookValuePerShareCents: 20_000, bestBidCents: 19_000 }),
      offering: offering("untraded", { starts: 0, wins: 0 }),
    };
    for (const key of ["price", "change", "marketCap", "vsBook", "spread", "winRate", "ath"] as const) expect(sortValue(untraded, key)).toBeNull();
    expect(sortValue({ market: market("free", { lastPriceCents: 500, priceDayAgoCents: 0 }) }, "change")).toBeNull();
    expect(sortValue({ market: market("no-listing") }, "trainer")).toBeNull();
  });

  it("reads a listing still selling: when it went on sale, how much of it is taken, when it closes", () => {
    const selling: SortRow = {
      offering: offering("selling", {
        status: "live",
        wentLiveAt: "2026-12-01T15:00:00.000Z",
        closesOn: "2026-12-31",
        unitsOffered: 600,
        unitsReserved: 60,
        unitsFunded: 24,
      }),
    };
    expect(sortValue(selling, "listed")).toBe(Date.parse("2026-12-01T15:00:00.000Z"));
    expect(sortValue(selling, "taken")).toBeCloseTo(14, 6);
    expect(sortValue(selling, "closing")).toBe(Date.parse("2026-12-31T00:00:00Z"));
    expect(sortValue({ offering: offering("racing") }, "taken")).toBeNull();
    expect(sortValue({ offering: offering("racing") }, "closing")).toBeNull();
  });
});

describe("the orders offered", () => {
  it("each start the way people expect, and say which way the list runs", () => {
    expect(sortChoice("volume")).toMatchObject({ label: "Volume", group: "Market", first: "desc", words: { desc: "Highest first", asc: "Lowest first" } });
    expect(sortChoice("name")).toMatchObject({ label: "Name", group: "Horse", first: "asc", words: { asc: "A to Z", desc: "Z to A" } });
    expect(sortChoice("age")).toMatchObject({ first: "asc", words: { asc: "Youngest first", desc: "Oldest first" } });
    expect(sortChoice("listed")).toMatchObject({ group: "Listing", first: "desc", words: { desc: "Newest first", asc: "Oldest first" } });
    expect(sortChoice("closing")).toMatchObject({ first: "asc", words: { asc: "Soonest first", desc: "Latest first" } });
    expect(sortChoice("spread")).toMatchObject({ first: "asc" });
  });

  it("know their own names and no others", () => {
    expect(SORT_KEYS).toContain("marketCap");
    expect(SORT_KEYS).toContain("trainer");
    expect(isSortKey("marketCap")).toBe(true);
    expect(isSortKey("toString")).toBe(false);
    expect(isSortKey(null)).toBe(false);
  });
});

describe("sortFigure", () => {
  it("writes each figure short enough for a narrow column", () => {
    const row: SortRow = {
      market: market("row", {
        lastPriceCents: 22_950,
        priceDayAgoCents: 22_650,
        bookValuePerShareCents: 21_360,
        bestBidCents: 22_850,
        bestAskCents: 22_900,
        volume24hCents: 3_872_350,
        volume24hUnits: 168,
      }),
      offering: offering("row", { unitsTotal: 400, starts: 11, wins: 3 }),
    };
    expect(sortFigure(row, "marketCap")).toBe("$91.8K");
    expect(sortFigure(row, "volume")).toBe("$38.7K");
    expect(sortFigure(row, "price")).toBe("$229.50");
    expect(sortFigure(row, "change")).toBe("+1.32%");
    expect(sortFigure(row, "vsBook")).toBe("+7.44%");
    expect(sortFigure(row, "spread")).toBe("0.22%");
    expect(sortFigure(row, "winRate")).toBe("27%");
    expect(sortFigure(row, "shares")).toBe("168");
    expect(sortFigure(row, "trainer")).toBe("Trainer");
    expect(sortFigure({ market: market("none", { priceDayAgoCents: null }) }, "change")).toBeNull();
  });
});
