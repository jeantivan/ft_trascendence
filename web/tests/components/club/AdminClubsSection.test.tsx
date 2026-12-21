import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminClubsSection } from "@/components/club/AdminClubsSection";
import {
  assignManagerAction,
  cancelOrganizationDeletionAction,
  removeManagerAction,
  scheduleOrganizationDeletionAction,
} from "@/lib/org/actions";
import type { AdminClubSummary, ManagerCandidate } from "@/lib/org/admin-club-queries";
import { deleteGroupAction } from "@/lib/org/group-actions";

const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  unstable_rethrow: vi.fn(),
  useRouter: () => ({ refresh }),
}));

vi.mock("@/lib/org/actions", () => ({
  assignManagerAction: vi.fn(),
  cancelOrganizationDeletionAction: vi.fn(),
  removeManagerAction: vi.fn(),
  scheduleOrganizationDeletionAction: vi.fn(),
}));

vi.mock("@/lib/org/group-actions", () => ({
  deleteGroupAction: vi.fn(),
}));

const CLUB: AdminClubSummary = {
  id: "org-1",
  name: "Club Demo",
  description: "Salimos por el Retiro",
  timezone: "Europe/Madrid",
  deleteAt: null,
  memberCount: 4,
  managers: [
    { id: "mgr-1", nick: "Ana", email: "ana@demo.local", blocked: false },
    { id: "mgr-2", nick: "Bloq", email: "bloq@demo.local", blocked: true },
  ],
  groups: [
    { id: "grp-1", orgId: "org-1", name: "Avanzado", level: "Alto", objective: "Maratón", memberCount: 1 },
  ],
};

const CANDIDATES: ManagerCandidate[] = [
  { id: "mgr-1", nick: "Ana", email: "ana@demo.local" },
  { id: "user-3", nick: "Carlos", email: "carlos@demo.local" },
];

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  });
});

beforeEach(() => {
  vi.resetAllMocks();
});

