// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { SessionType } from "@/generated/prisma/enums";
import {
  buildAnalyticsExportHeaders,
  computeWeekEnd,
  parseAnalyticsExportParams,
  serializeAnalyticsCsv,
  serializeAnalyticsJson,
} from "@/lib/analytics/export-format";
import type { WeeklyEvolution } from "@/lib/analytics/weekly-evolution";
import * as csvModule from "@/lib/gdpr/export/csv";

const SAMPLE_EVOLUTION_WITH_RPE: WeeklyEvolution = {
  weeks: [
    {
      weekStart: "2026-10-19",
      isCurrentWeek: false,
      volumeMeters: 15250,
      completedSessionsCount: 2,
      averagePaceSecondsPerKm: 305,
      averageRpe: 5.25,
    },
    {
      weekStart: "2026-10-26",
      isCurrentWeek: true,
      volumeMeters: 0,
      completedSessionsCount: 0,
      averagePaceSecondsPerKm: null,
      averageRpe: null,
    },
  ],
  currentWeek: {
    weekStart: "2026-10-26",
    isCurrentWeek: true,
    volumeMeters: 0,
    completedSessionsCount: 0,
    averagePaceSecondsPerKm: null,
    averageRpe: null,
  },
  weeklyFrequency: 1,
  volumeTrend: {
    currentWeekMeters: 0,
    previousWeekMeters: 15250,
    deltaPercent: -100,
    volumeAlertTriggered: false,
  },
  summary: {
    totalVolumeMeters: 15250,
    totalCompletedSessions: 2,
    averagePaceSecondsPerKm: 305,
    averageRpe: 5.25,
  },
  bySessionType: [
    {
      sessionType: SessionType.rodaje,
      volumeMeters: 15250,
      completedSessionsCount: 2,
      sharePercent: 100,
    },
  ],
};

const SAMPLE_EVOLUTION_NO_RPE: WeeklyEvolution = {
  ...SAMPLE_EVOLUTION_WITH_RPE,
  weeks: SAMPLE_EVOLUTION_WITH_RPE.weeks.map((week) => ({ ...week, averageRpe: null })),
  currentWeek: { ...SAMPLE_EVOLUTION_WITH_RPE.currentWeek, averageRpe: null },
  summary: { ...SAMPLE_EVOLUTION_WITH_RPE.summary, averageRpe: null },
};

