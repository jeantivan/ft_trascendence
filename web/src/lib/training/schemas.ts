import { z } from "zod";
import { SessionType } from "@/generated/prisma/enums";
import { idSchema } from "@/lib/org/schemas";
import type { RpeValue } from "./rpe";
import {
  areSessionMetricsConsistent,
  INCONSISTENT_SESSION_METRICS_MESSAGE,
  MAX_DAY_OFFSET,
  MAX_DURATION_SECONDS,
  MAX_PACE_SECONDS,
  POSTGRES_INT_MAX,
} from "./units";

export {
  MAX_DAY_OFFSET,
  MAX_DURATION_SECONDS,
  MAX_PACE_SECONDS,
  POSTGRES_INT_MAX,
};

export const trainingTemplateNameSchema = z
  .string()
  .trim()
  .min(1, "El nombre es obligatorio")
  .max(100, "El nombre no puede superar los 100 caracteres");

export const sessionTypeSchema = z.enum(SessionType);

export type { SessionType };

/** Builds a nullable positive integer target schema defaulting omitted fields to null. */
function optionalPositiveInt(max: number) {
  return z.number().int().positive().max(max).nullable().default(null);
}

/** Builds a nullable positive integer target schema for partial updates (omitted stays undefined). */
function updatablePositiveInt(max: number) {
  return z.number().int().positive().max(max).nullable().optional();
}

export const templateSessionSchema = z
  .object({
    sessionType: sessionTypeSchema,
    dayOffset: z.number().int().min(0).max(MAX_DAY_OFFSET),
    targetDistanceM: optionalPositiveInt(POSTGRES_INT_MAX),
    targetDurationS: optionalPositiveInt(MAX_DURATION_SECONDS),
    targetPaceSPerKm: optionalPositiveInt(MAX_PACE_SECONDS),
  })
  .strict()
  .refine(
    (session) =>
      areSessionMetricsConsistent(
        session.targetDistanceM,
        session.targetPaceSPerKm,
        session.targetDurationS,
      ),
    {
      message: INCONSISTENT_SESSION_METRICS_MESSAGE,
      path: ["targetDurationS"],
    },
  );

export type TemplateSessionInput = z.infer<typeof templateSessionSchema>;

export const trainingTemplateSchema = z
  .object({
    name: trainingTemplateNameSchema,
    sessions: z
      .array(templateSessionSchema)
      .min(1, "La plantilla debe tener al menos una sesión"),
  })
  .strict()
  .transform((template) => ({
    ...template,
    sessions: template.sessions.map((session, index) => ({
      ...session,
      position: index,
    })),
  }));

export type TrainingTemplateInput = z.infer<typeof trainingTemplateSchema>;
export type NormalizedTemplateSessionInput =
  TrainingTemplateInput["sessions"][number];

export const calendarDateSchema = z
  .string()
  .trim()
  .pipe(z.iso.date("Fecha inválida (usa YYYY-MM-DD válido)"))
  .refine((value) => Number(value.slice(0, 4)) >= 1970, {
    message: "El año debe ser igual o posterior a 1970",
  });

export const performedAtTimestampSchema = z
  .string()
  .trim()
  .pipe(
    z.iso.datetime({
      offset: true,
      message: "Fecha y hora inválidas (usa ISO 8601 con zona horaria o YYYY-MM-DD)",
    }),
  )
  .refine((value) => new Date(value).getUTCFullYear() >= 1970, {
    message: "El año debe ser igual o posterior a 1970",
  });

export const performedAtSchema = z.union([
  calendarDateSchema,
  performedAtTimestampSchema,
]);

export const assignTrainingTemplateSchema = z
  .object({
    templateId: idSchema,
    groupId: idSchema,
    // Past startDates (>= 1970) are intentionally allowed (#135) so managers can backfill blocks.
    startDate: calendarDateSchema,
  })
  .strict();

export type AssignTrainingTemplatePayload = z.infer<
  typeof assignTrainingTemplateSchema
>;

export const createCustomizedSessionSchema = z
  .object({
    athleteId: idSchema,
    customizesSessionId: idSchema.nullable().default(null),
    sessionType: sessionTypeSchema,
    scheduledAt: calendarDateSchema,
    targetDistanceM: optionalPositiveInt(POSTGRES_INT_MAX),
    targetDurationS: optionalPositiveInt(MAX_DURATION_SECONDS),
    targetPaceSPerKm: optionalPositiveInt(MAX_PACE_SECONDS),
  })
  .strict()
  .refine(
    (session) =>
      areSessionMetricsConsistent(
        session.targetDistanceM,
        session.targetPaceSPerKm,
        session.targetDurationS,
      ),
    {
      message: INCONSISTENT_SESSION_METRICS_MESSAGE,
      path: ["targetDurationS"],
    },
  );

