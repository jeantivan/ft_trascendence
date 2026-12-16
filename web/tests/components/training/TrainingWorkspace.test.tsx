import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TrainingWorkspace } from "@/components/training/TrainingWorkspace";
import type { AthleteOption, ScheduleSessionItem } from "@/lib/training/queries";
import {
  assignTrainingTemplateAction,
  createCustomizedSessionAction,
  createFreeSessionAction,
  createFreeSessionWithLogAction,
  createSessionLogAction,
  createTrainingTemplateAction,
  deleteFreeSessionAction,
  deleteManagerSessionAction,
  deleteSessionLogAction,
  deleteTrainingTemplateAction,
  getSessionLogAction,
  updateFreeSessionAction,
  updateManagerSessionAction,
  updateSessionLogAction,
  updateTrainingTemplateAction,
} from "@/lib/training/actions";

const push = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
}));
vi.mock("@/lib/training/actions", () => ({
  createTrainingTemplateAction: vi.fn(),
  updateTrainingTemplateAction: vi.fn(),
  deleteTrainingTemplateAction: vi.fn(),
  assignTrainingTemplateAction: vi.fn(),
  createCustomizedSessionAction: vi.fn(),
  updateManagerSessionAction: vi.fn(),
  deleteManagerSessionAction: vi.fn(),
  createFreeSessionAction: vi.fn(),
  updateFreeSessionAction: vi.fn(),
  deleteFreeSessionAction: vi.fn(),
  createSessionLogAction: vi.fn(),
  updateSessionLogAction: vi.fn(),
  deleteSessionLogAction: vi.fn(),
  createFreeSessionWithLogAction: vi.fn(),
  getSessionLogAction: vi.fn(),
}));

