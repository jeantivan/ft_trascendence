import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ReportMessageButton } from "@/components/social/ReportMessageButton";
import { reportMessageAction } from "@/lib/social/report-actions";

vi.mock("@/lib/social/report-actions", () => ({
  reportMessageAction: vi.fn(),
}));

beforeAll(() => {
  // jsdom does not implement showModal() or close() on <dialog> (as in Modal.test.tsx)
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

const MESSAGE_ID = "42";

beforeEach(() => {
  vi.resetAllMocks();
});

describe("ReportMessageButton", () => {
  it("opens a Modal with the four reasons unchecked and enables sending once one is chosen", () => {
    render(<ReportMessageButton messageId={MESSAGE_ID} />);

    fireEvent.click(screen.getByRole("button", { name: "Denunciar" }));

    const dialog = screen.getByRole("dialog", { name: "Denunciar mensaje" });
    const reasons = within(dialog).getByRole("radiogroup", { name: "Motivo de la denuncia" });
    expect(within(reasons).getAllByRole("radio")).toHaveLength(4);
    for (const name of ["Acoso", "Spam", "Contenido inapropiado", "Otro"]) {
      expect(within(reasons).getByRole("radio", { name })).not.toBeChecked();
    }
    const send = within(dialog).getByRole("button", { name: "Enviar denuncia" });
    expect(send).toBeDisabled();

    fireEvent.click(within(reasons).getByRole("radio", { name: "Spam" }));

    expect(within(reasons).getByRole("radio", { name: "Spam" })).toBeChecked();
    expect(send).toBeEnabled();
  });

  it("sends the chosen reason, closes the Modal and leaves the button as Denunciado, disabled", async () => {
    vi.mocked(reportMessageAction).mockResolvedValue({ success: true, data: { reportId: "7" } });
    render(<ReportMessageButton messageId={MESSAGE_ID} />);

    fireEvent.click(screen.getByRole("button", { name: "Denunciar" }));
    const dialog = screen.getByRole("dialog", { name: "Denunciar mensaje" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Acoso" }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Enviar denuncia" }));
    });

    expect(reportMessageAction).toHaveBeenCalledTimes(1);
    expect(reportMessageAction).toHaveBeenCalledWith({ messageId: MESSAGE_ID, reason: "harassment" });
    expect(screen.queryByRole("dialog", { name: "Denunciar mensaje" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Denunciado" })).toBeDisabled();
  });

  it("sends once on a double click and cannot be closed while the report is being sent", async () => {
    let resolveReport!: (value: { success: true; data: { reportId: string } }) => void;
    vi.mocked(reportMessageAction).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveReport = resolve;
        }),
    );
    render(<ReportMessageButton messageId={MESSAGE_ID} />);

    fireEvent.click(screen.getByRole("button", { name: "Denunciar" }));
    const dialog = screen.getByRole("dialog", { name: "Denunciar mensaje" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Spam" }));
    const send = within(dialog).getByRole("button", { name: "Enviar denuncia" });
    fireEvent.click(send);
    fireEvent.click(send);

    expect(reportMessageAction).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole("button", { name: "Enviando..." })).toBeDisabled();
    expect(within(dialog).getByRole("radio", { name: "Acoso" })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    // Escape makes the browser fire "cancel" on the <dialog> (as in Modal.test.tsx)
    fireEvent(dialog, new Event("cancel", { cancelable: true }));

    expect(screen.getByRole("dialog", { name: "Denunciar mensaje" })).toBeInTheDocument();

    // Let the pending send finish, so the test ends with no update in flight
    await act(async () => {
      resolveReport({ success: true, data: { reportId: "7" } });
    });
  });

  it("shows the server error inside the Modal and keeps it open", async () => {
    vi.mocked(reportMessageAction).mockResolvedValue({
      success: false,
      error: "Ya has denunciado este mensaje",
    });
    render(<ReportMessageButton messageId={MESSAGE_ID} />);

    fireEvent.click(screen.getByRole("button", { name: "Denunciar" }));
    const dialog = screen.getByRole("dialog", { name: "Denunciar mensaje" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Otro" }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Enviar denuncia" }));
    });

    expect(screen.getByRole("dialog", { name: "Denunciar mensaje" })).toBeInTheDocument();
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Ya has denunciado este mensaje");
    expect(within(dialog).getByRole("button", { name: "Cancelar" })).toBeEnabled();
  });

  it("shows a generic error when the report cannot be sent and lets the user try again", async () => {
    vi.mocked(reportMessageAction)
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ success: true, data: { reportId: "7" } });
    render(<ReportMessageButton messageId={MESSAGE_ID} />);

    fireEvent.click(screen.getByRole("button", { name: "Denunciar" }));
    const dialog = screen.getByRole("dialog", { name: "Denunciar mensaje" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Spam" }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Enviar denuncia" }));
    });

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "No se pudo enviar la denuncia. Inténtalo de nuevo.",
    );

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Enviar denuncia" }));
    });

    expect(reportMessageAction).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Denunciado" })).toBeDisabled();
  });

  it("hides the previous error while the report is sent again", async () => {
    let resolveRetry!: (value: { success: true; data: { reportId: string } }) => void;
    vi.mocked(reportMessageAction)
      .mockRejectedValueOnce(new Error("network"))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRetry = resolve;
          }),
      );
    render(<ReportMessageButton messageId={MESSAGE_ID} />);

    fireEvent.click(screen.getByRole("button", { name: "Denunciar" }));
    const dialog = screen.getByRole("dialog", { name: "Denunciar mensaje" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Spam" }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Enviar denuncia" }));
    });
    expect(within(dialog).getByRole("alert")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Enviar denuncia" }));

    expect(within(dialog).getByRole("button", { name: "Enviando..." })).toBeDisabled();
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();

    // Let the pending send finish, so the test ends with no update in flight
    await act(async () => {
      resolveRetry({ success: true, data: { reportId: "7" } });
    });
  });

  it("forgets the chosen reason and the error when the Modal is closed and opened again", async () => {
    vi.mocked(reportMessageAction).mockResolvedValue({
      success: false,
      error: "Ya has denunciado este mensaje",
    });
    render(<ReportMessageButton messageId={MESSAGE_ID} />);

    fireEvent.click(screen.getByRole("button", { name: "Denunciar" }));
    const dialog = screen.getByRole("dialog", { name: "Denunciar mensaje" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Contenido inapropiado" }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Enviar denuncia" }));
    });
    expect(within(dialog).getByRole("alert")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    fireEvent.click(screen.getByRole("button", { name: "Denunciar" }));

    const reopened = screen.getByRole("dialog", { name: "Denunciar mensaje" });
    expect(within(reopened).getByRole("radio", { name: "Contenido inapropiado" })).not.toBeChecked();
    expect(within(reopened).queryByRole("alert")).not.toBeInTheDocument();
    expect(within(reopened).getByRole("button", { name: "Enviar denuncia" })).toBeDisabled();
  });
});
