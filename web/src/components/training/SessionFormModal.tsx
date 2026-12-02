"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import type { SessionType } from "@/generated/prisma/client";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Select } from "@/components/ui/Select";
import {
  createCustomizedSessionAction,
  createFreeSessionAction,
  updateFreeSessionAction,
  updateManagerSessionAction,
} from "@/lib/training/actions";
import type { AthleteOption, ScheduleSessionItem } from "@/lib/training/queries";
import {
  areSessionMetricsConsistent,
  formatMetersToKm,
  formatSecondsPerKmToPace,
  formatSecondsToDuration,
  INCONSISTENT_SESSION_METRICS_MESSAGE,
  parseDurationToSeconds,
  parseIsoCalendarDay,
  parseKmToMeters,
  parsePaceToSecondsPerKm,
} from "@/lib/training/units";
import { getTrainingActionError } from "./action-error";
import {
  inferInitialAutoField,
  recomputeSessionMetrics,
  type MetricField,
  type SessionMetricsState,
} from "./auto-metrics";
import {
  SESSION_ORIGIN_LABELS,
  SESSION_TYPE_LABELS,
  SESSION_TYPE_OPTIONS,
  formatScheduleDateLabel,
} from "./format";

export type SessionFormMode =
  | { kind: "create-free" }
  | { kind: "edit-free"; session: ScheduleSessionItem }
  | { kind: "create-customized"; sourceSession?: ScheduleSessionItem | null }
  | { kind: "edit-manager"; session: ScheduleSessionItem };

interface SessionFormModalProps {
  open: boolean;
  orgId: string;
  mode: SessionFormMode | null;
  defaultDate: string;
  athletes?: readonly AthleteOption[];
  onClose: () => void;
  onSaved: (notice: string) => void;
}

interface SessionFieldErrors {
  athleteId?: string;
  scheduledAt?: string;
  distanceKm?: string;
  pace?: string;
  duration?: string;
  metrics?: string;
}

function getSessionFormCopy(mode: SessionFormMode | null): {
  title: string;
  submitLabel: string;
  savedNotice: string;
} {
  if (!mode) {
    return { title: "Sesión", submitLabel: "Guardar", savedNotice: "Sesión guardada." };
  }
  switch (mode.kind) {
    case "create-free":
      return {
        title: "Nueva sesión libre",
        submitLabel: "Crear sesión libre",
        savedNotice: "Sesión libre añadida a tu agenda.",
      };
    case "edit-free":
      return {
        title: "Editar sesión libre",
        submitLabel: "Guardar cambios",
        savedNotice: "Sesión libre actualizada.",
      };
    case "create-customized":
      return mode.sourceSession
        ? {
            title: "Adaptar sesión para atleta",
            submitLabel: "Crear adaptación",
            savedNotice: "Sesión personalizada creada como adaptación del grupo.",
          }
        : {
            title: "Nueva sesión personalizada",
            submitLabel: "Crear sesión personalizada",
            savedNotice: "Sesión personalizada creada para el atleta.",
          };
    case "edit-manager":
      return mode.session.origin === "customized"
        ? {
            title: "Editar sesión personalizada",
            submitLabel: "Guardar cambios",
            savedNotice: "Sesión personalizada actualizada.",
          }
        : {
            title: "Editar sesión de grupo",
            submitLabel: "Guardar cambios",
            savedNotice: "Sesión de grupo actualizada.",
          };
  }
}

function getInitialSession(mode: SessionFormMode | null): ScheduleSessionItem | null {
  if (!mode) return null;
  if (mode.kind === "edit-free" || mode.kind === "edit-manager") {
    return mode.session;
  }
  if (mode.kind === "create-customized") {
    return mode.sourceSession ?? null;
  }
  return null;
}

function buildInitialMetrics(session: ScheduleSessionItem | null): SessionMetricsState {
  if (!session) {
    return { distanceKm: "", pace: "", duration: "", autoField: null };
  }
  return {
    distanceKm:
      session.targetDistanceM != null ? formatMetersToKm(session.targetDistanceM) : "",
    pace:
      session.targetPaceSPerKm != null
        ? formatSecondsPerKmToPace(session.targetPaceSPerKm)
        : "",
    duration:
      session.targetDurationS != null
        ? formatSecondsToDuration(session.targetDurationS)
        : "",
    autoField: inferInitialAutoField(
      session.targetDistanceM,
      session.targetPaceSPerKm,
      session.targetDurationS,
    ),
  };
}

