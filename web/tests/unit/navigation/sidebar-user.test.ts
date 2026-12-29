import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { getSidebarUser, resolveSidebarRole } from "@/lib/navigation/sidebar-user";

describe("resolveSidebarRole", () => {
  it("returns Admin when roleGlobal is admin", () => {
    expect(resolveSidebarRole("admin", [])).toBe("Admin");
    expect(resolveSidebarRole("admin", ["athlete"])).toBe("Admin");
  });

  it("prioritizes Manager over Athlete when both roles are present", () => {
    expect(resolveSidebarRole("user", ["athlete", "manager"])).toBe("Manager");
  });

  it("returns Athlete when the user only has athlete memberships", () => {
    expect(resolveSidebarRole("user", ["athlete"])).toBe("Athlete");
  });

  it("returns Sin club when the user has no memberships", () => {
    expect(resolveSidebarRole("user", [])).toBe("Sin club");
  });
});

describe("getSidebarUser", () => {
  it("queries only image and membership roles and returns SidebarUser", async () => {
    const findUnique = vi.fn().mockResolvedValueOnce({
      image: "/api/files/avatar-1",
      memberships: [{ role: "manager" }],
    });
    const db = { user: { findUnique } } as unknown as PrismaClient;

    const result = await getSidebarUser(
      { id: "u1", email: "coach@demo.local", nick: "CoachAna", roleGlobal: "user" },
      db,
    );

    expect(findUnique).toHaveBeenCalledWith({
      where: { id: "u1" },
      select: { image: true, memberships: { select: { role: true } } },
    });
    expect(result).toEqual({
      nick: "CoachAna",
      image: "/api/files/avatar-1",
      role: "Manager",
    });
  });

  it("falls back to Usuario when nick is empty", async () => {
    const findUnique = vi.fn().mockResolvedValueOnce({ image: null, memberships: [] });
    const db = { user: { findUnique } } as unknown as PrismaClient;

    const result = await getSidebarUser(
      { id: "u2", email: "nuevo@demo.local", nick: "   ", roleGlobal: "user" },
      db,
    );

    expect(result).toEqual({
      nick: "Usuario",
      image: null,
      role: "Sin club",
    });
  });
});
