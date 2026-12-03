import { describe, expect, it } from "vitest";
import {
  MAX_DAY_OFFSET,
  MAX_DURATION_SECONDS,
  MAX_PACE_SECONDS,
  POSTGRES_INT_MAX,
  createCustomizedSessionSchema,
  createFreeSessionSchema,
  createFreeSessionWithLogSchema,
  createSessionLogSchema,
  hasSessionLogHealthData,
  incompletionReasonSchema,
  normalizeSessionLogExtra,
  rpeSchema,
  sessionLogExtraSchema,
  sessionLogSchema,
  sessionTypeSchema,
  trainingTemplateNameSchema,
  trainingTemplateSchema,
  updateFreeSessionSchema,
  updateManagerSessionSchema,
  updateSessionLogSchema,
} from "@/lib/training/schemas";

describe("trainingTemplateNameSchema", () => {
  it("trims whitespace and accepts 1..100 characters", () => {
    expect(trainingTemplateNameSchema.parse("  Plan 10K  ")).toBe("Plan 10K");
  });

  it("rejects empty or >100 character names", () => {
    expect(() => trainingTemplateNameSchema.parse("   ")).toThrow();
    expect(() => trainingTemplateNameSchema.parse("a".repeat(101))).toThrow();
  });
});

describe("sessionTypeSchema", () => {
  it("accepts valid session types and rejects unknown ones", () => {
    expect(sessionTypeSchema.parse("rodaje")).toBe("rodaje");
    expect(sessionTypeSchema.parse("tirada_larga")).toBe("tirada_larga");
    expect(() => sessionTypeSchema.parse("sprint")).toThrow();
  });
});

