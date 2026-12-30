import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

import { AnalyticsFiltersBar } from "@/components/analytics/AnalyticsFiltersBar";

describe("AnalyticsFiltersBar", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("renders period presets and session type selector without reset button on default filters", () => {
    render(
      <AnalyticsFiltersBar
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    expect(screen.getByLabelText("Periodo")).toHaveValue("6");
    expect(screen.getByLabelText("Tipo de sesión")).toHaveValue("");
    expect(screen.queryByLabelText("Desde")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Hasta")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Restablecer filtros" }),
    ).not.toBeInTheDocument();
  });

  it("navigates immediately when selecting preset weeks while preserving sessionType and athleteId", () => {
    render(
      <AnalyticsFiltersBar
        orgId="org-1"
        athleteId="ath-2"
        filters={{ mode: "preset", weeks: 6, sessionType: "intervalos" }}
      />,
    );

    fireEvent.change(screen.getByLabelText("Periodo"), {
      target: { value: "12" },
    });

    expect(push).toHaveBeenCalledWith(
      "/dashboard?orgId=org-1&athleteId=ath-2&weeks=12&sessionType=intervalos",
      { scroll: false },
    );
  });

  it("preserves focus on the period select when switching presets via keyboard", () => {
    const { rerender } = render(
      <AnalyticsFiltersBar
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    const periodSelect = screen.getByLabelText("Periodo");
    periodSelect.focus();
    expect(periodSelect).toHaveFocus();

    fireEvent.change(periodSelect, { target: { value: "12" } });

    rerender(
      <AnalyticsFiltersBar
        orgId="org-1"
        filters={{ mode: "preset", weeks: 12 }}
      />,
    );

    expect(screen.getByLabelText("Periodo")).toHaveFocus();
  });

  it("reveals custom date inputs without navigating and preserves unapplied custom dates when changing sessionType", () => {
    const { rerender } = render(
      <AnalyticsFiltersBar
        orgId="org-1"
        filters={{ mode: "preset", weeks: 4 }}
      />,
    );

    fireEvent.change(screen.getByLabelText("Periodo"), {
      target: { value: "custom" },
    });

    expect(push).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Desde")).toHaveValue("");
    expect(screen.getByLabelText("Hasta")).toHaveValue("");

    fireEvent.change(screen.getByLabelText("Desde"), {
      target: { value: "2026-10-05" },
    });
    fireEvent.change(screen.getByLabelText("Hasta"), {
      target: { value: "2026-11-08" },
    });

    fireEvent.change(screen.getByLabelText("Tipo de sesión"), {
      target: { value: "rodaje" },
    });

    expect(push).toHaveBeenCalledWith(
      "/dashboard?orgId=org-1&weeks=4&sessionType=rodaje",
      { scroll: false },
    );

    rerender(
      <AnalyticsFiltersBar
        orgId="org-1"
        filters={{ mode: "preset", weeks: 4, sessionType: "rodaje" }}
      />,
    );

    expect(screen.getByLabelText("Periodo")).toHaveValue("custom");
    expect(screen.getByLabelText("Desde")).toHaveValue("2026-10-05");
    expect(screen.getByLabelText("Hasta")).toHaveValue("2026-11-08");
  });

  it("validates custom date range on submit and navigates when valid", () => {
    render(
      <AnalyticsFiltersBar
        orgId="org-1"
        athleteId="ath-1"
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    fireEvent.change(screen.getByLabelText("Periodo"), {
      target: { value: "custom" },
    });

    // Empty submit
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Debes indicar tanto la fecha de inicio como la de fin.",
    );

    // Inverted range
    fireEvent.change(screen.getByLabelText("Desde"), {
      target: { value: "2026-11-10" },
    });
    fireEvent.change(screen.getByLabelText("Hasta"), {
      target: { value: "2026-11-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "no puede ser posterior",
    );

    // > 52 weeks range
    fireEvent.change(screen.getByLabelText("Desde"), {
      target: { value: "2025-01-01" },
    });
    fireEvent.change(screen.getByLabelText("Hasta"), {
      target: { value: "2026-06-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("52 semanas");

    // Valid range
    fireEvent.change(screen.getByLabelText("Desde"), {
      target: { value: "2026-10-05" },
    });
    fireEvent.change(screen.getByLabelText("Hasta"), {
      target: { value: "2026-11-08" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(push).toHaveBeenCalledWith(
      "/dashboard?orgId=org-1&athleteId=ath-1&from=2026-10-05&to=2026-11-08",
      { scroll: false },
    );
  });

  it("resets active filters and syncs local draft state when committed filters prop changes", () => {
    const { rerender } = render(
      <AnalyticsFiltersBar
        orgId="org-1"
        athleteId="ath-3"
        filters={{ mode: "custom", from: "2026-10-05", to: "2026-11-08", sessionType: "cuestas" }}
      />,
    );

    expect(screen.getByLabelText("Periodo")).toHaveValue("custom");
    expect(screen.getByLabelText("Desde")).toHaveValue("2026-10-05");
    expect(screen.getByLabelText("Hasta")).toHaveValue("2026-11-08");
    expect(screen.getByLabelText("Tipo de sesión")).toHaveValue("cuestas");

    fireEvent.click(screen.getByRole("button", { name: "Restablecer filtros" }));
    expect(push).toHaveBeenCalledWith("/dashboard?orgId=org-1&athleteId=ath-3", {
      scroll: false,
    });

    rerender(
      <AnalyticsFiltersBar
        orgId="org-1"
        athleteId="ath-3"
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );
    expect(screen.getByLabelText("Periodo")).toHaveValue("6");
    expect(screen.queryByLabelText("Desde")).not.toBeInTheDocument();
  });

  it("preserves a pending period change when sessionType is changed before the server responds", () => {
    render(
      <AnalyticsFiltersBar
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    fireEvent.change(screen.getByLabelText("Periodo"), {
      target: { value: "12" },
    });
    fireEvent.change(screen.getByLabelText("Tipo de sesión"), {
      target: { value: "rodaje" },
    });

    expect(push).toHaveBeenNthCalledWith(
      1,
      "/dashboard?orgId=org-1&weeks=12",
      { scroll: false },
    );
    expect(push).toHaveBeenNthCalledWith(
      2,
      "/dashboard?orgId=org-1&weeks=12&sessionType=rodaje",
      { scroll: false },
    );
  });

  it("resets an unapplied custom period selection when filters return to defaults from outside", () => {
    const { rerender } = render(
      <AnalyticsFiltersBar
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6, sessionType: "rodaje" }}
      />,
    );

    fireEvent.change(screen.getByLabelText("Periodo"), {
      target: { value: "custom" },
    });
    expect(screen.getByLabelText("Periodo")).toHaveValue("custom");
    expect(screen.getByLabelText("Desde")).toBeInTheDocument();

    // Simulates clicking EmptyState's "Restablecer filtros" link (same preset-6 range, no active filters).
    rerender(
      <AnalyticsFiltersBar
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    expect(screen.getByLabelText("Periodo")).toHaveValue("6");
    expect(screen.queryByLabelText("Desde")).not.toBeInTheDocument();
  });

  it("preserves a pending sessionType change when period is changed before the server responds", () => {
    render(
      <AnalyticsFiltersBar
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    fireEvent.change(screen.getByLabelText("Tipo de sesión"), {
      target: { value: "rodaje" },
    });
    fireEvent.change(screen.getByLabelText("Periodo"), {
      target: { value: "12" },
    });

    expect(push).toHaveBeenNthCalledWith(
      1,
      "/dashboard?orgId=org-1&sessionType=rodaje",
      { scroll: false },
    );
    expect(push).toHaveBeenNthCalledWith(
      2,
      "/dashboard?orgId=org-1&weeks=12&sessionType=rodaje",
      { scroll: false },
    );
  });

  it("preserves unapplied custom draft when clearing sessionType to all on default 6-week preset", () => {
    const { rerender } = render(
      <AnalyticsFiltersBar
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6, sessionType: "rodaje" }}
      />,
    );

    fireEvent.change(screen.getByLabelText("Periodo"), {
      target: { value: "custom" },
    });
    fireEvent.change(screen.getByLabelText("Desde"), {
      target: { value: "2026-10-05" },
    });
    fireEvent.change(screen.getByLabelText("Hasta"), {
      target: { value: "2026-11-08" },
    });

    fireEvent.change(screen.getByLabelText("Tipo de sesión"), {
      target: { value: "" },
    });

    expect(push).toHaveBeenCalledWith("/dashboard?orgId=org-1", {
      scroll: false,
    });

    rerender(
      <AnalyticsFiltersBar
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    expect(screen.getByLabelText("Periodo")).toHaveValue("custom");
    expect(screen.getByLabelText("Desde")).toHaveValue("2026-10-05");
    expect(screen.getByLabelText("Hasta")).toHaveValue("2026-11-08");
  });

  it("resets an unapplied custom selection on external reset even after changing sessionType", () => {
    const { rerender } = render(
      <AnalyticsFiltersBar
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6, sessionType: "rodaje" }}
      />,
    );

    fireEvent.change(screen.getByLabelText("Periodo"), {
      target: { value: "custom" },
    });
    fireEvent.change(screen.getByLabelText("Tipo de sesión"), {
      target: { value: "cuestas" },
    });

    rerender(
      <AnalyticsFiltersBar
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6, sessionType: "cuestas" }}
      />,
    );
    expect(screen.getByLabelText("Periodo")).toHaveValue("custom");

    // External reset (e.g. EmptyState's "Restablecer filtros").
    rerender(
      <AnalyticsFiltersBar
        orgId="org-1"
        filters={{ mode: "preset", weeks: 6 }}
      />,
    );

    expect(screen.getByLabelText("Periodo")).toHaveValue("6");
  });
});
