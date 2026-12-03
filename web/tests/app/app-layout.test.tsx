import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AppLayout from "@/app/(app)/layout";
import { getSidebarUser } from "@/lib/navigation/sidebar-user";
import { getCurrentUser } from "@/lib/permissions/current-user";

vi.mock("@/lib/permissions/current-user", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@/lib/navigation/sidebar-user", () => ({ getSidebarUser: vi.fn() }));
vi.mock("@/lib/auth/actions", () => ({ logoutAction: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));

const user = (roleGlobal: "admin" | "user") => ({
  ok: true as const,
  user: { id: "u1", email: "a@demo.local", nick: "A", roleGlobal },
});

describe("(app) layout", () => {
  beforeEach(() => {
    vi.mocked(getCurrentUser).mockReset();
    vi.mocked(getSidebarUser).mockReset();
    vi.mocked(getSidebarUser).mockResolvedValue({
      nick: "A",
      image: null,
      role: "Athlete",
    });
  });

  it("the Admin sees the link to the panel (#102)", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(user("admin"));
    vi.mocked(getSidebarUser).mockResolvedValue({
      nick: "A",
      image: null,
      role: "Admin",
    });

    render(await AppLayout({ children: <p>contenido</p> }));

    expect(screen.getByRole("link", { name: "Administración" })).toHaveAttribute("href", "/admin/accounts");
    expect(screen.getByText("Admin")).toBeInTheDocument();
  });

  it("anyone else does not", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(user("user"));

    render(await AppLayout({ children: <p>contenido</p> }));

    expect(screen.queryByRole("link", { name: "Administración" })).not.toBeInTheDocument();
    expect(screen.getByText("Athlete")).toBeInTheDocument();
  });
});
