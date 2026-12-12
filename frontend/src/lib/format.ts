import {
  calendarDaysBetween,
  dateIn,
  DEFAULT_TIME_ZONE,
  formatBps,
  formatUsd,
  HORSE_SEXES,
  ordinal,
  startOfDayIn,
  timeZoneLabel,
  type HorseDto,
} from "@sodapop/shared";

/** $1,234.56, or $1,234 when there are no cents. */
export const usd = (cents: number) => formatUsd(cents);
/** Always with cents, for ledgers and statements. */
export const usd2 = (cents: number) => formatUsd(cents, { cents: "always" });
/** Rounded to the dollar, for headline figures. */
export const usd0 = (cents: number) => formatUsd(cents, { cents: "never" });
/** Signed, with cents: +$120.00 / −$45.10. */
export const usdSigned = (cents: number) => formatUsd(cents, { cents: "always", signed: true });

const COMPACT_USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 1 });

/** Short, for a crowded column: $230, $38.7K, $1.2M. A sum under a thousand dollars is given to the dollar. */
export function usdCompact(cents: number): string {
  if (Math.abs(cents) < 100_000) return usd0(cents);
  const text = COMPACT_USD.format(cents / 100);
  return text.startsWith("-") ? `\u2212${text.slice(1)}` : text;
}
export const pct = (bps: number) => formatBps(bps);

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function toDate(value: string): Date {
  // A calendar date has no time zone; pin it to UTC so it never shifts a day.
  return DATE_ONLY.test(value) ? new Date(`${value}T00:00:00Z`) : new Date(value);
}

/** "Dec 9, 2026" */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "–";
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return "–";
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    ...(DATE_ONLY.test(value) ? { timeZone: "UTC" } : {}),
  });
}

/** "December 2026" */
export function formatMonth(value: string): string {
  const date = toDate(value);
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    ...(DATE_ONLY.test(value) ? { timeZone: "UTC" } : {}),
  });
}

/** "Dec 9, 2026, 5:00 PM EST": in the reader's own time zone, which it names. */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "–";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "–";
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

/** When a finish picked is past the last of the starters, which finish is shown instead, in words. Null while it fits. */
export function finishMovedWords(picked: number, starters: number): string | null {
  if (picked <= starters) return null;
  return `With ${plural(starters, "starter")} there is no ${ordinal(picked)}, so this shows ${ordinal(starters)}.`;
}

/** The finishes a share of purse money is paid for, up to the place given: "a win", "1st or 2nd", "1st to 3rd". */
export function finishesThroughWords(position: number): string {
  if (position <= 1) return "a win";
  if (position === 2) return "1st or 2nd";
  return `1st to ${ordinal(position)}`;
}

// SodaPop's calendar (shared/src/calendar.ts): days are counted in the
// platform's time zone, as the server counts them, wherever the browser is.
let calendarZone = DEFAULT_TIME_ZONE;

/** Set from the session's platform info. */
export function setCalendarZone(timeZone: string): void {
  calendarZone = timeZone;
}

export function calendarZoneName(): string {
  return calendarZone;
}

/** "New York time": how the zone days are counted in is named in the copy. */
export function calendarZoneLabel(): string {
  return timeZoneLabel(calendarZone);
}

/** Today's date on SodaPop's calendar. */
export function todayIso(): string {
  return dateIn(calendarZone);
}

/** The date on SodaPop's calendar of a moment, such as when an offering closed. */
export function calendarDateOf(instant: string): string {
  return dateIn(calendarZone, new Date(instant));
}

/** The moment a day on SodaPop's calendar begins. */
export function calendarDayStart(dateOnly: string): Date {
  return startOfDayIn(calendarZone, dateOnly);
}

export function daysUntil(dateOnly: string): number {
  return calendarDaysBetween(todayIso(), dateOnly);
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

export const count = (value: number) => value.toLocaleString("en-US");

const PERCENT = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** What stands in for a percentage that is not zero but would round to 0.00%. */
export const TINY_PERCENT = "under 0.01%";

/**
 * How big a change is, as a percentage without its sign: "0.55%", "1,104,871.27%". A change that is not zero but
 * would round to 0.00% reads "under 0.01%", so a price that moved is never shown as one that did not.
 */
export function percentSize(percent: number): string {
  const size = Math.abs(percent);
  if (!Number.isFinite(size)) return "–";
  const text = PERCENT.format(size);
  return size > 0 && text === "0.00" ? TINY_PERCENT : `${text}%`;
}

/**
 * The same with its sign: "+0.55%", "−0.55%", "0.00%". Beside a dollar change the words "under 0.01%" take no
 * sign, as the dollars carry it for both: "+$0.01 (under 0.01%)". Where the percentage stands `alone` they keep
 * it, with a space, "+ under 0.01%", so that the way the price moved does not rest on colour alone.
 */
export function percentSigned(percent: number, alone = false): string {
  const size = percentSize(percent);
  const sign = percent > 0 ? "+" : percent < 0 ? "−" : "";
  if (size !== TINY_PERCENT) return `${sign}${size}`;
  return alone ? `${sign} ${size}` : size;
}

/**
 * The same where there is no room for words, such as the pill in a phone's top bar: "+0.55%", and "+<0.01%" for a
 * change too small to show as a figure. Put the words beside it for a screen reader (percentSize).
 */
export function percentShort(percent: number): string {
  const size = percentSize(percent);
  const sign = percent > 0 ? "+" : percent < 0 ? "−" : "";
  return size === TINY_PERCENT ? `${sign}<0.01%` : `${sign}${size}`;
}

/** A percentage of the horse: 0.1%, 2.5%, 12%. */
export function percentOfHorse(percent: number): string {
  const digits = percent < 1 ? 2 : percent < 10 ? 1 : 0;
  const text = percent.toFixed(digits);
  // Trim "2.50" to "2.5" and "3.0" to "3", but leave whole numbers such as "60" alone.
  return `${text.includes(".") ? text.replace(/\.?0+$/, "") : text}%`;
}

/** Racing age: every Thoroughbred turns a year older on 1 January. */
export function horseAge(foaledYear: number): number {
  return Math.max(new Date().getFullYear() - foaledYear, 0);
}

/** "4-year-old bay gelding" */
export function describeHorse(horse: Pick<HorseDto, "foaledYear" | "color" | "sex">): string {
  const age = horseAge(horse.foaledYear);
  const ageText = age === 0 ? "Foal" : age === 1 ? "Yearling" : `${age}-year-old`;
  return [ageText, horse.color?.toLowerCase(), HORSE_SEXES[horse.sex].toLowerCase()].filter(Boolean).join(" ");
}

/** "15: 3–2–1" starts, then wins, seconds, thirds. */
export function recordLine(record: { starts: number; wins: number; seconds: number; thirds: number }): string {
  return `${record.starts}: ${record.wins}–${record.seconds}–${record.thirds}`;
}

/** Months of running costs a balance covers, as "about 7 months". */
export function runway(balanceCents: number, monthlyCents: number): string {
  if (monthlyCents <= 0) return "–";
  const months = balanceCents / monthlyCents;
  if (months <= 0) return "none";
  if (months < 1) return "less than a month";
  const rounded = Math.round(months * 2) / 2;
  return `about ${rounded} month${rounded === 1 ? "" : "s"}`;
}
