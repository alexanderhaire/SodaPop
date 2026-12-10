import { DEFAULT_TIME_ZONE, dateIn } from "@sodapop/shared";

// SodaPop's calendar (shared/src/calendar.ts): one time zone for the whole platform, set from TIME_ZONE.
let calendarZone = DEFAULT_TIME_ZONE;

export function setCalendarTimeZone(timeZone: string): void {
  calendarZone = timeZone;
}

export function calendarTimeZone(): string {
  return calendarZone;
}

/** Today's date on SodaPop's calendar, as YYYY-MM-DD. */
export function today(now: Date = new Date()): string {
  return dateIn(calendarZone, now);
}

/** The date on SodaPop's calendar of a moment, such as the moment an offering closed. */
export function calendarDate(instant: Date | string): string {
  return dateIn(calendarZone, instant instanceof Date ? instant : new Date(instant));
}

export function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function isoRequired(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