export type CreateCustomizedSessionPayload = z.infer<
  typeof createCustomizedSessionSchema
>;

const sessionUpdateFieldsSchema = z
  .object({
    sessionType: sessionTypeSchema.optional(),
    scheduledAt: calendarDateSchema.optional(),
    targetDistanceM: updatablePositiveInt(POSTGRES_INT_MAX),
    targetDurationS: updatablePositiveInt(MAX_DURATION_SECONDS),
    targetPaceSPerKm: updatablePositiveInt(MAX_PACE_SECONDS),
  })
  .strict()
  .refine(
    (data) =>
      data.sessionType !== undefined ||
      data.scheduledAt !== undefined ||
      data.targetDistanceM !== undefined ||
      data.targetDurationS !== undefined ||
      data.targetPaceSPerKm !== undefined,
    { message: "Debe proporcionar al menos un campo para actualizar" },
  )
  .refine(
    (data) =>
      areSessionMetricsConsistent(
        data.targetDistanceM,
        data.targetPaceSPerKm,
        data.targetDurationS,
      ),
    {
      message: INCONSISTENT_SESSION_METRICS_MESSAGE,
      path: ["targetDurationS"],
    },
  );

export const updateManagerSessionSchema = sessionUpdateFieldsSchema;

export type UpdateManagerSessionPayload = z.infer<
  typeof updateManagerSessionSchema
>;

export const createFreeSessionSchema = z
  .object({
    sessionType: sessionTypeSchema,
    scheduledAt: calendarDateSchema,
    targetDistanceM: optionalPositiveInt(POSTGRES_INT_MAX),
    targetDurationS: optionalPositiveInt(MAX_DURATION_SECONDS),
    targetPaceSPerKm: optionalPositiveInt(MAX_PACE_SECONDS),
  })
  .strict()
  .refine(
    (session) =>
      areSessionMetricsConsistent(
        session.targetDistanceM,
        session.targetPaceSPerKm,
        session.targetDurationS,
      ),
    {
      message: INCONSISTENT_SESSION_METRICS_MESSAGE,
      path: ["targetDurationS"],
    },
  );

export type CreateFreeSessionPayload = z.infer<typeof createFreeSessionSchema>;

export const updateFreeSessionSchema = sessionUpdateFieldsSchema;

export type UpdateFreeSessionPayload = z.infer<typeof updateFreeSessionSchema>;

export const incompletionReasonSchema = z.enum([
  "time_constraints",
  "schedule_conflict",
  "route_unavailable",
  "equipment_issue",
  "other",
]);

export type IncompletionReason = z.infer<typeof incompletionReasonSchema>;

const heartRateBpmSchema = z.number().int().min(30).max(250).optional();

export const sessionLogExtraSchema = z
  .object({
    incompletion_reason: incompletionReasonSchema.optional(),
    avg_heart_rate_bpm: heartRateBpmSchema,
    max_heart_rate_bpm: heartRateBpmSchema,
  })
  .strict()
  .refine(
    (extra) =>
      extra.avg_heart_rate_bpm === undefined ||
      extra.max_heart_rate_bpm === undefined ||
      extra.max_heart_rate_bpm >= extra.avg_heart_rate_bpm,
    {
      message: "La frecuencia cardíaca máxima no puede ser menor que la media",
      path: ["max_heart_rate_bpm"],
    },
  );

export type SessionLogExtra = z.infer<typeof sessionLogExtraSchema>;

function isRpeValue(value: number): value is RpeValue {
  return Number.isInteger(value) && value >= 1 && value <= 10;
}

// Type guard narrows inferred type from number to RpeValue
export const rpeSchema = z.number().int().min(1).max(10).refine(isRpeValue);

export const RPE_ON_INCOMPLETE_SESSION_MESSAGE =
  "No se puede registrar RPE en una sesión no completada";
export const INCOMPLETION_REASON_ON_COMPLETED_SESSION_MESSAGE =
  "Una sesión completada no puede incluir un motivo de no finalización";

export function normalizeSessionLogExtra(
  extra: SessionLogExtra | null,
): SessionLogExtra | null {
  if (!extra) {
    return null;
  }
  return Object.keys(extra).length > 0 ? extra : null;
}

export function hasCardiacMetricsInExtra(
  extra: SessionLogExtra | null | undefined,
): boolean {
  if (!extra) {
    return false;
  }
  return (
    extra.avg_heart_rate_bpm !== undefined ||
    extra.max_heart_rate_bpm !== undefined
  );
}

