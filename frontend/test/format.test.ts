import { describe, expect, it } from "vitest";
import {
  finishesThroughWords,
  finishMovedWords,
  formatDateTime,
  percentShort,
  percentSigned,
  percentSize,
  TINY_PERCENT,
  usdCompact,
} from "../src/lib/format.ts";

describe("percentSize", () => {
  it("gives two decimals and no sign", () => {
    expect(percentSize(0.55)).toBe("0.55%");
    expect(percentSize(-0.55)).toBe("0.55%");
    expect(percentSize(12)).toBe("12.00%");
    expect(percentSize(0)).toBe("0.00%");
  });

  it("separates thousands", () => {
    expect(percentSize(1_104_871.27)).toBe("1,104,871.27%");
    expect(percentSize(-99_999.5)).toBe("99,999.50%");
  });

  it("never shows a change that is not zero as 0.00%", () => {
    // One cent on $200.01: the case from the review.
    expect(percentSize((1 / 20_001) * 100)).toBe("under 0.01%");
    expect(percentSize((-1 / 20_001) * 100)).toBe("under 0.01%");
    expect(percentSize(0.004)).toBe(TINY_PERCENT);
    expect(percentSize(1e-12)).toBe(TINY_PERCENT);
    // From half a hundredth up it rounds to a figure.
    expect(percentSize(0.006)).toBe("0.01%");
    expect(percentSize(0.011)).toBe("0.01%");
    for (let cents = 1; cents <= 400; cents += 1) {
      for (const base of [9_075, 19_999, 20_001, 123_456, 100_000_000]) {
        expect(percentSize((cents / base) * 100)).not.toBe("0.00%");
      }
    }
  });

  it("has a dash for what is not a number", () => {
    expect(percentSize(Number.NaN)).toBe("–");
    expect(percentSize(Number.POSITIVE_INFINITY)).toBe("–");
  });
});

describe("percentSigned", () => {
  it("puts the sign in front, with a true minus", () => {
    expect(percentSigned(0.55)).toBe("+0.55%");
    expect(percentSigned(-0.55)).toBe("−0.55%");
    expect(percentSigned(0)).toBe("0.00%");
    expect(percentSigned(1_104_871.27)).toBe("+1,104,871.27%");
    expect(percentSigned(-99.99, true)).toBe("−99.99%");
  });

  it("leaves the sign to the dollar change beside it when the percentage is too small to show", () => {
    expect(percentSigned((1 / 20_001) * 100)).toBe("under 0.01%");
    expect(percentSigned((-1 / 20_001) * 100)).toBe("under 0.01%");
  });

  it("keeps the sign where the percentage stands alone", () => {
    expect(percentSigned((1 / 20_001) * 100, true)).toBe("+ under 0.01%");
    expect(percentSigned((-1 / 20_001) * 100, true)).toBe("− under 0.01%");
    expect(percentSigned(0.55, true)).toBe("+0.55%");
  });

  it("never writes a hyphen for a minus", () => {
    for (const percent of [-0.001, -0.55, -12, -1_104_871.27]) {
      expect(percentSigned(percent)).not.toContain("-");
      expect(percentSigned(percent, true)).not.toContain("-");
      expect(percentShort(percent)).not.toContain("-");
    }
  });
});

describe("percentShort", () => {
  it("is the signed figure", () => {
    expect(percentShort(0.55)).toBe("+0.55%");
    expect(percentShort(-99.99)).toBe("−99.99%");
    expect(percentShort(0)).toBe("0.00%");
  });

  it("marks a change too small to show without the words, and keeps its sign", () => {
    expect(percentShort((1 / 20_001) * 100)).toBe("+<0.01%");
    expect(percentShort((-1 / 20_001) * 100)).toBe("−<0.01%");
    // No longer than an ordinary change of ten percent or more, so it fits where that does.
    expect(percentShort(0.004).length).toBeLessThanOrEqual(percentShort(12.34).length);
  });
});

describe("formatDateTime", () => {
  it("names the time zone the time is given in", () => {
    // In the reader's own zone, whatever it is: "Dec 12, 2026, 5:00 PM EST" in New York.
    expect(formatDateTime("2026-12-12T22:00:00.000Z")).toMatch(/^Dec 1[23], 2026, \d{1,2}:\d{2} [AP]M \S+$/);
  });
});

describe("finishesThroughWords", () => {
  it("names the finishes a share of the purse is paid for", () => {
    expect(finishesThroughWords(1)).toBe("a win");
    expect(finishesThroughWords(2)).toBe("1st or 2nd");
    expect(finishesThroughWords(3)).toBe("1st to 3rd");
    expect(finishesThroughWords(5)).toBe("1st to 5th");
  });
});

describe("finishMovedWords", () => {
  it("says nothing while the finish picked is in the field", () => {
    expect(finishMovedWords(1, 1)).toBeNull();
    expect(finishMovedWords(3, 8)).toBeNull();
  });

  it("says which finish is shown when the field is too small for the one picked", () => {
    expect(finishMovedWords(3, 1)).toBe("With 1 starter there is no 3rd, so this shows 1st.");
    expect(finishMovedWords(5, 3)).toBe("With 3 starters there is no 5th, so this shows 3rd.");
  });
});

describe("usdCompact", () => {
  it("writes thousands and millions short, and smaller sums to the dollar", () => {
    expect(usdCompact(9_180_000)).toBe("$91.8K");
    expect(usdCompact(3_872_350)).toBe("$38.7K");
    expect(usdCompact(123_456_700)).toBe("$1.2M");
    expect(usdCompact(99_995_000)).toBe("$1M");
    expect(usdCompact(22_950)).toBe("$230");
    expect(usdCompact(0)).toBe("$0");
    expect(usdCompact(-250_000)).toBe("−$2.5K");
  });
});
