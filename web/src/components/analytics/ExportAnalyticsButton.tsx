"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import {
  type AnalyticsExportFormat,
  type AnalyticsFilters,
  buildAnalyticsExportHref,
} from "@/lib/analytics/filters";

export type ExportAnalyticsButtonProps = {
  orgId: string;
  athleteId?: string;
  filters: AnalyticsFilters;
};

function getExportErrorMessage(status: number): string {
  switch (status) {
    case 400:
      return "Los filtros seleccionados no son válidos para exportar.";
    case 401:
      return "Tu sesión ha expirado. Vuelve a iniciar sesión para exportar.";
    case 403:
      return "No tienes permisos para exportar estas métricas.";
    case 404:
      return "No se encontraron métricas disponibles para exportar.";
    default:
      return "No se pudo completar la exportación. Inténtalo de nuevo.";
  }
}

function extractDownloadFilename(
  contentDisposition: string | null,
  format: AnalyticsExportFormat,
): string {
  if (contentDisposition) {
    const match = /filename="([a-zA-Z0-9._-]+)"/.exec(contentDisposition);
    if (match?.[1]) {
      return match[1];
    }
  }
  return `stridesync-analytics.${format}`;
}

/**
 * Client buttons to download dashboard analytics as CSV or JSON via fetch + Blob.
 * Disables both buttons while a download is in progress (rule 1 of #238).
 */
export function ExportAnalyticsButton({
  orgId,
  athleteId,
  filters,
}: ExportAnalyticsButtonProps) {
  const [pendingFormat, setPendingFormat] = useState<AnalyticsExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleExport(format: AnalyticsExportFormat) {
    if (pendingFormat !== null) {
      return;
    }

    setPendingFormat(format);
    setError(null);

    try {
      const href = buildAnalyticsExportHref({
        orgId,
        format,
        athleteId,
        filters,
      });

      const response = await fetch(href, {
        method: "GET",
        credentials: "same-origin",
      });

      if (!response.ok) {
        setError(getExportErrorMessage(response.status));
        return;
      }

      const blob = await response.blob();
      const filename = extractDownloadFilename(
        response.headers.get("Content-Disposition"),
        format,
      );
      const objectUrl = URL.createObjectURL(blob);

      try {
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = filename;
        link.style.display = "none";
        document.body.appendChild(link);
        try {
          link.click();
        } finally {
          document.body.removeChild(link);
        }
      } finally {
        setTimeout(() => {
          URL.revokeObjectURL(objectUrl);
        }, 0);
      }
    } catch {
      setError("No se pudo conectar con el servidor para descargar el archivo.");
    } finally {
      setPendingFormat(null);
    }
  }

  const isBusy = pendingFormat !== null;

  return (
    <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:items-end">
      <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
        <Button
          variant="ghost"
          size="sm"
          className="w-full sm:w-auto"
          disabled={isBusy}
          onClick={() => void handleExport("csv")}
        >
          {pendingFormat === "csv" ? "Exportando CSV..." : "Exportar CSV"}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="w-full sm:w-auto"
          disabled={isBusy}
          onClick={() => void handleExport("json")}
        >
          {pendingFormat === "json" ? "Exportando JSON..." : "Exportar JSON"}
        </Button>
      </div>
      {error && <Alert variant="error">{error}</Alert>}
    </div>
  );
}
