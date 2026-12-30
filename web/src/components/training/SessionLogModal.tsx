"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { SessionType } from "@/generated/prisma/client";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { FormField } from "@/components/ui/FormField";
import { Icon } from "@/components/ui/Icon";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { RadioGroup } from "@/components/ui/RadioGroup";
import { RpeBadge } from "@/components/ui/RpeBadge";
import { RpeSelector } from "@/components/ui/RpeSelector";
import { Select } from "@/components/ui/Select";
import { Switch } from "@/components/ui/Switch";
import { formatClubCalendarDate } from "@/lib/time/club-time";
import {
  createFreeSessionWithLogAction,
  createSessionLogAction,
  deleteSessionLogAction,
  getSessionLogAction,
  updateSessionLogAction,
} from "@/lib/training/actions";
import {
  HEALTH_CONSENT_REQUIRED,
  SESSION_LOG_ALREADY_EXISTS,
  SESSION_SUBSTITUTED,
} from "@/lib/training/errors";
import type { ScheduleSessionItem } from "@/lib/training/queries";
import { RPE_DESCRIPTORS, RPE_GUIDANCE, type RpeValue } from "@/lib/training/rpe";
import type { IncompletionReason } from "@/lib/training/schemas";
import type { SessionLogData, VolumeTrend } from "@/lib/training/types";
import {
  formatMetersToKm,
  formatSecondsToDuration,
  parseDurationToSeconds,
  parseIsoCalendarDay,
  parseKmToMeters,
} from "@/lib/training/units";
import { getTrainingActionError } from "./action-error";
import {
  INCOMPLETION_REASON_OPTIONS,
  SESSION_ORIGIN_LABELS,
  SESSION_TYPE_LABELS,
  SESSION_TYPE_OPTIONS,
  formatScheduleDateLabel,
  formatSessionMetrics,
} from "./format";
import {
  buildCreateExtraPayload,
  buildUpdateSessionLogPatch,
  computeLivePaceDisplay,
  parseOptionalHeartRate,
  parseOptionalMetric,
} from "./session-log-payload";

export type SessionLogModalMode =
  | { kind: "create"; session: ScheduleSessionItem }
  | { kind: "edit"; session: ScheduleSessionItem }
  | { kind: "free-with-log" };

export interface SessionLogSavedFeedback {
  message: string;
  volumeTrend: VolumeTrend | null;
  volumeAlertTriggered: boolean;
}

interface SessionLogModalProps {
  open: boolean;
  orgId: string;
  mode: SessionLogModalMode | null;
  defaultDate: string;
  clubTimezone: string;
  hasHealthConsent: boolean;
  onClose: () => void;
  onHealthConsentGranted?: () => void;
  onHealthConsentRevoked?: () => void;
  onRefreshNeeded?: () => void;
  onSaved: (feedback: SessionLogSavedFeedback) => void;
  onDeleted: () => void;
}

interface SessionLogFieldErrors {
  performedAt?: string;
  distanceKm?: string;
  duration?: string;
  avgHeartRate?: string;
  maxHeartRate?: string;
}

const COMPLETION_OPTIONS = [
  {
    value: "completed",
    label: "Completada con éxito",
    description: "Sesión ejecutada según lo planificado.",
    icon: "check" as const,
  },
  {
    value: "incomplete",
    label: "No completada",
    description: "Interrumpida, modificada o sin realizar.",
    icon: "warning" as const,
  },
];

function getModalCopy(mode: SessionLogModalMode | null): {
  title: string;
  submitLabel: string;
  savedNotice: string;
} {
  if (!mode) {
    return {
      title: "Métricas de sesión",
      submitLabel: "Guardar",
      savedNotice: "Métricas guardadas.",
    };
  }
  switch (mode.kind) {
    case "free-with-log":
      return {
        title: "Registrar sesión libre",
        submitLabel: "Guardar sesión libre",
        savedNotice: "Sesión libre registrada en tu agenda.",
      };
    case "create":
      return {
        title: "Registrar métricas de sesión",
        submitLabel: "Guardar métricas",
        savedNotice: "Métricas de sesión registradas correctamente.",
      };
    case "edit":
      return {
        title: "Editar métricas de sesión",
        submitLabel: "Guardar cambios",
        savedNotice: "Métricas de sesión actualizadas.",
      };
  }
}

