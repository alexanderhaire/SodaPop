import { describe, expect, it } from "vitest";
import {
  allocateProRata,
  bpsOf,
  ceilDiv,
  dollars,
  formatBps,
  formatUsd,
  parseDollarsToCents,
  parsePercentToBps,
  parseTypedNumber,
  sumCents,
} from "../src/money.ts";

describe("bpsOf", () => {
  it("takes a percentage in whole cents", () => {
    expect(bpsOf(dollars(60_000), 1_000)).toBe(dollars(6_000));
    expect(bpsOf(dollars(1_234.56), 250)).toBe(3_086); // 2.5% of $1,234.56 = $30.864
  });

  it("rounds half away from zero", () => {
    expect(bpsOf(5, 1_000)).toBe(1); // 0.5¢ → 1¢
    expect(bpsOf(4, 1_000)).toBe(0); // 0.4¢ → 0¢
    expect(bpsOf(-5, 1_000)).toBe(-1);
    expect(bpsOf(15, 1_000)).toBe(2); // 1.5¢ → 2¢
  });

  it("stays exact on amounts too large for float multiplication", () => {
    // Past 2^53 a double rounds the product, and here that tips the half cent the wrong way.
    expect(bpsOf(4_464_457_261_519, 4_921)).toBe(2_196_959_418_393);
    expect(bpsOf(1_983_606_507_906, 9_883)).toBe(1_960_398_311_763);
    expect(bpsOf(4_999_999_999_999, 9_999)).toBe(4_999_499_999_999);
    expect(bpsOf(-4_999_999_999_995, 1)).toBe(-500_000_000);
    expect(bpsOf(4_999_999_999_995, 1)).toBe(500_000_000);
  });

  it("rejects fractional cents and negative rates", () => {
    expect(() => bpsOf(10.5, 100)).toThrow(RangeError);
    expect(() => bpsOf(100, -1)).toThrow(RangeError);
  });
});

describe("allocateProRata", () => {
  it("splits evenly and hands the leftover cent to the first holder", () => {
    expect(allocateProRata(100, [1, 1, 1])).toEqual([34, 33, 33]);
  });

  it("gives leftover cents to the largest remainders", () => {
    // exact shares: 16.67, 33.33, 50.00 → floors 16, 33, 50; one cent left → largest remainder (.67)
    expect(allocateProRata(100, [1, 2, 3])).toEqual([17, 33, 50]);
  });

  it("gives nothing to zero-weight holders", () => {
    expect(allocateProRata(1_000, [0, 5, 5])).toEqual([0, 500, 500]);
  });

  it("always adds back up to the total", () => {
    let seed = 42;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    for (let round = 0; round < 500; round += 1) {
      const holders = 1 + Math.floor(random() * 40);
      const weights = Array.from({ length: holders }, () => Math.floor(random() * 5_000));
      if (weights.every((w) => w === 0)) weights[0] = 1;
      const total = Math.floor(random() * 50_000_000);
      const parts = allocateProRata(total, weights);
      expect(sumCents(parts)).toBe(total);
      const weightSum = weights.reduce((a, b) => a + b, 0);
      parts.forEach((part, i) => {
        const exact = (total * (weights[i] ?? 0)) / weightSum;
        expect(Math.abs(part - exact)).toBeLessThan(1);
      });
    }
  });

  it("handles amounts and share counts too large for float multiplication", () => {
    const parts = allocateProRata(4_000_000_000_000, [99_999, 1]);
    expect(sumCents(parts)).toBe(4_000_000_000_000);
    expect(parts[1]).toBe(40_000_000);
  });

  it("rejects bad input", () => {
    expect(() => allocateProRata(-1, [1])).toThrow(RangeError);
    expect(() => allocateProRata(100, [])).toThrow(RangeError);
    expect(() => allocateProRata(100, [0, 0])).toThrow(RangeError);
    expect(() => allocateProRata(100, [1.5])).toThrow(RangeError);
  });
});

