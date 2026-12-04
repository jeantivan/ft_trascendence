import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { getSidebarUser, resolveSidebarRole } from "@/lib/navigation/sidebar-user";

describe("resolveSidebarRole", () => {
  it("devuelve Admin si roleGlobal es admin", () => {
    expect(resolveSidebarRole("admin", [])).toBe("Admin");
    expect(resolveSidebarRole("admin", ["athlete"])).toBe("Admin");
  });

  it("prioriza Manager sobre Athlete si tiene ambos roles", () => {
    expect(resolveSidebarRole("user", ["athlete", "manager"])).toBe("Manager");
  });

  it("devuelve Athlete cuando solo tiene membresías de atleta", () => {
    expect(resolveSidebarRole("user", ["athlete"])).toBe("Athlete");
  });

  it("devuelve Sin club cuando no tiene membresías", () => {
    expect(resolveSidebarRole("user", [])).toBe("Sin club");
  });
});

describe("getSidebarUser", () => {
  it("consulta solo image y roles de memberships y devuelve SidebarUser", async () => {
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

  it("usa Usuario como fallback cuando el nick está vacío", async () => {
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
