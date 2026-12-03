import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AppLayout from "@/app/(app)/layout";
import { getCurrentUser } from "@/lib/permissions/current-user";
import { FakeEventSource } from "../support/fake-event-source";
import { stubNotificationsApi } from "../support/render-with-notifications";

vi.mock("@/lib/permissions/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/auth/actions", () => ({ logoutAction: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));

const user = (roleGlobal: "admin" | "user") => ({
  ok: true as const,
  user: { id: "u1", email: "a@demo.local", nick: "A", roleGlobal },
});

describe("(app) layout", () => {
  beforeEach(() => {
    vi.mocked(getCurrentUser).mockReset();
    stubNotificationsApi();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("the Admin sees the link to the panel (#102)", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(user("admin"));

    render(await AppLayout({ children: <p>contenido</p> }));

    expect(screen.getByRole("link", { name: "Administración" })).toHaveAttribute("href", "/admin/accounts");
  });

  it("anyone else does not", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(user("user"));

    render(await AppLayout({ children: <p>contenido</p> }));

    expect(screen.queryByRole("link", { name: "Administración" })).not.toBeInTheDocument();
  });

  it("one stream for the sidebar and the mobile menu; the mobile count only with the menu open (I8)", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(user("user"));
    stubNotificationsApi(3);

    render(await AppLayout({ children: <p>contenido</p> }));
    // Checked before using instances[0]: with two streams, which one is [0] depends on React's effect order
    expect(FakeEventSource.instances).toHaveLength(1);
    act(() => {
      FakeEventSource.instances[0].emitOpen();
    });

    // Mobile menu closed: only the sidebar link carries the count
    expect(await screen.findAllByRole("link", { name: "Notificaciones, 3 sin leer" })).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Menú" }));

    expect(screen.getAllByRole("link", { name: "Notificaciones, 3 sin leer" })).toHaveLength(2);
  });
});