function openTemplatesTab() {
  fireEvent.click(screen.getByRole("tab", { name: /plantillas/i }));
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

const CLUB_A = { id: "11111111-1111-4111-8111-111111111111", name: "Madrid Runners" };
const CLUB_B = { id: "22222222-2222-4222-8222-222222222222", name: "Retiro Trail" };

const SAMPLE_TEMPLATE = {
  id: "tpl-1",
  orgId: CLUB_A.id,
  name: "Preparación 10K",
  createdBy: "manager-1",
  sessions: [
    {
      sessionType: "rodaje" as const,
      dayOffset: 0,
      position: 0,
      targetDistanceM: 10000,
      targetPaceSPerKm: 265,
      targetDurationS: 2650,
    },
  ],
};

const DEFAULT_START_DATE = "2026-11-24";

const SAMPLE_GROUPS = [
  { id: "grp-1", name: "Grupo Avanzado", level: "Avanzado", objective: "10K" },
  { id: "grp-2", name: "Grupo Base", level: "Iniciación", objective: "Rodaje" },
];

describe("TrainingWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("navega a /training?orgId=... al cambiar el club activo", () => {
    render(
      <TrainingWorkspace
        clubs={[CLUB_A, CLUB_B]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={SAMPLE_GROUPS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );

    fireEvent.change(screen.getByLabelText(/club activo/i), {
      target: { value: CLUB_B.id },
    });

    expect(push).toHaveBeenCalledWith(`/training?orgId=${CLUB_B.id}`);
  });

  it("muestra controles de Manager y permite crear una plantilla añadiendo y reordenando sesiones", async () => {
    vi.mocked(createTrainingTemplateAction).mockResolvedValue({
      success: true,
      data: SAMPLE_TEMPLATE,
    });

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={SAMPLE_GROUPS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );
    openTemplatesTab();

    expect(screen.getByRole("button", { name: /asignar a grupo/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^editar$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^eliminar$/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /nueva plantilla/i }));

    const dialog = screen.getByRole("dialog", { name: /nueva plantilla/i });
    fireEvent.change(within(dialog).getByLabelText(/nombre de la plantilla/i), {
      target: { value: "Velocidad 10K" },
    });

    const row1 = within(dialog).getByRole("group", { name: "Sesión 1" });
    fireEvent.change(within(row1).getByLabelText(/distancia/i), { target: { value: "8.5" } });
    fireEvent.change(within(row1).getByLabelText(/ritmo/i), { target: { value: "4:30" } });
    fireEvent.change(within(row1).getByLabelText(/duración/i), { target: { value: "38" } });

    fireEvent.click(within(dialog).getByRole("button", { name: /añadir sesión/i }));

    const row2 = within(dialog).getByRole("group", { name: "Sesión 2" });
    fireEvent.change(within(row2).getByLabelText(/tipo de sesión/i), {
      target: { value: "intervalos" },
    });
    fireEvent.change(within(row2).getByLabelText(/día/i), { target: { value: "2" } });

    // Reordenamos Sesión 2 hacia arriba para que pase a position 0
    fireEvent.click(within(row2).getByRole("button", { name: /subir/i }));

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar plantilla/i }));
    });

    expect(createTrainingTemplateAction).toHaveBeenCalledWith(CLUB_A.id, {
      name: "Velocidad 10K",
      sessions: [
        {
          sessionType: "intervalos",
          dayOffset: 2,
          targetDistanceM: null,
          targetPaceSPerKm: null,
          targetDurationS: null,
        },
        {
          sessionType: "rodaje",
          dayOffset: 0,
          targetDistanceM: 8500,
          targetPaceSPerKm: 268,
          targetDurationS: 2280,
        },
      ],
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("permite editar una plantilla existente precargando sus datos", async () => {
    vi.mocked(updateTrainingTemplateAction).mockResolvedValue({
      success: true,
      data: { ...SAMPLE_TEMPLATE, name: "Preparación 10K Editada" },
    });

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={SAMPLE_GROUPS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );
    openTemplatesTab();

    fireEvent.click(screen.getByRole("button", { name: /^editar$/i }));

    const dialog = screen.getByRole("dialog", { name: /editar plantilla/i });
    const nameInput = within(dialog).getByLabelText(/nombre de la plantilla/i);
    expect(nameInput).toHaveValue("Preparación 10K");

    const row1 = within(dialog).getByRole("group", { name: "Sesión 1" });
    expect(within(row1).getByLabelText(/distancia/i)).toHaveValue("10");
    expect(within(row1).getByLabelText(/ritmo/i)).toHaveValue("4:25");

    fireEvent.change(nameInput, { target: { value: "Preparación 10K Editada" } });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar plantilla/i }));
    });

    expect(updateTrainingTemplateAction).toHaveBeenCalledWith(
      CLUB_A.id,
      SAMPLE_TEMPLATE.id,
      {
        name: "Preparación 10K Editada",
        sessions: [
          {
            sessionType: "rodaje",
            dayOffset: 0,
            targetDistanceM: 10000,
            targetPaceSPerKm: 265,
            targetDurationS: 2650,
          },
        ],
      },
    );
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("recalcula la duración al editar la distancia de una sesión existente con métricas coherentes", async () => {
    vi.mocked(updateTrainingTemplateAction).mockResolvedValue({
      success: true,
      data: SAMPLE_TEMPLATE,
    });

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={SAMPLE_GROUPS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );
    openTemplatesTab();

    fireEvent.click(screen.getByRole("button", { name: /^editar$/i }));

    const dialog = screen.getByRole("dialog", { name: /editar plantilla/i });
    const row1 = within(dialog).getByRole("group", { name: "Sesión 1" });

    fireEvent.change(within(row1).getByLabelText(/distancia/i), {
      target: { value: "12" },
    });

    expect(within(row1).getByLabelText(/duración/i)).toHaveValue("53:00");

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar plantilla/i }));
    });

    expect(updateTrainingTemplateAction).toHaveBeenCalledWith(
      CLUB_A.id,
      SAMPLE_TEMPLATE.id,
      {
        name: "Preparación 10K",
        sessions: [
          {
            sessionType: "rodaje",
            dayOffset: 0,
            targetDistanceM: 12000,
            targetPaceSPerKm: 265,
            targetDurationS: 3180,
          },
        ],
      },
    );
  });

  it("pide confirmación antes de eliminar una plantilla y ejecuta deleteTrainingTemplateAction", async () => {
    vi.mocked(deleteTrainingTemplateAction).mockResolvedValue({
      success: true,
      data: undefined,
    });

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={SAMPLE_GROUPS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );
    openTemplatesTab();

    fireEvent.click(screen.getByRole("button", { name: /^eliminar$/i }));
    expect(deleteTrainingTemplateAction).not.toHaveBeenCalled();

    const dialog = screen.getByRole("dialog", { name: /eliminar plantilla/i });
    expect(dialog).toHaveTextContent("Preparación 10K");

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /confirmar eliminación/i }));
    });

    expect(deleteTrainingTemplateAction).toHaveBeenCalledWith(
      CLUB_A.id,
      SAMPLE_TEMPLATE.id,
    );
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("permite asignar una plantilla a un grupo y fecha de inicio", async () => {
    vi.mocked(assignTrainingTemplateAction).mockResolvedValue({
      success: true,
      data: [],
    });

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={SAMPLE_GROUPS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );
    openTemplatesTab();

    fireEvent.click(screen.getByRole("button", { name: /asignar a grupo/i }));

    const dialog = screen.getByRole("dialog", { name: /asignar plantilla/i });
    const startDateInput = within(dialog).getByLabelText(/fecha de inicio/i);
    expect(startDateInput).toHaveValue(DEFAULT_START_DATE);

    fireEvent.change(within(dialog).getByLabelText(/grupo del club/i), {
      target: { value: "grp-2" },
    });
    fireEvent.change(startDateInput, {
      target: { value: "2026-12-01" },
    });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /confirmar asignación/i }));
    });

    expect(assignTrainingTemplateAction).toHaveBeenCalledWith(CLUB_A.id, {
      templateId: SAMPLE_TEMPLATE.id,
      groupId: "grp-2",
      startDate: "2026-12-01",
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent(
      /Preparación 10K.*Grupo Base.*2026-12-01/,
    );
  });

  it("muestra EmptyState adecuado sin plantillas para Manager y para Atleta", () => {
    const { rerender } = render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[]}
        groups={SAMPLE_GROUPS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );
    openTemplatesTab();

    expect(
      screen.getByRole("heading", { name: /aún no hay plantillas en este club/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /nueva plantilla/i }).length).toBeGreaterThan(0);

    rerender(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="athlete"
        templates={[]}
        groups={[]}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );

    expect(
      screen.getByRole("heading", { name: /tus grupos aún no tienen plantillas asignadas/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /nueva plantilla/i })).toBeNull();
  });

  it("muestra aviso en AssignTemplateModal cuando el club no tiene grupos", () => {
    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={[]}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );
    openTemplatesTab();

    fireEvent.click(screen.getByRole("button", { name: /asignar a grupo/i }));

    const dialog = screen.getByRole("dialog", { name: /asignar plantilla/i });
    expect(within(dialog).getByRole("status")).toHaveTextContent(/no hay grupos/i);
    expect(within(dialog).queryByRole("button", { name: /confirmar asignación/i })).toBeNull();
  });

  it("permite eliminar una sesión añadida dentro del formulario de plantilla", async () => {
    vi.mocked(createTrainingTemplateAction).mockResolvedValue({
      success: true,
      data: SAMPLE_TEMPLATE,
    });

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={SAMPLE_GROUPS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );
    openTemplatesTab();

    fireEvent.click(screen.getByRole("button", { name: /nueva plantilla/i }));
    const dialog = screen.getByRole("dialog", { name: /nueva plantilla/i });

    const row1 = within(dialog).getByRole("group", { name: "Sesión 1" });
    expect(within(row1).getByRole("button", { name: /eliminar sesión/i })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: /añadir sesión/i }));
    const row2 = within(dialog).getByRole("group", { name: "Sesión 2" });
    fireEvent.change(within(row2).getByLabelText(/tipo de sesión/i), {
      target: { value: "fartlek" },
    });

    fireEvent.click(within(row1).getByRole("button", { name: /eliminar sesión/i }));
    expect(within(dialog).queryByRole("group", { name: "Sesión 2" })).toBeNull();

    fireEvent.change(within(dialog).getByLabelText(/nombre de la plantilla/i), {
      target: { value: "Solo Fartlek" },
    });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /guardar plantilla/i }));
    });

    expect(createTrainingTemplateAction).toHaveBeenCalledWith(CLUB_A.id, {
      name: "Solo Fartlek",
      sessions: [
        {
          sessionType: "fartlek",
          dayOffset: 0,
          targetDistanceM: null,
          targetPaceSPerKm: null,
          targetDurationS: null,
        },
      ],
    });
  });

  it("autocompleta la tercera métrica en el formulario al rellenar dos campos", () => {
    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={SAMPLE_GROUPS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );
    openTemplatesTab();

    fireEvent.click(screen.getByRole("button", { name: /nueva plantilla/i }));
    const dialog = screen.getByRole("dialog", { name: /nueva plantilla/i });
    const row1 = within(dialog).getByRole("group", { name: "Sesión 1" });

    const distanceInput = within(row1).getByLabelText(/distancia/i) as HTMLInputElement;
    const paceInput = within(row1).getByLabelText(/ritmo/i) as HTMLInputElement;
    const durationInput = within(row1).getByLabelText(/duración/i) as HTMLInputElement;

    fireEvent.change(distanceInput, { target: { value: "10" } });
    fireEvent.change(paceInput, { target: { value: "4:30" } });
    expect(durationInput.value).toBe("45:00");

    // Si cambia el ritmo, recalcula duración; si edita duración, recalcula ritmo manteniendo distancia.
    fireEvent.change(paceInput, { target: { value: "5:00" } });
    expect(durationInput.value).toBe("50:00");

    fireEvent.change(durationInput, { target: { value: "48:00" } });
    expect(paceInput.value).toBe("4:48");
    fireEvent.change(paceInput, { target: { value: "4:30" } });
    expect(durationInput.value).toBe("45:00");
  });

  it("deshabilita el envío y evita doble llamada mientras una asignación está en curso (#238)", async () => {
    let resolveAssign: ((value: { success: true; data: never[] }) => void) | undefined;
    vi.mocked(assignTrainingTemplateAction).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAssign = resolve;
        }),
    );

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={SAMPLE_GROUPS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );
    openTemplatesTab();

    fireEvent.click(screen.getByRole("button", { name: /asignar a grupo/i }));
    const dialog = screen.getByRole("dialog", { name: /asignar plantilla/i });
    const submitButton = within(dialog).getByRole("button", { name: /confirmar asignación/i });

    await act(async () => {
      fireEvent.click(submitButton);
    });

    expect(within(dialog).getByRole("button", { name: /asignando/i })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: /cancelar/i })).toBeDisabled();

    // Intentar cerrar o reenviar mientras está pendiente no debe duplicar ni cerrar el modal
    fireEvent.click(within(dialog).getByRole("button", { name: /^cerrar$/i }));
    fireEvent.submit(dialog.querySelector("form")!);
    expect(assignTrainingTemplateAction).toHaveBeenCalledTimes(1);
    expect(dialog).toHaveAttribute("open");

    await act(async () => {
      resolveAssign?.({ success: true, data: [] });
    });

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("muestra el error del servidor sin cerrar el modal cuando una acción devuelve success: false", async () => {
    vi.mocked(assignTrainingTemplateAction).mockResolvedValue({
      success: false,
      error: "Esta plantilla ya estaba asignada a este grupo en esa fecha",
    });

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={SAMPLE_GROUPS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );
    openTemplatesTab();

    fireEvent.click(screen.getByRole("button", { name: /asignar a grupo/i }));
    const dialog = screen.getByRole("dialog", { name: /asignar plantilla/i });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /confirmar asignación/i }));
    });

    expect(within(dialog).getByRole("alert")).toHaveTextContent(/ya estaba asignada/i);
    expect(dialog).toHaveAttribute("open");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("captura rechazos de Server Actions (404/red) y muestra alerta en el modal", async () => {
    const notFoundError = Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;404"), {
      digest: "NEXT_HTTP_ERROR_FALLBACK;404",
    });
    vi.mocked(deleteTrainingTemplateAction).mockRejectedValue(notFoundError);

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={SAMPLE_GROUPS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );
    openTemplatesTab();

    fireEvent.click(screen.getByRole("button", { name: /^eliminar$/i }));
    const dialog = screen.getByRole("dialog", { name: /eliminar plantilla/i });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /confirmar eliminación/i }));
    });

    expect(within(dialog).getByRole("alert")).toHaveTextContent(/ya no existe/i);
    expect(dialog).toHaveAttribute("open");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("valida nombre, día y métricas en cliente antes de llamar a createTrainingTemplateAction", async () => {
    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={SAMPLE_GROUPS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );
    openTemplatesTab();

    fireEvent.click(screen.getByRole("button", { name: /nueva plantilla/i }));
    const dialog = screen.getByRole("dialog", { name: /nueva plantilla/i });
    const nameInput = within(dialog).getByLabelText(/nombre de la plantilla/i);
    const row1 = within(dialog).getByRole("group", { name: "Sesión 1" });

    // Nombre con solo espacios
    fireEvent.change(nameInput, { target: { value: "   " } });
    await act(async () => {
      fireEvent.submit(dialog.querySelector("form")!);
    });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/nombre.*obligatorio/i);
    expect(createTrainingTemplateAction).not.toHaveBeenCalled();

    // Ritmo con formato inválido
    fireEvent.change(nameInput, { target: { value: "Plan Test" } });
    fireEvent.change(within(row1).getByLabelText(/ritmo/i), { target: { value: "abc" } });
    await act(async () => {
      fireEvent.submit(dialog.querySelector("form")!);
    });
    expect(within(row1).getByRole("alert")).toHaveTextContent(/ritmo inválido/i);
    expect(within(row1).getByLabelText(/ritmo/i)).toHaveAttribute("aria-invalid", "true");
    expect(createTrainingTemplateAction).not.toHaveBeenCalled();
  });

  it("marca solo los inputs de la sesión con error en cliente o servidor", async () => {
    vi.mocked(createTrainingTemplateAction).mockResolvedValue({
      success: false,
      error: "La distancia, el ritmo y la duración no son coherentes entre sí",
      fieldErrors: {
        sessions: {
          1: {
            metrics: "La distancia, el ritmo y la duración no son coherentes entre sí",
          },
        },
      },
    });

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={SAMPLE_GROUPS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );
    openTemplatesTab();

    fireEvent.click(screen.getByRole("button", { name: /nueva plantilla/i }));
    const dialog = screen.getByRole("dialog", { name: /nueva plantilla/i });

    fireEvent.change(within(dialog).getByLabelText(/nombre de la plantilla/i), {
      target: { value: "Bloque largo" },
    });
    const row1 = within(dialog).getByRole("group", { name: "Sesión 1" });
    fireEvent.change(within(row1).getByLabelText(/distancia/i), { target: { value: "10" } });
    fireEvent.change(within(row1).getByLabelText(/ritmo/i), { target: { value: "5:00" } });

    fireEvent.click(within(dialog).getByRole("button", { name: /añadir sesión/i }));
    const row2 = within(dialog).getByRole("group", { name: "Sesión 2" });
    fireEvent.change(within(row2).getByLabelText(/día/i), { target: { value: "-1" } });

    await act(async () => {
      fireEvent.submit(dialog.querySelector("form")!);
    });

    // Sesión 1 permanece sin error; Sesión 2 marca su input de día
    expect(within(row1).queryByRole("alert")).toBeNull();
    expect(within(row2).getByLabelText(/día/i)).toHaveAttribute("aria-invalid", "true");
    expect(within(row2).getByRole("alert")).toHaveTextContent(/entero entre 0/i);
    expect(createTrainingTemplateAction).not.toHaveBeenCalled();

    // Al corregir el día y recibir fieldErrors del servidor en Sesión 2, marca sus 3 métricas
    fireEvent.change(within(row2).getByLabelText(/día/i), { target: { value: "1" } });
    await act(async () => {
      fireEvent.submit(dialog.querySelector("form")!);
    });

    expect(within(row1).queryByRole("alert")).toBeNull();
    expect(within(row2).getByLabelText(/distancia/i)).toHaveAttribute("aria-invalid", "true");
    expect(within(row2).getByLabelText(/ritmo/i)).toHaveAttribute("aria-invalid", "true");
    expect(within(row2).getByLabelText(/duración/i)).toHaveAttribute("aria-invalid", "true");
    expect(within(row2).getByRole("alert")).toHaveTextContent(/no son coherentes/i);
  });
});

