import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CreateClubForm } from "@/components/club/CreateClubForm";
import { createOrganizationAction } from "@/lib/org/actions";

vi.mock("@/lib/org/actions", () => ({
  createOrganizationAction: vi.fn(),
}));

const CANDIDATES = [
  { id: "user-1", nick: "Ana", email: "ana@demo.local" },
  { id: "user-2", nick: null, email: "carlos@demo.local" },
];

describe("CreateClubForm", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("defaults timezone to Europe/Madrid, disables submit until name and initial Manager are set, and submits form fields", async () => {
    vi.mocked(createOrganizationAction).mockResolvedValue({ success: true, orgId: "org-1" });

    render(<CreateClubForm candidates={CANDIDATES} />);

    const nameInput = screen.getByLabelText("Nombre del club") as HTMLInputElement;
    const descInput = screen.getByLabelText("Descripción (opcional)") as HTMLInputElement;
    const timezoneSelect = screen.getByLabelText("Zona horaria") as HTMLSelectElement;
    const managerSelect = screen.getByLabelText("Manager inicial") as HTMLSelectElement;
    const submitButton = screen.getByRole("button", { name: "Crear club" });

    expect(timezoneSelect.value).toBe("Europe/Madrid");
    expect(submitButton).toBeDisabled();

    fireEvent.change(nameInput, { target: { value: "Club Retiro" } });
    fireEvent.change(descInput, { target: { value: "Rodajes los jueves" } });
    fireEvent.change(timezoneSelect, { target: { value: "UTC" } });
    expect(submitButton).toBeDisabled();

    fireEvent.change(managerSelect, { target: { value: "user-1" } });
    expect(submitButton).toBeEnabled();

    await act(async () => {
      fireEvent.submit(submitButton.closest("form")!);
    });

    expect(createOrganizationAction).toHaveBeenCalledTimes(1);
    const formData = vi.mocked(createOrganizationAction).mock.calls[0][1];
    expect(formData.get("name")).toBe("Club Retiro");
    expect(formData.get("description")).toBe("Rodajes los jueves");
    expect(formData.get("timezone")).toBe("UTC");
    expect(formData.getAll("managerIds")).toEqual(["user-1"]);

    expect(screen.getByRole("status")).toHaveTextContent("Club creado correctamente.");
    expect(nameInput.value).toBe("");
    expect(timezoneSelect.value).toBe("Europe/Madrid");
    expect(managerSelect.value).toBe("");
  });

  it("preserves what the Admin typed when creation fails", async () => {
    vi.mocked(createOrganizationAction).mockResolvedValue({
      success: false,
      error: "Ya existe un club con ese nombre",
    });

    render(<CreateClubForm candidates={CANDIDATES} />);

    const nameInput = screen.getByLabelText("Nombre del club") as HTMLInputElement;
    const managerSelect = screen.getByLabelText("Manager inicial") as HTMLSelectElement;
    fireEvent.change(nameInput, { target: { value: "Club Repetido" } });
    fireEvent.change(managerSelect, { target: { value: "user-2" } });

    await act(async () => {
      fireEvent.submit(screen.getByRole("button", { name: "Crear club" }).closest("form")!);
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Ya existe un club con ese nombre");
    expect(nameInput.value).toBe("Club Repetido");
    expect(managerSelect.value).toBe("user-2");
  });

  it("informs and disables creation when there are no eligible candidates", () => {
    render(<CreateClubForm candidates={[]} />);

    expect(screen.getByRole("status")).toHaveTextContent("No hay cuentas activas disponibles");
    expect(screen.getByLabelText("Manager inicial")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Crear club" })).toBeDisabled();
  });
});
