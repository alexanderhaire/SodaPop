/**
 * Time on SodaPop's calendar: what a clock in its zone shows at an instant,
 * the instant it shows a given time, and when each span of candles ends. Kept
 * apart from the charts so the pure parts can be tested and shared.
 */

import type { CandleInterval } from "@sodapop/shared";
import { calendarZoneName } from "./format.ts";


export interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 1 for Monday to 7 for Sunday. */
  weekday: number;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const wallFormats = new Map<string, Intl.DateTimeFormat>();

/** What a clock in `zone` shows at an instant. */
export function wallTimeIn(zone: string, instant: number): WallTime {
  let format = wallFormats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      weekday: "short",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    wallFormats.set(zone, format);
  }
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const part of format.formatToParts(instant)) parts[part.type] = part.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAYS.indexOf(parts.weekday ?? "Mon") + 1,
  };
}

/** How far a clock in `zone` is ahead of UTC at an instant, in milliseconds. */
function offsetAt(zone: string, instant: number): number {
  const wall = wallTimeIn(zone, instant);
  const wholeSecond = instant - (((instant % 1000) + 1000) % 1000);
  return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second) - wholeSecond;
}

/**
 * The instant a clock in `zone` shows a date and time, written as if it were
 * UTC. Each offset the zone uses that day is tried and checked at the result,
 * since the offset can change in between. A time the clocks skip when they go
 * forward is read with the offset from before the change, and a time they show
 * twice when they go back is taken the second time: both as the database reads
 * them, so a countdown ends when the server starts its next candle.
 */
export function instantOfWallTime(zone: string, wall: number): number {
  const day = 86_400_000;
  const candidates = [offsetAt(zone, wall - day), offsetAt(zone, wall + day)].map((offset) => wall - offset);
  const exact = candidates.filter((instant) => instant + offsetAt(zone, instant) === wall);
  return Math.max(...(exact.length > 0 ? exact : candidates));
}

/**
 * When the candle span that holds `now` ends, which is when the server starts
 * the next one: quarter hours and hours of SodaPop's clock, spans of four or six
 * hours counted from its midnight, its days, and weeks from Monday.
 */
export function spanEnd(interval: CandleInterval, now: number, zone: string = calendarZoneName()): number {
  const wall = wallTimeIn(zone, now);
  const intoHour = (wall.minute * 60 + wall.second) * 1000 + (((now % 1000) + 1000) % 1000);
  switch (interval) {
    // Minutes pass at the same pace on every clock, so these count on from now.
    case "15m":
      return now - (intoHour % 900_000) + 900_000;
    case "1h":
      return now - intoHour + 3_600_000;
    case "4h":
    case "6h": {
      const hours = interval === "4h" ? 4 : 6;
      return instantOfWallTime(zone, Date.UTC(wall.year, wall.month - 1, wall.day, (Math.floor(wall.hour / hours) + 1) * hours));
    }
    case "1d":
      return instantOfWallTime(zone, Date.UTC(wall.year, wall.month - 1, wall.day + 1));
    case "1w":
      return instantOfWallTime(zone, Date.UTC(wall.year, wall.month - 1, wall.day + 8 - wall.weekday));
  }
}
