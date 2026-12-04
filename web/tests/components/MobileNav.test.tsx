import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NAV_ITEMS } from "@/config/navigation";
import { MobileNav } from "@/components/MobileNav";
import { logoutAction } from "@/lib/auth/actions";
import { renderWithNotifications, stubNotificationsApi } from "../support/render-with-notifications";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
}));

vi.mock("@/lib/auth/actions", () => ({
  logoutAction: vi.fn(),
}));

describe("MobileNav", () => {
  beforeEach(() => {
    stubNotificationsApi();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("empieza cerrado", () => {
    renderWithNotifications(<MobileNav />);
    const button = screen.getByRole("button", { name: "Menú" });
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("abre y cierra con el botón", () => {
    renderWithNotifications(<MobileNav />);
    fireEvent.click(screen.getByRole("button", { name: "Menú" }));
    const button = screen.getByRole("button", { name: "Cerrar" });
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("link")).toHaveLength(NAV_ITEMS.length);

    fireEvent.click(button);
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("aria-controls apunta al panel abierto", () => {
    renderWithNotifications(<MobileNav />);
    fireEvent.click(screen.getByRole("button", { name: "Menú" }));
    const id = screen
      .getByRole("button", { name: "Cerrar" })
      .getAttribute("aria-controls");
    expect(screen.getByRole("navigation")).toHaveAttribute("id", id);
  });

  it("cierra con Escape", () => {
    renderWithNotifications(<MobileNav />);
    fireEvent.click(screen.getByRole("button", { name: "Menú" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("cierra al pulsar un enlace", () => {
    renderWithNotifications(<MobileNav />);
    fireEvent.click(screen.getByRole("button", { name: "Menú" }));
    const link = screen.getByRole("link", { name: "Club" });
    // jsdom no implementa navegar: cancelamos solo el comportamiento por defecto
    link.addEventListener("click", (e) => e.preventDefault(), { once: true });
    fireEvent.click(link);
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("muestra el botón de cerrar sesión solo con el menú abierto", () => {
    renderWithNotifications(<MobileNav />);
    expect(
      screen.queryByRole("button", { name: /cerrar sesión/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Menú" }));
    expect(
      screen.getByRole("button", { name: /cerrar sesión/i }),
    ).toBeInTheDocument();
  });

  it("pulsar cerrar sesión envía el formulario aunque el menú se cierre", async () => {
    renderWithNotifications(<MobileNav />);
    fireEvent.click(screen.getByRole("button", { name: "Menú" }));
    fireEvent.click(screen.getByRole("button", { name: /cerrar sesión/i }));
    await waitFor(() => expect(logoutAction).toHaveBeenCalled());
  });

  it("pulsar cerrar sesión no desmonta el formulario antes de enviarlo", () => {
    renderWithNotifications(<MobileNav />);
    fireEvent.click(screen.getByRole("button", { name: "Menú" }));
    const logout = screen.getByRole("button", { name: /cerrar sesión/i });
    fireEvent.click(logout);
    // Si el menú se cierra aquí, el navegador cancela el envío del formulario
    expect(logout).toBeInTheDocument();
  });

  it("sin ser administrador no enseña el enlace al panel", () => {
    renderWithNotifications(<MobileNav />);
    fireEvent.click(screen.getByRole("button", { name: "Menú" }));
    expect(screen.queryByRole("link", { name: "Administración" })).not.toBeInTheDocument();
  });

  it("al administrador le enseña el enlace al panel (#102)", () => {
    renderWithNotifications(<MobileNav isAdmin />);
    fireEvent.click(screen.getByRole("button", { name: "Menú" }));
    expect(screen.getByRole("link", { name: "Administración" })).toHaveAttribute("href", "/admin/accounts");
  });

  it("muestra el usuario actual al abrir el menú sin cerrarlo al pulsarlo", () => {
    renderWithNotifications(
      <MobileNav
        user={{ nick: "Coach42", image: null, role: "Manager" }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Menú" }));
    const nick = screen.getByText("Coach42");
    expect(nick).toBeInTheDocument();
    expect(screen.getByText("Manager")).toBeInTheDocument();
    fireEvent.click(nick);
    expect(screen.getByRole("navigation")).toBeInTheDocument();
  });
});
