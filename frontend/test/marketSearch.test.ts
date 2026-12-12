import { describe, expect, it } from "vitest";
import { searchMarkets } from "../src/lib/marketSearch.ts";

// In the order the market list gives them.
const markets = [
  { slug: "cream-soda", horseName: "Cream Soda", stableName: "Root Beer Stables" },
  { slug: "sarsaparilla", horseName: "Sarsaparilla", stableName: "Cherry Fizz Racing" },
  { slug: "soda-pop", horseName: "Soda Pop", stableName: "Cherry Fizz Racing" },
  { slug: "lemon-lime", horseName: "Lemon Lime", stableName: "Root Beer Stables" },
  { slug: "birch-beer", horseName: "Birch Beer", stableName: "Ginger Ale Farm" },
];
const slugs = (search: string) => searchMarkets(markets, search).map((market) => market.slug);

describe("searchMarkets", () => {
  it("keeps the list as it is when nothing is searched", () => {
    expect(slugs("")).toEqual(["cream-soda", "sarsaparilla", "soda-pop", "lemon-lime", "birch-beer"]);
    expect(slugs("   ")).toEqual(["cream-soda", "sarsaparilla", "soda-pop", "lemon-lime", "birch-beer"]);
  });

  it("puts the horse whose name is searched first", () => {
    expect(slugs("soda pop")).toEqual(["soda-pop"]);
    expect(slugs("soda")).toEqual(["soda-pop", "cream-soda"]);
    expect(slugs("SODA")).toEqual(["soda-pop", "cream-soda"]);
  });

  it("finds a horse by its ticker", () => {
    expect(slugs("sodapop")).toEqual(["soda-pop"]);
    expect(slugs(" LEMONLIME ")).toEqual(["lemon-lime"]);
  });

  it("puts horses named by the search before horses whose stable is", () => {
    expect(slugs("beer")).toEqual(["birch-beer", "cream-soda", "lemon-lime"]);
  });

  it("finds a stable's horses by the stable's name", () => {
    expect(slugs("cherry")).toEqual(["sarsaparilla", "soda-pop"]);
  });

  it("finds a name from the middle of a word last among the horses", () => {
    expect(slugs("arsa")).toEqual(["sarsaparilla"]);
    expect(slugs("e")).toEqual(["cream-soda", "lemon-lime", "birch-beer", "sarsaparilla", "soda-pop"]);
  });

  it("finds nothing when nothing matches", () => {
    expect(slugs("zebra")).toEqual([]);
  });
});
