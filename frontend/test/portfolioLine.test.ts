import { describe, expect, it } from "vitest";
import { portfolioLine } from "../src/lib/portfolioLine.ts";

describe("portfolioLine", () => {
  it("adds up, at each moment, the shares held now at the price each horse had traded at by then", () => {
    const line = portfolioLine([
      { units: 10, line: { times: [0, 100, 200], cents: [1_000, 1_100, 1_200] }, fallbackCents: null },
      { units: 2, line: { times: [0, 100, 200], cents: [5_000, 4_000, 4_500] }, fallbackCents: null },
    ]);
    expect(line).toEqual({ times: [0, 100, 200], cents: [20_000, 19_000, 21_000] });
  });

  it("joins lines drawn at different moments, each horse at its last price by then", () => {
    const line = portfolioLine([
      { units: 1, line: { times: [0, 100, 300], cents: [1_000, 2_000, 3_000] }, fallbackCents: null },
      { units: 1, line: { times: [0, 200, 300], cents: [500, 700, 900] }, fallbackCents: null },
    ]);
    expect(line).toEqual({ times: [0, 100, 200, 300], cents: [1_500, 2_500, 2_700, 3_900] });
  });

  it("counts a horse that began trading inside the range at its first price before then", () => {
    const line = portfolioLine([
      { units: 1, line: { times: [0, 100, 200], cents: [1_000, 1_000, 1_000] }, fallbackCents: null },
      { units: 3, line: { times: [100, 200], cents: [2_000, 2_200] }, fallbackCents: null },
    ]);
    expect(line).toEqual({ times: [0, 100, 200], cents: [7_000, 7_000, 7_600] });
  });

  it("counts a horse that has never traded at the value given for it, or at nothing", () => {
    const line = portfolioLine([
      { units: 1, line: { times: [0, 100], cents: [1_000, 1_500] }, fallbackCents: null },
      { units: 4, line: null, fallbackCents: 2_500 },
      { units: 9, line: null, fallbackCents: null },
    ]);
    expect(line).toEqual({ times: [0, 100], cents: [11_000, 11_500] });
  });

  it("has no line when none of the horses has one", () => {
    expect(portfolioLine([{ units: 4, line: null, fallbackCents: 2_500 }])).toBeNull();
    expect(portfolioLine([])).toBeNull();
  });
});