describe("parseAnalyticsExportParams", () => {
  it("parses valid minimal params with default csv format and 6-week preset", () => {
    const params = new URLSearchParams("orgId=11111111-1111-4111-8111-111111111111");
    expect(parseAnalyticsExportParams(params)).toStrictEqual({
      success: true,
      data: {
        orgId: "11111111-1111-4111-8111-111111111111",
        format: "csv",
        filters: { mode: "preset", weeks: 6 },
      },
    });
  });

  it("parses json format, athleteId, custom date range, and sessionType", () => {
    const params = new URLSearchParams({
      orgId: "11111111-1111-4111-8111-111111111111",
      format: "json",
      athleteId: "22222222-2222-4222-8222-222222222222",
      from: "2026-09-01",
      to: "2026-10-15",
      sessionType: "intervalos",
    });
    expect(parseAnalyticsExportParams(params)).toStrictEqual({
      success: true,
      data: {
        orgId: "11111111-1111-4111-8111-111111111111",
        format: "json",
        athleteId: "22222222-2222-4222-8222-222222222222",
        filters: {
          mode: "custom",
          from: "2026-09-01",
          to: "2026-10-15",
          sessionType: SessionType.intervalos,
        },
      },
    });
  });

  it("passes non-empty malformed orgId/athleteId through for anti-enumeration 404 checks", () => {
    const params = new URLSearchParams({
      orgId: "not-a-uuid",
      athleteId: "also-not-a-uuid",
    });
    expect(parseAnalyticsExportParams(params)).toStrictEqual({
      success: true,
      data: {
        orgId: "not-a-uuid",
        format: "csv",
        athleteId: "also-not-a-uuid",
        filters: { mode: "preset", weeks: 6 },
      },
    });
  });

  it("rejects missing/empty/duplicate orgId, invalid format, empty/duplicate athleteId, and invalid filters", () => {
    expect(parseAnalyticsExportParams(new URLSearchParams()).success).toBe(false);
    expect(parseAnalyticsExportParams(new URLSearchParams("orgId=   ")).success).toBe(false);
    expect(
      parseAnalyticsExportParams(new URLSearchParams("orgId=a&orgId=b")).success,
    ).toBe(false);
    expect(
      parseAnalyticsExportParams(new URLSearchParams("orgId=a&format=pdf")).success,
    ).toBe(false);
    expect(
      parseAnalyticsExportParams(new URLSearchParams("orgId=a&format=")).success,
    ).toBe(false);
    expect(
      parseAnalyticsExportParams(new URLSearchParams("orgId=a&format=csv&format=json")).success,
    ).toBe(false);
    expect(
      parseAnalyticsExportParams(new URLSearchParams("orgId=a&athleteId=")).success,
    ).toBe(false);
    expect(
      parseAnalyticsExportParams(new URLSearchParams("orgId=a&athleteId=1&athleteId=2")).success,
    ).toBe(false);
    expect(
      parseAnalyticsExportParams(new URLSearchParams("orgId=a&weeks=8")).success,
    ).toBe(false);
    expect(
      parseAnalyticsExportParams(new URLSearchParams("orgId=a&from=2026-10-10&to=2026-10-01")).success,
    ).toBe(false);
    expect(
      parseAnalyticsExportParams(new URLSearchParams("orgId=a&sessionType=sprint")).success,
    ).toBe(false);
  });
});

describe("computeWeekEnd", () => {
  it("adds 6 calendar days across month boundaries", () => {
    expect(computeWeekEnd("2026-10-26")).toBe("2026-11-01");
    expect(computeWeekEnd("2024-02-26")).toBe("2024-03-03");
  });
});

describe("serializeAnalyticsCsv", () => {
  it("includes averageRpe column with RFC 4180 CRLF when hasHealthConsent is true", () => {
    const csv = serializeAnalyticsCsv(SAMPLE_EVOLUTION_WITH_RPE, true);
    expect(csv).toBe(
      [
        "weekStart,weekEnd,volumeMeters,volumeKm,completedSessions,averagePaceSecondsPerKm,averageRpe",
        "2026-10-19,2026-10-25,15250,15.25,2,305,5.25",
        "2026-10-26,2026-11-01,0,0,0,,",
      ].join("\r\n") + "\r\n",
    );
  });

  it("omits averageRpe column completely when hasHealthConsent is false", () => {
    const csv = serializeAnalyticsCsv(SAMPLE_EVOLUTION_NO_RPE, false);
    expect(csv).not.toContain("averageRpe");
    expect(csv).toBe(
      [
        "weekStart,weekEnd,volumeMeters,volumeKm,completedSessions,averagePaceSecondsPerKm",
        "2026-10-19,2026-10-25,15250,15.25,2,305",
        "2026-10-26,2026-11-01,0,0,0,",
      ].join("\r\n") + "\r\n",
    );
  });

  it("delegates CSV generation to toCsv so RFC 4180 quoting and formula neutralization apply", () => {
    const toCsvSpy = vi.spyOn(csvModule, "toCsv");
    try {
      const csv = serializeAnalyticsCsv(SAMPLE_EVOLUTION_NO_RPE, false);
      expect(toCsvSpy).toHaveBeenCalledTimes(1);
      expect(csv.endsWith("\r\n")).toBe(true);
      expect(csvModule.toCsv(["formula"], [["=SUM(A1:A2)"], ["+1"], ["-1"], ["@cmd"]])).toBe(
        [
          "formula",
          "'=SUM(A1:A2)",
          "'+1",
          "'-1",
          "'@cmd",
        ].join("\r\n") + "\r\n",
      );
    } finally {
      toCsvSpy.mockRestore();
    }
  });
});

