import { describe, expect, it } from "vitest";
import { SessionType } from "@/generated/prisma/enums";
import {
  ANALYTICS_EXPORT_FORMATS,
  analyticsExportFormatSchema,
  buildAnalyticsExportHref,
  buildDashboardHref,
  countAlignedWeeks,
  DEFAULT_ANALYTICS_WEEKS,
  extractAnalyticsDateRange,
  getDefaultAnalyticsFilters,
  hasActiveAnalyticsFilters,
  INVALID_DASHBOARD_FILTERS_MESSAGE,
  MAX_ANALYTICS_RANGE_WEEKS,
  mondayOfCalendarDay,
  parseDashboardAnalyticsFilters,
  parseStrictAnalyticsFilters,
  validateCustomDateRange,
  validateCustomDateRangeDetailed,
  withAnalyticsSessionType,
} from "@/lib/analytics/filters";

describe("analytics filters helpers", () => {
  it("returns default 6-week preset and detects active filters", () => {
    const defaults = getDefaultAnalyticsFilters();
    expect(defaults).toStrictEqual({
      mode: "preset",
      weeks: DEFAULT_ANALYTICS_WEEKS,
    });
    expect(hasActiveAnalyticsFilters(defaults)).toBe(false);

    expect(hasActiveAnalyticsFilters({ mode: "preset", weeks: 4 })).toBe(true);
    expect(hasActiveAnalyticsFilters({ mode: "preset", weeks: 12 })).toBe(true);
    expect(
      hasActiveAnalyticsFilters({
        mode: "preset",
        weeks: 6,
        sessionType: SessionType.rodaje,
      }),
    ).toBe(true);
    expect(
      hasActiveAnalyticsFilters({
        mode: "custom",
        from: "2026-10-01",
        to: "2026-10-15",
      }),
    ).toBe(true);
  });

  it("aligns Gregorian calendar days to ISO Mondays and counts weeks across year boundaries", () => {
    // 2026-01-01 is a Thursday -> Monday is 2025-12-29
    expect(mondayOfCalendarDay({ year: 2026, month: 1, day: 1 })).toEqual({
      year: 2025,
      month: 12,
      day: 29,
    });
    // 2026-01-04 is a Sunday -> same week Monday 2025-12-29
    expect(mondayOfCalendarDay({ year: 2026, month: 1, day: 4 })).toEqual({
      year: 2025,
      month: 12,
      day: 29,
    });
    // 2026-01-05 is a Monday -> itself
    expect(mondayOfCalendarDay({ year: 2026, month: 1, day: 5 })).toEqual({
      year: 2026,
      month: 1,
      day: 5,
    });

    // Same week -> 1 week
    expect(
      countAlignedWeeks(
        { year: 2026, month: 10, day: 7 },
        { year: 2026, month: 10, day: 9 },
      ),
    ).toBe(1);

    // Sunday to next Monday -> 2 aligned weeks
    expect(
      countAlignedWeeks(
        { year: 2026, month: 10, day: 11 },
        { year: 2026, month: 10, day: 12 },
      ),
    ).toBe(2);

    // Exactly 52 weeks (Mon 2026-01-05 to Sun 2027-01-03)
    expect(
      countAlignedWeeks(
        { year: 2026, month: 1, day: 5 },
        { year: 2027, month: 1, day: 3 },
      ),
    ).toBe(MAX_ANALYTICS_RANGE_WEEKS);

    // 53 aligned weeks (Mon 2026-01-05 to Mon 2027-01-04)
    expect(
      countAlignedWeeks(
        { year: 2026, month: 1, day: 5 },
        { year: 2027, month: 1, day: 4 },
      ),
    ).toBe(53);
  });

  it("validates custom date ranges including leap years, pre-1970, reversed bounds, and 52-week limit", () => {
    expect(validateCustomDateRange("2024-02-29", "2024-03-03")).toBeNull();
    expect(validateCustomDateRange("2026-10-07", "2026-10-07")).toBeNull();
    expect(validateCustomDateRange("2026-01-05", "2027-01-03")).toBeNull();

    expect(validateCustomDateRange("", "2026-10-10")).not.toBeNull();
    expect(validateCustomDateRange("2026-10-01", "   ")).not.toBeNull();
    expect(validateCustomDateRange("2026-02-30", "2026-03-05")).not.toBeNull();
    expect(validateCustomDateRange("2025-02-29", "2025-03-05")).not.toBeNull();
    expect(validateCustomDateRange("1969-12-31", "1970-01-05")).not.toBeNull();
    expect(validateCustomDateRange("2026-10-10", "2026-10-01")).not.toBeNull();

    // 53 aligned weeks even when calendar day difference < 364 (Sun 2026-01-11 -> Mon 2027-01-04)
    expect(validateCustomDateRange("2026-01-11", "2027-01-04")).not.toBeNull();
  });
});

