import { describe, expect, it } from "vitest";
import { addCalendarDays, calendarDaysBetween, dateIn, isTimeZone, startOfDayIn, timeZoneLabel } from "../src/index.ts";

const NEW_YORK = "America/New_York";

describe("SodaPop's calendar", () => {
  it("gives the date in the platform's time zone, not in UTC", () => {
    // 8:50 pm Eastern on Dec 1 is already Dec 2 in UTC.
    expect(dateIn(NEW_YORK, new Date("2026-12-02T01:50:00Z"))).toBe("2026-12-01");
    expect(dateIn(NEW_YORK, new Date("2026-12-02T05:00:00Z"))).toBe("2026-12-02");
    expect(dateIn("America/Los_Angeles", new Date("2026-12-02T07:59:00Z"))).toBe("2026-12-01");
    expect(dateIn("UTC", new Date("2026-12-02T01:50:00Z"))).toBe("2026-12-02");
  });

  it("finds the moment a day begins, on either side of a clock change", () => {
    expect(startOfDayIn(NEW_YORK, "2026-12-19").toISOString()).toBe("2026-12-19T05:00:00.000Z");
    expect(startOfDayIn(NEW_YORK, "2026-07-04").toISOString()).toBe("2026-07-04T04:00:00.000Z");
    // Clocks go forward on Mar 8, 2026 and back on Nov 1, both at 2 am.
    expect(startOfDayIn(NEW_YORK, "2026-03-08").toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(startOfDayIn(NEW_YORK, "2026-03-09").toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect(startOfDayIn(NEW_YORK, "2026-11-01").toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(startOfDayIn(NEW_YORK, "2026-11-02").toISOString()).toBe("2026-11-02T05:00:00.000Z");
    expect(startOfDayIn("UTC", "2026-12-19").toISOString()).toBe("2026-12-19T00:00:00.000Z");
    for (const day of ["2026-03-08", "2026-11-01", "2026-12-31"]) {
      expect(dateIn(NEW_YORK, startOfDayIn(NEW_YORK, day))).toBe(day);
      expect(dateIn(NEW_YORK, new Date(startOfDayIn(NEW_YORK, day).getTime() - 1))).toBe(addCalendarDays(day, -1));
    }
  });

  it("begins a day at its first moment when the clocks skip midnight or come back to it", () => {
    // Havana's clocks go from midnight straight to 1 am on Mar 8, 2026, so that day begins at 1 am.
    expect(startOfDayIn("America/Havana", "2026-03-07").toISOString()).toBe("2026-03-07T05:00:00.000Z");
    expect(startOfDayIn("America/Havana", "2026-03-08").toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(startOfDayIn("America/Havana", "2026-03-09").toISOString()).toBe("2026-03-09T04:00:00.000Z");
    // Amman's went back from 1 am to midnight on Oct 29, 2021: the day begins at the first of its two midnights.
    expect(startOfDayIn("Asia/Amman", "2021-10-29").toISOString()).toBe("2021-10-28T21:00:00.000Z");
    const days = [
      ["America/Havana", "2026-03-08"],
      ["America/Santiago", "2026-09-06"],
      ["Atlantic/Azores", "2026-03-29"],
      ["Asia/Amman", "2021-10-29"],
      ["Antarctica/Casey", "2023-03-09"],
    ] as const;
    for (const [zone, day] of days) {
      const start = startOfDayIn(zone, day);
      expect(dateIn(zone, start)).toBe(day);
      expect(dateIn(zone, new Date(start.getTime() - 1))).toBe(addCalendarDays(day, -1));
    }
    // New York changes its clocks at 2 am, so its days begin where they always did.
    expect(startOfDayIn(NEW_YORK, "2026-03-08").toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(startOfDayIn(NEW_YORK, "2026-11-01").toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(startOfDayIn(NEW_YORK, "2026-12-19").toISOString()).toBe("2026-12-19T05:00:00.000Z");
  });

  it("counts and adds calendar days, and names the zone plainly", () => {
    expect(addCalendarDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addCalendarDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(calendarDaysBetween("2026-12-09", "2026-12-10")).toBe(1);
    expect(calendarDaysBetween("2026-12-10", "2026-12-09")).toBe(-1);
    expect(timeZoneLabel(NEW_YORK)).toBe("New York time");
    expect(timeZoneLabel("UTC")).toBe("UTC");
    expect(isTimeZone(NEW_YORK)).toBe(true);
    expect(isTimeZone("Mars/Olympus_Mons")).toBe(false);
  });
});