export function hasSessionLogHealthData(input: {
  rpe?: number | null;
  extra?: SessionLogExtra | null;
}): boolean {
  return (
    (input.rpe !== undefined && input.rpe !== null) ||
    hasCardiacMetricsInExtra(input.extra)
  );
}

export function getSessionLogInvariantError(state: {
  completed: boolean;
  rpe: number | null;
  extra: SessionLogExtra | null;
}): { message: string; path: string[] } | null {
  if (state.completed && state.extra?.incompletion_reason !== undefined) {
    return {
      message: INCOMPLETION_REASON_ON_COMPLETED_SESSION_MESSAGE,
      path: ["extra", "incompletion_reason"],
    };
  }
  if (!state.completed && state.rpe !== null) {
    return {
      message: RPE_ON_INCOMPLETE_SESSION_MESSAGE,
      path: ["rpe"],
    };
  }
  return null;
}

function addSessionLogInvariantIssue(
  log: {
    completed: boolean;
    rpe: number | null;
    extra: SessionLogExtra | null;
  },
  ctx: z.RefinementCtx,
): void {
  const violation = getSessionLogInvariantError(log);
  if (violation) {
    ctx.addIssue({
      code: "custom",
      message: violation.message,
      path: violation.path,
    });
  }
}

const sessionLogCoreFields = {
  completed: z.boolean(),
  rpe: rpeSchema.nullable().default(null),
  distanceM: optionalPositiveInt(POSTGRES_INT_MAX),
  durationS: optionalPositiveInt(MAX_DURATION_SECONDS),
  extra: sessionLogExtraSchema.nullable().default(null),
};

export const sessionLogSchema = z
  .object(sessionLogCoreFields)
  .strict()
  .superRefine(addSessionLogInvariantIssue);

export type SessionLogInput = z.infer<typeof sessionLogSchema>;

export const createSessionLogSchema = z
  .object({
    ...sessionLogCoreFields,
    performedAt: performedAtSchema.optional(),
    grantHealthConsent: z.boolean().optional().default(false),
  })
  .strict()
  .superRefine(addSessionLogInvariantIssue);

export type CreateSessionLogPayload = z.infer<typeof createSessionLogSchema>;

export const updateSessionLogSchema = z
  .object({
    completed: z.boolean().optional(),
    rpe: rpeSchema.nullable().optional(),
    distanceM: updatablePositiveInt(POSTGRES_INT_MAX),
    durationS: updatablePositiveInt(MAX_DURATION_SECONDS),
    performedAt: performedAtSchema.optional(),
    extra: sessionLogExtraSchema.nullable().optional(),
    grantHealthConsent: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.completed !== undefined ||
      data.rpe !== undefined ||
      data.distanceM !== undefined ||
      data.durationS !== undefined ||
      data.performedAt !== undefined ||
      data.extra !== undefined,
    { message: "Debe proporcionar al menos un campo para actualizar" },
  )
  .refine(
    (data) =>
      !(data.completed === true && data.extra?.incompletion_reason !== undefined),
    {
      message: INCOMPLETION_REASON_ON_COMPLETED_SESSION_MESSAGE,
      path: ["extra", "incompletion_reason"],
    },
  )
  .refine(
    (data) =>
      !(data.completed === false && data.rpe !== undefined && data.rpe !== null),
    {
      message: RPE_ON_INCOMPLETE_SESSION_MESSAGE,
      path: ["rpe"],
    },
  );

export type UpdateSessionLogPayload = z.infer<typeof updateSessionLogSchema>;

export const createFreeSessionWithLogSchema = z
  .object({
    sessionType: sessionTypeSchema,
    scheduledAt: calendarDateSchema,
    targetDistanceM: optionalPositiveInt(POSTGRES_INT_MAX),
    targetDurationS: optionalPositiveInt(MAX_DURATION_SECONDS),
    targetPaceSPerKm: optionalPositiveInt(MAX_PACE_SECONDS),
    ...sessionLogCoreFields,
    performedAt: performedAtSchema.optional(),
    grantHealthConsent: z.boolean().optional().default(false),
  })
  .strict()
  .refine(
    (session) =>
      areSessionMetricsConsistent(
        session.targetDistanceM,
        session.targetPaceSPerKm,
        session.targetDurationS,
      ),
    {
      message: INCONSISTENT_SESSION_METRICS_MESSAGE,
      path: ["targetDurationS"],
    },
  )
  .superRefine(addSessionLogInvariantIssue);

export type CreateFreeSessionWithLogPayload = z.infer<
  typeof createFreeSessionWithLogSchema
>;