describe("parseStrictAnalyticsFilters", () => {
  it("parses defaults, valid presets, all session types, and custom ranges", () => {
    expect(parseStrictAnalyticsFilters({})).toStrictEqual({
      success: true,
      data: { mode: "preset", weeks: 6 },
    });

    expect(
      parseStrictAnalyticsFilters({ weeks: " 4 ", sessionType: "intervalos" }),
    ).toStrictEqual({
      success: true,
      data: { mode: "preset", weeks: 4, sessionType: SessionType.intervalos },
    });

    expect(
      parseStrictAnalyticsFilters({ weeks: ["12"], sessionType: ["cuestas"] }),
    ).toStrictEqual({
      success: true,
      data: { mode: "preset", weeks: 12, sessionType: SessionType.cuestas },
    });

    for (const type of Object.values(SessionType)) {
      expect(parseStrictAnalyticsFilters({ sessionType: type })).toStrictEqual({
        success: true,
        data: { mode: "preset", weeks: 6, sessionType: type },
      });
    }

    // Valid from/to take priority over valid weeks
    expect(
      parseStrictAnalyticsFilters({
        weeks: "12",
        from: "2026-09-01",
        to: "2026-10-15",
        sessionType: "tirada_larga",
      }),
    ).toStrictEqual({
      success: true,
      data: {
        mode: "custom",
        from: "2026-09-01",
        to: "2026-10-15",
        sessionType: SessionType.tirada_larga,
      },
    });
  });

  it("rejects empty strings, whitespace, and duplicate array parameters", () => {
    expect(parseStrictAnalyticsFilters({ weeks: "" }).success).toBe(false);
    expect(parseStrictAnalyticsFilters({ weeks: "   " }).success).toBe(false);
    expect(parseStrictAnalyticsFilters({ weeks: [] }).success).toBe(false);
    expect(parseStrictAnalyticsFilters({ weeks: ["4", "6"] }).success).toBe(
      false,
    );

    expect(parseStrictAnalyticsFilters({ from: "", to: "2026-10-10" }).success).toBe(
      false,
    );
    expect(
      parseStrictAnalyticsFilters({
        from: ["2026-10-01", "2026-10-02"],
        to: "2026-10-10",
      }).success,
    ).toBe(false);
    expect(
      parseStrictAnalyticsFilters({
        from: "2026-10-01",
        to: " ",
      }).success,
    ).toBe(false);

    expect(parseStrictAnalyticsFilters({ sessionType: "" }).success).toBe(
      false,
    );
    expect(
      parseStrictAnalyticsFilters({
        sessionType: ["rodaje", "fartlek"],
      }).success,
    ).toBe(false);
  });

  it("rejects invalid presets, incomplete custom ranges, bad dates, >52 weeks, and invalid weeks alongside custom range", () => {
    for (const badWeeks of ["0", "5", "52", "6.0", "6weeks", "-4"]) {
      expect(parseStrictAnalyticsFilters({ weeks: badWeeks }).success).toBe(
        false,
      );
    }

    expect(
      parseStrictAnalyticsFilters({ from: "2026-10-01" }).success,
    ).toBe(false);
    expect(parseStrictAnalyticsFilters({ to: "2026-10-10" }).success).toBe(
      false,
    );
    expect(
      parseStrictAnalyticsFilters({
        from: "2026-02-30",
        to: "2026-03-05",
      }).success,
    ).toBe(false);
    expect(
      parseStrictAnalyticsFilters({
        from: "2026-10-10",
        to: "2026-10-01",
      }).success,
    ).toBe(false);
    expect(
      parseStrictAnalyticsFilters({
        from: "2026-01-05",
        to: "2027-01-04",
      }).success,
    ).toBe(false);

    // Invalid weeks alongside valid custom range is rejected in strict mode
    expect(
      parseStrictAnalyticsFilters({
        weeks: "99",
        from: "2026-09-01",
        to: "2026-10-01",
      }).success,
    ).toBe(false);

    expect(
      parseStrictAnalyticsFilters({ sessionType: "marathon" }).success,
    ).toBe(false);
  });
});

