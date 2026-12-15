import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  AdminDashboardView,
  NoClubDashboardView,
} from "@/components/analytics/DashboardStatusViews";

describe("AdminDashboardView", () => {
  it("renders links to /admin/accounts and /club with zero health/RPE data", () => {
    render(<AdminDashboardView />);

    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
    expect(
      screen.getByText(/lista y ficha de cuentas.*nick.*bloquea o desbloquea.*rol global/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/crea cuentas nuevas/i)).toBeNull();
    expect(screen.getByRole("link", { name: "Gestionar cuentas" })).toHaveAttribute(
      "href",
      "/admin/accounts",
    );
    expect(screen.getByRole("link", { name: "Gestionar clubes" })).toHaveAttribute("href", "/club");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Las cuentas Admin no acceden a métricas de salud individuales (RPE ni Feedback).",
    );
    expect(screen.queryByLabelText(/RPE \d+/)).toBeNull();
    expect(screen.queryByText(/\/ 10/)).toBeNull();
  });
});

describe("NoClubDashboardView", () => {
  it("renders empty state with link to /club", () => {
    render(<NoClubDashboardView />);

    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "No perteneces a ningún club activo" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Explorar clubes" })).toHaveAttribute("href", "/club");
  });
});