describe("trainingTemplateSchema", () => {
  it("normalizes position 0..n-1, defaults omitted targets to null, and allows duplicate dayOffset", () => {
    const parsed = trainingTemplateSchema.parse({
      name: "  Semana base  ",
      sessions: [
        { sessionType: "rodaje", dayOffset: 0 },
        {
          sessionType: "cuestas",
          dayOffset: 0,
          targetDistanceM: null,
          targetPaceSPerKm: MAX_PACE_SECONDS,
        },
        {
          sessionType: "tirada_larga",
          dayOffset: MAX_DAY_OFFSET,
          targetDistanceM: 21097,
          targetDurationS: MAX_DURATION_SECONDS,
        },
      ],
    });
    expect(parsed.name).toBe("Semana base");
    expect(parsed.sessions.map((s) => s.position)).toEqual([0, 1, 2]);
    expect(parsed.sessions[0]).toMatchObject({
      targetDistanceM: null,
      targetDurationS: null,
      targetPaceSPerKm: null,
    });
  });

  it("accepts consistent metric triples (exact and rounded) and partial targets", () => {
    expect(
      trainingTemplateSchema.safeParse({
        name: "Coherente",
        sessions: [
          {
            sessionType: "rodaje",
            dayOffset: 0,
            targetDistanceM: 10000,
            targetPaceSPerKm: 360,
            targetDurationS: 3600,
          },
          {
            sessionType: "rodaje",
            dayOffset: 1,
            // 10 km en 47:23 (2843 s) -> ritmo redondeado 284 s/km
            targetDistanceM: 10000,
            targetPaceSPerKm: 284,
            targetDurationS: 2843,
          },
          {
            sessionType: "intervalos",
            dayOffset: 2,
            targetDistanceM: 8000,
            targetDurationS: 2400,
          },
        ],
      }).success,
    ).toBe(true);
  });

  it("rejects inconsistent distance, pace and duration in the same session", () => {
    const result = trainingTemplateSchema.safeParse({
      name: "Incoherente",
      sessions: [
        {
          sessionType: "rodaje",
          dayOffset: 0,
          targetDistanceM: 10000,
          targetPaceSPerKm: 360,
          targetDurationS: 7200,
        },
      ],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual([
        "sessions",
        0,
        "targetDurationS",
      ]);
    }
  });

  it("rejects unexpected keys such as client-supplied position or unknown template fields", () => {
    expect(
      trainingTemplateSchema.safeParse({
        name: "Plan",
        sessions: [{ sessionType: "rodaje", dayOffset: 0, position: 5 }],
      }).success,
    ).toBe(false);
    expect(
      trainingTemplateSchema.safeParse({
        name: "Plan",
        extra: true,
        sessions: [{ sessionType: "rodaje", dayOffset: 0 }],
      }).success,
    ).toBe(false);
  });

  it("rejects empty sessions or negative dayOffset", () => {
    expect(() =>
      trainingTemplateSchema.parse({ name: "Plan", sessions: [] }),
    ).toThrow();
    expect(() =>
      trainingTemplateSchema.parse({
        name: "Plan",
        sessions: [{ sessionType: "rodaje", dayOffset: -1 }],
      }),
    ).toThrow();
  });

  it("rejects dayOffset, duration, pace and distance exceeding schema limits", () => {
    expect(() =>
      trainingTemplateSchema.parse({
        name: "Plan",
        sessions: [{ sessionType: "rodaje", dayOffset: MAX_DAY_OFFSET + 1 }],
      }),
    ).toThrow();
    expect(() =>
      trainingTemplateSchema.parse({
        name: "Plan",
        sessions: [
          {
            sessionType: "rodaje",
            dayOffset: 0,
            targetDurationS: MAX_DURATION_SECONDS + 1,
          },
        ],
      }),
    ).toThrow();
    expect(() =>
      trainingTemplateSchema.parse({
        name: "Plan",
        sessions: [
          {
            sessionType: "rodaje",
            dayOffset: 0,
            targetPaceSPerKm: MAX_PACE_SECONDS + 1,
          },
        ],
      }),
    ).toThrow();
    expect(() =>
      trainingTemplateSchema.parse({
        name: "Plan",
        sessions: [
          {
            sessionType: "rodaje",
            dayOffset: 0,
            targetDistanceM: POSTGRES_INT_MAX + 1,
          },
        ],
      }),
    ).toThrow();
  });
});

describe("sessionLogExtraSchema", () => {
  it("accepts valid closed incompletion reasons and in-range heart rate metrics", () => {
    expect(incompletionReasonSchema.parse("time_constraints")).toBe("time_constraints");
    expect(
      sessionLogExtraSchema.parse({
        incompletion_reason: "equipment_issue",
        avg_heart_rate_bpm: 148,
        max_heart_rate_bpm: 175,
      }),
    ).toEqual({
      incompletion_reason: "equipment_issue",
      avg_heart_rate_bpm: 148,
      max_heart_rate_bpm: 175,
    });
    expect(
      sessionLogExtraSchema.parse({
        avg_heart_rate_bpm: 30,
        max_heart_rate_bpm: 250,
      }),
    ).toEqual({
      avg_heart_rate_bpm: 30,
      max_heart_rate_bpm: 250,
    });
  });

  it("rejects unknown keys, removed metrics, free text, out-of-range or decimal values, and max < avg heart rate", () => {
    expect(sessionLogExtraSchema.safeParse({ notes: "me dolía la rodilla" }).success).toBe(false);
    expect(sessionLogExtraSchema.safeParse({ elevation_gain_m: 320 }).success).toBe(false);
    expect(sessionLogExtraSchema.safeParse({ cadence_spm: 176 }).success).toBe(false);
    expect(sessionLogExtraSchema.safeParse({ incompletion_reason: "tired" }).success).toBe(false);
    expect(sessionLogExtraSchema.safeParse({ avg_heart_rate_bpm: 29 }).success).toBe(false);
    expect(sessionLogExtraSchema.safeParse({ avg_heart_rate_bpm: 251 }).success).toBe(false);
    expect(sessionLogExtraSchema.safeParse({ avg_heart_rate_bpm: 148.5 }).success).toBe(false);
    expect(sessionLogExtraSchema.safeParse({ max_heart_rate_bpm: 29 }).success).toBe(false);
    expect(sessionLogExtraSchema.safeParse({ max_heart_rate_bpm: 251 }).success).toBe(false);
    expect(sessionLogExtraSchema.safeParse({ max_heart_rate_bpm: 175.5 }).success).toBe(false);
    expect(sessionLogExtraSchema.safeParse({ avg_heart_rate_bpm: 160, max_heart_rate_bpm: 150 }).success).toBe(false);
  });
});

describe("sessionLogSchema", () => {
  it("accepts completed or incomplete logs with valid rpe (1..10 or null) and defaults omitted fields to null", () => {
    expect(rpeSchema.parse(1)).toBe(1);
    expect(rpeSchema.parse(10)).toBe(10);
    expect(sessionLogSchema.parse({ completed: true, rpe: null })).toEqual({
      completed: true,
      rpe: null,
      distanceM: null,
      durationS: null,
      extra: null,
    });
    expect(
      sessionLogSchema.parse({
        completed: true,
        rpe: 7,
        distanceM: 10000,
        durationS: 3000,
        extra: { avg_heart_rate_bpm: 150 },
      }),
    ).toEqual({
      completed: true,
      rpe: 7,
      distanceM: 10000,
      durationS: 3000,
      extra: { avg_heart_rate_bpm: 150 },
    });
    expect(
      sessionLogSchema.parse({
        completed: false,
        extra: { incompletion_reason: "time_constraints" },
      }),
    ).toEqual({
      completed: false,
      rpe: null,
      distanceM: null,
      durationS: null,
      extra: { incompletion_reason: "time_constraints" },
    });
  });

  it("rejects completed logs with incompletion_reason, incomplete logs with rpe, rpe outside 1..10, decimals, non-positive distance/duration, and unknown keys", () => {
    expect(
      sessionLogSchema.safeParse({
        completed: true,
        extra: { incompletion_reason: "time_constraints" },
      }).success,
    ).toBe(false);
    // Review note from #273 on #142: incomplete sessions cannot store an RPE.
    const rpeOnIncomplete = sessionLogSchema.safeParse({
      completed: false,
      rpe: 5,
    });
    expect(rpeOnIncomplete.success).toBe(false);
    if (!rpeOnIncomplete.success) {
      expect(rpeOnIncomplete.error.issues[0]?.path).toEqual(["rpe"]);
    }
    expect(rpeSchema.safeParse(0).success).toBe(false);
    expect(rpeSchema.safeParse(11).success).toBe(false);
    expect(rpeSchema.safeParse(6.5).success).toBe(false);
    expect(sessionLogSchema.safeParse({ completed: true, rpe: 0 }).success).toBe(false);
    expect(sessionLogSchema.safeParse({ completed: true, rpe: 11 }).success).toBe(false);
    expect(sessionLogSchema.safeParse({ completed: true, rpe: 6.5 }).success).toBe(false);
    expect(sessionLogSchema.safeParse({ completed: true, distanceM: 0 }).success).toBe(false);
    expect(sessionLogSchema.safeParse({ completed: true, durationS: MAX_DURATION_SECONDS + 1 }).success).toBe(false);
    expect(sessionLogSchema.safeParse({ completed: true, unknownField: 1 }).success).toBe(false);
  });
});

describe("createSessionLogSchema, updateSessionLogSchema, and createFreeSessionWithLogSchema", () => {
  it("normalizes empty extra objects and detects health metrics accurately", () => {
    expect(normalizeSessionLogExtra(null)).toBeNull();
    expect(normalizeSessionLogExtra({})).toBeNull();
    expect(normalizeSessionLogExtra({ incompletion_reason: "other" })).toEqual({
      incompletion_reason: "other",
    });

    expect(hasSessionLogHealthData({ rpe: null, extra: null })).toBe(false);
    expect(
      hasSessionLogHealthData({
        rpe: null,
        extra: { incompletion_reason: "time_constraints" },
      }),
    ).toBe(false);
    expect(hasSessionLogHealthData({ rpe: 6, extra: null })).toBe(true);
    expect(
      hasSessionLogHealthData({ rpe: null, extra: { avg_heart_rate_bpm: 145 } }),
    ).toBe(true);
    expect(
      hasSessionLogHealthData({ rpe: null, extra: { max_heart_rate_bpm: 180 } }),
    ).toBe(true);
  });

  it("validates createSessionLogSchema with calendar date or ISO timestamp performedAt and inline consent flag", () => {
    expect(
      createSessionLogSchema.parse({
        completed: true,
        rpe: 8,
        distanceM: 12000,
        durationS: 3600,
        performedAt: " 2026-06-15 ",
        extra: { avg_heart_rate_bpm: 152, max_heart_rate_bpm: 178 },
        grantHealthConsent: true,
      }),
    ).toEqual({
      completed: true,
      rpe: 8,
      distanceM: 12000,
      durationS: 3600,
      performedAt: "2026-06-15",
      extra: { avg_heart_rate_bpm: 152, max_heart_rate_bpm: 178 },
      grantHealthConsent: true,
    });

    expect(
      createSessionLogSchema.parse({
        completed: false,
        performedAt: "2026-06-15T08:30:00Z",
        extra: { incompletion_reason: "schedule_conflict" },
      }),
    ).toEqual({
      completed: false,
      rpe: null,
      distanceM: null,
      durationS: null,
      performedAt: "2026-06-15T08:30:00Z",
      extra: { incompletion_reason: "schedule_conflict" },
      grantHealthConsent: false,
    });

    expect(
      createSessionLogSchema.safeParse({ completed: false, rpe: 4 }).success,
    ).toBe(false);
    expect(
      createSessionLogSchema.safeParse({
        completed: true,
        performedAt: "1969-12-31T23:59:59Z",
      }).success,
    ).toBe(false);
    expect(
      createSessionLogSchema.safeParse({
        completed: true,
        performedAt: "2026-06-15T08:30:00",
      }).success,
    ).toBe(false);
  });

  it("preserves omitted fields as undefined in updateSessionLogSchema and rejects empty or contradictory updates", () => {
    const partial = updateSessionLogSchema.parse({
      distanceM: 9500,
      rpe: null,
    });
    expect(partial).toEqual({
      distanceM: 9500,
      rpe: null,
    });
    expect("completed" in partial).toBe(false);
    expect("durationS" in partial).toBe(false);
    expect("extra" in partial).toBe(false);

    expect(updateSessionLogSchema.safeParse({}).success).toBe(false);
    expect(
      updateSessionLogSchema.safeParse({ grantHealthConsent: true }).success,
    ).toBe(false);
    expect(
      updateSessionLogSchema.safeParse({ completed: false, rpe: 6 }).success,
    ).toBe(false);
    expect(
      updateSessionLogSchema.safeParse({
        completed: true,
        extra: { incompletion_reason: "other" },
      }).success,
    ).toBe(false);
    expect(
      updateSessionLogSchema.safeParse({
        distanceM: 5000,
        unknownKey: true,
      }).success,
    ).toBe(false);
  });

  it("validates createFreeSessionWithLogSchema for one-step free session logging", () => {
    const parsed = createFreeSessionWithLogSchema.parse({
      sessionType: "fartlek",
      scheduledAt: "2026-06-20",
      targetDistanceM: 10000,
      targetDurationS: 3000,
      targetPaceSPerKm: 300,
      completed: true,
      rpe: 7,
      distanceM: 10200,
      durationS: 3050,
    });
    expect(parsed).toEqual({
      sessionType: "fartlek",
      scheduledAt: "2026-06-20",
      targetDistanceM: 10000,
      targetDurationS: 3000,
      targetPaceSPerKm: 300,
      completed: true,
      rpe: 7,
      distanceM: 10200,
      durationS: 3050,
      extra: null,
      grantHealthConsent: false,
    });

    expect(
      createFreeSessionWithLogSchema.safeParse({
        sessionType: "rodaje",
        scheduledAt: "2026-06-20",
        targetDistanceM: 10000,
        targetPaceSPerKm: 300,
        targetDurationS: 6000,
        completed: true,
      }).success,
    ).toBe(false);

    expect(
      createFreeSessionWithLogSchema.safeParse({
        sessionType: "rodaje",
        scheduledAt: "2026-06-20",
        completed: false,
        rpe: 5,
      }).success,
    ).toBe(false);

    expect(
      createFreeSessionWithLogSchema.safeParse({
        sessionType: "rodaje",
        scheduledAt: "2026-06-20",
        completed: true,
        extra: { incompletion_reason: "equipment_issue" },
      }).success,
    ).toBe(false);
  });
});

describe("createCustomizedSessionSchema", () => {
  const ATHLETE_ID = "13800000-0000-4000-8000-000000000021";
  const GROUP_SESSION_ID = "13800000-0000-4000-8000-000000000051";

  it("accepts direct and adapted customized sessions, normalizes UUIDs, and defaults omitted optional fields to null", () => {
    const direct = createCustomizedSessionSchema.parse({
      athleteId: ATHLETE_ID.toUpperCase(),
      sessionType: "rodaje",
      scheduledAt: " 2026-06-15 ",
    });
    expect(direct).toEqual({
      athleteId: ATHLETE_ID,
      customizesSessionId: null,
      sessionType: "rodaje",
      scheduledAt: "2026-06-15",
      targetDistanceM: null,
      targetDurationS: null,
      targetPaceSPerKm: null,
    });

    const adapted = createCustomizedSessionSchema.parse({
      athleteId: ATHLETE_ID,
      customizesSessionId: GROUP_SESSION_ID.toUpperCase(),
      sessionType: "intervalos",
      scheduledAt: "2026-06-16",
      targetDistanceM: 8000,
      targetDurationS: 2400,
      targetPaceSPerKm: 300,
    });
    expect(adapted.customizesSessionId).toBe(GROUP_SESSION_ID);
    expect(adapted.targetDistanceM).toBe(8000);
  });

  it("rejects inconsistent distance, pace, and duration targets", () => {
    const result = createCustomizedSessionSchema.safeParse({
      athleteId: ATHLETE_ID,
      sessionType: "rodaje",
      scheduledAt: "2026-06-16",
      targetDistanceM: 12000,
      targetPaceSPerKm: 300,
      targetDurationS: 3000,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["targetDurationS"]);
    }
  });

  it("rejects invalid dates, pre-1970 years, invalid IDs, and unexpected keys", () => {
    expect(
      createCustomizedSessionSchema.safeParse({
        athleteId: "not-a-uuid",
        sessionType: "rodaje",
        scheduledAt: "2026-06-15",
      }).success,
    ).toBe(false);
    expect(
      createCustomizedSessionSchema.safeParse({
        athleteId: ATHLETE_ID,
        sessionType: "rodaje",
        scheduledAt: "2026-02-30",
      }).success,
    ).toBe(false);
    expect(
      createCustomizedSessionSchema.safeParse({
        athleteId: ATHLETE_ID,
        sessionType: "rodaje",
        scheduledAt: "1969-12-31",
      }).success,
    ).toBe(false);
    expect(
      createCustomizedSessionSchema.safeParse({
        athleteId: ATHLETE_ID,
        sessionType: "rodaje",
        scheduledAt: "2026-06-15",
        origin: "free",
      }).success,
    ).toBe(false);
  });
});

describe("updateManagerSessionSchema", () => {
  it("preserves omitted fields as undefined and allows explicit null to clear targets", () => {
    const partial = updateManagerSessionSchema.parse({
      sessionType: "cuestas",
      targetDistanceM: null,
    });
    expect(partial).toEqual({
      sessionType: "cuestas",
      targetDistanceM: null,
    });
    expect("targetDurationS" in partial).toBe(false);
    expect("scheduledAt" in partial).toBe(false);
  });

  it("rejects inconsistent metrics when all three are provided and allows partial metric updates", () => {
    const inconsistent = updateManagerSessionSchema.safeParse({
      targetDistanceM: 12000,
      targetPaceSPerKm: 300,
      targetDurationS: 3000,
    });
    expect(inconsistent.success).toBe(false);
    if (!inconsistent.success) {
      expect(inconsistent.error.issues[0]?.path).toEqual(["targetDurationS"]);
    }

    expect(
      updateManagerSessionSchema.safeParse({
        targetDistanceM: 12000,
        targetPaceSPerKm: 300,
        targetDurationS: 3600,
      }).success,
    ).toBe(true);

    // Partial updates pass schema validation; merged consistency is enforced in the repository.
    expect(
      updateManagerSessionSchema.safeParse({
        targetDistanceM: 12000,
      }).success,
    ).toBe(true);
  });

  it("rejects empty payloads, invalid dates, and disallowed fields", () => {
    expect(updateManagerSessionSchema.safeParse({}).success).toBe(false);
    expect(
      updateManagerSessionSchema.safeParse({ scheduledAt: "2026-02-30" }).success,
    ).toBe(false);
    expect(
      updateManagerSessionSchema.safeParse({
        sessionType: "rodaje",
        groupId: "13800000-0000-4000-8000-000000000041",
      }).success,
    ).toBe(false);
    expect(
      updateManagerSessionSchema.safeParse({
        sessionType: "rodaje",
        athleteId: "13800000-0000-4000-8000-000000000021",
      }).success,
    ).toBe(false);
  });
});

describe("createFreeSessionSchema", () => {
  it("defaults omitted targets to null and accepts consistent metric triples", () => {
    expect(
      createFreeSessionSchema.parse({
        sessionType: "rodaje",
        scheduledAt: " 2026-06-15 ",
      }),
    ).toEqual({
      sessionType: "rodaje",
      scheduledAt: "2026-06-15",
      targetDistanceM: null,
      targetDurationS: null,
      targetPaceSPerKm: null,
    });

    expect(
      createFreeSessionSchema.safeParse({
        sessionType: "intervalos",
        scheduledAt: "2026-06-16",
        targetDistanceM: 10000,
        targetPaceSPerKm: 284,
        targetDurationS: 2843,
      }).success,
    ).toBe(true);
  });

  it("rejects inconsistent metrics, invalid dates, and disallowed fields", () => {
    const inconsistent = createFreeSessionSchema.safeParse({
      sessionType: "rodaje",
      scheduledAt: "2026-06-15",
      targetDistanceM: 10000,
      targetPaceSPerKm: 360,
      targetDurationS: 7200,
    });
    expect(inconsistent.success).toBe(false);
    expect(
      createFreeSessionSchema.safeParse({
        sessionType: "rodaje",
        scheduledAt: "1969-12-31",
      }).success,
    ).toBe(false);
    expect(
      createFreeSessionSchema.safeParse({
        sessionType: "rodaje",
        scheduledAt: "2026-06-15",
        athleteId: "13800000-0000-4000-8000-000000000021",
      }).success,
    ).toBe(false);
  });
});

describe("updateFreeSessionSchema", () => {
  it("preserves omitted fields as undefined, allows explicit null, and validates complete metric triples", () => {
    const partial = updateFreeSessionSchema.parse({
      sessionType: "fartlek",
      targetPaceSPerKm: null,
    });
    expect(partial).toEqual({
      sessionType: "fartlek",
      targetPaceSPerKm: null,
    });
    expect("targetDistanceM" in partial).toBe(false);
    expect("scheduledAt" in partial).toBe(false);
    expect(
      updateFreeSessionSchema.safeParse({
        targetDistanceM: 12000,
        targetPaceSPerKm: 300,
        targetDurationS: 3600,
      }).success,
    ).toBe(true);
  });

  it("rejects empty payloads, inconsistent metric triples, and disallowed fields", () => {
    expect(updateFreeSessionSchema.safeParse({}).success).toBe(false);
    const inconsistent = updateFreeSessionSchema.safeParse({
      targetDistanceM: 12000,
      targetPaceSPerKm: 300,
      targetDurationS: 3000,
    });
    expect(inconsistent.success).toBe(false);
    if (!inconsistent.success) {
      expect(inconsistent.error.issues[0]?.path).toEqual(["targetDurationS"]);
    }
    expect(
      updateFreeSessionSchema.safeParse({ sessionType: "rodaje", origin: "template" })
        .success,
    ).toBe(false);
    expect(
      updateFreeSessionSchema.safeParse({
        sessionType: "rodaje",
        athleteId: "13800000-0000-4000-8000-000000000021",
      }).success,
    ).toBe(false);
  });
});
