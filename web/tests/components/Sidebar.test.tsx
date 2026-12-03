import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NAV_ITEMS } from "@/config/navigation";
import { Sidebar } from "@/components/Sidebar";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
}));

vi.mock("@/lib/auth/actions", () => ({
  logoutAction: vi.fn(),
}));

describe("Sidebar", () => {
  it("renderiza un enlace por cada ruta con su destino", () => {
    render(<Sidebar />);
    const nav = screen.getByRole("navigation", { name: "Principal" });
    for (const { href, label } of NAV_ITEMS) {
      expect(within(nav).getByRole("link", { name: label })).toHaveAttribute(
        "href",
        href,
      );
    }
  });

  it("marca solo la ruta actual", () => {
    render(<Sidebar />);
    const current = screen.getAllByRole("link", { current: "page" });
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent("Dashboard");
  });

  it("renderiza el botón de cerrar sesión", () => {
    render(<Sidebar />);
    expect(
      screen.getByRole("button", { name: /cerrar sesión/i })
    ).toBeInTheDocument();
  });

  it("sin ser administrador no enseña el enlace al panel", () => {
    render(<Sidebar />);
    expect(screen.queryByRole("link", { name: "Administración" })).not.toBeInTheDocument();
  });

  it("al administrador le enseña el enlace al panel (#102)", () => {
    render(<Sidebar isAdmin />);
    const nav = screen.getByRole("navigation", { name: "Principal" });
    expect(within(nav).getByRole("link", { name: "Administración" })).toHaveAttribute("href", "/admin/accounts");
  });

  it("fija la altura al viewport y mantiene visible el pie al hacer scroll", () => {
    render(<Sidebar />);
    const aside = screen.getByRole("complementary");
    expect(aside).toHaveClass("md:sticky", "md:top-0", "md:h-screen", "md:overflow-y-auto");
  });

  it("muestra el usuario actual (nombre, rol y avatar) sin ser botón ni enlace", () => {
    render(
      <Sidebar
        user={{ nick: "Corredora42", image: "/api/files/a1", role: "Athlete" }}
      />,
    );
    expect(screen.getByText("Corredora42")).toBeInTheDocument();
    expect(screen.getByText("Athlete")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /corredora42/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /corredora42/i })).not.toBeInTheDocument();
  });
});
