import { describe, expect, it } from "vitest";
import {
  addCalendarDays,
  clubDateOf,
  clubDateTimeOf,
  clubDateTimeToUtc,
  clubMidnightToUtc,
  clubWeekMonday,
  clubWeeksWindow,
  clubWeekWindows,
  formatCalendarDay,
  formatClubCalendarDate,
} from "@/lib/time/club-time";

describe("clubDateOf", () => {
  it("gives the club's calendar date, not the UTC one", () => {
    // 25 Oct 2026: summer time ends in Madrid at 03:00, so that evening Madrid is UTC+1.
    // 23:30 on Sunday in UTC is already 00:30 on Monday 26 in Madrid.
    // Weekday: 1 = Monday ... 7 = Sunday (ISO 8601)
    expect(clubDateOf(new Date("2026-10-25T23:30:00Z"), "Europe/Madrid")).toEqual({
      year: 2026,
      month: 10,
      day: 26,
      weekday: 1,
    });
  });
});

describe("clubMidnightToUtc", () => {
  it("gives the UTC instant of 00:00 in the club on that day", () => {
    // Monday 26 Oct 2026, the day after summer time ends: Madrid is UTC+1,
    // so 00:00 in Madrid is 23:00 UTC on Sunday 25
    expect(clubMidnightToUtc({ year: 2026, month: 10, day: 26 }, "Europe/Madrid")).toEqual(
      new Date("2026-10-25T23:00:00Z"),
    );
  });

  it("gives the right instant on the days the clock changes in Madrid", () => {
    // Sunday 29 Mar 2026: at 02:00 the clock jumps to 03:00. Its 00:00 is still winter time (UTC+1)
    expect(clubMidnightToUtc({ year: 2026, month: 3, day: 29 }, "Europe/Madrid")).toEqual(
      new Date("2026-03-28T23:00:00Z"),
    );
    // Sunday 25 Oct 2026: at 03:00 the clock goes back to 02:00. Its 00:00 is still summer time (UTC+2)
    expect(clubMidnightToUtc({ year: 2026, month: 10, day: 25 }, "Europe/Madrid")).toEqual(
      new Date("2026-10-24T22:00:00Z"),
    );
  });

  it("uses the offset of midnight itself when the clock changes between it and 00:00 UTC", () => {
    // Sydney leaves summer time (UTC+11 to UTC+10) at 16:00 UTC on Saturday 4 Apr 2026.
    // 00:00 UTC on the 5th is already after the change (+10), but 00:00 in Sydney on
    // the 5th is before it (+11): 13:00 UTC on the 4th
    expect(clubMidnightToUtc({ year: 2026, month: 4, day: 5 }, "Australia/Sydney")).toEqual(
      new Date("2026-04-04T13:00:00Z"),
    );
  });

  it("gives the first time of the day when the day has no 00:00", () => {
    // Santiago starts summer time at 04:00 UTC on Sunday 6 Sep 2026: the clock jumps from
    // 23:59:59 on Saturday (UTC-4) to 01:00 on Sunday (UTC-3), so 00:00 never happens.
    // Same rule as a time that does not exist: 01:00 on Sunday, not a time on Saturday
    expect(clubMidnightToUtc({ year: 2026, month: 9, day: 6 }, "America/Santiago")).toEqual(
      new Date("2026-09-06T04:00:00Z"),
    );
  });
});

describe("clubDateTimeToUtc", () => {
  it("gives the UTC instant of that wall-clock time in the club", () => {
    // 10 Dec 2026: winter time, Madrid is UTC+1, so 18:30 in Madrid is 17:30 UTC
    expect(clubDateTimeToUtc("2026-12-10T18:30", "Europe/Madrid")).toEqual(new Date("2026-12-10T17:30:00Z"));
  });

  it("uses summer time in summer", () => {
    // 15 Jul 2026: summer time, Madrid is UTC+2, so 18:30 in Madrid is 16:30 UTC
    expect(clubDateTimeToUtc("2026-07-15T18:30", "Europe/Madrid")).toEqual(new Date("2026-07-15T16:30:00Z"));
  });

  it("moves a time that does not exist one hour later", () => {
    // Sunday 29 Mar 2026: at 02:00 the clock jumps to 03:00, so 02:30 never happens in Madrid.
    // Decided in #327: it becomes 03:30, summer time (UTC+2), that is 01:30 UTC
    expect(clubDateTimeToUtc("2026-03-29T02:30", "Europe/Madrid")).toEqual(new Date("2026-03-29T01:30:00Z"));
  });

  it("takes the second one when a time happens twice", () => {
    // Sunday 25 Oct 2026: at 03:00 summer time the clock goes back to 02:00, so 02:30 happens
    // twice: at 00:30 UTC (UTC+2) and at 01:30 UTC (UTC+1). Decided in #327: the second one
    expect(clubDateTimeToUtc("2026-10-25T02:30", "Europe/Madrid")).toEqual(new Date("2026-10-25T01:30:00Z"));
  });

  it("moves a time that does not exist one hour later also west of UTC", () => {
    // Sunday 8 Mar 2026: at 02:00 (UTC-5) the clock jumps to 03:00 (UTC-4), so 02:30 never
    // happens in New York. Same rule as in Madrid: it becomes 03:30 (UTC-4), that is 07:30 UTC
    expect(clubDateTimeToUtc("2026-03-08T02:30", "America/New_York")).toEqual(new Date("2026-03-08T07:30:00Z"));
  });

  it("takes the second one when a time happens twice also west of UTC", () => {
    // Sunday 1 Nov 2026: at 02:00 (UTC-4) the clock goes back to 01:00 (UTC-5), so 01:30 happens
    // twice: at 05:30 UTC (UTC-4) and at 06:30 UTC (UTC-5). Same rule as in Madrid: the second one
    expect(clubDateTimeToUtc("2026-11-01T01:30", "America/New_York")).toEqual(new Date("2026-11-01T06:30:00Z"));
  });
});