function buildAthleteSelectOptions(
  mode: SessionFormMode | null,
  athletes: readonly AthleteOption[],
): Array<{ value: string; label: string; disabled?: boolean }> {
  if (!mode || mode.kind !== "create-customized") {
    return [];
  }

  const source = mode.sourceSession ?? null;
  if (!source) {
    return athletes.map((athlete) => ({
      value: athlete.id,
      label: athlete.label,
    }));
  }

  const loggedSet = new Set(source.loggedAthleteIds);
  const customizedSet = new Set(source.customizedAthleteIds);
  const groupId = source.groupId;

  const options: Array<{ value: string; label: string; disabled?: boolean }> = [];
  for (const athlete of athletes) {
    if (!groupId || !athlete.groupIds.includes(groupId)) {
      continue;
    }
    if (loggedSet.has(athlete.id)) {
      options.push({
        value: athlete.id,
        label: `${athlete.label} (ya registrada)`,
        disabled: true,
      });
    } else if (customizedSet.has(athlete.id)) {
      options.push({
        value: athlete.id,
        label: `${athlete.label} (ya adaptada)`,
        disabled: true,
      });
    } else {
      options.push({ value: athlete.id, label: athlete.label });
    }
  }
  return options;
}

function parseOptionalMetric(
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

export function SessionFormModal({
  open,
  orgId,
  mode,
  defaultDate,
  athletes = [],
  onClose,
  onSaved,
}: SessionFormModalProps) {
  const formId = useId();
  const initialSession = getInitialSession(mode);
  const copy = getSessionFormCopy(mode);
  const athleteOptions = buildAthleteSelectOptions(mode, athletes);
  const firstAvailableAthleteId =
    athleteOptions.find((option) => !option.disabled)?.value ?? "";

  const [athleteId, setAthleteId] = useState(firstAvailableAthleteId);
  const [sessionType, setSessionType] = useState<SessionType>(
    () => initialSession?.sessionType ?? "rodaje",
  );
  const [scheduledAt, setScheduledAt] = useState(
    () => initialSession?.scheduledDate ?? defaultDate,
  );
  const [metrics, setMetrics] = useState<SessionMetricsState>(() =>
    buildInitialMetrics(initialSession),
  );
  const [fieldErrors, setFieldErrors] = useState<SessionFieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const isCreateCustomized = mode?.kind === "create-customized";
  const adaptingGroupSession =
    mode?.kind === "create-customized" ? (mode.sourceSession ?? null) : null;
  const hasAvailableAthletes = !isCreateCustomized || firstAvailableAthleteId !== "";

  function handleSafeClose() {
    if (!submitting && !submittingRef.current) {
      onClose();
    }
  }

  function updateMetric(field: MetricField, value: string) {
    setMetrics((prev) => recomputeSessionMetrics(prev, field, value));
    setFieldErrors((prev) => {
      if (!prev[field] && !prev.metrics) return prev;
      const next = { ...prev };
      delete next[field];
      delete next.metrics;
      return next;
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mode || submitting || submittingRef.current || !hasAvailableAthletes) return;
    setError(null);

    const nextErrors: SessionFieldErrors = {};

    if (mode.kind === "create-customized" && !athleteId) {
      nextErrors.athleteId = "Selecciona un atleta destinatario";
    }

    const trimmedDate = scheduledAt.trim();
    try {
      parseIsoCalendarDay(trimmedDate);
    } catch (dateError) {
      nextErrors.scheduledAt =
        dateError instanceof Error ? dateError.message : "Fecha inválida";
    }

    const targetDistanceM = parseOptionalMetric(
      metrics.distanceKm,
      parseKmToMeters,
      (message) => {
        nextErrors.distanceKm = message;
      },
    );
    const targetPaceSPerKm = parseOptionalMetric(
      metrics.pace,
      parsePaceToSecondsPerKm,
      (message) => {
        nextErrors.pace = message;
      },
    );
    const targetDurationS = parseOptionalMetric(
      metrics.duration,
      parseDurationToSeconds,
      (message) => {
        nextErrors.duration = message;
      },
    );

    if (
      !nextErrors.distanceKm &&
      !nextErrors.pace &&
      !nextErrors.duration &&
      !areSessionMetricsConsistent(targetDistanceM, targetPaceSPerKm, targetDurationS)
    ) {
      nextErrors.metrics = INCONSISTENT_SESSION_METRICS_MESSAGE;
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const baseFields = {
        sessionType,
        scheduledAt: trimmedDate,
        targetDistanceM,
        targetPaceSPerKm,
        targetDurationS,
      };

      let result;
      if (mode.kind === "create-free") {
        result = await createFreeSessionAction(orgId, baseFields);
      } else if (mode.kind === "edit-free") {
        result = await updateFreeSessionAction(orgId, mode.session.id, baseFields);
      } else if (mode.kind === "create-customized") {
        result = await createCustomizedSessionAction(orgId, {
          ...baseFields,
          athleteId,
          customizesSessionId: adaptingGroupSession?.id ?? null,
        });
      } else {
        result = await updateManagerSessionAction(orgId, mode.session.id, baseFields);
      }

      if (!result.success) {
        setError(result.error);
        return;
      }

      onSaved(copy.savedNotice);
      onClose();
    } catch (actionError) {
      setError(
        getTrainingActionError(
          actionError,
          "No se pudo guardar la sesión. Inténtalo de nuevo.",
        ),
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const hasMetricsError = Boolean(fieldErrors.metrics);

  return (
    <Modal
      open={open}
      onClose={handleSafeClose}
      title={copy.title}
      footer={
        <>
          <Button variant="ghost" onClick={handleSafeClose} disabled={submitting}>
            Cancelar
          </Button>
          <Button
            type="submit"
            form={formId}
            disabled={submitting || !hasAvailableAthletes}
          >
            {submitting ? "Guardando..." : copy.submitLabel}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-5">
        {error && <Alert variant="error">{error}</Alert>}

        {adaptingGroupSession && (
          <Alert variant="info">
            <p>
              Adaptando{" "}
              <strong className="text-text-primary">
                {SESSION_TYPE_LABELS[adaptingGroupSession.sessionType]}
              </strong>{" "}
              del grupo{" "}
              <strong className="text-text-primary">
                {adaptingGroupSession.groupName ?? "sin grupo"}
              </strong>{" "}
              ({formatScheduleDateLabel(adaptingGroupSession.scheduledDate, defaultDate)}).
              Esta sesión sustituirá a la del grupo en la agenda del atleta elegido.
            </p>
          </Alert>
        )}

        {mode?.kind === "edit-manager" && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-border-subtle bg-surface-overlay px-3 py-2.5">
            <Badge variant="neutral">
              {SESSION_ORIGIN_LABELS[mode.session.origin]}
            </Badge>
            <span className="text-body-sm text-text-secondary">
              {mode.session.origin === "customized"
                ? `Atleta: ${mode.session.athleteLabel ?? "Atleta"}`
                : `Grupo: ${mode.session.groupName ?? "Sin grupo"}`}
            </span>
          </div>
        )}

        {isCreateCustomized && !hasAvailableAthletes && (
          <Alert variant="info">
            <p>
              {adaptingGroupSession
                ? athleteOptions.length === 0
                  ? "Este grupo todavía no tiene atletas a los que adaptar esta sesión."
                  : "No hay atletas disponibles en este grupo para adaptar esta sesión (todos la han registrado ya o tienen una adaptación)."
                : "Este club todavía no tiene atletas activos a los que asignar una sesión personalizada."}
            </p>
          </Alert>
        )}

        {isCreateCustomized && athleteOptions.length > 0 && (
          <FormField
            label="Atleta destinatario"
            htmlFor={`${formId}-athlete`}
            error={fieldErrors.athleteId}
          >
            <Select
              id={`${formId}-athlete`}
              value={athleteId}
              placeholder="Selecciona un atleta"
              onChange={(event) => {
                setAthleteId(event.target.value);
                if (fieldErrors.athleteId) {
                  setFieldErrors((prev) => ({ ...prev, athleteId: undefined }));
                }
              }}
              options={athleteOptions}
              disabled={submitting || !hasAvailableAthletes}
              required
            />
          </FormField>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField
            label="Fecha"
            htmlFor={`${formId}-date`}
            error={fieldErrors.scheduledAt}
          >
            <Input
              id={`${formId}-date`}
              type="date"
              value={scheduledAt}
              onChange={(event) => {
                setScheduledAt(event.target.value);
                if (fieldErrors.scheduledAt) {
                  setFieldErrors((prev) => ({ ...prev, scheduledAt: undefined }));
                }
              }}
              disabled={submitting}
              required
            />
          </FormField>

          <FormField label="Tipo de sesión" htmlFor={`${formId}-type`}>
            <Select
              id={`${formId}-type`}
              value={sessionType}
              onChange={(event) =>
                setSessionType(event.target.value as SessionType)
              }
              options={SESSION_TYPE_OPTIONS}
              disabled={submitting}
            />
          </FormField>
        </div>

        <fieldset className="min-w-0 border-0 p-0">
          <legend className="mb-3 font-heading text-label-caps uppercase text-text-secondary">
            Objetivos opcionales
          </legend>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField
              label="Distancia (km)"
              htmlFor={`${formId}-distance`}
              error={fieldErrors.distanceKm}
            >
              <Input
                id={`${formId}-distance`}
                inputMode="decimal"
                placeholder="Ej. 10.5"
                value={metrics.distanceKm}
                aria-invalid={
                  Boolean(fieldErrors.distanceKm || hasMetricsError) || undefined
                }
                onChange={(event) => updateMetric("distanceKm", event.target.value)}
                disabled={submitting}
              />
            </FormField>

            <FormField
              label="Ritmo (mm:ss/km)"
              htmlFor={`${formId}-pace`}
              error={fieldErrors.pace}
            >
              <Input
                id={`${formId}-pace`}
                placeholder="Ej. 4:45"
                value={metrics.pace}
                aria-invalid={
                  Boolean(fieldErrors.pace || hasMetricsError) || undefined
                }
                onChange={(event) => updateMetric("pace", event.target.value)}
                disabled={submitting}
              />
            </FormField>

            <FormField
              label="Duración"
              htmlFor={`${formId}-duration`}
              error={fieldErrors.duration ?? fieldErrors.metrics}
            >
              <Input
                id={`${formId}-duration`}
                placeholder="Ej. 45 o 1:05:00"
                value={metrics.duration}
                onChange={(event) => updateMetric("duration", event.target.value)}
                disabled={submitting}
              />
            </FormField>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
