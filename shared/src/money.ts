/**
 * Money primitives.
 *
 * Every monetary amount in SodaPop is an integer number of US cents and every
 * percentage is an integer number of basis points (1% = 100 bps). Nothing in
 * the ledger is ever a float, and pro-rata splits always add back up to the
 * exact amount being split.
 */

export type Cents = number;
export type Bps = number;

export const BPS_DENOMINATOR = 10_000;

/** Largest amount we accept: $50 billion. Keeps `amount × bps` inside safe-integer range. */
export const MAX_CENTS = 5_000_000_000_000;

export function isCents(value: unknown): value is Cents {
  return typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= MAX_CENTS;
}

export function assertCents(value: number, label = "amount"): void {
  if (!isCents(value)) {
    throw new RangeError(`${label} must be a whole number of cents within ±${MAX_CENTS}, got ${value}`);
  }
}

export function assertBps(value: number, label = "rate"): void {
  if (!Number.isInteger(value) || value < 0 || value > BPS_DENOMINATOR) {
    throw new RangeError(`${label} must be between 0 and ${BPS_DENOMINATOR} basis points, got ${value}`);
  }
}

/** Convert a dollar figure (possibly with cents) to integer cents. */
export function dollars(amount: number): Cents {
  return Math.round(amount * 100);
}

/**
 * `bps` basis points of `amount`, rounded half away from zero to the nearest cent.
 * Uses integer arithmetic only, so 10% of $0.05 is exactly 1 cent (0.5 rounds up).
 */
export function bpsOf(amount: Cents, bps: Bps): Cents {
  assertCents(amount);
  if (!Number.isInteger(bps) || bps < 0) {
    throw new RangeError(`rate must be a non-negative whole number of basis points, got ${bps}`);
  }
  const product = amount * bps;
  if (!Number.isSafeInteger(product)) {
    // Past 2^53 a double drops cents, so work the large ones out in whole numbers.
    const exact = BigInt(amount) * BigInt(bps);
    const denominator = BigInt(BPS_DENOMINATOR);
    const remainder = exact % denominator;
    const away = (remainder < 0n ? -remainder : remainder) * 2n >= denominator;
    return Number(exact / denominator + (away ? (exact < 0n ? -1n : 1n) : 0n));
  }
  const quotient = Math.trunc(product / BPS_DENOMINATOR);
  const remainder = product % BPS_DENOMINATOR;
  if (Math.abs(remainder) * 2 >= BPS_DENOMINATOR) {
    return quotient + Math.sign(product);
  }
  return quotient;
}

/**
 * `numerator ÷ denominator` to the nearest whole number, a half rounding away from zero. Whole-number arithmetic
 * throughout, so it is exact whatever the size of the amounts. The denominator must be positive.
 */
export function divideRounded(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new RangeError("denominator must be positive");
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  const away = (remainder < 0n ? -remainder : remainder) * 2n >= denominator;
  return away ? quotient + (numerator < 0n ? -1n : 1n) : quotient;
}

/** Integer division rounding up (for non-negative operands). */
export function ceilDiv(numerator: number, denominator: number): number {
  if (denominator <= 0) throw new RangeError("denominator must be positive");
  if (numerator <= 0) return 0;
  return Number((BigInt(numerator) + BigInt(denominator) - 1n) / BigInt(denominator));
}

/**
 * Split `total` cents across `weights` (for example, shares held by each owner)
 * so that the parts add up to exactly `total`.
 *
 * Largest-remainder method: everyone gets their rounded-down share, then the
 * leftover cents go one each to the largest fractional remainders. Ties are
 * broken by position in the list, so callers should pass holders in a stable
 * order.
 */
export function allocateProRata(total: Cents, weights: readonly number[]): Cents[] {
  assertCents(total, "total");
  if (total < 0) throw new RangeError("total must not be negative; allocate the absolute value and negate");
  if (weights.length === 0) throw new RangeError("at least one weight is required");
  let weightSum = 0n;
  for (const w of weights) {
    if (!Number.isSafeInteger(w) || w < 0) {
      throw new RangeError(`weights must be non-negative whole numbers, got ${w}`);
    }
    weightSum += BigInt(w);
  }
  if (weightSum === 0n) throw new RangeError("weights must not all be zero");

  const bigTotal = BigInt(total);
  const base: bigint[] = [];
  const remainders: { index: number; remainder: bigint }[] = [];
  let allocated = 0n;
  weights.forEach((w, index) => {
    const numerator = bigTotal * BigInt(w);
    const share = numerator / weightSum;
    base.push(share);
    allocated += share;
    remainders.push({ index, remainder: numerator % weightSum });
  });

  let leftover = Number(bigTotal - allocated);
  remainders.sort((a, b) => {
    if (a.remainder === b.remainder) return a.index - b.index;
    return a.remainder > b.remainder ? -1 : 1;
  });
  const result = base.map((b) => Number(b));
  for (const { index } of remainders) {
    if (leftover <= 0) break;
    result[index] = (result[index] ?? 0) + 1;
    leftover -= 1;
  }
  return result;
}

