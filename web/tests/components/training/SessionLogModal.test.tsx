import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionLogModal } from "@/components/training/SessionLogModal";
import {
  HEALTH_CONSENT_REQUIRED,
  SESSION_LOG_ALREADY_EXISTS,
  SESSION_SUBSTITUTED,
} from "@/lib/training/errors";
import type { ScheduleSessionItem } from "@/lib/training/queries";
import {
  createFreeSessionWithLogAction,
  createSessionLogAction,
  deleteSessionLogAction,
  getSessionLogAction,
  updateSessionLogAction,
} from "@/lib/training/actions";

vi.mock("@/lib/training/actions", () => ({
  createSessionLogAction: vi.fn(),
  updateSessionLogAction: vi.fn(),
  deleteSessionLogAction: vi.fn(),
  createFreeSessionWithLogAction: vi.fn(),
  getSessionLogAction: vi.fn(),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

const ORG_ID = "11111111-1111-4111-8111-111111111111";

const PLANNED_SESSION: ScheduleSessionItem = {
  id: "sess-planned-1",
  orgId: ORG_ID,
  origin: "template",
  sessionType: "cuestas",
  targetDistanceM: 10500,
  targetDurationS: 2940,
  targetPaceSPerKm: 280,
  scheduledDate: "2026-11-24",
  groupId: "grp-1",
  groupName: "Grupo Trail",
  athleteId: null,
  athleteLabel: null,
  customizesSessionId: null,
  athleteStatus: "pending",
  hasLogs: false,
  loggedAthleteIds: [],
  customizedAthleteIds: [],
  hasActiveEvent: false,
};

const LOGGED_SESSION: ScheduleSessionItem = {
  ...PLANNED_SESSION,
  id: "sess-logged-1",
  athleteStatus: "completed",
  hasLogs: true,
};

describe("SessionLogModal (#144)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("precarga objetivos, calcula ritmo medio en vivo, muestra descriptores RPE y crea SessionLog completo con métricas de reloj", async () => {
    vi.mocked(createSessionLogAction).mockResolvedValue({
      success: true,
      data: {
        log: {} as never,
        volumeTrend: {
          currentWeekMeters: 10500,
          previousWeekMeters: 10000,
          deltaPercent: 5,
          volumeAlertTriggered: false,
        },
        volumeAlertCrossed: false,
      },
    });
    const onSaved = vi.fn();
    const onClose = vi.fn();

    render(
      <SessionLogModal
        open
        orgId={ORG_ID}
        mode={{ kind: "create", session: PLANNED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent
        onClose={onClose}
        onSaved={onSaved}
        onDeleted={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: /registrar métricas de sesión/i });
    expect(within(dialog).getByText("Cuestas")).toBeInTheDocument();
    expect(within(dialog).getByText(/Grupo · Grupo Trail/)).toBeInTheDocument();
    expect(within(dialog).getByText(/10\.5 km · 4:40 \/km · 49:00/)).toBeInTheDocument();

    // Ritmo medio en vivo: 10.5 km en 48:30 -> 2910s / 10.5 = 277.14 -> 4:37 /km
    fireEvent.change(within(dialog).getByLabelText(/distancia/i), {
      target: { value: "10.5" },
    });
    fireEvent.change(within(dialog).getByLabelText(/tiempo/i), {
      target: { value: "00:48:30" },
    });
    expect(within(dialog).getByText("4:37 /km")).toBeInTheDocument();

    // Selector RPE + RpeBadge + descriptor Borg modificada
    fireEvent.click(within(dialog).getByRole("radio", { name: /RPE 8/i }));
    expect(within(dialog).getByLabelText("RPE 8")).toBeInTheDocument();
    expect(within(dialog).getByText("Muy duro")).toBeInTheDocument();
    expect(within(dialog).getByText(/bloques cortos/i)).toBeInTheDocument();

    // Bloque desplegable de métricas de reloj + validación FC máxima >= FC media
    fireEvent.click(within(dialog).getByRole("button", { name: /métricas de reloj/i }));
    fireEvent.change(within(dialog).getByLabelText(/fc media/i), {
      target: { value: "165" },
    });
    fireEvent.change(within(dialog).getByLabelText(/fc máxima/i), {
      target: { value: "150" },
    });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar métricas/i }));
    });
    expect(
      within(dialog).getByText(/frecuencia cardíaca máxima no puede ser menor/i),
    ).toBeInTheDocument();
    expect(createSessionLogAction).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText(/fc máxima/i), {
      target: { value: "184" },
    });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar métricas/i }));
    });

    expect(createSessionLogAction).toHaveBeenCalledWith(ORG_ID, PLANNED_SESSION.id, {
      completed: true,
      rpe: 8,
      distanceM: 10500,
      durationS: 2910,
      performedAt: "2026-11-24",
      extra: { avg_heart_rate_bpm: 165, max_heart_rate_bpm: 184 },
      grantHealthConsent: false,
    });
    expect(onSaved).toHaveBeenCalledWith({
      message: "Métricas de sesión registradas correctamente.",
      volumeTrend: {
        currentWeekMeters: 10500,
        previousWeekMeters: 10000,
        deltaPercent: 5,
        volumeAlertTriggered: false,
      },
      volumeAlertTriggered: false,
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("valida en cliente fecha, distancia, duración y rangos de frecuencia cardíaca", async () => {
    render(
      <SessionLogModal
        open
        orgId={ORG_ID}
        mode={{ kind: "create", session: PLANNED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog");
    const form = within(dialog).getByLabelText(/fecha de realización/i).closest("form")!;

    fireEvent.change(within(dialog).getByLabelText(/fecha de realización/i), {
      target: { value: "1960-01-01" },
    });
    fireEvent.change(within(dialog).getByLabelText(/distancia/i), {
      target: { value: "abc" },
    });
    fireEvent.change(within(dialog).getByLabelText(/tiempo/i), {
      target: { value: "99:99:99" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /métricas de reloj/i }));
    fireEvent.change(within(dialog).getByLabelText(/fc media/i), {
      target: { value: "25" },
    });
    fireEvent.change(within(dialog).getByLabelText(/fc máxima/i), {
      target: { value: "260" },
    });

    await act(async () => {
      fireEvent.submit(form);
    });

    expect(within(dialog).getByText(/1970/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/distancia en km inválida/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/duración inválida/i)).toBeInTheDocument();
    expect(within(dialog).getAllByText(/entre 30 y 250 ppm/i)).toHaveLength(2);
    expect(createSessionLogAction).not.toHaveBeenCalled();

    // FC no entera también se rechaza
    fireEvent.change(within(dialog).getByLabelText(/fc media/i), {
      target: { value: "150.5" },
    });
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(within(dialog).getByText(/entero entre 30 y 250 ppm/i)).toBeInTheDocument();
  });

  it("habilita el motivo de no finalización y limpia RPE al marcar la sesión como No completada", async () => {
    vi.mocked(createSessionLogAction).mockResolvedValue({
      success: true,
      data: { log: {} as never, volumeTrend: null, volumeAlertCrossed: false },
    });

    render(
      <SessionLogModal
        open
        orgId={ORG_ID}
        mode={{ kind: "create", session: PLANNED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /RPE 6/i }));
    fireEvent.click(within(dialog).getByRole("radio", { name: "No completada" }));

    expect(within(dialog).queryByRole("radio", { name: /RPE 6/i })).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/motivo de no finalización/i), {
      target: { value: "time_constraints" },
    });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar métricas/i }));
    });

    expect(createSessionLogAction).toHaveBeenCalledWith(ORG_ID, PLANNED_SESSION.id, {
      completed: false,
      rpe: null,
      distanceM: null,
      durationS: null,
      performedAt: "2026-11-24",
      extra: { incompletion_reason: "time_constraints" },
      grantHealthConsent: false,
    });
  });

  it("permite guardar sin RPE cuando no hay consentimiento y también otorgarlo in-situ con Switch", async () => {
    vi.mocked(createSessionLogAction).mockResolvedValue({
      success: true,
      data: { log: {} as never, volumeTrend: null, volumeAlertCrossed: false },
    });
    const onHealthConsentGranted = vi.fn();

    const { rerender } = render(
      <SessionLogModal
        open
        orgId={ORG_ID}
        mode={{ kind: "create", session: PLANNED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent={false}
        onClose={vi.fn()}
        onHealthConsentGranted={onHealthConsentGranted}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("link", { name: /ajustes/i })).toHaveAttribute(
      "href",
      "/settings",
    );
    expect(within(dialog).getByRole("radio", { name: /RPE 5/i })).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText(/distancia/i), {
      target: { value: "5" },
    });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar métricas/i }));
    });

    expect(createSessionLogAction).toHaveBeenLastCalledWith(ORG_ID, PLANNED_SESSION.id, {
      completed: true,
      rpe: null,
      distanceM: 5000,
      durationS: null,
      performedAt: "2026-11-24",
      extra: null,
      grantHealthConsent: false,
    });
    expect(onHealthConsentGranted).not.toHaveBeenCalled();

    rerender(
      <SessionLogModal
        open
        key="second"
        orgId={ORG_ID}
        mode={{ kind: "create", session: PLANNED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent={false}
        onClose={vi.fn()}
        onHealthConsentGranted={onHealthConsentGranted}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const dialog2 = screen.getByRole("dialog");
    const consentSwitch = within(dialog2).getByRole("switch", {
      name: /otorgar consentimiento de salud ahora/i,
    });

    fireEvent.click(consentSwitch);
    expect(within(dialog2).getByRole("radio", { name: /RPE 7/i })).not.toBeDisabled();
    fireEvent.click(within(dialog2).getByRole("radio", { name: /RPE 7/i }));

    fireEvent.click(consentSwitch);
    expect(within(dialog2).getByRole("radio", { name: /RPE 7/i })).toBeDisabled();
    expect(
      within(dialog2).getByRole("radio", { name: /RPE 7/i }),
    ).toHaveAttribute("aria-checked", "false");

    fireEvent.click(consentSwitch);
    fireEvent.click(within(dialog2).getByRole("radio", { name: /RPE 4/i }));

    await act(async () => {
      fireEvent.click(within(dialog2).getByRole("button", { name: /guardar métricas/i }));
    });

    expect(createSessionLogAction).toHaveBeenLastCalledWith(ORG_ID, PLANNED_SESSION.id, {
      completed: true,
      rpe: 4,
      distanceM: null,
      durationS: null,
      performedAt: "2026-11-24",
      extra: null,
      grantHealthConsent: true,
    });
    expect(onHealthConsentGranted).toHaveBeenCalledTimes(1);
  });

  it("hidrata el registro existente en edición, envía solo campos modificados (diff mínimo) y limpia opcionales con null", async () => {
    vi.mocked(getSessionLogAction).mockResolvedValue({
      success: true,
      data: {
        id: "log-1",
        sessionId: LOGGED_SESSION.id,
        athleteId: "ath-1",
        completed: true,
        rpe: 7,
        distanceM: 10000,
        durationS: 3000,
        // 23:30 UTC el 24 nov -> 25 nov en Europe/Madrid
        performedAt: new Date("2026-11-24T23:30:00.000Z"),
        extra: { avg_heart_rate_bpm: 155 },
      },
    });
    vi.mocked(updateSessionLogAction).mockResolvedValue({
      success: true,
      data: {
        log: {} as never,
        volumeTrend: {
          currentWeekMeters: 12000,
          previousWeekMeters: 10000,
          deltaPercent: 20,
          volumeAlertTriggered: true,
        },
        // Even when this specific save did not cross the threshold for notifications,
        // the modal reads volumeTrend.volumeAlertTriggered so the Athlete still sees the banner.
        volumeAlertCrossed: false,
      },
    });

    const onSaved = vi.fn();
    render(
      <SessionLogModal
        open
        orgId={ORG_ID}
        mode={{ kind: "edit", session: LOGGED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent
        onClose={vi.fn()}
        onSaved={onSaved}
        onDeleted={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: /editar métricas de sesión/i });
    expect(await within(dialog).findByDisplayValue("10")).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/fecha de realización/i)).toHaveValue("2026-11-25");
    expect(within(dialog).getByLabelText(/tiempo/i)).toHaveValue("50:00");
    expect(within(dialog).getByRole("radio", { name: /RPE 7/i })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(dialog).getByLabelText(/fc media/i)).toHaveValue("155");

    // Actualizar distancia a 12 km, borrar duración a null, borrar FC media y cambiar RPE a 9
    // Sin tocar completed ni performedAt -> no deben enviarse en el patch
    fireEvent.change(within(dialog).getByLabelText(/distancia/i), {
      target: { value: "12" },
    });
    fireEvent.change(within(dialog).getByLabelText(/tiempo/i), {
      target: { value: "" },
    });
    fireEvent.change(within(dialog).getByLabelText(/fc media/i), {
      target: { value: "" },
    });
    fireEvent.click(within(dialog).getByRole("radio", { name: /RPE 9/i }));

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar cambios/i }));
    });

    expect(updateSessionLogAction).toHaveBeenCalledWith(ORG_ID, LOGGED_SESSION.id, {
      rpe: 9,
      distanceM: 12000,
      durationS: null,
      extra: null,
    });
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ volumeAlertTriggered: true }),
    );
  });

  it("al editar solo el RPE omite completed/distanceM/performedAt para no reemitir VOLUME_ALERT ni truncar horas, y si no hay cambios cierra sin llamar al servidor", async () => {
    vi.mocked(getSessionLogAction).mockResolvedValue({
      success: true,
      data: {
        id: "log-rpe-only",
        sessionId: LOGGED_SESSION.id,
        athleteId: "ath-1",
        completed: true,
        rpe: 6,
        distanceM: 10000,
        durationS: 3000,
        performedAt: new Date("2026-11-24T17:45:00.000Z"),
        extra: null,
      },
    });
    vi.mocked(updateSessionLogAction).mockResolvedValue({
      success: true,
      data: { log: {} as never, volumeTrend: null, volumeAlertCrossed: false },
    });

    const onClose = vi.fn();
    const { rerender } = render(
      <SessionLogModal
        open
        orgId={ORG_ID}
        mode={{ kind: "edit", session: LOGGED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent
        onClose={onClose}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByDisplayValue("10")).toBeInTheDocument();

    // 1. Guardar sin cambios cierra directamente sin llamar a updateSessionLogAction
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar cambios/i }));
    });
    expect(updateSessionLogAction).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    // 2. Cambiar únicamente RPE envía solo { rpe: 8 }
    rerender(
      <SessionLogModal
        open
        key="rpe-only"
        orgId={ORG_ID}
        mode={{ kind: "edit", session: LOGGED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent
        onClose={onClose}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const dialog2 = screen.getByRole("dialog");
    expect(await within(dialog2).findByDisplayValue("10")).toBeInTheDocument();
    fireEvent.click(within(dialog2).getByRole("radio", { name: /RPE 8/i }));

    await act(async () => {
      fireEvent.click(within(dialog2).getByRole("button", { name: /guardar cambios/i }));
    });

    expect(updateSessionLogAction).toHaveBeenCalledWith(ORG_ID, LOGGED_SESSION.id, {
      rpe: 8,
    });
  });

  it("bloquea el formulario si falla la carga en edición (evitando sobrescribir con nulls) y permite reintentar", async () => {
    vi.mocked(getSessionLogAction)
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce({
        success: false,
        error: "Error temporal al leer el registro",
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          id: "log-recovered",
          sessionId: LOGGED_SESSION.id,
          athleteId: "ath-1",
          completed: true,
          rpe: 5,
          distanceM: 7000,
          durationS: 2100,
          performedAt: new Date("2026-11-24T10:00:00.000Z"),
          extra: null,
        },
      });

    render(
      <SessionLogModal
        open
        orgId={ORG_ID}
        mode={{ kind: "edit", session: LOGGED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(
      await within(dialog).findByText(/no se pudo cargar el registro/i),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /guardar cambios/i })).toBeDisabled();
    expect(within(dialog).queryByRole("button", { name: /eliminar registro/i })).toBeNull();
    expect(within(dialog).getByLabelText(/distancia/i)).toBeDisabled();

    // Primer reintento falla con success: false -> sigue bloqueado
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /reintentar carga/i }));
    });
    expect(
      await within(dialog).findByText(/error temporal al leer el registro/i),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: /guardar cambios/i })).toBeDisabled();

    // Segundo reintento recupera el registro y habilita el formulario
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /reintentar carga/i }));
    });
    expect(await within(dialog).findByDisplayValue("7")).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: /guardar cambios/i }),
    ).not.toBeDisabled();
  });

  it("permite actualizar distancia/estado sin consentimiento y preserva métricas cardíacas históricas sin borrarlas silenciosamente", async () => {
    vi.mocked(getSessionLogAction).mockResolvedValue({
      success: true,
      data: {
        id: "log-hr-legacy",
        sessionId: LOGGED_SESSION.id,
        athleteId: "ath-1",
        completed: true,
        rpe: 7,
        distanceM: 8000,
        durationS: 2400,
        performedAt: new Date("2026-11-24T10:00:00.000Z"),
        extra: { avg_heart_rate_bpm: 150 },
      },
    });
    vi.mocked(updateSessionLogAction).mockResolvedValue({
      success: true,
      data: { log: {} as never, volumeTrend: null, volumeAlertCrossed: false },
    });

    const { rerender } = render(
      <SessionLogModal
        open
        orgId={ORG_ID}
        mode={{ kind: "edit", session: LOGGED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent={false}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByDisplayValue("8")).toBeInTheDocument();

    // 1. Cambiar a No completada + motivo con FC histórica sin consentimiento -> bloquea para no borrar FC silenciosamente
    fireEvent.click(within(dialog).getByRole("radio", { name: "No completada" }));
    fireEvent.change(within(dialog).getByLabelText(/motivo de no finalización/i), {
      target: { value: "equipment_issue" },
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar cambios/i }));
    });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      /conserva métricas cardíacas/i,
    );
    expect(updateSessionLogAction).not.toHaveBeenCalled();

    // 2. Sin cambiar motivo (dejándolo vacío), pasar a No completada solo limpia rpe y omite extra (preserva FC)
    fireEvent.change(within(dialog).getByLabelText(/motivo de no finalización/i), {
      target: { value: "" },
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar cambios/i }));
    });
    expect(updateSessionLogAction).toHaveBeenCalledWith(ORG_ID, LOGGED_SESSION.id, {
      completed: false,
      rpe: null,
    });

    // 3. Sin FC histórica, cambiar No completada -> Completada limpia incompletion_reason normalmente
    vi.mocked(getSessionLogAction).mockResolvedValueOnce({
      success: true,
      data: {
        id: "log-no-hr",
        sessionId: LOGGED_SESSION.id,
        athleteId: "ath-1",
        completed: false,
        rpe: null,
        distanceM: 4000,
        durationS: 1400,
        performedAt: new Date("2026-11-24T10:00:00.000Z"),
        extra: { incompletion_reason: "route_unavailable" },
      },
    });
    rerender(
      <SessionLogModal
        open
        key="no-hr"
        orgId={ORG_ID}
        mode={{ kind: "edit", session: LOGGED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent={false}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const dialog2 = screen.getByRole("dialog");
    expect(await within(dialog2).findByDisplayValue("4")).toBeInTheDocument();
    fireEvent.click(within(dialog2).getByRole("radio", { name: "Completada con éxito" }));
    fireEvent.change(within(dialog2).getByLabelText(/distancia/i), {
      target: { value: "6" },
    });

    await act(async () => {
      fireEvent.click(within(dialog2).getByRole("button", { name: /guardar cambios/i }));
    });

    expect(updateSessionLogAction).toHaveBeenLastCalledWith(ORG_ID, LOGGED_SESSION.id, {
      completed: true,
      distanceM: 6000,
      extra: null,
    });
  });

  it("permite eliminar un registro existente con confirmación, bloquea doble clic y muestra errores de borrado/edición", async () => {
    vi.mocked(getSessionLogAction).mockResolvedValue({
      success: true,
      data: {
        id: "log-del",
        sessionId: LOGGED_SESSION.id,
        athleteId: "ath-1",
        completed: true,
        rpe: 5,
        distanceM: 5000,
        durationS: 1500,
        performedAt: new Date("2026-11-24T10:00:00.000Z"),
        extra: null,
      },
    });
    vi.mocked(updateSessionLogAction).mockResolvedValueOnce({
      success: false,
      error: "No se pudo actualizar el registro",
    });
    vi.mocked(deleteSessionLogAction).mockRejectedValueOnce({
      digest: "NEXT_HTTP_ERROR_FALLBACK;404",
    });

    const onDeleted = vi.fn();
    const onClose = vi.fn();

    render(
      <SessionLogModal
        open
        orgId={ORG_ID}
        mode={{ kind: "edit", session: LOGGED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent
        onClose={onClose}
        onSaved={vi.fn()}
        onDeleted={onDeleted}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByDisplayValue("5")).toBeInTheDocument();

    // Fallo de update mantiene modal abierto y muestra error
    fireEvent.change(within(dialog).getByLabelText(/distancia/i), {
      target: { value: "6" },
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar cambios/i }));
    });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/no se pudo actualizar/i);
    expect(onClose).not.toHaveBeenCalled();

    // Fallo 404 en delete muestra mensaje y no cierra
    fireEvent.click(within(dialog).getByRole("button", { name: /eliminar registro/i }));
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: /confirmar eliminación/i }),
      );
    });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/ya no existe/i);
    expect(onDeleted).not.toHaveBeenCalled();

    // Borrado exitoso con doble clic en el mismo frame solo ejecuta una llamada
    let resolveDelete!: (value: { success: true; data: undefined }) => void;
    vi.mocked(deleteSessionLogAction).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDelete = resolve;
        }),
    );

    fireEvent.click(within(dialog).getByRole("button", { name: /eliminar registro/i }));
    const confirmBtn = within(dialog).getByRole("button", {
      name: /confirmar eliminación/i,
    });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    expect(deleteSessionLogAction).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveDelete({ success: true, data: undefined });
    });

    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("maneja conflictos de concurrencia, revocación de consentimiento en otra pestaña y registro eliminado", async () => {
    vi.mocked(createSessionLogAction)
      .mockResolvedValueOnce({
        success: false,
        error: "Ya existe un registro para esta sesión",
        code: SESSION_LOG_ALREADY_EXISTS,
      })
      .mockResolvedValueOnce({
        success: false,
        error: "Necesitas otorgar tu consentimiento explícito de datos de salud",
        code: HEALTH_CONSENT_REQUIRED,
      });

    const onRefreshNeeded = vi.fn();
    const onHealthConsentRevoked = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <SessionLogModal
        open
        orgId={ORG_ID}
        mode={{ kind: "create", session: PLANNED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent
        onClose={onClose}
        onHealthConsentRevoked={onHealthConsentRevoked}
        onRefreshNeeded={onRefreshNeeded}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /RPE 8/i }));

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar métricas/i }));
    });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/ya existe un registro/i);
    expect(onRefreshNeeded).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    // Revocación de consentimiento en otra pestaña -> limpia RPE visible, muestra Switch y avisa al padre
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar métricas/i }));
    });
    expect(onHealthConsentRevoked).toHaveBeenCalledTimes(1);
    expect(
      within(dialog).getByRole("switch", { name: /otorgar consentimiento de salud ahora/i }),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: /RPE 8/i })).toBeDisabled();
    expect(within(dialog).getByRole("radio", { name: /RPE 8/i })).toHaveAttribute(
      "aria-checked",
      "false",
    );

    // Modo edición cuando otra pestaña ya eliminó el registro (getSessionLogAction -> null) refresca agenda
    vi.mocked(getSessionLogAction).mockResolvedValue({ success: true, data: null });
    rerender(
      <SessionLogModal
        open
        key="missing"
        orgId={ORG_ID}
        mode={{ kind: "edit", session: LOGGED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent
        onClose={onClose}
        onRefreshNeeded={onRefreshNeeded}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const missingDialog = screen.getByRole("dialog");
    expect(
      await within(missingDialog).findByText(/este registro ya no existe/i),
    ).toBeInTheDocument();
    expect(
      within(missingDialog).getByRole("button", { name: /guardar cambios/i }),
    ).toBeDisabled();
    expect(onRefreshNeeded).toHaveBeenCalledTimes(2);

    // SESSION_SUBSTITUTED refresca la agenda
    vi.mocked(createSessionLogAction).mockResolvedValueOnce({
      success: false,
      error: "Esta sesión ha sido sustituida por una sesión personalizada",
      code: SESSION_SUBSTITUTED,
    });
    rerender(
      <SessionLogModal
        open
        key="substituted"
        orgId={ORG_ID}
        mode={{ kind: "create", session: PLANNED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent
        onClose={onClose}
        onRefreshNeeded={onRefreshNeeded}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );
    await act(async () => {
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: /guardar métricas/i,
        }),
      );
    });
    expect(onRefreshNeeded).toHaveBeenCalledTimes(3);
  });

  it("bloquea el doble envío en el mismo frame en createFreeSessionWithLog, createSessionLog y updateSessionLog", async () => {
    let resolveFree!: (value: {
      success: true;
      data: { session: never; log: never; volumeTrend: null; volumeAlertCrossed: false };
    }) => void;
    vi.mocked(createFreeSessionWithLogAction).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFree = resolve;
        }),
    );

    const { rerender } = render(
      <SessionLogModal
        open
        orgId={ORG_ID}
        mode={{ kind: "free-with-log" }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );

    const freeDialog = screen.getByRole("dialog", { name: /registrar sesión libre/i });
    fireEvent.change(within(freeDialog).getByLabelText(/tipo de sesión/i), {
      target: { value: "intervalos" },
    });
    fireEvent.click(within(freeDialog).getByRole("radio", { name: /RPE 8/i }));

    const freeForm = within(freeDialog)
      .getByLabelText(/fecha de realización/i)
      .closest("form")!;
    fireEvent.submit(freeForm);
    fireEvent.submit(freeForm);

    expect(createFreeSessionWithLogAction).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveFree({
        success: true,
        data: {
          session: {} as never,
          log: {} as never,
          volumeTrend: null,
          volumeAlertCrossed: false,
        },
      });
    });

    // Doble submit en createSessionLogAction
    let resolveCreate!: (value: {
      success: true;
      data: { log: never; volumeTrend: null; volumeAlertCrossed: false };
    }) => void;
    vi.mocked(createSessionLogAction).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    );

    rerender(
      <SessionLogModal
        open
        key="double-create"
        orgId={ORG_ID}
        mode={{ kind: "create", session: PLANNED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );
    const createForm = within(screen.getByRole("dialog"))
      .getByLabelText(/fecha de realización/i)
      .closest("form")!;
    fireEvent.submit(createForm);
    fireEvent.submit(createForm);
    expect(createSessionLogAction).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveCreate({
        success: true,
        data: { log: {} as never, volumeTrend: null, volumeAlertCrossed: false },
      });
    });

    // Doble submit en updateSessionLogAction
    vi.mocked(getSessionLogAction).mockResolvedValue({
      success: true,
      data: {
        id: "log-upd",
        sessionId: LOGGED_SESSION.id,
        athleteId: "ath-1",
        completed: true,
        rpe: 5,
        distanceM: 5000,
        durationS: 1500,
        performedAt: new Date("2026-11-24T10:00:00.000Z"),
        extra: null,
      },
    });
    let resolveUpdate!: (value: {
      success: true;
      data: { log: never; volumeTrend: null; volumeAlertCrossed: false };
    }) => void;
    vi.mocked(updateSessionLogAction).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpdate = resolve;
        }),
    );

    rerender(
      <SessionLogModal
        open
        key="double-update"
        orgId={ORG_ID}
        mode={{ kind: "edit", session: LOGGED_SESSION }}
        defaultDate="2026-11-24"
        clubTimezone="Europe/Madrid"
        hasHealthConsent
        onClose={vi.fn()}
        onSaved={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );
    const editDialog = screen.getByRole("dialog");
    expect(await within(editDialog).findByDisplayValue("5")).toBeInTheDocument();
    fireEvent.change(within(editDialog).getByLabelText(/distancia/i), {
      target: { value: "6" },
    });
    const editForm = within(editDialog)
      .getByLabelText(/fecha de realización/i)
      .closest("form")!;
    fireEvent.submit(editForm);
    fireEvent.submit(editForm);
    expect(updateSessionLogAction).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveUpdate({
        success: true,
        data: { log: {} as never, volumeTrend: null, volumeAlertCrossed: false },
      });
    });
  });
});