describe("serializeAnalyticsJson", () => {
  const exportedAt = new Date("2026-11-04T12:00:00.000Z");

  it("includes averageRpe in summary and weeks when hasHealthConsent is true", () => {
    const json = JSON.parse(
      serializeAnalyticsJson({
        exportedAt,
        organization: { id: "org-1", timezone: "Europe/Madrid" },
        filters: { mode: "preset", weeks: 6 },
        hasHealthConsent: true,
        evolution: SAMPLE_EVOLUTION_WITH_RPE,
      }),
    ) as Record<string, unknown>;

    expect(json.exportedAt).toBe("2026-11-04T12:00:00.000Z");
    expect(json.organization).toStrictEqual({ id: "org-1", timezone: "Europe/Madrid" });
    expect(json.filters).toStrictEqual({ mode: "preset", weeks: 6 });
    expect(json.hasHealthConsent).toBe(true);
    expect(json.summary).toStrictEqual({
      totalVolumeMeters: 15250,
      totalCompletedSessions: 2,
      averagePaceSecondsPerKm: 305,
      averageRpe: 5.25,
    });
    expect(json.volumeTrend).toStrictEqual(SAMPLE_EVOLUTION_WITH_RPE.volumeTrend);
    expect(json.bySessionType).toStrictEqual(SAMPLE_EVOLUTION_WITH_RPE.bySessionType);

    const weeks = json.weeks as Array<Record<string, unknown>>;
    expect(weeks[0]).toStrictEqual({
      weekStart: "2026-10-19",
      weekEnd: "2026-10-25",
      isCurrentWeek: false,
      volumeMeters: 15250,
      completedSessionsCount: 2,
      averagePaceSecondsPerKm: 305,
      averageRpe: 5.25,
    });
    expect(weeks[1].averageRpe).toBeNull();
  });

  it("strictly omits averageRpe keys when hasHealthConsent is false", () => {
    const json = JSON.parse(
      serializeAnalyticsJson({
        exportedAt,
        organization: { id: "org-1", timezone: "Europe/Madrid" },
        filters: { mode: "preset", weeks: 4, sessionType: SessionType.rodaje },
        hasHealthConsent: false,
        evolution: SAMPLE_EVOLUTION_WITH_RPE,
      }),
    ) as Record<string, unknown>;

    const summary = json.summary as Record<string, unknown>;
    expect("averageRpe" in summary).toBe(false);

    const weeks = json.weeks as Array<Record<string, unknown>>;
    for (const week of weeks) {
      expect("averageRpe" in week).toBe(false);
    }
    expect(json.hasHealthConsent).toBe(false);
  });
});

describe("buildAnalyticsExportHeaders", () => {
  const exportedAt = new Date("2026-11-04T23:30:00.000Z");

  it("sets required headers for csv and json with ASCII date-only filename", () => {
    const csvHeaders = buildAnalyticsExportHeaders("csv", exportedAt);
    expect(csvHeaders.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(csvHeaders.get("Content-Disposition")).toBe(
      'attachment; filename="stridesync-analytics-2026-11-04.csv"',
    );
    expect(csvHeaders.get("Cache-Control")).toBe("no-store");
    expect(csvHeaders.get("X-Content-Type-Options")).toBe("nosniff");

    const jsonHeaders = buildAnalyticsExportHeaders("json", exportedAt);
    expect(jsonHeaders.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(jsonHeaders.get("Content-Disposition")).toBe(
      'attachment; filename="stridesync-analytics-2026-11-04.json"',
    );
    expect(jsonHeaders.get("Cache-Control")).toBe("no-store");
    expect(jsonHeaders.get("X-Content-Type-Options")).toBe("nosniff");
  });
});