export function SessionLogModal({
  open,
  orgId,
  mode,
  defaultDate,
  clubTimezone,
  hasHealthConsent,
  onClose,
  onHealthConsentGranted,
  onHealthConsentRevoked,
  onRefreshNeeded,
  onSaved,
  onDeleted,
}: SessionLogModalProps) {
  const formId = useId();
  const copy = getModalCopy(mode);
  const targetSession = mode && mode.kind !== "free-with-log" ? mode.session : null;
  const isEditMode = mode?.kind === "edit";
  const isFreeWithLog = mode?.kind === "free-with-log";

  const [sessionType, setSessionType] = useState<SessionType>(
    () => targetSession?.sessionType ?? "rodaje",
  );
  const [performedAt, setPerformedAt] = useState(
    () => targetSession?.scheduledDate ?? defaultDate,
  );
  const [initialPerformedAtDate, setInitialPerformedAtDate] = useState(
    () => targetSession?.scheduledDate ?? defaultDate,
  );
  const [completion, setCompletion] = useState<"completed" | "incomplete">("completed");
  const [incompletionReason, setIncompletionReason] = useState<IncompletionReason | "">("");
  const [rpe, setRpe] = useState<RpeValue | null>(null);
  const [distanceKm, setDistanceKm] = useState("");
  const [duration, setDuration] = useState("");
  const [avgHeartRate, setAvgHeartRate] = useState("");
  const [maxHeartRate, setMaxHeartRate] = useState("");
  const [watchMetricsOpen, setWatchMetricsOpen] = useState(false);

  const [grantConsentInSitu, setGrantConsentInSitu] = useState(false);
  const [consentOverrideMissing, setConsentOverrideMissing] = useState(false);

  const [loadingLog, setLoadingLog] = useState(open && isEditMode);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [logMissing, setLogMissing] = useState(false);
  const [loadedLog, setLoadedLog] = useState<SessionLogData | null>(null);

  const [fieldErrors, setFieldErrors] = useState<SessionLogFieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);

  const onRefreshNeededRef = useRef(onRefreshNeeded);
  useEffect(() => {
    onRefreshNeededRef.current = onRefreshNeeded;
  }, [onRefreshNeeded]);

  const effectiveHasConsent = hasHealthConsent && !consentOverrideMissing;
  const canEnterHealthData = effectiveHasConsent || grantConsentInSitu;
  const isCompleted = completion === "completed";
  const isBusy = submitting || deleting;
  const editUnavailable =
    isEditMode && (loadingLog || logMissing || loadFailed || loadedLog === null);
  const inputsDisabled = isBusy || editUnavailable;

  useEffect(() => {
    if (!open || mode?.kind !== "edit") {
      return;
    }

    let cancelled = false;

    getSessionLogAction(orgId, mode.session.id)
      .then((result) => {
        if (cancelled) return;
        if (!result.success) {
          setLoadFailed(true);
          setError(result.error);
          return;
        }
        if (result.data === null) {
          setLogMissing(true);
          onRefreshNeededRef.current?.();
          return;
        }
        const log = result.data;
        const formattedDate = formatClubCalendarDate(log.performedAt, clubTimezone);
        setLoadFailed(false);
        setLoadedLog(log);
        setCompletion(log.completed ? "completed" : "incomplete");
        setRpe(log.rpe);
        setDistanceKm(log.distanceM != null ? formatMetersToKm(log.distanceM) : "");
        setDuration(log.durationS != null ? formatSecondsToDuration(log.durationS) : "");
        setPerformedAt(formattedDate);
        setInitialPerformedAtDate(formattedDate);
        setIncompletionReason(log.extra?.incompletion_reason ?? "");
        const avgHr = log.extra?.avg_heart_rate_bpm;
        const maxHr = log.extra?.max_heart_rate_bpm;
        setAvgHeartRate(avgHr != null ? String(avgHr) : "");
        setMaxHeartRate(maxHr != null ? String(maxHr) : "");
        if (avgHr != null || maxHr != null) {
          setWatchMetricsOpen(true);
        }
      })
      .catch((actionError) => {
        if (cancelled) return;
        setLoadFailed(true);
        setError(
          getTrainingActionError(
            actionError,
            "No se pudo cargar el registro de esta sesión.",
          ),
        );
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingLog(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, mode, orgId, clubTimezone, loadAttempt]);

  function handleRetryLoad() {
    if (!isEditMode || loadingLog) return;
    setError(null);
    setLoadFailed(false);
    setLogMissing(false);
    setLoadingLog(true);
    setLoadAttempt((attempt) => attempt + 1);
  }

  function handleSafeClose() {
    if (submitting || submittingRef.current || deleting || deletingRef.current) {
      return;
    }
    onClose();
  }

  function revertUnsavedHealthInputs() {
    setRpe(loadedLog?.rpe ?? null);
    setAvgHeartRate(
      loadedLog?.extra?.avg_heart_rate_bpm != null
        ? String(loadedLog.extra.avg_heart_rate_bpm)
        : "",
    );
    setMaxHeartRate(
      loadedLog?.extra?.max_heart_rate_bpm != null
        ? String(loadedLog.extra.max_heart_rate_bpm)
        : "",
    );
    setFieldErrors((prev) => ({
      ...prev,
      avgHeartRate: undefined,
      maxHeartRate: undefined,
    }));
  }

  function handleCompletionChange(nextValue: string) {
    const nextCompletion = nextValue === "incomplete" ? "incomplete" : "completed";
    setCompletion(nextCompletion);
    if (nextCompletion === "incomplete") {
      setRpe(null);
    } else {
      setIncompletionReason("");
    }
  }

  function handleConsentSwitchChange(nextChecked: boolean) {
    setGrantConsentInSitu(nextChecked);
    if (!nextChecked) {
      revertUnsavedHealthInputs();
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !mode ||
      editUnavailable ||
      submitting ||
      submittingRef.current ||
      deleting ||
      deletingRef.current
    ) {
      return;
    }
    setError(null);

    const nextErrors: SessionLogFieldErrors = {};

    const trimmedDate = performedAt.trim();
    try {
      parseIsoCalendarDay(trimmedDate);
    } catch (dateError) {
      nextErrors.performedAt =
        dateError instanceof Error ? dateError.message : "Fecha inválida";
    }

    const distanceM = parseOptionalMetric(
      distanceKm,
      parseKmToMeters,
      (message) => {
        nextErrors.distanceKm = message;
      },
    );
    const durationS = parseOptionalMetric(
      duration,
      parseDurationToSeconds,
      (message) => {
        nextErrors.duration = message;
      },
    );

    const avgHr = canEnterHealthData
      ? parseOptionalHeartRate(avgHeartRate, (message) => {
          nextErrors.avgHeartRate = message;
        })
      : undefined;
    const maxHr = canEnterHealthData
      ? parseOptionalHeartRate(maxHeartRate, (message) => {
          nextErrors.maxHeartRate = message;
        })
      : undefined;

    if (
      avgHr !== undefined &&
      maxHr !== undefined &&
      !nextErrors.avgHeartRate &&
      !nextErrors.maxHeartRate &&
      maxHr < avgHr
    ) {
      nextErrors.maxHeartRate =
        "La frecuencia cardíaca máxima no puede ser menor que la media";
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    const shouldGrantConsent = !effectiveHasConsent && grantConsentInSitu;

    let editPatch: ReturnType<typeof buildUpdateSessionLogPatch> | null = null;
    if (mode.kind === "edit") {
      if (!loadedLog) {
        return;
      }
      editPatch = buildUpdateSessionLogPatch({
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
      });
      if (editPatch.kind === "error") {
        setError(editPatch.message);
        return;
      }
      if (editPatch.kind === "noop") {
        onClose();
        return;
      }
    }

    submittingRef.current = true;
    setSubmitting(true);

    try {
      let result;
      if (mode.kind === "free-with-log") {
        const extra = buildCreateExtraPayload({
          isCompleted,
          incompletionReason,
          avgHr,
          maxHr,
          canEnterHealthData,
        });
        result = await createFreeSessionWithLogAction(orgId, {
          sessionType,
          scheduledAt: trimmedDate,
          targetDistanceM: null,
          targetDurationS: null,
          targetPaceSPerKm: null,
          completed: isCompleted,
          rpe: canEnterHealthData && isCompleted ? rpe : null,
          distanceM,
          durationS,
          performedAt: trimmedDate,
          extra,
          grantHealthConsent: shouldGrantConsent,
        });
      } else if (mode.kind === "create") {
        const extra = buildCreateExtraPayload({
          isCompleted,
          incompletionReason,
          avgHr,
          maxHr,
          canEnterHealthData,
        });
        result = await createSessionLogAction(orgId, mode.session.id, {
          completed: isCompleted,
          rpe: canEnterHealthData && isCompleted ? rpe : null,
          distanceM,
          durationS,
          performedAt: trimmedDate,
          extra,
          grantHealthConsent: shouldGrantConsent,
        });
      } else {
        if (!editPatch || editPatch.kind !== "patch") {
          return;
        }
        result = await updateSessionLogAction(
          orgId,
          mode.session.id,
          editPatch.payload,
        );
      }

      if (!result.success) {
        if (result.code === HEALTH_CONSENT_REQUIRED) {
          setConsentOverrideMissing(true);
          setGrantConsentInSitu(false);
          revertUnsavedHealthInputs();
          onHealthConsentRevoked?.();
        } else if (
          result.code === SESSION_LOG_ALREADY_EXISTS ||
          result.code === SESSION_SUBSTITUTED
        ) {
          onRefreshNeeded?.();
        }
        setError(result.error);
        return;
      }

      if (shouldGrantConsent) {
        onHealthConsentGranted?.();
      }

      onSaved({
        message: copy.savedNotice,
        volumeTrend: result.data.volumeTrend,
        volumeAlertTriggered: result.data.volumeTrend?.volumeAlertTriggered ?? false,
      });
      onClose();
    } catch (actionError) {
      setError(
        getTrainingActionError(
          actionError,
          "No se pudo guardar el registro de la sesión. Inténtalo de nuevo.",
        ),
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function handleConfirmDelete() {
    if (
      !mode ||
      mode.kind !== "edit" ||
      editUnavailable ||
      deleting ||
      deletingRef.current ||
      submitting ||
      submittingRef.current
    ) {
      return;
    }

    setError(null);
    deletingRef.current = true;
    setDeleting(true);

    try {
      const result = await deleteSessionLogAction(orgId, mode.session.id);
      if (!result.success) {
        setError(result.error);
        setConfirmingDelete(false);
        return;
      }
      onDeleted();
      onClose();
    } catch (actionError) {
      setError(
        getTrainingActionError(
          actionError,
          "No se pudo eliminar el registro de la sesión. Inténtalo de nuevo.",
        ),
      );
      setConfirmingDelete(false);
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  const livePace = computeLivePaceDisplay(distanceKm, duration);
  const activeRpeDescriptor = rpe !== null ? RPE_DESCRIPTORS[rpe] : null;
  const watchMetricsId = `${formId}-watch-metrics`;
  const completionLabelId = `${formId}-completion-label`;

  return (
    <Modal
      open={open}
      onClose={handleSafeClose}
      title={copy.title}
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          {isEditMode && !confirmingDelete && !logMissing && !loadFailed && (
            <Button
              variant="destructive"
              className="w-full sm:w-auto"
              onClick={() => setConfirmingDelete(true)}
              disabled={inputsDisabled}
            >
              Eliminar registro
            </Button>
          )}

          <div className="flex flex-col-reverse gap-2 sm:ml-auto sm:flex-row sm:items-center sm:justify-end sm:gap-3">
            <Button variant="ghost" onClick={handleSafeClose} disabled={isBusy}>
              Cancelar
            </Button>
            <Button type="submit" form={formId} disabled={inputsDisabled}>
              {submitting ? "Guardando..." : copy.submitLabel}
            </Button>
          </div>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-5">
        {error && (
          <Alert variant="error">
            <div className="flex w-full flex-wrap items-center justify-between gap-3">
              <p>{error}</p>
              {loadFailed && (
                <Button
                  variant="ghost"
                  className="px-4"
                  onClick={handleRetryLoad}
                  disabled={loadingLog}
                >
                  Reintentar carga
                </Button>
              )}
            </div>
          </Alert>
        )}

        {loadingLog && (
          <Alert variant="info">
            <p>Cargando los datos registrados de esta sesión...</p>
          </Alert>
        )}

        {logMissing && (
          <Alert variant="info">
            <p>
              Este registro ya no existe. Cierra el modal y recarga la agenda para ver el
              estado actualizado.
            </p>
          </Alert>
        )}

        {confirmingDelete && (
          <div
            role="region"
            aria-label="Confirmar eliminación del registro"
            className="flex flex-col gap-3 rounded border border-rpe-max bg-surface-overlay p-4"
          >
            <p className="text-body-sm text-text-primary">
              ¿Eliminar las métricas registradas de esta sesión? La sesión volverá a estado
              pendiente.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="ghost"
                className="px-4"
                onClick={() => setConfirmingDelete(false)}
                disabled={deleting}
              >
                Mantener registro
              </Button>
              <Button
                variant="destructive"
                className="px-4"
                onClick={handleConfirmDelete}
                disabled={deleting}
              >
                {deleting ? "Eliminando..." : "Confirmar eliminación"}
              </Button>
            </div>
          </div>
        )}

        {targetSession && (
          <div className="flex flex-col gap-2 rounded border border-border-subtle bg-surface-overlay p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={targetSession.sessionType}>
                {SESSION_TYPE_LABELS[targetSession.sessionType]}
              </Badge>
              <Badge variant="neutral" className="max-w-full whitespace-normal wrap-anywhere">
                {targetSession.origin === "template" && targetSession.groupName
                  ? `Grupo · ${targetSession.groupName}`
                  : SESSION_ORIGIN_LABELS[targetSession.origin]}
              </Badge>
              <span className="font-heading text-label-badge tabular-nums text-text-secondary">
                {formatScheduleDateLabel(targetSession.scheduledDate, defaultDate)}
              </span>
            </div>
            <p className="text-body-sm text-text-secondary">
              <span className="font-heading text-label-caps uppercase text-text-muted">
                Objetivo del plan:{" "}
              </span>
              <span className="font-medium tabular-nums text-text-primary">
                {formatSessionMetrics(targetSession)}
              </span>
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {isFreeWithLog && (
            <FormField label="Tipo de sesión" htmlFor={`${formId}-type`}>
              <Select
                id={`${formId}-type`}
                value={sessionType}
                onChange={(event) =>
                  setSessionType(event.target.value as SessionType)
                }
                options={SESSION_TYPE_OPTIONS}
                disabled={isBusy}
              />
            </FormField>
          )}

          <FormField
            label="Fecha de realización"
            htmlFor={`${formId}-performed-at`}
            error={fieldErrors.performedAt}
          >
            <Input
              id={`${formId}-performed-at`}
              type="date"
              value={performedAt}
              onChange={(event) => {
                setPerformedAt(event.target.value);
                if (fieldErrors.performedAt) {
                  setFieldErrors((prev) => ({ ...prev, performedAt: undefined }));
                }
              }}
              disabled={inputsDisabled}
              required
            />
          </FormField>
        </div>

        <div className="flex flex-col gap-2">
          <span
            id={completionLabelId}
            className="font-heading text-label-caps uppercase text-text-secondary"
          >
            Estado de finalización
          </span>
          <RadioGroup
            aria-labelledby={completionLabelId}
            variant="card"
            orientation="horizontal"
            value={completion}
            onValueChange={handleCompletionChange}
            disabled={inputsDisabled}
            options={COMPLETION_OPTIONS}
          />
        </div>

        {!isCompleted && (
          <FormField
            label="Motivo de no finalización (opcional)"
            htmlFor={`${formId}-incompletion-reason`}
          >
            <Select
              id={`${formId}-incompletion-reason`}
              placeholder="Selecciona un motivo"
              value={incompletionReason}
              onChange={(event) =>
                setIncompletionReason(event.target.value as IncompletionReason | "")
              }
              options={INCOMPLETION_REASON_OPTIONS}
              disabled={inputsDisabled}
            />
          </FormField>
        )}

        {!effectiveHasConsent && (
          <div className="flex flex-col gap-3 rounded border border-border-subtle bg-surface-overlay p-4">
            <Alert variant="info">
              <div className="flex flex-col gap-1">
                <p>
                  El RPE y la frecuencia cardíaca son datos de salud opcionales. Sin tu
                  consentimiento explícito puedes guardar igualmente si completaste la
                  sesión, la distancia y el tiempo.
                </p>
                <Link
                  href="/settings"
                  className="w-fit font-medium text-volt underline underline-offset-4 hover:opacity-90"
                >
                  Gestionar consentimiento en Ajustes
                </Link>
              </div>
            </Alert>

            <Switch
              label="Otorgar consentimiento de salud ahora"
              description="Desbloquea el selector de RPE (1–10) y las métricas cardíacas al guardar este registro."
              checked={grantConsentInSitu}
              onCheckedChange={handleConsentSwitchChange}
              disabled={inputsDisabled}
            />
          </div>
        )}

        {isCompleted && (
          <section
            aria-labelledby={`${formId}-rpe-heading`}
            className="flex flex-col gap-3 rounded border border-border-subtle bg-surface-overlay/50 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <h3
                  id={`${formId}-rpe-heading`}
                  className="font-heading text-label-caps uppercase text-text-secondary"
                >
                  Percepción del esfuerzo (RPE · Escala Borg modificada)
                </h3>
                <p className="text-body-sm text-text-muted">
                  Orientación: rodajes suaves {RPE_GUIDANCE.easyRuns.min}–
                  {RPE_GUIDANCE.easyRuns.max} · sesiones duras{" "}
                  {RPE_GUIDANCE.hardSessions.min}–{RPE_GUIDANCE.hardSessions.max}
                </p>
              </div>

              {rpe !== null && activeRpeDescriptor && (
                <div className="flex items-center gap-2">
                  <RpeBadge value={rpe} shape="pill" />
                  <span className="font-heading text-body-sm font-semibold text-text-primary">
                    {activeRpeDescriptor.label}
                  </span>
                </div>
              )}
            </div>

            <RpeSelector
              aria-labelledby={`${formId}-rpe-heading`}
              value={rpe}
              onChange={setRpe}
              disabled={!canEnterHealthData || inputsDisabled}
            />

            {activeRpeDescriptor ? (
              <p className="text-body-sm text-text-secondary">
                {activeRpeDescriptor.guidance}
              </p>
            ) : (
              <p className="flex items-center gap-1.5 text-body-sm text-text-muted">
                {!canEnterHealthData && (
                  <Icon name="lock" size={14} className="shrink-0" />
                )}
                <span>
                  {canEnterHealthData
                    ? "Selecciona un valor del 1 al 10 o déjalo sin marcar si prefieres no registrar RPE."
                    : "Activa el consentimiento de salud arriba para desbloquear el selector de RPE."}
                </span>
              </p>
            )}
          </section>
        )}

        <fieldset className="min-w-0 border-0 p-0">
          <legend className="mb-3 font-heading text-label-caps uppercase text-text-secondary">
            Métricas reales (opcionales)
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
                placeholder={
                  targetSession?.targetDistanceM != null
                    ? `Plan: ${formatMetersToKm(targetSession.targetDistanceM)}`
                    : "Ej. 10.5"
                }
                value={distanceKm}
                onChange={(event) => {
                  setDistanceKm(event.target.value);
                  if (fieldErrors.distanceKm) {
                    setFieldErrors((prev) => ({ ...prev, distanceKm: undefined }));
                  }
                }}
                disabled={inputsDisabled}
              />
            </FormField>

            <FormField
              label="Tiempo (hh:mm:ss)"
              htmlFor={`${formId}-duration`}
              error={fieldErrors.duration}
            >
              <Input
                id={`${formId}-duration`}
                placeholder={
                  targetSession?.targetDurationS != null
                    ? `Plan: ${formatSecondsToDuration(targetSession.targetDurationS)}`
                    : "Ej. 48:30 o 1:05:00"
                }
                value={duration}
                onChange={(event) => {
                  setDuration(event.target.value);
                  if (fieldErrors.duration) {
                    setFieldErrors((prev) => ({ ...prev, duration: undefined }));
                  }
                }}
                disabled={inputsDisabled}
              />
            </FormField>

            <div className="flex flex-col justify-between rounded border border-border-subtle bg-surface-overlay px-3 py-2.5">
              <span className="font-heading text-label-caps uppercase text-text-secondary">
                Ritmo medio
              </span>
              <span
                aria-live="polite"
                className="font-heading text-headline-md tabular-nums text-session-rodaje"
              >
                {livePace ? `${livePace} /km` : "—"}
              </span>
            </div>
          </div>
        </fieldset>

        <div className="rounded border border-border-subtle bg-surface-overlay/40">
          <button
            type="button"
            aria-expanded={watchMetricsOpen}
            aria-controls={watchMetricsId}
            onClick={() => setWatchMetricsOpen((prev) => !prev)}
            className="flex min-h-11 w-full items-center justify-between gap-2 px-4 py-3 text-left font-heading text-body-sm font-semibold text-text-primary hover:text-volt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-volt"
          >
            <span className="flex items-center gap-2">
              <Icon name="clock" size={16} className="text-text-secondary" />
              <span>Métricas de reloj (opcionales)</span>
            </span>
            <Icon
              name="chevron-down"
              size={18}
              className={
                watchMetricsOpen
                  ? "rotate-180 text-text-secondary transition-transform motion-reduce:transition-none"
                  : "text-text-secondary transition-transform motion-reduce:transition-none"
              }
            />
          </button>

          {watchMetricsOpen && (
            <div
              id={watchMetricsId}
              className="flex flex-col gap-3 border-t border-border-subtle p-4"
            >
              {!canEnterHealthData && (
                <p className="flex items-center gap-1.5 text-body-sm text-text-muted">
                  <Icon name="lock" size={14} className="shrink-0" />
                  <span>
                    Las métricas cardíacas requieren consentimiento de salud activo.
                  </span>
                </p>
              )}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField
                  label="FC media (ppm)"
                  htmlFor={`${formId}-avg-hr`}
                  error={fieldErrors.avgHeartRate}
                >
                  <Input
                    id={`${formId}-avg-hr`}
                    inputMode="numeric"
                    placeholder="Ej. 152"
                    value={avgHeartRate}
                    onChange={(event) => {
                      setAvgHeartRate(event.target.value);
                      if (fieldErrors.avgHeartRate) {
                        setFieldErrors((prev) => ({
                          ...prev,
                          avgHeartRate: undefined,
                        }));
                      }
                    }}
                    disabled={!canEnterHealthData || inputsDisabled}
                  />
                </FormField>

                <FormField
                  label="FC máxima (ppm)"
                  htmlFor={`${formId}-max-hr`}
                  error={fieldErrors.maxHeartRate}
                >
                  <Input
                    id={`${formId}-max-hr`}
                    inputMode="numeric"
                    placeholder="Ej. 178"
                    value={maxHeartRate}
                    onChange={(event) => {
                      setMaxHeartRate(event.target.value);
                      if (fieldErrors.maxHeartRate) {
                        setFieldErrors((prev) => ({
                          ...prev,
                          maxHeartRate: undefined,
                        }));
                      }
                    }}
                    disabled={!canEnterHealthData || inputsDisabled}
                  />
                </FormField>
              </div>
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
}
