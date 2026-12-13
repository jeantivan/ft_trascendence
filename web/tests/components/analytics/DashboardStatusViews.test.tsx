import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AdminDashboardView,
  ManagerDashboardPlaceholderView,
  NoClubDashboardView,
} from "@/components/analytics/DashboardStatusViews";
import type { DashboardClubOption } from "@/lib/analytics/dashboard-queries";

const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

const CLUB_A: DashboardClubOption = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Club Norte",
  role: "manager",
  timezone: "Europe/Madrid",
};

const CLUB_B: DashboardClubOption = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Club Sur",
  role: "manager",
  timezone: "Europe/Madrid",
};

beforeEach(() => {
  vi.resetAllMocks();
});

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

describe("ManagerDashboardPlaceholderView", () => {
  it("omits ClubSelector when manager has a single club and renders /training and /club links with zero RPE", () => {
    render(<ManagerDashboardPlaceholderView clubs={[CLUB_A]} activeClub={CLUB_A} />);

    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByText("Club Norte")).toBeInTheDocument();
    expect(screen.queryByLabelText("Club activo")).toBeNull();

    expect(screen.getByRole("link", { name: "Ir a Entrenamiento" })).toHaveAttribute(
      "href",
      `/training?orgId=${CLUB_A.id}`,
    );
    expect(screen.getByRole("link", { name: "Ir al club" })).toHaveAttribute(
      "href",
      `/club?orgId=${CLUB_A.id}`,
    );

    expect(screen.queryByLabelText(/RPE \d+/)).toBeNull();
    expect(screen.queryByText(/\/ 10/)).toBeNull();
  });

  it("renders ClubSelector for multi-club manager and navigates to /dashboard?orgId on change", () => {
    render(<ManagerDashboardPlaceholderView clubs={[CLUB_A, CLUB_B]} activeClub={CLUB_A} />);

    const select = screen.getByLabelText("Club activo") as HTMLSelectElement;
    expect(select.value).toBe(CLUB_A.id);

    fireEvent.change(select, { target: { value: CLUB_B.id } });

    expect(push).toHaveBeenCalledWith(`/dashboard?orgId=${CLUB_B.id}`);
  });
});