const SAMPLE_ATHLETES: AthleteOption[] = [
  { id: "ath-1", label: "Ana", groupIds: ["grp-1"] },
  { id: "ath-2", label: "Luis", groupIds: ["grp-1", "grp-2"] },
  { id: "ath-3", label: "Marta", groupIds: ["grp-2"] },
];

const ATHLETE_SCHEDULE_SESSIONS: ScheduleSessionItem[] = [
  {
    id: "sess-group-1",
    orgId: CLUB_A.id,
    origin: "template",
    sessionType: "rodaje",
    targetDistanceM: 10000,
    targetDurationS: 3000,
    targetPaceSPerKm: 300,
    scheduledDate: "2026-11-24",
    groupId: "grp-1",
    groupName: "Grupo Avanzado",
    athleteId: null,
    athleteLabel: null,
    customizesSessionId: null,
    athleteStatus: "completed",
    hasLogs: true,
    loggedAthleteIds: [],
    customizedAthleteIds: [],
    hasActiveEvent: false,
  },
  {
    id: "sess-custom-1",
    orgId: CLUB_A.id,
    origin: "customized",
    sessionType: "intervalos",
    targetDistanceM: 8000,
    targetDurationS: 2160,
    targetPaceSPerKm: 270,
    scheduledDate: "2026-11-25",
    groupId: null,
    groupName: null,
    athleteId: "ath-1",
    athleteLabel: null,
    customizesSessionId: "sess-original-group",
    athleteStatus: "pending",
    hasLogs: false,
    loggedAthleteIds: [],
    customizedAthleteIds: [],
    hasActiveEvent: false,
  },
  {
    id: "sess-free-1",
    orgId: CLUB_A.id,
    origin: "free",
    sessionType: "fartlek",
    targetDistanceM: 6000,
    targetDurationS: 1800,
    targetPaceSPerKm: 300,
    scheduledDate: "2026-11-26",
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
  },
];

