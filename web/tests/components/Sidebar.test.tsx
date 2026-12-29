import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NAV_ITEMS } from "@/config/navigation";
import { Sidebar } from "@/components/Sidebar";
import { FakeEventSource } from "../support/fake-event-source";
import { renderWithNotifications, stubNotificationsApi } from "../support/render-with-notifications";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
}));

vi.mock("@/lib/auth/actions", () => ({
  logoutAction: vi.fn(),
}));

describe("Sidebar", () => {
  beforeEach(() => {
    stubNotificationsApi();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders a link for each route with its destination", () => {
    renderWithNotifications(<Sidebar />);
    const nav = screen.getByRole("navigation", { name: "Principal" });
    for (const { href, label } of NAV_ITEMS) {
      expect(within(nav).getByRole("link", { name: label })).toHaveAttribute(
        "href",
        href,
      );
    }
  });

  it("marks only the current route", () => {
    renderWithNotifications(<Sidebar />);
    const current = screen.getAllByRole("link", { current: "page" });
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent("Dashboard");
  });

  it("renders the logout button", () => {
    renderWithNotifications(<Sidebar />);
    expect(
      screen.getByRole("button", { name: /cerrar sesión/i })
    ).toBeInTheDocument();
  });

  it("does not show the admin panel link to non-admins", () => {
    renderWithNotifications(<Sidebar />);
    expect(screen.queryByRole("link", { name: "Administración" })).not.toBeInTheDocument();
  });

  it("shows the admin panel link to an admin (#102)", () => {
    renderWithNotifications(<Sidebar isAdmin />);
    const nav = screen.getByRole("navigation", { name: "Principal" });
    expect(within(nav).getByRole("link", { name: "Administración" })).toHaveAttribute("href", "/admin/accounts");
  });

  it("fixes height to the viewport and keeps the footer visible while scrolling", () => {
    renderWithNotifications(<Sidebar />);
    const aside = screen.getByRole("complementary");
    expect(aside).toHaveClass("md:sticky", "md:top-0", "md:h-screen", "md:overflow-y-auto");
  });

  it("shows the current user (name, role and avatar) without being a button or link", () => {
    renderWithNotifications(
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

describe("Sidebar with the unread notifications count (#326)", () => {
  beforeEach(() => {
    stubNotificationsApi(3);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("announces how many are unread in the Notificaciones link", async () => {
    renderWithNotifications(<Sidebar />);
    act(() => {
      FakeEventSource.instances[0].emitOpen();
    });

    const link = await screen.findByRole("link", { name: "Notificaciones, 3 sin leer" });
    expect(link).toHaveAttribute("href", "/notifications");
  });

  it("shows no badge when nothing is unread", async () => {
    stubNotificationsApi(0);
    renderWithNotifications(<Sidebar />);
    // Async act: let the fake GET resolve and its setState run before looking
    await act(async () => {
      FakeEventSource.instances[0].emitOpen();
    });

    const link = screen.getByRole("link", { name: "Notificaciones" });
    expect(within(link).queryByText("0")).not.toBeInTheDocument();
  });
});
