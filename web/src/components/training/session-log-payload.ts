import type { RpeValue } from "@/lib/training/rpe";
import {
  hasCardiacMetricsInExtra,
  type IncompletionReason,
  type SessionLogExtra,
} from "@/lib/training/schemas";
import type { SessionLogData, UpdateSessionLogInput } from "@/lib/training/types";
import {
  formatAveragePace,
  parseDurationToSeconds,
  parseKmToMeters,
} from "@/lib/training/units";

export function parseOptionalMetric(
  rawValue: string,
  parser: (input: string) => number,
  onInvalid: (message: string) => void,
): number | null {
  if (!rawValue.trim()) {
    return null;
  }
  try {
    return parser(rawValue);
  } catch (parseError) {
    onInvalid(parseError instanceof Error ? parseError.message : "Valor inválido");
    return null;
  }
}

export function parseOptionalHeartRate(
  rawValue: string,
  onInvalid: (message: string) => void,
): number | undefined {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return undefined;
  }
  if (!/^\d+$/.test(trimmed)) {
    onInvalid("Introduce un entero entre 30 y 250 ppm");
    return undefined;
  }
  const value = Number.parseInt(trimmed, 10);
  if (value < 30 || value > 250) {
    onInvalid("Debe estar entre 30 y 250 ppm");
    return undefined;
  }
  return value;
}

export function computeLivePaceDisplay(
  distanceKm: string,
  duration: string,
): string | null {
  if (!distanceKm.trim() || !duration.trim()) {
    return null;
  }
  try {
    const distanceM = parseKmToMeters(distanceKm);
    const durationS = parseDurationToSeconds(duration);
    return formatAveragePace(distanceM, durationS);
  } catch {
    return null;
  }
}

export function formatVolumeAlertDelta(deltaPercent: number): string {
  if (deltaPercent < 11) {
    return (Math.ceil(deltaPercent * 10) / 10).toFixed(1);
  }
  return String(Math.round(deltaPercent));
}

function areExtrasEqual(
  a: SessionLogExtra | null | undefined,
  b: SessionLogExtra | null | undefined,
): boolean {
  const normA = a ?? null;
  const normB = b ?? null;
  if (normA === null && normB === null) return true;
  if (normA === null || normB === null) return false;
  return (
    normA.incompletion_reason === normB.incompletion_reason &&
    normA.avg_heart_rate_bpm === normB.avg_heart_rate_bpm &&
    normA.max_heart_rate_bpm === normB.max_heart_rate_bpm
  );
}

export function buildCreateExtraPayload(params: {
  isCompleted: boolean;
  incompletionReason: IncompletionReason | "";
  avgHr: number | undefined;
  maxHr: number | undefined;
  canEnterHealthData: boolean;
}): SessionLogExtra | null {
  const { isCompleted, incompletionReason, avgHr, maxHr, canEnterHealthData } =
    params;
  const extra: SessionLogExtra = {};
  if (!isCompleted && incompletionReason) {
    extra.incompletion_reason = incompletionReason;
  }
  if (canEnterHealthData) {
    if (avgHr !== undefined) extra.avg_heart_rate_bpm = avgHr;
    if (maxHr !== undefined) extra.max_heart_rate_bpm = maxHr;
  }
  return Object.keys(extra).length > 0 ? extra : null;
}

export type UpdateSessionLogPatchResult =
  | { kind: "noop" }
  | { kind: "error"; message: string }
  | { kind: "patch"; payload: UpdateSessionLogInput };

const CARDIAC_PRESERVATION_ERROR =
  "Este registro conserva métricas cardíacas guardadas. Activa el consentimiento de salud arriba para modificar este campo sin perderlas, o elimina tus datos de salud en Ajustes.";

export function buildUpdateSessionLogPatch(params: {
  loadedLog: SessionLogData;
  initialPerformedAtDate: string;
  isCompleted: boolean;
  trimmedDate: string;
  distanceM: number | null;
  durationS: number | null;
  rpe: RpeValue | null;
  incompletionReason: IncompletionReason | "";
  avgHr: number | undefined;
  maxHr: number | undefined;
  canEnterHealthData: boolean;
  shouldGrantConsent: boolean;
}): UpdateSessionLogPatchResult {
  const {
    loadedLog,
    initialPerformedAtDate,
    isCompleted,
    trimmedDate,
    distanceM,
    durationS,
    rpe,
    incompletionReason,
    avgHr,
    maxHr,
    canEnterHealthData,
    shouldGrantConsent,
  } = params;

  const patch: UpdateSessionLogInput = {};

  if (isCompleted !== loadedLog.completed) {
    patch.completed = isCompleted;
  }
  if (distanceM !== loadedLog.distanceM) {
    patch.distanceM = distanceM;
  }
  if (durationS !== loadedLog.durationS) {
    patch.durationS = durationS;
  }
  if (trimmedDate !== initialPerformedAtDate) {
    patch.performedAt = trimmedDate;
  }

  if (canEnterHealthData) {
    const nextRpe = isCompleted ? rpe : null;
    if (nextRpe !== loadedLog.rpe) {
      patch.rpe = nextRpe;
    }

    const nextExtra = buildCreateExtraPayload({
      isCompleted,
      incompletionReason,
      avgHr,
      maxHr,
      canEnterHealthData: true,
    });
    if (!areExtrasEqual(nextExtra, loadedLog.extra)) {
      patch.extra = nextExtra;
    }
  } else {
    if (!isCompleted && loadedLog.rpe !== null) {
      patch.rpe = null;
    }

    const hasLegacyCardiac = hasCardiacMetricsInExtra(loadedLog.extra);
    if (!isCompleted) {
      const prevReason = loadedLog.extra?.incompletion_reason ?? "";
      if (incompletionReason !== prevReason) {
        if (hasLegacyCardiac) {
          return { kind: "error", message: CARDIAC_PRESERVATION_ERROR };
        }
        patch.extra = incompletionReason
          ? { incompletion_reason: incompletionReason }
          : null;
      }
    } else if (loadedLog.extra?.incompletion_reason !== undefined) {
      if (hasLegacyCardiac) {
        return { kind: "error", message: CARDIAC_PRESERVATION_ERROR };
      }
      patch.extra = null;
    }
  }

  if (shouldGrantConsent) {
    if (Object.keys(patch).length === 0) {
      // Touch a non-volume field so updateSessionLogSchema accepts an in-situ consent grant without triggering volumeChanged.
      patch.rpe = loadedLog.rpe;
    }
    patch.grantHealthConsent = true;
  }

  if (Object.keys(patch).length === 0) {
    return { kind: "noop" };
  }

  return { kind: "patch", payload: patch };
}