describe("parseDashboardAnalyticsFilters", () => {
  it("normalizes empty or missing params cleanly without errors", () => {
    expect(parseDashboardAnalyticsFilters()).toStrictEqual({
      filters: { mode: "preset", weeks: 6 },
      hasInvalidParams: false,
      invalidParamsMessage: null,
    });
  });

  it("prioritizes valid custom ranges over valid or invalid weeks", () => {
    expect(
      parseDashboardAnalyticsFilters({
        weeks: "4",
        from: "2026-09-01",
        to: "2026-10-01",
        sessionType: "fartlek",
      }),
    ).toStrictEqual({
      filters: {
        mode: "custom",
        from: "2026-09-01",
        to: "2026-10-01",
        sessionType: SessionType.fartlek,
      },
      hasInvalidParams: false,
      invalidParamsMessage: null,
    });

    expect(
      parseDashboardAnalyticsFilters({
        weeks: "99",
        from: "2026-09-01",
        to: "2026-10-01",
      }),
    ).toStrictEqual({
      filters: {
        mode: "custom",
        from: "2026-09-01",
        to: "2026-10-01",
      },
      hasInvalidParams: true,
      invalidParamsMessage: INVALID_DASHBOARD_FILTERS_MESSAGE,
    });
  });

  it("flags empty strings, duplicates, and invalid params while preserving valid independent params", () => {
    expect(
      parseDashboardAnalyticsFilters({
        weeks: "",
        sessionType: "rodaje",
      }),
    ).toStrictEqual({
      filters: { mode: "preset", weeks: 6, sessionType: SessionType.rodaje },
      hasInvalidParams: true,
      invalidParamsMessage: INVALID_DASHBOARD_FILTERS_MESSAGE,
    });

    expect(
      parseDashboardAnalyticsFilters({
        weeks: ["4", "12"],
      }),
    ).toStrictEqual({
      filters: { mode: "preset", weeks: 6 },
      hasInvalidParams: true,
      invalidParamsMessage: INVALID_DASHBOARD_FILTERS_MESSAGE,
    });

    expect(
      parseDashboardAnalyticsFilters({
        weeks: "12",
        from: "2026-10-10",
        to: "2026-10-01",
      }),
    ).toStrictEqual({
      filters: { mode: "preset", weeks: 12 },
      hasInvalidParams: true,
      invalidParamsMessage: INVALID_DASHBOARD_FILTERS_MESSAGE,
    });

    expect(
      parseDashboardAnalyticsFilters({
        from: "2026-10-01",
      }),
    ).toStrictEqual({
      filters: { mode: "preset", weeks: 6 },
      hasInvalidParams: true,
      invalidParamsMessage: INVALID_DASHBOARD_FILTERS_MESSAGE,
    });

    expect(
      parseDashboardAnalyticsFilters({
        weeks: "4",
        sessionType: ["rodaje", "cuestas"],
      }),
    ).toStrictEqual({
      filters: { mode: "preset", weeks: 4 },
      hasInvalidParams: true,
      invalidParamsMessage: INVALID_DASHBOARD_FILTERS_MESSAGE,
    });

    expect(
      parseDashboardAnalyticsFilters({
        sessionType: " ",
      }),
    ).toStrictEqual({
      filters: { mode: "preset", weeks: 6 },
      hasInvalidParams: true,
      invalidParamsMessage: INVALID_DASHBOARD_FILTERS_MESSAGE,
    });
  });
});

