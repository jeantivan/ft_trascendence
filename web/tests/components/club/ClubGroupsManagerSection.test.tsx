import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ClubGroupsManagerSection } from "@/components/club/ClubGroupsManagerSection";
import {
  addGroupMemberAction,
  createGroupAction,
  deleteGroupAction,
  removeGroupMemberAction,
  updateGroupAction,
} from "@/lib/org/group-actions";

const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

vi.mock("@/lib/org/group-actions", () => ({
  createGroupAction: vi.fn(),
  updateGroupAction: vi.fn(),
  deleteGroupAction: vi.fn(),
  addGroupMemberAction: vi.fn(),
  removeGroupMemberAction: vi.fn(),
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
const GROUP_ID = "22222222-2222-4222-8222-222222222222";
const ANA = { userId: "33333333-3333-4333-8333-333333333333", email: "ana@demo.local", nick: "Ana" };
const LUIS = { userId: "44444444-4444-4444-8444-444444444444", email: "luis@demo.local", nick: null };
const GROUP = { id: GROUP_ID, orgId: ORG_ID, name: "Avanzado", level: "Alto", objective: "Maratón", memberCount: 1 };

function renderSection(overrides: Partial<Parameters<typeof ClubGroupsManagerSection>[0]> = {}) {
  return render(
    <ClubGroupsManagerSection
      orgId={ORG_ID}
      groups={[GROUP]}
      membersByGroup={{ [GROUP_ID]: [ANA] }}
      athletes={[ANA, LUIS]}
      {...overrides}
    />,
  );
}

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
  });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("ClubGroupsManagerSection", () => {
  it("lists the Groups with level, objective and member count", () => {
    renderSection();

    expect(screen.getByRole("heading", { name: "Avanzado" })).toBeInTheDocument();
    expect(screen.getByText("Nivel: Alto")).toBeInTheDocument();
    expect(screen.getByText("Objetivo: Maratón")).toBeInTheDocument();
    expect(screen.getByText("1 Athlete")).toBeInTheDocument();
  });

  it("shows an empty state when the club has no Groups", () => {
    renderSection({ groups: [], membersByGroup: {} });

    expect(screen.getByText("Todavía no hay grupos")).toBeInTheDocument();
  });

  it("creates a Group with the three fields", async () => {
    vi.mocked(createGroupAction).mockResolvedValue({ success: true, groupId: "new" });
    renderSection();

    await click(screen.getByRole("button", { name: "Crear grupo" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Nombre"), { target: { value: "Iniciación" } });
    fireEvent.change(within(dialog).getByLabelText("Nivel"), { target: { value: "Bajo" } });
    fireEvent.change(within(dialog).getByLabelText("Objetivo"), { target: { value: "5K" } });
    await click(within(dialog).getByRole("button", { name: "Guardar" }));

    const [orgId, , formData] = vi.mocked(createGroupAction).mock.calls[0];
    expect(orgId).toBe(ORG_ID);
    expect([formData.get("name"), formData.get("level"), formData.get("objective")]).toEqual([
      "Iniciación",
      "Bajo",
      "5K",
    ]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the dialog open and shows the error when the action fails", async () => {
    vi.mocked(createGroupAction).mockResolvedValue({ success: false, error: "Nombre, nivel u objetivo no válidos" });
    renderSection();

    await click(screen.getByRole("button", { name: "Crear grupo" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Nombre"), { target: { value: "Iniciación" } });
    fireEvent.change(within(dialog).getByLabelText("Nivel"), { target: { value: "Bajo" } });
    fireEvent.change(within(dialog).getByLabelText("Objetivo"), { target: { value: "5K" } });
    await click(within(dialog).getByRole("button", { name: "Guardar" }));

    expect(screen.getByRole("dialog")).toHaveTextContent("Nombre, nivel u objetivo no válidos");
  });

  it("names the empty fields and does not call the action", async () => {
    renderSection();

    await click(screen.getByRole("button", { name: "Crear grupo" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Nombre"), { target: { value: "Prueba" } });
    await click(within(dialog).getByRole("button", { name: "Guardar" }));

    expect(dialog).toHaveTextContent("Rellena los campos: Nivel, Objetivo.");
    expect(createGroupAction).not.toHaveBeenCalled();
  });

  it("edits a Group starting from its current values", async () => {
    vi.mocked(updateGroupAction).mockResolvedValue({ success: true });
    renderSection();

    await click(screen.getByRole("button", { name: "Editar Avanzado" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText("Nombre")).toHaveValue("Avanzado");
    fireEvent.change(within(dialog).getByLabelText("Nivel"), { target: { value: "Medio" } });
    await click(within(dialog).getByRole("button", { name: "Guardar" }));

    const [orgId, groupId, , formData] = vi.mocked(updateGroupAction).mock.calls[0];
    expect([orgId, groupId]).toEqual([ORG_ID, GROUP_ID]);
    expect([formData.get("name"), formData.get("level"), formData.get("objective")]).toEqual([
      "Avanzado",
      "Medio",
      "Maratón",
    ]);
  });

  it("asks for confirmation before deleting and deletes on confirm", async () => {
    vi.mocked(deleteGroupAction).mockResolvedValue({ success: true });
    renderSection();

    await click(screen.getByRole("button", { name: "Eliminar Avanzado" }));
    expect(deleteGroupAction).not.toHaveBeenCalled();
    await click(within(screen.getByRole("dialog")).getByRole("button", { name: "Eliminar" }));

    expect(deleteGroupAction).toHaveBeenCalledWith(ORG_ID, GROUP_ID);
  });

  it("adds an Athlete that is not in the Group yet", async () => {
    vi.mocked(addGroupMemberAction).mockResolvedValue({ success: true });
    renderSection();

    await click(screen.getByRole("button", { name: "Athletes de Avanzado" }));
    const dialog = screen.getByRole("dialog");
    // Ana is already in: only Luis (no nick: shows the email) can be added
    expect(within(dialog).getByRole("option", { name: "luis@demo.local" })).toBeInTheDocument();
    expect(within(dialog).queryByRole("option", { name: "Ana" })).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Añadir Athlete"), { target: { value: LUIS.userId } });
    await click(within(dialog).getByRole("button", { name: "Añadir" }));

    const [orgId, groupId, , formData] = vi.mocked(addGroupMemberAction).mock.calls[0];
    expect([orgId, groupId, formData.get("userId")]).toEqual([ORG_ID, GROUP_ID, LUIS.userId]);
  });

  it("removes a member from the Group", async () => {
    vi.mocked(removeGroupMemberAction).mockResolvedValue({ success: true });
    renderSection();

    await click(screen.getByRole("button", { name: "Athletes de Avanzado" }));
    await click(screen.getByRole("button", { name: "Quitar a Ana del grupo" }));

    const [, groupId, , formData] = vi.mocked(removeGroupMemberAction).mock.calls[0];
    expect([groupId, formData.get("userId")]).toEqual([GROUP_ID, ANA.userId]);
  });

  it("closes the dialog, warns and refreshes when the action throws (Group gone in another tab)", async () => {
    vi.mocked(deleteGroupAction).mockRejectedValue(new Error("NEXT_HTTP_ERROR_FALLBACK;404"));
    renderSection();

    await click(screen.getByRole("button", { name: "Eliminar Avanzado" }));
    await click(within(screen.getByRole("dialog")).getByRole("button", { name: "Eliminar" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText(/puede que el grupo ya no exista/)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("does the same when removing a member throws", async () => {
    vi.mocked(removeGroupMemberAction).mockRejectedValue(new Error("404"));
    renderSection();

    await click(screen.getByRole("button", { name: "Athletes de Avanzado" }));
    await click(screen.getByRole("button", { name: "Quitar a Ana del grupo" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText(/puede que el grupo ya no exista/)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
