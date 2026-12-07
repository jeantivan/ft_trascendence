import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ClubProfileView } from "@/components/club/ClubProfileView";
import type { ClubProfileDetail } from "@/lib/org/club-profile-queries";

const ORG_ID = "11111111-1111-4111-8111-111111111111";

const BASE_PROFILE: ClubProfileDetail = {
  id: "user-2",
  nick: "Marcos",
  image: "/api/files/avatar-2",
  role: "athlete",
  joinedAt: new Date("2026-11-01T10:00:00Z"),
  isOwnProfile: false,
  statsPublic: false,
  stats: null,
};

describe("ClubProfileView", () => {
  it("hides stats when stats is null and keeps metrics out of the HTML", () => {
    const { container } = render(<ClubProfileView orgId={ORG_ID} profile={BASE_PROFILE} />);

    expect(screen.getByRole("heading", { level: 1, name: "Marcos" })).toBeInTheDocument();
    expect(screen.getByText("Atleta")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Volver al club" })).toHaveAttribute(
      "href",
      `/club?orgId=${ORG_ID}`,
    );
    expect(screen.getByText("Estadísticas privadas")).toBeInTheDocument();
    expect(container.innerHTML).not.toContain("Distancia total");
    expect(container.innerHTML).not.toContain("Frecuencia semanal");
    expect(screen.queryByRole("link", { name: "Configurar privacidad" })).not.toBeInTheDocument();
  });

  it("shows the 3 aggregated metrics when statsPublic is true", () => {
    const profile: ClubProfileDetail = {
      ...BASE_PROFILE,
      statsPublic: true,
      stats: {
        totalDistanceM: 48250,
        completedSessionsCount: 14,
        weeklyFrequency: 2.5,
      },
    };

    render(<ClubProfileView orgId={ORG_ID} profile={profile} />);

    expect(screen.getByText("Distancia total")).toBeInTheDocument();
    expect(screen.getByText("48,3 km")).toBeInTheDocument();
    expect(screen.getByText("Entrenamientos")).toBeInTheDocument();
    expect(screen.getByText("14")).toBeInTheDocument();
    expect(screen.getByText("Frecuencia semanal")).toBeInTheDocument();
    expect(screen.getByText("2,5")).toBeInTheDocument();
    expect(screen.getByText("Sesiones por semana (últimas 6 semanas)")).toBeInTheDocument();
  });

  it("links directly to /settings?tab=privacidad on the viewer's own profile and uses runner fallback", () => {
    const profile: ClubProfileDetail = {
      ...BASE_PROFILE,
      nick: null,
      role: "manager",
      isOwnProfile: true,
    };

    render(<ClubProfileView orgId={ORG_ID} profile={profile} />);

    expect(screen.getByRole("heading", { level: 1, name: "Corredor del club" })).toBeInTheDocument();
    expect(screen.getByText("Manager")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Configurar privacidad" })).toHaveAttribute(
      "href",
      "/settings?tab=privacidad",
    );
    expect(screen.getByRole("link", { name: "Ir a privacidad en Ajustes" })).toHaveAttribute(
      "href",
      "/settings?tab=privacidad",
    );
  });
});
