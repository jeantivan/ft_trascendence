export type RequestExportOtpResult =
  | { success: true }
  | { success: false; error: string; retryAfterSeconds?: number };

export type SubmitExportResult =
  | { success: true; exportId: string }
  | { success: false; error: string; reason: "invalid_code" | "already_active" | "error" };

export type FetchExportStatusResult =
  | { found: true; status: "pending" | "ready" | "failed"; expiresAt: string | null }
  | { found: false; error?: string };

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : undefined;
}

async function safeFetch(url: string, init?: RequestInit): Promise<Response | null> {
  try {
    return await fetch(url, init);
  } catch {
    return null;
  }
}

export async function requestExportOtp(): Promise<RequestExportOtpResult> {
  const response = await safeFetch("/api/gdpr/export/otp", { method: "POST" });
  if (!response) {
    return { success: false, error: "Error de conexión. Inténtalo de nuevo." };
  }
  if (response.status === 204 || response.ok) {
    return { success: true };
  }
  const retryAfterSeconds = parseRetryAfter(response.headers.get("Retry-After"));
  if (response.status === 429) {
    const error =
      retryAfterSeconds && retryAfterSeconds > 60
        ? "Has alcanzado el límite de códigos por hora. Inténtalo más tarde."
        : "Ya se envió un código hace poco. Espera antes de pedir otro.";
    return { success: false, error, retryAfterSeconds };
  }
  if (response.status === 503) {
    return {
      success: false,
      error: "No se pudo enviar el código. Espera un minuto antes de reintentarlo.",
      retryAfterSeconds: retryAfterSeconds ?? 60,
    };
  }
  return { success: false, error: "No se pudo enviar el código. Inténtalo más tarde." };
}

export async function submitExportRequest(otp: string): Promise<SubmitExportResult> {
  const response = await safeFetch("/api/gdpr/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ otp }),
  });
  if (!response) {
    return { success: false, reason: "error", error: "Error de conexión. Inténtalo de nuevo." };
  }
  if (response.status === 202 || response.ok) {
    try {
      const data = (await response.json()) as { export_id?: unknown };
      if (typeof data.export_id === "string" && data.export_id.length > 0) {
        return { success: true, exportId: data.export_id };
      }
    } catch {
      return { success: false, reason: "error", error: "Respuesta inesperada del servidor." };
    }
    return { success: false, reason: "error", error: "Respuesta inesperada del servidor." };
  }
  if (response.status === 403 || response.status === 400) {
    return { success: false, reason: "invalid_code", error: "Código no válido o caducado." };
  }
  if (response.status === 409) {
    return {
      success: false,
      reason: "already_active",
      error: "Ya tienes una exportación activa. Revisa tu correo electrónico o espera a que caduque.",
    };
  }
  return { success: false, reason: "error", error: "No se pudo solicitar la exportación." };
}

export async function fetchExportStatus(exportId: string): Promise<FetchExportStatusResult> {
  const response = await safeFetch(`/api/gdpr/export/${exportId}`, { method: "GET" });
  if (!response) {
    return { found: false, error: "No se pudo comprobar el estado." };
  }
  if (response.status === 404) {
    return { found: false };
  }
  if (!response.ok) {
    return { found: false, error: "No se pudo comprobar el estado." };
  }
  try {
    const data = (await response.json()) as { status?: unknown; expires_at?: unknown };
    if (data.status === "pending" || data.status === "ready" || data.status === "failed") {
      return {
        found: true,
        status: data.status,
        expiresAt: typeof data.expires_at === "string" ? data.expires_at : null,
      };
    }
  } catch {
    return { found: false, error: "Respuesta inesperada del servidor." };
  }
  return { found: false, error: "Respuesta inesperada del servidor." };
}