export function sumCents(values: readonly Cents[]): Cents {
  let total = 0;
  for (const v of values) total += v;
  return total;
}

export interface FormatUsdOptions {
  /** "always" shows cents, "never" rounds to dollars, "auto" hides ".00". Default "auto". */
  cents?: "always" | "never" | "auto";
  /** Show an explicit "+" on positive amounts. */
  signed?: boolean;
}

/** Format cents as US dollars: 123456 → "$1,234.56". Negative amounts use a true minus sign. */
export function formatUsd(amount: Cents, options: FormatUsdOptions = {}): string {
  const mode = options.cents ?? "auto";
  const negative = amount < 0;
  let abs = Math.abs(amount);
  if (mode === "never") abs = Math.round(abs / 100) * 100;
  const whole = Math.trunc(abs / 100);
  const fraction = abs % 100;
  const wholeText = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const showCents = mode === "always" || (mode === "auto" && fraction !== 0);
  const body = showCents ? `${wholeText}.${fraction.toString().padStart(2, "0")}` : wholeText;
  // An amount that rounds to nothing is shown as plain $0, never "−$0" or "+$0".
  const sign = abs === 0 ? "" : negative ? "−" : options.signed ? "+" : "";
  return `${sign}$${body}`;
}

/** Format basis points as a percentage: 1250 → "12.5%". */
export function formatBps(bps: Bps, maxDecimals = 2): string {
  const fixed = (bps / 100).toFixed(maxDecimals);
  // Only zeros after the point are padding: "250" stays "250", "12.50" becomes "12.5".
  const text = fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed;
  return `${text}%`;
}

/**
 * Parse user-typed dollars ("1,250.50", "$95") into cents. Returns null when not a valid amount.
 * A comma only ever separates thousands: "12,50" and "0,5" are not read as $1,250 and $5.
 */
export function parseDollarsToCents(input: string): Cents | null {
  const typed = input.replace(/[$\s]/g, "");
  if (typed.includes(",") && !/^-?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(typed)) return null;
  const cleaned = typed.replace(/,/g, "");
  if (!/^-?\d*(\.\d{0,2})?$/.test(cleaned) || cleaned === "" || cleaned === "-" || cleaned === ".") {
    return null;
  }
  const negative = cleaned.startsWith("-");
  const [wholePart = "", fractionPart = ""] = cleaned.replace("-", "").split(".");
  const cents = Number(wholePart || "0") * 100 + Number(fractionPart.padEnd(2, "0") || "0");
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) return null;
  return negative ? -cents : cents;
}

/**
 * Parse a plain number a person typed ("1,000", "12.5"). Returns null when it is not one.
 *
 * Only digits count, with one point: "1e3" is not a thousand and "0x10" is not sixteen, as they are to Number().
 * No sign either, because nothing typed this way can be negative. A comma only ever separates thousands, as in
 * parseDollarsToCents: "2,5" is not read as 25.
 */
export function parseTypedNumber(input: string): number | null {
  const typed = input.replace(/\s/g, "");
  if (typed.includes(",") && !/^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(typed)) return null;
  const cleaned = typed.replace(/,/g, "");
  if (!/^\d*(\.\d*)?$/.test(cleaned) || !/\d/.test(cleaned)) return null;
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : null;
}

/**
 * Parse a percentage a person typed ("12.5", "12.5%") into basis points (1250). Returns null when it is not one.
 * Worked out from the digits, so "1.005" is 101 basis points: a third decimal of 5 or more rounds up.
 */
export function parsePercentToBps(input: string): Bps | null {
  const typed = input.replace(/[%\s]/g, "");
  if (parseTypedNumber(typed) === null) return null;
  const [whole = "", fraction = ""] = typed.replace(/,/g, "").split(".");
  const bps = Number(whole || "0") * 100 + Number(fraction.slice(0, 2).padEnd(2, "0")) + (Number(fraction[2] ?? "0") >= 5 ? 1 : 0);
  return Number.isSafeInteger(bps) ? bps : null;
}
