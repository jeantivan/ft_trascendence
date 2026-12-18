import { describe, expect, it } from "vitest";
import {
  ATHLETE_STATUS_META,
  INCOMPLETION_REASON_OPTIONS,
  formatScheduleDateLabel,
  groupSessionsByDate,
} from "@/components/training/format";
import type { ScheduleSessionItem } from "@/lib/training/queries";
import { incompletionReasonSchema } from "@/lib/training/schemas";

function makeSession(
  id: string,
  scheduledDate: string,
): ScheduleSessionItem {
  return {
    id,
    orgId: "org-1",
    origin: "free",
    sessionType: "rodaje",
    targetDistanceM: 5000,
    targetDurationS: null,
    targetPaceSPerKm: null,
    scheduledDate,
    groupId: null,
    groupName: null,
    athleteId: "ath-1",
    athleteLabel: null,
    customizesSessionId: null,
    athleteStatus: "pending",
    hasLogs: false,
    loggedAthleteIds: [],
    customizedAthleteIds: [],
    hasActiveEvent: false,
  };
}

describe("training schedule format helpers", () => {
  it("groups sessions by scheduledDate with the most recent date first without mutating input", () => {
    const input = [
      makeSession("s-early-1", "2026-11-24"),
      makeSession("s-late", "2026-11-26"),
      makeSession("s-early-2", "2026-11-24"),
    ];

    const grouped = groupSessionsByDate(input);

    expect(grouped.map((g) => g.date)).toEqual(["2026-11-26", "2026-11-24"]);
    expect(grouped[0].sessions.map((s) => s.id)).toEqual(["s-late"]);
    expect(grouped[1].sessions.map((s) => s.id)).toEqual(["s-early-1", "s-early-2"]);
    expect(input.map((s) => s.id)).toEqual(["s-early-1", "s-late", "s-early-2"]);
  });

  it("returns an empty array when given no sessions", () => {
    expect(groupSessionsByDate([])).toEqual([]);
  });

  it("prefixes Hoy when the date matches todayDate and falls back on malformed strings", () => {
    expect(formatScheduleDateLabel("2026-11-24", "2026-11-24")).toMatch(/^Hoy · /);
    expect(formatScheduleDateLabel("2026-11-25", "2026-11-24")).not.toMatch(/^Hoy · /);
    expect(formatScheduleDateLabel("not-a-date", "2026-11-24")).toBe("not-a-date");
  });

  it("exposes options for every incompletion reason in the schema", () => {
    expect(INCOMPLETION_REASON_OPTIONS.map((opt) => opt.value).sort()).toEqual(
      [...incompletionReasonSchema.options].sort(),
    );
  });

  it("maps each athlete session status to its expected decorative icon", () => {
    expect(ATHLETE_STATUS_META.completed.icon).toBe("check");
    expect(ATHLETE_STATUS_META.incomplete.icon).toBeUndefined();
    expect(ATHLETE_STATUS_META.pending.icon).toBe("clock");
  });
});