describe("buildDashboardHref", () => {
  it("builds clean dashboard URLs while preserving percent-encoding compatibility", () => {
    expect(buildDashboardHref({})).toBe("/dashboard");

    expect(
      buildDashboardHref({ orgId: "org 1/a", athleteId: "ath&2=b" }),
    ).toBe("/dashboard?orgId=org%201%2Fa&athleteId=ath%262%3Db");

    expect(
      buildDashboardHref({
        orgId: "org-1",
        filters: { mode: "preset", weeks: 6 },
      }),
    ).toBe("/dashboard?orgId=org-1");

    expect(
      buildDashboardHref({
        orgId: "org-1",
        filters: {
          mode: "preset",
          weeks: 12,
          sessionType: SessionType.cuestas,
        },
      }),
    ).toBe("/dashboard?orgId=org-1&weeks=12&sessionType=cuestas");

    expect(
      buildDashboardHref({
        orgId: "org-1",
        athleteId: "ath-1",
        filters: {
          mode: "custom",
          from: "2026-09-01",
          to: "2026-10-15",
          sessionType: SessionType.tirada_larga,
        },
      }),
    ).toBe(
      "/dashboard?orgId=org-1&athleteId=ath-1&from=2026-09-01&to=2026-10-15&sessionType=tirada_larga",
    );
  });
});

describe("validateCustomDateRangeDetailed and filter helpers", () => {
  it("identifies which field owns each custom date range validation error", () => {
    expect(validateCustomDateRangeDetailed("", "2026-10-01")?.field).toBe("from");
    expect(validateCustomDateRangeDetailed("2026-10-01", "")?.field).toBe("to");
    expect(validateCustomDateRangeDetailed("bad", "2026-10-01")?.field).toBe("from");
    expect(validateCustomDateRangeDetailed("2026-10-01", "bad")?.field).toBe("to");
    expect(validateCustomDateRangeDetailed("2026-10-10", "2026-10-01")?.field).toBe("from");
    expect(validateCustomDateRangeDetailed("2026-10-01", "2026-10-10")).toBeNull();
  });

  it("extracts date range and updates sessionType without dropping custom or preset bounds", () => {
    const custom = {
      mode: "custom" as const,
      from: "2026-09-01",
      to: "2026-10-15",
      sessionType: SessionType.rodaje,
    };

    expect(extractAnalyticsDateRange(custom)).toStrictEqual({
      mode: "custom",
      from: "2026-09-01",
      to: "2026-10-15",
    });
    expect(withAnalyticsSessionType(custom, SessionType.cuestas)).toStrictEqual({
      mode: "custom",
      from: "2026-09-01",
      to: "2026-10-15",
      sessionType: SessionType.cuestas,
    });
    expect(withAnalyticsSessionType(custom, undefined)).toStrictEqual({
      mode: "custom",
      from: "2026-09-01",
      to: "2026-10-15",
    });
    expect(
      withAnalyticsSessionType({ mode: "preset", weeks: 12 }, SessionType.fartlek),
    ).toStrictEqual({
      mode: "preset",
      weeks: 12,
      sessionType: SessionType.fartlek,
    });
  });
});

describe("buildAnalyticsExportHref and export format schema", () => {
  it("validates supported export formats", () => {
    expect(ANALYTICS_EXPORT_FORMATS).toStrictEqual(["csv", "json"]);
    expect(analyticsExportFormatSchema.safeParse("csv").success).toBe(true);
    expect(analyticsExportFormatSchema.safeParse("json").success).toBe(true);
    expect(analyticsExportFormatSchema.safeParse("pdf").success).toBe(false);
  });

  it("builds encoded export URLs for preset and custom filters", () => {
    expect(
      buildAnalyticsExportHref({
        orgId: "org 1/a",
        format: "csv",
      }),
    ).toBe("/api/analytics/export?orgId=org%201%2Fa&format=csv");

    expect(
      buildAnalyticsExportHref({
        orgId: "org-1",
        format: "json",
        athleteId: "ath&2=b",
        filters: {
          mode: "preset",
          weeks: 6,
          sessionType: SessionType.rodaje,
        },
      }),
    ).toBe(
      "/api/analytics/export?orgId=org-1&format=json&athleteId=ath%262%3Db&weeks=6&sessionType=rodaje",
    );

    expect(
      buildAnalyticsExportHref({
        orgId: "org-1",
        format: "csv",
        athleteId: "ath-1",
        filters: {
          mode: "custom",
          from: "2026-09-01",
          to: "2026-10-15",
          sessionType: SessionType.intervalos,
        },
      }),
    ).toBe(
      "/api/analytics/export?orgId=org-1&format=csv&athleteId=ath-1&from=2026-09-01&to=2026-10-15&sessionType=intervalos",
    );
  });
});