const MANAGER_CLUB_SESSIONS: ScheduleSessionItem[] = [
  {
    id: "mgr-group-open",
    orgId: CLUB_A.id,
    origin: "template",
    sessionType: "rodaje",
    targetDistanceM: 10000,
    targetDurationS: 3000,
    targetPaceSPerKm: 300,
    scheduledDate: "2026-11-24",
    groupId: "grp-1",
    groupName: "Grupo Avanzado",
    athleteId: null,
    athleteLabel: null,
    customizesSessionId: null,
    athleteStatus: null,
    hasLogs: false,
    loggedAthleteIds: [],
    customizedAthleteIds: [],
    hasActiveEvent: false,
  },
  {
    id: "mgr-group-logged",
    orgId: CLUB_A.id,
    origin: "template",
    sessionType: "cuestas",
    targetDistanceM: 7000,
    targetDurationS: null,
    targetPaceSPerKm: null,
    scheduledDate: "2026-11-25",
    groupId: "grp-1",
    groupName: "Grupo Avanzado",
    athleteId: null,
    athleteLabel: null,
    customizesSessionId: null,
    athleteStatus: null,
    hasLogs: true,
    loggedAthleteIds: ["ath-1"],
    customizedAthleteIds: ["ath-2"],
    hasActiveEvent: false,
  },
  {
    id: "mgr-custom-event",
    orgId: CLUB_A.id,
    origin: "customized",
    sessionType: "tirada_larga",
    targetDistanceM: 18000,
    targetDurationS: null,
    targetPaceSPerKm: null,
    scheduledDate: "2026-11-26",
    groupId: null,
    groupName: null,
    athleteId: "ath-2",
    athleteLabel: "Luis",
    customizesSessionId: "mgr-group-logged",
    athleteStatus: null,
    hasLogs: false,
    loggedAthleteIds: [],
    customizedAthleteIds: [],
    hasActiveEvent: true,
  },
  {
    id: "mgr-free-readonly",
    orgId: CLUB_A.id,
    origin: "free",
    sessionType: "fartlek",
    targetDistanceM: 5000,
    targetDurationS: null,
    targetPaceSPerKm: null,
    scheduledDate: "2026-11-27",
    groupId: null,
    groupName: null,
    athleteId: "ath-3",
    athleteLabel: "Marta",
    customizesSessionId: null,
    athleteStatus: null,
    hasLogs: false,
    loggedAthleteIds: [],
    customizedAthleteIds: [],
    hasActiveEvent: false,
  },
];

