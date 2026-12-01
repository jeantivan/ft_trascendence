"use client";

import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/Input";
import {
  fetchExportStatus,
  requestExportOtp,
  submitExportRequest,
  type FetchExportStatusResult,
} from "./export-api";

const CODE_LENGTH = 6;
const COOLDOWN_SECONDS = 60;
const POLL_INTERVAL_MS = 2000;

export interface ExportViewState {
  id: string;
  status: "pending" | "ready" | "failed";
  expiresAt: Date | string | null;
}

interface ExportDataSectionProps {
  initialExport?: ExportViewState | null;
}

type OtpFeedback = { kind: "sent" } | { kind: "error"; message: string };

const STATUS_BADGE: Record<ExportViewState["status"], { variant: BadgeVariant; label: string }> = {
  pending: { variant: "warning", label: "Pendiente" },
  ready: { variant: "success", label: "Lista" },
  failed: { variant: "destructive", label: "Fallida" },
};

function formatCooldown(seconds: number): string {
  if (seconds > 60) return `${Math.ceil(seconds / 60)} min`;
  return `${seconds} s`;
}

function formatExpiry(expiresAt: Date | string | null): string | null {
  if (!expiresAt) return null;
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) return null;
  const formatted = new Intl.DateTimeFormat("es-ES", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(date);
  return `${formatted} UTC`;
}

export function ExportDataSection({ initialExport = null }: ExportDataSectionProps) {
  const [exportState, setExportState] = useState<ExportViewState | null>(initialExport);
  const [otpFeedback, setOtpFeedback] = useState<OtpFeedback | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [code, setCode] = useState("");
  const [isRequesting, setIsRequesting] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const submitLockRef = useRef(false);

  const pendingExportId = exportState?.status === "pending" ? exportState.id : null;

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  function applyStatusResult(exportId: string, result: FetchExportStatusResult) {
    if (!result.found) {
      if (result.error) {
        setStatusError(result.error);
      } else {
        setStatusError(null);
        setExportState(null);
      }
      return;
    }
    setStatusError(null);
    setExportState((current) => {
      if (current?.id === exportId && current.status === result.status && result.status === "pending") {
        return current;
      }
      return { id: exportId, status: result.status, expiresAt: result.expiresAt };
    });
  }

  useEffect(() => {
    if (!pendingExportId) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      const result = await fetchExportStatus(pendingExportId);
      if (cancelled) return;
      applyStatusResult(pendingExportId, result);
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [pendingExportId]);

  const busy = isRequesting || isSubmitting;
  const showOtpForm = exportState === null || exportState.status === "failed";
  const badge = exportState ? STATUS_BADGE[exportState.status] : null;
  const expiryText = exportState?.status === "ready" ? formatExpiry(exportState.expiresAt) : null;

  async function handleRequestCode() {
    if (busy || cooldown > 0) return;
    setIsRequesting(true);
    setSubmitError(null);
    try {
      const result = await requestExportOtp();
      if (result.success) {
        setOtpFeedback({ kind: "sent" });
        setCooldown(COOLDOWN_SECONDS);
        return;
      }
      setOtpFeedback({ kind: "error", message: result.error });
      if (result.retryAfterSeconds) setCooldown(result.retryAfterSeconds);
    } finally {
      setIsRequesting(false);
    }
  }

  async function handleSubmitExport(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitLockRef.current || busy || code.length !== CODE_LENGTH) return;
    submitLockRef.current = true;
    setIsSubmitting(true);
    setSubmitError(null);
    setStatusError(null);
    try {
      const result = await submitExportRequest(code);
      if (!result.success) {
        setSubmitError(result.error);
        return;
      }
      setCode("");
      setOtpFeedback(null);
      setExportState({ id: result.exportId, status: "pending", expiresAt: null });
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  }

  async function handleRefreshStatus() {
    if (!pendingExportId || isRefreshing) return;
    setIsRefreshing(true);
    try {
      const result = await fetchExportStatus(pendingExportId);
      applyStatusResult(pendingExportId, result);
    } finally {
      setIsRefreshing(false);
    }
  }

  return (
    <Card as="section" aria-labelledby="gdpr-export-title" className="flex flex-col gap-4">
      <div className="flex flex-col justify-between gap-3 border-b border-border-subtle pb-4 sm:flex-row sm:items-start">
        <div>
          <h2 id="gdpr-export-title" className="font-heading text-headline-md text-text-primary">
            Derechos GDPR · Exportación de datos
          </h2>
          <p className="mt-1 text-body-sm text-text-secondary">
            Solicita una copia de tus datos personales, sesiones y actividad en formato ZIP. Por seguridad,
            el enlace de descarga se envía únicamente a tu correo electrónico.
          </p>
        </div>
        {badge && (
          <Badge variant={badge.variant} className="w-fit">
            {badge.label}
          </Badge>
        )}
      </div>

      {exportState?.status === "pending" && (
        <div className="flex flex-col gap-3">
          <Alert variant="info">
            Estamos preparando tu exportación. En cuanto esté lista te enviaremos el enlace de descarga por
            correo electrónico.
          </Alert>
          {statusError && <Alert variant="error">{statusError}</Alert>}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="ghost" disabled={isRefreshing} onClick={handleRefreshStatus}>
              {isRefreshing ? "Actualizando…" : "Actualizar estado"}
            </Button>
          </div>
        </div>
      )}

      {exportState?.status === "ready" && (
        <Alert variant="success">
          Tu exportación está lista. Revisa tu correo electrónico para descargar el ZIP
          {expiryText ? ` (el enlace caduca el ${expiryText})` : ""}.
        </Alert>
      )}

      {exportState?.status === "failed" && (
        <Alert variant="error">
          No se pudo completar la exportación anterior. Puedes solicitar una nueva con otro código.
        </Alert>
      )}

      {showOtpForm && (
        <>
          <div className="flex flex-col gap-2">
            <Button onClick={handleRequestCode} disabled={busy || cooldown > 0}>
              {isRequesting
                ? "Enviando…"
                : cooldown > 0
                  ? `Reenviar en ${formatCooldown(cooldown)}`
                  : "Enviar código"}
            </Button>
            {otpFeedback?.kind === "sent" && (
              <Alert variant="info">Te hemos enviado un código a tu correo. Caduca en 10 minutos.</Alert>
            )}
            {otpFeedback?.kind === "error" && <Alert variant="error">{otpFeedback.message}</Alert>}
          </div>

          <form onSubmit={handleSubmitExport} className="flex flex-col gap-4">
            <FormField label="Código de confirmación" htmlFor="export-data-code">
              <Input
                id="export-data-code"
                name="code"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH))}
                disabled={busy}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={CODE_LENGTH}
              />
            </FormField>
            {submitError && <Alert variant="error">{submitError}</Alert>}
            <Button type="submit" disabled={busy || code.length !== CODE_LENGTH}>
              {isSubmitting ? "Solicitando…" : "Exportar datos (ZIP)"}
            </Button>
          </form>
        </>
      )}
    </Card>
  );
}
