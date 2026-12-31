import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportAnalyticsButton } from "@/components/analytics/ExportAnalyticsButton";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const ATHLETE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("ExportAnalyticsButton", () => {
  const createObjectURL = vi.fn(() => "blob:http://localhost/test-export");
  const revokeObjectURL = vi.fn();
  const fetchMock = vi.fn<typeof fetch>();
  let clickSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
    clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(() => {
    clickSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it("downloads CSV with active filters and athleteId, and revokes the ObjectURL", async () => {
    fetchMock.mockResolvedValue(
      new Response("weekStart\r\n", {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="stridesync-analytics-2026-11-04.csv"',
        },
      }),
    );

    render(
      <ExportAnalyticsButton
        orgId={ORG_ID}
        athleteId={ATHLETE_ID}
        filters={{
          mode: "custom",
          from: "2026-09-01",
          to: "2026-10-15",
          sessionType: "intervalos",
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Exportar CSV" }));

    await waitFor(() => {
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/analytics/export?orgId=${ORG_ID}&format=csv&athleteId=${ATHLETE_ID}&from=2026-09-01&to=2026-10-15&sessionType=intervalos`,
      { method: "GET", credentials: "same-origin" },
    );
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/test-export");
    });
    expect(screen.getByRole("button", { name: "Exportar CSV" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Exportar JSON" })).toBeEnabled();
  });

  it("downloads JSON with an active preset", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": 'attachment; filename="stridesync-analytics-2026-11-04.json"',
        },
      }),
    );

    render(
      <ExportAnalyticsButton
        orgId={ORG_ID}
        filters={{ mode: "preset", weeks: 12 }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Exportar JSON" }));

    await waitFor(() => {
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/analytics/export?orgId=${ORG_ID}&format=json&weeks=12`,
      { method: "GET", credentials: "same-origin" },
    );
    await waitFor(() => {
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/test-export");
    });
  });

  it("disables both buttons while the download is in progress (rule 1 of #238)", async () => {
    let resolveFetch: ((response: Response) => void) | undefined;
    fetchMock.mockReturnValue(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
    );

    render(
      <ExportAnalyticsButton
        orgId={ORG_ID}
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Exportar CSV" }));

    expect(screen.getByRole("button", { name: "Exportando CSV..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Exportar JSON" })).toBeDisabled();

    resolveFetch?.(
      new Response("weekStart\r\n", {
        status: 200,
        headers: { "Content-Type": "text/csv; charset=utf-8" },
      }),
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Exportar CSV" })).toBeEnabled();
    });
    expect(screen.getByRole("button", { name: "Exportar JSON" })).toBeEnabled();
  });

  it("revokes the ObjectURL even if the synthetic click throws an error", async () => {
    clickSpy.mockImplementation(() => {
      throw new Error("download blocked");
    });
    fetchMock.mockResolvedValue(
      new Response("weekStart\r\n", {
        status: 200,
        headers: { "Content-Type": "text/csv; charset=utf-8" },
      }),
    );

    render(
      <ExportAnalyticsButton
        orgId={ORG_ID}
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Exportar CSV" }));

    await waitFor(() => {
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/test-export");
    });
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it.each([
    [400, /filtros seleccionados/i],
    [401, /sesión ha expirado/i],
    [403, /no tienes permisos/i],
    [404, /no se encontraron métricas/i],
    [500, /no se pudo completar/i],
  ])("shows an error Alert on HTTP %i", async (status, expectedText) => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "fail" }), { status }),
    );

    render(
      <ExportAnalyticsButton
        orgId={ORG_ID}
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Exportar CSV" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(expectedText);
    });
    expect(screen.getByRole("button", { name: "Exportar CSV" })).toBeEnabled();
  });

  it("shows an error Alert on network failure", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    render(
      <ExportAnalyticsButton
        orgId={ORG_ID}
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Exportar JSON" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/no se pudo conectar/i);
    });
  });
});