describe("TrainingWorkspace · Agenda de sesiones (#140)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("muestra la agenda cronológica del atleta y solo muestra Editar/Eliminar en Free Sessions", () => {
    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="athlete"
        templates={[SAMPLE_TEMPLATE]}
        groups={[]}
        athletes={[]}
        sessions={ATHLETE_SCHEDULE_SESSIONS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );

    expect(screen.getByRole("heading", { name: /mi agenda/i })).toBeInTheDocument();
    // Orden más reciente primero en el DOM: 26 nov -> 25 nov -> Hoy · 24 nov
    const dayHeadings = screen
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent ?? "");
    expect(dayHeadings).toHaveLength(3);
    expect(dayHeadings[0]).toMatch(/26/);
    expect(dayHeadings[1]).toMatch(/25/);
    expect(dayHeadings[2]).toMatch(/^Hoy · .*24/);

    expect(screen.getByText(/Grupo · Grupo Avanzado/)).toBeInTheDocument();
    const completedBadge = screen.getByText("Completada");
    expect(completedBadge).toBeInTheDocument();
    expect(completedBadge.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    const pendingBadges = screen.getAllByText("Pendiente");
    expect(pendingBadges).toHaveLength(2);
    for (const badge of pendingBadges) {
      expect(badge.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    }
    expect(screen.getByText("Personalizada")).toBeInTheDocument();
    expect(screen.getByText(/adaptada por tu manager/i)).toBeInTheDocument();
    expect(screen.getByText("Libre")).toBeInTheDocument();

    // Solo hay 1 Free Session -> exactamente 1 botón Editar y 1 botón Eliminar
    expect(screen.getAllByRole("button", { name: /^editar$/i })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /^eliminar$/i })).toHaveLength(1);
  });

  it("renders the decorative status icon for an incomplete athlete session", () => {
    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="athlete"
        templates={[SAMPLE_TEMPLATE]}
        groups={[]}
        athletes={[]}
        sessions={[{ ...ATHLETE_SCHEDULE_SESSIONS[0], athleteStatus: "incomplete" }]}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );

    const schedule = screen.getByRole("region", { name: /mi agenda/i });
    const incompleteBadge = within(schedule).getByText("No completada");
    expect(incompleteBadge).toBeInTheDocument();
    expect(incompleteBadge.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });

  it("permite al atleta crear, editar y eliminar sus propias Free Sessions con cálculo en vivo", async () => {
    vi.mocked(createFreeSessionAction).mockResolvedValue({
      success: true,
      data: {} as never,
    });
    vi.mocked(updateFreeSessionAction).mockResolvedValue({
      success: true,
      data: {} as never,
    });
    vi.mocked(deleteFreeSessionAction).mockResolvedValue({
      success: true,
      data: undefined,
    });

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="athlete"
        templates={[]}
        groups={[]}
        athletes={[]}
        sessions={ATHLETE_SCHEDULE_SESSIONS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );

    // 1. Crear Free Session
    fireEvent.click(screen.getByRole("button", { name: /planificar sesión libre/i }));
    const createDialog = screen.getByRole("dialog", { name: /planificar sesión libre/i });
    fireEvent.change(within(createDialog).getByLabelText(/fecha/i), {
      target: { value: "2026-11-28" },
    });
    fireEvent.change(within(createDialog).getByLabelText(/tipo de sesión/i), {
      target: { value: "cuestas" },
    });
    fireEvent.change(within(createDialog).getByLabelText(/distancia/i), {
      target: { value: "8" },
    });
    fireEvent.change(within(createDialog).getByLabelText(/ritmo/i), {
      target: { value: "5:00" },
    });
    expect(within(createDialog).getByLabelText(/duración/i)).toHaveValue("40:00");

    await act(async () => {
      fireEvent.click(
        within(createDialog).getByRole("button", { name: /crear sesión libre/i }),
      );
    });

    expect(createFreeSessionAction).toHaveBeenCalledWith(CLUB_A.id, {
      sessionType: "cuestas",
      scheduledAt: "2026-11-28",
      targetDistanceM: 8000,
      targetPaceSPerKm: 300,
      targetDurationS: 2400,
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    // 2. Editar Free Session existente
    fireEvent.click(screen.getByRole("button", { name: /^editar$/i }));
    const editDialog = screen.getByRole("dialog", { name: /editar sesión libre/i });
    expect(within(editDialog).getByLabelText(/distancia/i)).toHaveValue("6");
    fireEvent.change(within(editDialog).getByLabelText(/distancia/i), {
      target: { value: "7" },
    });
    expect(within(editDialog).getByLabelText(/duración/i)).toHaveValue("35:00");

    await act(async () => {
      fireEvent.click(
        within(editDialog).getByRole("button", { name: /guardar cambios/i }),
      );
    });

    expect(updateFreeSessionAction).toHaveBeenCalledWith(
      CLUB_A.id,
      "sess-free-1",
      {
        sessionType: "fartlek",
        scheduledAt: "2026-11-26",
        targetDistanceM: 7000,
        targetPaceSPerKm: 300,
        targetDurationS: 2100,
      },
    );

    // 3. Eliminar Free Session existente
    fireEvent.click(screen.getByRole("button", { name: /^eliminar$/i }));
    const deleteDialog = screen.getByRole("dialog", {
      name: /eliminar sesión libre/i,
    });
    await act(async () => {
      fireEvent.click(
        within(deleteDialog).getByRole("button", { name: /confirmar eliminación/i }),
      );
    });
    expect(deleteFreeSessionAction).toHaveBeenCalledWith(CLUB_A.id, "sess-free-1");
  });

  it("permite al Manager filtrar sesiones y muestra Free Sessions en solo lectura y bloqueos claros", () => {
    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[SAMPLE_TEMPLATE]}
        groups={SAMPLE_GROUPS}
        athletes={SAMPLE_ATHLETES}
        sessions={MANAGER_CLUB_SESSIONS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );

    // Sesión con logs: Editar y Eliminar deshabilitados con aviso
    expect(
      screen.getByText(/ya tiene registros de atletas; no se puede editar ni eliminar/i),
    ).toBeInTheDocument();

    // Sesión enlazada a evento activo: Eliminar deshabilitado con aviso
    expect(
      screen.getByText(/enlazada a un evento sin cancelar; no se puede eliminar/i),
    ).toBeInTheDocument();

    // Free Session visible en solo lectura
    expect(screen.getByText(/Libre · Marta/)).toBeInTheDocument();
    expect(screen.getByText(/solo lectura/i)).toBeInTheDocument();

    // Filtrar por origen "free" deja solo la sesión libre de Marta
    fireEvent.change(screen.getByLabelText(/^origen$/i), {
      target: { value: "free" },
    });
    expect(screen.getByText(/1 de 4 sesiones/i)).toBeInTheDocument();
    expect(screen.getByText(/Libre · Marta/)).toBeInTheDocument();
    expect(screen.queryByText(/Grupo · Grupo Avanzado/)).toBeNull();

    // Limpiar filtros vuelve a mostrar las 4
    fireEvent.click(screen.getByRole("button", { name: /limpiar filtros/i }));
    expect(screen.getByText(/4 sesiones/i)).toBeInTheDocument();
  });

  it("permite al Manager adaptar una sesión de grupo precargando objetivos y filtrando atletas elegibles", async () => {
    vi.mocked(createCustomizedSessionAction).mockResolvedValue({
      success: true,
      data: {} as never,
    });

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[]}
        groups={SAMPLE_GROUPS}
        athletes={SAMPLE_ATHLETES}
        sessions={MANAGER_CLUB_SESSIONS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );

    // Más reciente primero: adaptButtons[0] es mgr-group-logged (2026-11-25) y adaptButtons[1] es mgr-group-open (2026-11-24)
    const adaptButtons = screen.getAllByRole("button", { name: /adaptar a atleta/i });
    fireEvent.click(adaptButtons[1]);

    const dialog = screen.getByRole("dialog", { name: /adaptar sesión para atleta/i });
    expect(within(dialog).getByLabelText(/fecha/i)).toHaveValue("2026-11-24");
    expect(within(dialog).getByLabelText(/distancia/i)).toHaveValue("10");

    const athleteSelect = within(dialog).getByLabelText(/atleta destinatario/i);
    expect(within(athleteSelect).getByRole("option", { name: "Ana" })).not.toBeDisabled();
    expect(within(athleteSelect).getByRole("option", { name: "Luis" })).not.toBeDisabled();
    expect(within(athleteSelect).queryByRole("option", { name: "Marta" })).toBeNull();

    fireEvent.change(athleteSelect, { target: { value: "ath-2" } });
    fireEvent.change(within(dialog).getByLabelText(/distancia/i), {
      target: { value: "12" },
    });

    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: /crear adaptación/i }),
      );
    });

    expect(createCustomizedSessionAction).toHaveBeenCalledWith(CLUB_A.id, {
      athleteId: "ath-2",
      customizesSessionId: "mgr-group-open",
      sessionType: "rodaje",
      scheduledAt: "2026-11-24",
      targetDistanceM: 12000,
      targetPaceSPerKm: 300,
      targetDurationS: 3600,
    });

    // 2. Adaptar mgr-group-logged (Ana ya la registró y Luis ya tiene adaptación -> ninguno elegible)
    fireEvent.click(adaptButtons[0]);
    const blockedDialog = screen.getByRole("dialog", {
      name: /adaptar sesión para atleta/i,
    });
    expect(
      within(blockedDialog).getByRole("option", { name: /Ana \(ya registrada\)/i }),
    ).toBeDisabled();
    expect(
      within(blockedDialog).getByRole("option", { name: /Luis \(ya adaptada\)/i }),
    ).toBeDisabled();
    expect(
      within(blockedDialog).getByRole("button", { name: /crear adaptación/i }),
    ).toBeDisabled();
  });

  it("permite al Manager crear una Customized Session directa, editar y borrar sesiones de grupo no bloqueadas", async () => {
    vi.mocked(createCustomizedSessionAction).mockResolvedValue({
      success: true,
      data: {} as never,
    });
    vi.mocked(updateManagerSessionAction).mockResolvedValue({
      success: true,
      data: {} as never,
    });
    vi.mocked(deleteManagerSessionAction).mockResolvedValue({
      success: true,
      data: undefined,
    });

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[]}
        groups={SAMPLE_GROUPS}
        athletes={SAMPLE_ATHLETES}
        sessions={[MANAGER_CLUB_SESSIONS[0]]}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );

    // 1. Crear Customized Session directa
    fireEvent.click(screen.getByRole("button", { name: /nueva sesión personalizada/i }));
    const createDialog = screen.getByRole("dialog", {
      name: /nueva sesión personalizada/i,
    });
    fireEvent.change(within(createDialog).getByLabelText(/atleta destinatario/i), {
      target: { value: "ath-3" },
    });
    fireEvent.change(within(createDialog).getByLabelText(/tipo de sesión/i), {
      target: { value: "intervalos" },
    });
    await act(async () => {
      fireEvent.click(
        within(createDialog).getByRole("button", {
          name: /crear sesión personalizada/i,
        }),
      );
    });

    expect(createCustomizedSessionAction).toHaveBeenCalledWith(CLUB_A.id, {
      athleteId: "ath-3",
      customizesSessionId: null,
      sessionType: "intervalos",
      scheduledAt: DEFAULT_START_DATE,
      targetDistanceM: null,
      targetPaceSPerKm: null,
      targetDurationS: null,
    });

    // 2. Editar sesión de grupo abierta
    fireEvent.click(screen.getByRole("button", { name: /^editar$/i }));
    const editDialog = screen.getByRole("dialog", { name: /editar sesión de grupo/i });
    fireEvent.change(within(editDialog).getByLabelText(/fecha/i), {
      target: { value: "2026-11-29" },
    });
    await act(async () => {
      fireEvent.click(
        within(editDialog).getByRole("button", { name: /guardar cambios/i }),
      );
    });

    expect(updateManagerSessionAction).toHaveBeenCalledWith(
      CLUB_A.id,
      "mgr-group-open",
      {
        sessionType: "rodaje",
        scheduledAt: "2026-11-29",
        targetDistanceM: 10000,
        targetPaceSPerKm: 300,
        targetDurationS: 3000,
      },
    );

    // 3. Eliminar sesión de grupo abierta
    fireEvent.click(screen.getByRole("button", { name: /^eliminar$/i }));
    const deleteDialog = screen.getByRole("dialog", {
      name: /eliminar sesión de grupo/i,
    });
    await act(async () => {
      fireEvent.click(
        within(deleteDialog).getByRole("button", { name: /confirmar eliminación/i }),
      );
    });
    expect(deleteManagerSessionAction).toHaveBeenCalledWith(
      CLUB_A.id,
      "mgr-group-open",
    );
  });

  it("muestra error 409 dentro del modal sin cerrarlo cuando el servidor rechaza el borrado", async () => {
    vi.mocked(deleteManagerSessionAction).mockResolvedValue({
      success: false,
      error: "No se puede modificar ni eliminar una sesión que ya tiene registros",
      code: "SESSION_ALREADY_LOGGED",
    });

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[]}
        groups={SAMPLE_GROUPS}
        athletes={SAMPLE_ATHLETES}
        sessions={[MANAGER_CLUB_SESSIONS[0]]}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^eliminar$/i }));
    const deleteDialog = screen.getByRole("dialog", {
      name: /eliminar sesión de grupo/i,
    });
    await act(async () => {
      fireEvent.click(
        within(deleteDialog).getByRole("button", { name: /confirmar eliminación/i }),
      );
    });

    expect(within(deleteDialog).getByRole("alert")).toHaveTextContent(
      /ya tiene registros/i,
    );
    expect(deleteDialog).toHaveAttribute("open");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("permite al Manager editar y eliminar una Customized Session sin registros", async () => {
    vi.mocked(updateManagerSessionAction).mockResolvedValue({
      success: true,
      data: {} as never,
    });
    vi.mocked(deleteManagerSessionAction).mockResolvedValue({
      success: true,
      data: undefined,
    });

    const openCustomSession: ScheduleSessionItem = {
      ...MANAGER_CLUB_SESSIONS[2],
      id: "mgr-custom-open",
      hasActiveEvent: false,
    };

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[]}
        groups={SAMPLE_GROUPS}
        athletes={SAMPLE_ATHLETES}
        sessions={[openCustomSession]}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /^editar$/i }));
    const editDialog = screen.getByRole("dialog", {
      name: /editar sesión personalizada/i,
    });
    fireEvent.change(within(editDialog).getByLabelText(/distancia/i), {
      target: { value: "20" },
    });
    await act(async () => {
      fireEvent.click(
        within(editDialog).getByRole("button", { name: /guardar cambios/i }),
      );
    });
    expect(updateManagerSessionAction).toHaveBeenCalledWith(
      CLUB_A.id,
      "mgr-custom-open",
      {
        sessionType: "tirada_larga",
        scheduledAt: "2026-11-26",
        targetDistanceM: 20000,
        targetPaceSPerKm: null,
        targetDurationS: null,
      },
    );

    fireEvent.click(screen.getByRole("button", { name: /^eliminar$/i }));
    const deleteDialog = screen.getByRole("dialog", {
      name: /eliminar sesión personalizada/i,
    });
    await act(async () => {
      fireEvent.click(
        within(deleteDialog).getByRole("button", { name: /confirmar eliminación/i }),
      );
    });
    expect(deleteManagerSessionAction).toHaveBeenCalledWith(
      CLUB_A.id,
      "mgr-custom-open",
    );
  });

  it("deshabilita Adaptar a atleta en grupos sin miembros y mantiene sesiones logueadas al filtrar por ex-miembro", () => {
    const emptyGroupSession: ScheduleSessionItem = {
      ...MANAGER_CLUB_SESSIONS[0],
      id: "mgr-empty-group",
      groupId: "grp-empty",
      groupName: "Grupo Vacío",
      hasLogs: true,
      loggedAthleteIds: ["ath-3"],
    };

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[]}
        groups={[
          ...SAMPLE_GROUPS,
          { id: "grp-empty", name: "Grupo Vacío", level: null, objective: null },
        ]}
        athletes={SAMPLE_ATHLETES}
        sessions={[emptyGroupSession]}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );

    // Hay atletas en el club, pero ninguno en grp-empty -> Adaptar a atleta deshabilitado
    expect(
      screen.getByRole("button", { name: /adaptar a atleta/i }),
    ).toBeDisabled();

    // Marta (ath-3) ya no está en grp-empty, pero registró esta sesión -> aparece al filtrar por Marta
    fireEvent.change(screen.getByLabelText(/^atleta$/i), {
      target: { value: "ath-3" },
    });
    expect(screen.getByText(/Grupo · Grupo Vacío/)).toBeInTheDocument();
  });

  it("bloquea el doble envío en el mismo frame mediante ref síncrono antes del re-render", async () => {
    let resolveCreate!: (value: { success: true; data: never }) => void;
    vi.mocked(createFreeSessionAction).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    );

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="athlete"
        templates={[]}
        groups={[]}
        athletes={[]}
        sessions={ATHLETE_SCHEDULE_SESSIONS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /planificar sesión libre/i }));
    const createDialog = screen.getByRole("dialog", { name: /planificar sesión libre/i });
    const form = within(createDialog).getByLabelText(/fecha/i).closest("form");
    expect(form).not.toBeNull();

    fireEvent.submit(form!);
    fireEvent.submit(form!);

    expect(createFreeSessionAction).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveCreate({ success: true, data: {} as never });
    });

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("permite al Athlete registrar sesión libre en un paso, editar/eliminar logs, otorgar consentimiento in-situ y ver Volume Alert", async () => {
    vi.mocked(createFreeSessionWithLogAction).mockResolvedValue({
      success: true,
      data: {
        session: {} as never,
        log: {} as never,
        volumeTrend: {
          currentWeekMeters: 22000,
          previousWeekMeters: 16000,
          deltaPercent: 37.5,
          volumeAlertTriggered: true,
        },
        volumeAlertCrossed: true,
      },
    });
    vi.mocked(createSessionLogAction).mockResolvedValue({
      success: true,
      data: {
        log: {} as never,
        volumeTrend: null,
        volumeAlertCrossed: false,
      },
    });
    vi.mocked(getSessionLogAction).mockResolvedValue({
      success: true,
      data: {
        id: "log-1",
        sessionId: "sess-group-1",
        athleteId: "ath-1",
        completed: true,
        rpe: 6,
        distanceM: 10000,
        durationS: 3000,
        performedAt: new Date("2026-11-24T10:00:00.000Z"),
        extra: null,
      },
    });
    vi.mocked(updateSessionLogAction).mockResolvedValue({
      success: true,
      data: {
        log: {} as never,
        volumeTrend: null,
        volumeAlertCrossed: false,
      },
    });
    vi.mocked(deleteSessionLogAction).mockResolvedValue({
      success: true,
      data: undefined,
    });

    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="athlete"
        templates={[]}
        groups={[]}
        athletes={[]}
        sessions={ATHLETE_SCHEDULE_SESSIONS}
        defaultStartDate={DEFAULT_START_DATE}
        clubTimezone="Europe/Madrid"
        hasHealthConsent={false}
      />,
    );

    // 1. + Registrar sesión libre en 1 paso otorgando consentimiento in-situ y disparando Volume Alert
    fireEvent.click(screen.getByRole("button", { name: /registrar sesión libre/i }));
    const freeLogDialog = screen.getByRole("dialog", { name: /registrar sesión libre/i });
    fireEvent.click(
      within(freeLogDialog).getByRole("switch", {
        name: /otorgar consentimiento de salud ahora/i,
      }),
    );
    fireEvent.click(within(freeLogDialog).getByRole("radio", { name: /RPE 7/i }));
    fireEvent.change(within(freeLogDialog).getByLabelText(/distancia/i), {
      target: { value: "12" },
    });

    await act(async () => {
      fireEvent.click(
        within(freeLogDialog).getByRole("button", { name: /guardar sesión libre/i }),
      );
    });

    expect(createFreeSessionWithLogAction).toHaveBeenCalledWith(
      CLUB_A.id,
      expect.objectContaining({
        completed: true,
        rpe: 7,
        distanceM: 12000,
        grantHealthConsent: true,
      }),
    );
    expect(screen.getByText(/Volume Alert · \+38%/i)).toBeInTheDocument();
    expect(screen.getByText(/22 km/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /entendido/i }));
    expect(screen.queryByText(/Volume Alert/i)).toBeNull();

    // 2. El consentimiento otorgado in-situ queda activo para la siguiente apertura del modal
    const logButtons = screen.getAllByRole("button", { name: /registrar métricas/i });
    fireEvent.click(logButtons[0]);
    const createLogDialog = screen.getByRole("dialog", {
      name: /registrar métricas de sesión/i,
    });
    expect(
      within(createLogDialog).queryByRole("switch", {
        name: /otorgar consentimiento de salud ahora/i,
      }),
    ).toBeNull();
    expect(
      within(createLogDialog).getByRole("radio", { name: /RPE 5/i }),
    ).not.toBeDisabled();
    fireEvent.click(within(createLogDialog).getByRole("radio", { name: /RPE 5/i }));

    await act(async () => {
      fireEvent.click(
        within(createLogDialog).getByRole("button", { name: /guardar métricas/i }),
      );
    });
    expect(createSessionLogAction).toHaveBeenCalledWith(
      CLUB_A.id,
      "sess-free-1",
      expect.objectContaining({ completed: true, rpe: 5, grantHealthConsent: false }),
    );

    // 3. Editar y borrar registro existente desde Editar registro
    fireEvent.click(screen.getByRole("button", { name: /editar registro/i }));
    const editLogDialog = screen.getByRole("dialog", {
      name: /editar métricas de sesión/i,
    });
    expect(await within(editLogDialog).findByDisplayValue("10")).toBeInTheDocument();

    fireEvent.change(within(editLogDialog).getByLabelText(/distancia/i), {
      target: { value: "11" },
    });
    await act(async () => {
      fireEvent.click(
        within(editLogDialog).getByRole("button", { name: /guardar cambios/i }),
      );
    });
    expect(updateSessionLogAction).toHaveBeenCalledWith(
      CLUB_A.id,
      "sess-group-1",
      expect.objectContaining({ distanceM: 11000 }),
    );

    fireEvent.click(screen.getByRole("button", { name: /editar registro/i }));
    const deleteLogDialog = screen.getByRole("dialog", {
      name: /editar métricas de sesión/i,
    });
    expect(await within(deleteLogDialog).findByDisplayValue("10")).toBeInTheDocument();
    fireEvent.click(
      within(deleteLogDialog).getByRole("button", { name: /eliminar registro/i }),
    );
    await act(async () => {
      fireEvent.click(
        within(deleteLogDialog).getByRole("button", { name: /confirmar eliminación/i }),
      );
    });
    expect(deleteSessionLogAction).toHaveBeenCalledWith(CLUB_A.id, "sess-group-1");
    expect(refresh).toHaveBeenCalledTimes(4);
  });

  it("no muestra acciones de registro de métricas ni sesión libre en un paso al Manager", () => {
    render(
      <TrainingWorkspace
        clubs={[CLUB_A]}
        activeClub={CLUB_A}
        role="manager"
        templates={[]}
        groups={SAMPLE_GROUPS}
        athletes={SAMPLE_ATHLETES}
        sessions={MANAGER_CLUB_SESSIONS}
        defaultStartDate={DEFAULT_START_DATE}
      />,
    );

    expect(screen.queryByRole("button", { name: /registrar sesión libre/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /registrar métricas/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /editar registro/i })).toBeNull();
  });

  it("formatea Volume Alert entre 10.01% y 10.49% sin redondear a +10%, limpia estado al cambiar de club y resetea consentimiento revocado", async () => {
    vi.mocked(createFreeSessionWithLogAction).mockResolvedValueOnce({
      success: true,
      data: {
        session: {} as never,
        log: {} as never,
        volumeTrend: {
          currentWeekMeters: 11020,
          previousWeekMeters: 10000,
          deltaPercent: 10.2,
          volumeAlertTriggered: true,
        },
        // Second log in a week already >10% does not re-notify (volumeAlertCrossed: false),
        // yet TrainingWorkspace still displays the banner from volumeTrend.volumeAlertTriggered.
        volumeAlertCrossed: false,
      },
    });
    vi.mocked(createSessionLogAction).mockResolvedValueOnce({
      success: false,
      error: "Necesitas otorgar tu consentimiento explícito de datos de salud",
      code: "HEALTH_CONSENT_REQUIRED",
    });

    const { rerender } = render(
      <TrainingWorkspace
        clubs={[CLUB_A, CLUB_B]}
        activeClub={CLUB_A}
        role="athlete"
        templates={[]}
        groups={[]}
        athletes={[]}
        sessions={ATHLETE_SCHEDULE_SESSIONS}
        defaultStartDate={DEFAULT_START_DATE}
        clubTimezone="Europe/Madrid"
        hasHealthConsent={false}
      />,
    );

    // 1. Dispara Volume Alert con +10.2% (nunca +10%) y otorga consentimiento in-situ
    fireEvent.click(screen.getByRole("button", { name: /registrar sesión libre/i }));
    const freeDialog = screen.getByRole("dialog", { name: /registrar sesión libre/i });
    fireEvent.click(
      within(freeDialog).getByRole("switch", {
        name: /otorgar consentimiento de salud ahora/i,
      }),
    );
    await act(async () => {
      fireEvent.click(
        within(freeDialog).getByRole("button", { name: /guardar sesión libre/i }),
      );
    });
    expect(screen.getByText(/Volume Alert · \+10\.2%/i)).toBeInTheDocument();

    // 2. Si luego el servidor devuelve HEALTH_CONSENT_REQUIRED (revocado en otra pestaña),
    // se limpia el override local de consentimiento en TrainingWorkspace
    const logButtons = screen.getAllByRole("button", { name: /registrar métricas/i });
    fireEvent.click(logButtons[0]);
    const createDialog = screen.getByRole("dialog", {
      name: /registrar métricas de sesión/i,
    });
    await act(async () => {
      fireEvent.click(
        within(createDialog).getByRole("button", { name: /guardar métricas/i }),
      );
    });
    fireEvent.click(within(createDialog).getByRole("button", { name: /^cancelar$/i }));

    // Reabrir modal debe mostrar nuevamente el aviso/switch de consentimiento
    fireEvent.click(screen.getAllByRole("button", { name: /registrar métricas/i })[0]);
    expect(
      within(screen.getByRole("dialog")).getByRole("switch", {
        name: /otorgar consentimiento de salud ahora/i,
      }),
    ).toBeInTheDocument();

    // 3. Cambiar de club cierra el modal y limpia el banner Volume Alert (volver a CLUB_A no lo reabre)
    fireEvent.change(screen.getByLabelText(/club activo/i), {
      target: { value: CLUB_B.id },
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(/Volume Alert/i)).toBeNull();

    rerender(
      <TrainingWorkspace
        clubs={[CLUB_A, CLUB_B]}
        activeClub={CLUB_A}
        role="athlete"
        templates={[]}
        groups={[]}
        athletes={[]}
        sessions={ATHLETE_SCHEDULE_SESSIONS}
        defaultStartDate={DEFAULT_START_DATE}
        clubTimezone="Europe/Madrid"
        hasHealthConsent={false}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