describe("clubDateTimeOf", () => {
  it("gives the club's wall-clock time in the edit form's format", () => {
    // 23:30 UTC on 31 Dec 2026 is already 00:30 on New Year's Day in Madrid (UTC+1):
    // the club's date, midnight as "00" and not "24", and zeros in front
    expect(clubDateTimeOf(new Date("2026-12-31T23:30:00Z"), "Europe/Madrid")).toBe("2027-01-01T00:30");
  });

  it("gives back what the Manager saved, so the edit form shows it again", () => {
    const roundTrip = (dateTime: string) => clubDateTimeOf(clubDateTimeToUtc(dateTime, "Europe/Madrid"), "Europe/Madrid");
    expect(roundTrip("2026-12-10T18:30")).toBe("2026-12-10T18:30");
    expect(roundTrip("2026-07-15T18:30")).toBe("2026-07-15T18:30");
    // Saved as the second 02:30, which is also 02:30 on the wall clock
    expect(roundTrip("2026-10-25T02:30")).toBe("2026-10-25T02:30");
    // The only one that changes: 02:30 did not exist, so the form shows the 03:30 that was saved
    expect(roundTrip("2026-03-29T02:30")).toBe("2026-03-29T03:30");
  });
});

describe("addCalendarDays", () => {
  it("moves across the end of a month and of a year", () => {
    expect(addCalendarDays({ year: 2026, month: 1, day: 31 }, 1)).toEqual({ year: 2026, month: 2, day: 1 });
    expect(addCalendarDays({ year: 2026, month: 12, day: 28 }, 7)).toEqual({ year: 2027, month: 1, day: 4 });
  });

  it("goes back with negative days, also into a 29 February", () => {
    expect(addCalendarDays({ year: 2028, month: 3, day: 1 }, -1)).toEqual({ year: 2028, month: 2, day: 29 });
  });
});

describe("formatCalendarDay", () => {
  it("formats a CalendarDay as zero-padded ISO YYYY-MM-DD", () => {
    expect(formatCalendarDay({ year: 2026, month: 1, day: 5 })).toBe("2026-01-05");
    expect(formatCalendarDay({ year: 2026, month: 12, day: 28 })).toBe("2026-12-28");
  });
});

describe("invalid time zone", () => {
  it("throws instead of falling back to another zone", () => {
    // A club with organization.timezone written wrong must not go unnoticed (#145)
    expect(() => clubDateOf(new Date("2026-10-25T23:30:00Z"), "Madrid")).toThrow(RangeError);
    expect(() => clubMidnightToUtc({ year: 2026, month: 10, day: 26 }, "Madrid")).toThrow(RangeError);
    expect(() => clubWeekMonday(new Date("2026-10-25T23:30:00Z"), "Madrid")).toThrow(RangeError);
  });
});

describe("formatClubCalendarDate", () => {
  it("formats Date and ISO string instants into YYYY-MM-DD in the club timezone", () => {
    // 23:30 UTC on Nov 24 is already Nov 25 in Europe/Madrid (UTC+1)
    expect(formatClubCalendarDate("2026-11-24T23:30:00.000Z", "Europe/Madrid")).toBe(
      "2026-11-25",
    );
    expect(formatClubCalendarDate(new Date("2026-11-24T23:30:00.000Z"), "UTC")).toBe(
      "2026-11-24",
    );
  });
});

describe("clubWeekMonday and clubWeeksWindow", () => {
  it("finds the Monday of the club week and rejects invalid dates", () => {
    // 23:30 UTC on Sunday 25 Oct is already Monday 26 Oct in Europe/Madrid
    expect(clubWeekMonday(new Date("2026-10-25T23:30:00Z"), "Europe/Madrid")).toEqual({
      year: 2026,
      month: 10,
      day: 26,
    });
    expect(() => clubWeekMonday(new Date("invalid"), "Europe/Madrid")).toThrow(TypeError);
  });

  it("computes a 6-week [start, end) window across a DST transition", () => {
    // Friday 2026-12-04 in Europe/Madrid: Monday 2026-11-30; 6 weeks start Monday 2026-10-26 (CET)
    expect(clubWeeksWindow(new Date("2026-12-04T12:00:00Z"), "Europe/Madrid", 6)).toEqual({
      start: new Date("2026-10-25T23:00:00Z"),
      end: new Date("2026-12-06T23:00:00Z"),
    });
    expect(() => clubWeeksWindow(new Date("2026-12-04T12:00:00Z"), "Europe/Madrid", 0)).toThrow(TypeError);
  });

  it("computes consecutive per-week windows matching clubWeeksWindow outer bounds", () => {
    const instant = new Date("2026-12-04T12:00:00Z");
    const windows = clubWeekWindows(instant, "Europe/Madrid", 2);
    expect(windows).toEqual([
      {
        weekStart: "2026-11-23",
        start: new Date("2026-11-22T23:00:00Z"),
        end: new Date("2026-11-29T23:00:00Z"),
      },
      {
        weekStart: "2026-11-30",
        start: new Date("2026-11-29T23:00:00Z"),
        end: new Date("2026-12-06T23:00:00Z"),
      },
    ]);
    expect(clubWeekWindows(instant, "Europe/Madrid", 1)).toEqual([windows[1]]);
    expect(() => clubWeekWindows(instant, "Europe/Madrid", 0)).toThrow(TypeError);
    expect(() => clubWeekWindows(instant, "Europe/Madrid", 1.5)).toThrow(TypeError);
  });
});
