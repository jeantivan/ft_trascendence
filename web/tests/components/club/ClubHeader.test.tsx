import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ClubHeader } from "@/components/club/ClubHeader";
import { updateOrganizationAction } from "@/lib/org/actions";

vi.mock("next/navigation", () => ({
  unstable_rethrow: vi.fn(),
}));

vi.mock("@/lib/org/actions", () => ({
  leaveClubAction: vi.fn(),
  updateOrganizationAction: vi.fn(),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

beforeEach(() => {
  vi.resetAllMocks();
});

const ORG_ID = "11111111-1111-4111-8111-111111111111";

describe("ClubHeader", () => {
  it("renders club name, description, timezone, Manager badge and edit/leave buttons", () => {
    render(
      <ClubHeader
        club={{
          id: ORG_ID,
          name: "Club Norte",
          description: "Salidas por el parque",
          timezone: "Europe/Madrid",
          deleteAt: null,
        }}
        membership={{
          orgId: ORG_ID,
          name: "Club Norte",
          role: "manager",
          isLastManager: true,
        }}
      />,
    );

    expect(screen.getByRole("heading", { level: 1, name: "Club Norte" })).toBeInTheDocument();
    expect(screen.getByText("Manager")).toBeInTheDocument();
    expect(screen.getByText("Salidas por el parque")).toBeInTheDocument();
    expect(screen.getByText("Zona horaria: Europe/Madrid")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar club" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abandonar club" })).toBeInTheDocument();
    expect(screen.queryByText(/programado su borrado/)).not.toBeInTheDocument();
  });

  it("renders Atleta badge, hides Editar club and omits description when null", () => {
    render(
      <ClubHeader
        club={{
          id: ORG_ID,
          name: "Club Sur",
          description: null,
          timezone: "UTC",
          deleteAt: null,
        }}
        membership={{
          orgId: ORG_ID,
          name: "Club Sur",
          role: "athlete",
          isLastManager: false,
        }}
      />,
    );

    expect(screen.getByText("Atleta")).toBeInTheDocument();
    expect(screen.getByText("Zona horaria: UTC")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar club" })).not.toBeInTheDocument();
    expect(screen.queryByText("Salidas por el parque")).not.toBeInTheDocument();
  });

  it("lets the Manager edit description and timezone in a Modal and closes on success", async () => {
    vi.mocked(updateOrganizationAction).mockResolvedValue({ success: true });

    render(
      <ClubHeader
        club={{
          id: ORG_ID,
          name: "Club Norte",
          description: "Salidas por el parque",
          timezone: "Europe/Madrid",
          deleteAt: null,
        }}
        membership={{
          orgId: ORG_ID,
          name: "Club Norte",
          role: "manager",
          isLastManager: false,
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Editar club" }));

    const dialog = screen.getByRole("dialog", { name: "Editar Club Norte" });
    const descriptionInput = within(dialog).getByLabelText("Descripción (opcional)");
    const timezoneSelect = within(dialog).getByLabelText("Zona horaria");

    fireEvent.change(descriptionInput, { target: { value: "Entrenos de pista" } });
    fireEvent.change(timezoneSelect, { target: { value: "UTC" } });

    await act(async () => {
      fireEvent.submit(dialog.querySelector("form")!);
    });

    expect(updateOrganizationAction).toHaveBeenCalledTimes(1);
    expect(vi.mocked(updateOrganizationAction).mock.calls[0][0]).toBe(ORG_ID);
    const sentForm = vi.mocked(updateOrganizationAction).mock.calls[0][2];
    expect(sentForm.get("description")).toBe("Entrenos de pista");
    expect(sentForm.get("timezone")).toBe("UTC");
    expect(screen.queryByRole("dialog", { name: "Editar Club Norte" })).not.toBeInTheDocument();
  });

  it("keeps the edit Modal open and shows the error when updateOrganizationAction fails", async () => {
    vi.mocked(updateOrganizationAction).mockResolvedValue({
      success: false,
      error: "Descripción o zona horaria no válidas",
    });

    render(
      <ClubHeader
        club={{
          id: ORG_ID,
          name: "Club Norte",
          description: "Salidas por el parque",
          timezone: "Europe/Madrid",
          deleteAt: null,
        }}
        membership={{
          orgId: ORG_ID,
          name: "Club Norte",
          role: "manager",
          isLastManager: false,
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Editar club" }));
    const dialog = screen.getByRole("dialog", { name: "Editar Club Norte" });

    await act(async () => {
      fireEvent.submit(dialog.querySelector("form")!);
    });

    expect(screen.getByRole("dialog", { name: "Editar Club Norte" })).toBeInTheDocument();
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Descripción o zona horaria no válidas");
  });

  it("shows a warning Alert when club deletion is scheduled", () => {
    render(
      <ClubHeader
        club={{
          id: ORG_ID,
          name: "Club Norte",
          description: null,
          timezone: "Europe/Madrid",
          deleteAt: new Date("2027-01-20T12:00:00.000Z"),
        }}
        membership={{
          orgId: ORG_ID,
          name: "Club Norte",
          role: "athlete",
          isLastManager: false,
        }}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      /Este club tiene programado su borrado para el 20\/01\/2027.*descargar tus datos desde tu cuenta/,
    );
  });

  it("disables submit button while updateOrganizationAction is pending", async () => {
    let resolveSave!: (value: { success: true }) => void;
    vi.mocked(updateOrganizationAction).mockImplementation(
      () => new Promise((resolve) => {
        resolveSave = resolve;
      }),
    );

    render(
      <ClubHeader
        club={{
          id: ORG_ID,
          name: "Club Norte",
          description: "Salidas por el parque",
          timezone: "Europe/Madrid",
          deleteAt: null,
        }}
        membership={{
          orgId: ORG_ID,
          name: "Club Norte",
          role: "manager",
          isLastManager: false,
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Editar club" }));
    const dialog = screen.getByRole("dialog", { name: "Editar Club Norte" });

    await act(async () => {
      fireEvent.submit(dialog.querySelector("form")!);
    });

    expect(within(dialog).getByRole("button", { name: "Guardando..." })).toBeDisabled();

    await act(async () => {
      resolveSave({ success: true });
    });

    expect(screen.queryByRole("dialog", { name: "Editar Club Norte" })).not.toBeInTheDocument();
  });
});
