/**
 * SodaPop's calendar.
 *
 * Days on SodaPop are days in one time zone, set for the whole platform: the
 * day reservations close, the latest date a bill may carry, the day a race is
 * run on. The server, every page and every rule count days in that zone, so a
 * member in California and the server agree on what "today" is.
 */

export const DEFAULT_TIME_ZONE = "America/New_York";

const DAY_MS = 86_400_000;
/** No zone is more than a day from UTC, so a day begins within a day and a half of midnight UTC. */
const SEARCH_SPAN_MS = 1.5 * DAY_MS;

const formatters = new Map<string, Intl.DateTimeFormat>();

function wallClock(timeZone: string, instant: Date) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }
  const parts: Record<string, number> = {};
  for (const part of formatter.formatToParts(instant)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year ?? 0,
    month: parts.month ?? 1,
    day: parts.day ?? 1,
    hour: (parts.hour ?? 0) % 24,
    minute: parts.minute ?? 0,
    second: parts.second ?? 0,
  };
}

const pad = (value: number, width = 2) => String(value).padStart(width, "0");

/** Whether the runtime knows this IANA time zone, such as America/New_York. */
export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The calendar date at a moment in the time zone, as YYYY-MM-DD. */
export function dateIn(timeZone: string, instant: Date = new Date()): string {
  const { year, month, day } = wallClock(timeZone, instant);
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** How far the zone's clocks are ahead of UTC at a moment, in milliseconds. */
function offsetMs(timeZone: string, at: number): number {
  const wall = wallClock(timeZone, new Date(at));
  const asIfUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return asIfUtc - Math.floor(at / 1000) * 1000;
}

/** The moment a calendar day (YYYY-MM-DD) begins in the time zone: the first moment that is on that day there. */
export function startOfDayIn(timeZone: string, date: string): Date {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const midnight = Date.UTC(year, month - 1, day);
  const begun = (at: number) => dateIn(timeZone, new Date(at)) >= date;
  // Midnight by the zone's clocks. A second pass settles the days on which the clocks change during the day.
  const first = midnight - offsetMs(timeZone, midnight);
  const guess = midnight - offsetMs(timeZone, first);
  if (begun(guess) && !begun(guess - 1)) return new Date(guess);
  // The clocks changed at midnight itself. Where they skip it (Havana goes from midnight to 1 am) the day begins
  // as they change; where they come back to it (Amman went from 1 am to midnight) it begins at the first of the
  // two midnights. Either way it is the first moment on that day, found by halving a span that must hold it.
  let before = midnight - SEARCH_SPAN_MS;
  let onTheDay = midnight + SEARCH_SPAN_MS;
  while (onTheDay - before > 1) {
    const middle = before + Math.floor((onTheDay - before) / 2);
    if (begun(middle)) onTheDay = middle;
    else before = middle;
  }
  return new Date(onTheDay);
}

/** A calendar date some days later (or earlier, for a negative count). */
export function addCalendarDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** Whole days from one calendar date to another: 1 from today to tomorrow. */
export function calendarDaysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** How the zone is named to people: "New York time". */
export function timeZoneLabel(timeZone: string): string {
  const place = timeZone.split("/").pop()?.replace(/_/g, " ");
  return place && place !== timeZone ? `${place} time` : timeZone;
}