describe("formatting and parsing", () => {
  it("formats dollars", () => {
    expect(formatUsd(123_456)).toBe("$1,234.56");
    expect(formatUsd(100_000)).toBe("$1,000");
    expect(formatUsd(100_000, { cents: "always" })).toBe("$1,000.00");
    expect(formatUsd(123_456, { cents: "never" })).toBe("$1,235");
    expect(formatUsd(-250)).toBe("−$2.50");
    expect(formatUsd(250, { signed: true })).toBe("+$2.50");
    expect(formatUsd(0)).toBe("$0");
  });

  it("puts no sign on an amount that rounds to nothing", () => {
    expect(formatUsd(-49, { cents: "never" })).toBe("$0");
    expect(formatUsd(49, { cents: "never", signed: true })).toBe("$0");
    expect(formatUsd(0, { signed: true })).toBe("$0");
    // Fifty cents rounds to a dollar, so the sign stays.
    expect(formatUsd(-50, { cents: "never" })).toBe("−$1");
    expect(formatUsd(50, { cents: "never", signed: true })).toBe("+$1");
  });

  it("formats basis points", () => {
    expect(formatBps(1_000)).toBe("10%");
    expect(formatBps(1_250)).toBe("12.5%");
    expect(formatBps(33)).toBe("0.33%");
    // Without decimals, only zeros after a point are padding.
    expect(formatBps(1_000, 0)).toBe("10%");
    expect(formatBps(25_000, 0)).toBe("250%");
    expect(formatBps(1_250, 0)).toBe("13%");
  });

  it("parses typed dollar amounts", () => {
    expect(parseDollarsToCents("1,250.50")).toBe(125_050);
    expect(parseDollarsToCents("$95")).toBe(9_500);
    expect(parseDollarsToCents("0.5")).toBe(50);
    expect(parseDollarsToCents(".75")).toBe(75);
    expect(parseDollarsToCents("-12")).toBe(-1_200);
    expect(parseDollarsToCents("abc")).toBeNull();
    expect(parseDollarsToCents("12.345")).toBeNull();
    expect(parseDollarsToCents("")).toBeNull();
  });

  it("reads a comma only as a thousands separator", () => {
    expect(parseDollarsToCents("1,250")).toBe(125_000);
    expect(parseDollarsToCents("12,345,678.90")).toBe(1_234_567_890);
    expect(parseDollarsToCents("-$1,250.5")).toBe(-125_050);
    // A comma for the decimal point is not an amount here: "12,50" must not become $1,250.
    expect(parseDollarsToCents("12,50")).toBeNull();
    expect(parseDollarsToCents("0,5")).toBeNull();
    expect(parseDollarsToCents("1,2,3")).toBeNull();
    expect(parseDollarsToCents("1,2500")).toBeNull();
    expect(parseDollarsToCents(",250")).toBeNull();
    expect(parseDollarsToCents("0,500")).toBeNull();
    expect(parseDollarsToCents("1.2,5")).toBeNull();
  });

  it("reads a typed number as digits, never as code", () => {
    expect(parseTypedNumber("1000")).toBe(1_000);
    expect(parseTypedNumber("1,000")).toBe(1_000);
    expect(parseTypedNumber(" 12.5 ")).toBe(12.5);
    expect(parseTypedNumber(".5")).toBe(0.5);
    expect(parseTypedNumber("12.")).toBe(12);
    // Number() reads each of these as a number.
    expect(parseTypedNumber("1e3")).toBeNull();
    expect(parseTypedNumber("0x10")).toBeNull();
    expect(parseTypedNumber("0b11")).toBeNull();
    expect(parseTypedNumber("Infinity")).toBeNull();
    expect(parseTypedNumber("-5")).toBeNull();
    expect(parseTypedNumber("+5")).toBeNull();
    expect(parseTypedNumber("")).toBeNull();
    expect(parseTypedNumber(".")).toBeNull();
    expect(parseTypedNumber("1.2.3")).toBeNull();
    // A comma for the decimal point: "2,5" months must not become 25.
    expect(parseTypedNumber("2,5")).toBeNull();
    expect(parseTypedNumber("1,00")).toBeNull();
    expect(parseTypedNumber("1,0000")).toBeNull();
  });

  it("reads a typed percentage into basis points", () => {
    expect(parsePercentToBps("12.5")).toBe(1_250);
    expect(parsePercentToBps("12.5%")).toBe(1_250);
    expect(parsePercentToBps("10")).toBe(1_000);
    expect(parsePercentToBps("0.01")).toBe(1);
    expect(parsePercentToBps(".5")).toBe(50);
    expect(parsePercentToBps("0")).toBe(0);
    // From the digits: as a floating-point product 1.005 x 100 is 100.49999999999999.
    expect(parsePercentToBps("1.005")).toBe(101);
    expect(parsePercentToBps("1.004")).toBe(100);
    expect(parsePercentToBps("2.675")).toBe(268);
    expect(parsePercentToBps("1e2")).toBeNull();
    expect(parsePercentToBps("0x10")).toBeNull();
    expect(parsePercentToBps("12,5")).toBeNull();
    expect(parsePercentToBps("-3")).toBeNull();
    expect(parsePercentToBps("%")).toBeNull();
  });

  it("divides rounding up", () => {
    expect(ceilDiv(10, 3)).toBe(4);
    expect(ceilDiv(9, 3)).toBe(3);
    expect(ceilDiv(0, 3)).toBe(0);
  });
});
