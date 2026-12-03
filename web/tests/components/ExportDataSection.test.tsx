import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportDataSection } from "@/components/gdpr/ExportDataSection";

function makeResponse(
  status: number,
  body?: unknown,
  headers: Record<string, string> = {},
): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers(headers),
    json: async () => body,
  } as Response;
}

const requestButton = () => screen.getByRole("button", { name: /Enviar código|Reenviar en|Enviando/ });
const exportButton = () => screen.getByRole("button", { name: /Exportar datos|Solicitando/ });
const codeInput = () => screen.getByLabelText("Código de confirmación") as HTMLInputElement;

async function clickRequest() {
  await act(async () => {
    fireEvent.click(requestButton());
  });
}

function typeCode(value: string) {
  fireEvent.change(codeInput(), { target: { value } });
}

async function submitExport() {
  await act(async () => {
    fireEvent.click(exportButton());
  });
}

describe("ExportDataSection", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("starts without the placeholder notice, with an empty code field and disabled submit button", () => {
    render(<ExportDataSection />);

    expect(screen.queryByText(/próximamente/i)).not.toBeInTheDocument();
    expect(requestButton()).toBeEnabled();
    expect(codeInput()).toBeEnabled();
    expect(codeInput().value).toBe("");
    expect(exportButton()).toBeDisabled();
  });

  it("requests the OTP code, informs the user and runs the 60 s cooldown", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(makeResponse(204));
    render(<ExportDataSection />);

    await clickRequest();

    expect(fetchMock).toHaveBeenCalledWith("/api/gdpr/export/otp", { method: "POST" });
    expect(screen.getByRole("status")).toHaveTextContent("Te hemos enviado un código a tu correo");
    expect(requestButton()).toHaveTextContent("Reenviar en 60 s");
    expect(requestButton()).toBeDisabled();

    for (let second = 0; second < 60; second++) {
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
    }

    expect(requestButton()).toHaveTextContent("Enviar código");
    expect(requestButton()).toBeEnabled();
  });

  it("shows cooldown and hourly rate-limit errors using Retry-After", async () => {
    fetchMock.mockResolvedValueOnce(makeResponse(429, { error: "cooldown" }, { "Retry-After": "42" }));
    render(<ExportDataSection />);

    await clickRequest();
    expect(screen.getByRole("alert")).toHaveTextContent("Ya se envió un código hace poco");
    expect(requestButton()).toHaveTextContent("Reenviar en 42 s");

    fetchMock.mockResolvedValueOnce(makeResponse(429, { error: "limit" }, { "Retry-After": "3412" }));
    render(<ExportDataSection />);
    const buttons = screen.getAllByRole("button", { name: /Enviar código/ });
    await act(async () => {
      fireEvent.click(buttons[buttons.length - 1]);
    });
    expect(screen.getAllByRole("alert")[1]).toHaveTextContent("límite de códigos por hora");
  });

  it("disables submit while in flight, ignores rapid double click and shows pending state", async () => {
    let resolveFetch!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    render(<ExportDataSection />);
    typeCode("12ab3456");
    expect(codeInput().value).toBe("123456");
    expect(exportButton()).toBeEnabled();

    fireEvent.click(exportButton());
    fireEvent.click(exportButton());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/gdpr/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ otp: "123456" }),
    });
    expect(exportButton()).toBeDisabled();
    expect(exportButton()).toHaveTextContent("Solicitando…");

    await act(async () => {
      resolveFetch(makeResponse(202, { export_id: "exp-123", status: "pending" }));
    });

    expect(screen.getByText("Pendiente")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/correo electrónico/);
    expect(screen.getByRole("button", { name: "Actualizar estado" })).toBeEnabled();
  });

  it("shows clear errors on 403 invalid code and 409 already active export", async () => {
    fetchMock
      .mockResolvedValueOnce(makeResponse(403, { error: "Invalid or expired code" }))
      .mockResolvedValueOnce(makeResponse(409, { error: "An export is already active" }));

    render(<ExportDataSection />);
    typeCode("000000");
    await submitExport();
    expect(screen.getByRole("alert")).toHaveTextContent("Código no válido o caducado");

    typeCode("123456");
    await submitExport();
    expect(screen.getByRole("alert")).toHaveTextContent("Ya tienes una exportación activa");
  });

  it("polls every 2 s while pending, stops when ready, and cleans up on unmount", async () => {
    vi.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(makeResponse(200, { status: "pending", expires_at: null }))
      .mockResolvedValueOnce(
        makeResponse(200, { status: "ready", expires_at: "2026-12-07T10:00:00.000Z" }),
      );

    render(<ExportDataSection initialExport={{ id: "exp-1", status: "pending", expiresAt: null }} />);
    expect(screen.getByText("Pendiente")).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/gdpr/export/exp-1", { method: "GET" });
    expect(screen.getByText("Pendiente")).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Lista")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/Revisa tu correo electrónico/);

    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockClear();
    const { unmount } = render(
      <ExportDataSection initialExport={{ id: "exp-2", status: "pending", expiresAt: null }} />,
    );
    unmount();
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("supports manual status refresh and lets the user retry if the export failed", async () => {
    fetchMock.mockResolvedValueOnce(makeResponse(200, { status: "failed", expires_at: null }));

    render(<ExportDataSection initialExport={{ id: "exp-3", status: "pending", expiresAt: null }} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Actualizar estado" }));
    });

    expect(fetchMock).toHaveBeenCalledWith("/api/gdpr/export/exp-3", { method: "GET" });
    expect(screen.getByText("Fallida")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo completar la exportación anterior");
    expect(requestButton()).toBeEnabled();
  });

  it("shows ready initialExport from SSR without rendering the OTP form", () => {
    render(
      <ExportDataSection
        initialExport={{
          id: "exp-4",
          status: "ready",
          expiresAt: "2026-12-07T10:00:00.000Z",
        }}
      />,
    );

    expect(screen.getByText("Lista")).toBeInTheDocument();
    expect(screen.queryByLabelText("Código de confirmación")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("7 de diciembre de 2026");
  });
});