describe("AdminClubsSection", () => {
  it("shows empty message when there are no clubs", () => {
    render(<AdminClubsSection clubs={[]} candidates={CANDIDATES} />);

    expect(screen.getByText("Todavía no hay clubes.")).toBeInTheDocument();
  });

  it("assigns a candidate who is not already a Manager of the club", async () => {
    vi.mocked(assignManagerAction).mockResolvedValue({ success: true });

    render(<AdminClubsSection clubs={[CLUB]} candidates={CANDIDATES} />);

    expect(screen.getByText("Bloqueado")).toBeInTheDocument();
    const select = screen.getByLabelText("Asignar Manager") as HTMLSelectElement;
    const optionValues = Array.from(select.options).map((o) => o.value);
    expect(optionValues).not.toContain("mgr-1");
    expect(optionValues).toContain("user-3");

    const assignButton = screen.getByRole("button", { name: "Asignar Manager" });
    expect(assignButton).toBeDisabled();

    fireEvent.change(select, { target: { value: "user-3" } });
    expect(assignButton).toBeEnabled();

    await act(async () => {
      fireEvent.submit(assignButton.closest("form")!);
    });

    expect(assignManagerAction).toHaveBeenCalledTimes(1);
    expect(vi.mocked(assignManagerAction).mock.calls[0][0]).toBe("org-1");
    expect(vi.mocked(assignManagerAction).mock.calls[0][2].get("userId")).toBe("user-3");
    expect(screen.getByRole("status")).toHaveTextContent("Manager asignado al club.");
  });

  it("asks confirmation in a Modal before removing a Manager and shows LastManagerError", async () => {
    vi.mocked(removeManagerAction).mockResolvedValue({
      success: false,
      error: "El club no puede quedarse sin Manager",
    });

    render(<AdminClubsSection clubs={[CLUB]} candidates={CANDIDATES} />);

    fireEvent.click(screen.getAllByRole("button", { name: "Retirar" })[0]);

    expect(screen.getByText(/¿Retirar a Ana \(ana@demo.local\) como Manager\?/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Sí, retirar" }).closest("form")!);
    });

    expect(removeManagerAction).toHaveBeenCalledTimes(1);
    expect(vi.mocked(removeManagerAction).mock.calls[0][0]).toBe("org-1");
    expect(vi.mocked(removeManagerAction).mock.calls[0][2].get("userId")).toBe("mgr-1");
    expect(screen.getByRole("alert")).toHaveTextContent("El club no puede quedarse sin Manager");
  });

  it("lists the club Groups (or empty info) without Manager write controls", () => {
    const { rerender } = render(<AdminClubsSection clubs={[CLUB]} candidates={CANDIDATES} />);

    expect(screen.getByText("Avanzado")).toBeInTheDocument();
    expect(screen.getByText("Alto · Maratón · 1 Athlete")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Crear grupo" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Editar/ })).not.toBeInTheDocument();

    rerender(<AdminClubsSection clubs={[{ ...CLUB, groups: [] }]} candidates={CANDIDATES} />);
    expect(screen.getByText("Este club no tiene grupos actualmente.")).toBeInTheDocument();
  });

  it("asks confirmation in a Modal before deleting a Group and calls deleteGroupAction", async () => {
    vi.mocked(deleteGroupAction).mockResolvedValue({ success: true });

    render(<AdminClubsSection clubs={[CLUB]} candidates={CANDIDATES} />);

    fireEvent.click(screen.getByRole("button", { name: "Eliminar grupo Avanzado" }));
    expect(deleteGroupAction).not.toHaveBeenCalled();

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(/¿Eliminar el grupo Avanzado\?/);

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Eliminar" }));
    });

    expect(deleteGroupAction).toHaveBeenCalledWith("org-1", "grp-1");
    expect(screen.getByRole("status")).toHaveTextContent("Grupo eliminado.");
  });

  it("shows stale notice and refreshes when deleteGroupAction throws (already deleted)", async () => {
    vi.mocked(deleteGroupAction).mockRejectedValue(new Error("NEXT_HTTP_ERROR_FALLBACK;404"));

    render(<AdminClubsSection clubs={[CLUB]} candidates={CANDIDATES} />);

    fireEvent.click(screen.getByRole("button", { name: "Eliminar grupo Avanzado" }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Eliminar" }));
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/puede que el grupo ya no exista/);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows error alert and refreshes when deleteGroupAction returns an error", async () => {
    vi.mocked(deleteGroupAction).mockResolvedValue({
      success: false,
      error: "El club ya no existe",
    });

    render(<AdminClubsSection clubs={[CLUB]} candidates={CANDIDATES} />);

    fireEvent.click(screen.getByRole("button", { name: "Eliminar grupo Avanzado" }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Eliminar" }));
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("El club ya no existe");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("asks confirmation in a Modal before scheduling club deletion", async () => {
    vi.mocked(scheduleOrganizationDeletionAction).mockResolvedValue({
      success: true,
      deleteAt: new Date("2027-01-20T00:00:00.000Z"),
    });

    render(<AdminClubsSection clubs={[CLUB]} candidates={CANDIDATES} />);

    fireEvent.click(screen.getByRole("button", { name: "Programar borrado" }));
    expect(scheduleOrganizationDeletionAction).not.toHaveBeenCalled();

    const dialog = screen.getByRole("dialog", { name: "¿Programar el borrado de Club Demo?" });
    expect(dialog).toHaveTextContent(/30 días/);

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Sí, programar borrado" }));
    });

    expect(scheduleOrganizationDeletionAction).toHaveBeenCalledWith("org-1");
    expect(screen.queryByRole("dialog", { name: "¿Programar el borrado de Club Demo?" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Borrado del club programado para dentro de 30 días.");
  });

  it("shows Cancelar borrado when deleteAt is set and calls cancelOrganizationDeletionAction", async () => {
    vi.mocked(cancelOrganizationDeletionAction).mockResolvedValue({ success: true });

    render(
      <AdminClubsSection
        clubs={[{ ...CLUB, deleteAt: new Date("2027-01-20T12:00:00.000Z") }]}
        candidates={CANDIDATES}
      />,
    );

    expect(screen.queryByRole("button", { name: "Programar borrado" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar borrado" }));

    const dialog = screen.getByRole("dialog", { name: "¿Cancelar el borrado de Club Demo?" });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Sí, cancelar borrado" }));
    });

    expect(cancelOrganizationDeletionAction).toHaveBeenCalledWith("org-1");
    expect(screen.getByRole("status")).toHaveTextContent("Borrado programado del club cancelado.");
  });

  it("shows domain error when scheduling club deletion fails", async () => {
    vi.mocked(scheduleOrganizationDeletionAction).mockResolvedValue({
      success: false,
      error: "El borrado del club ya está programado",
    });

    render(<AdminClubsSection clubs={[CLUB]} candidates={CANDIDATES} />);

    fireEvent.click(screen.getByRole("button", { name: "Programar borrado" }));
    const dialog = screen.getByRole("dialog", { name: "¿Programar el borrado de Club Demo?" });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Sí, programar borrado" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("El borrado del club ya está programado");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows error and refreshes when cancelling club deletion fails", async () => {
    vi.mocked(cancelOrganizationDeletionAction).mockResolvedValue({
      success: false,
      error: "El club no tiene un borrado programado activo",
    });

    render(
      <AdminClubsSection
        clubs={[{ ...CLUB, deleteAt: new Date("2027-01-20T12:00:00.000Z") }]}
        candidates={CANDIDATES}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancelar borrado" }));
    const dialog = screen.getByRole("dialog", { name: "¿Cancelar el borrado de Club Demo?" });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Sí, cancelar borrado" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("El club no tiene un borrado programado activo");
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
