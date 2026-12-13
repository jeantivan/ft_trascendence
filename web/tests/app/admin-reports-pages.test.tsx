import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AdminReportPage from "@/app/(app)/admin/reports/[messageId]/page";
import AdminReportsPage from "@/app/(app)/admin/reports/page";
import { getPendingReportsForAdmin, getReportedConversationForAdmin } from "@/lib/admin/queries";

vi.mock("@/lib/admin/queries", () => ({
  getPendingReportsForAdmin: vi.fn(),
  getReportedConversationForAdmin: vi.fn(),
}));
vi.mock("@/lib/admin/actions", () => ({ dismissReportAction: vi.fn(), withdrawMessageAction: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const AUTHOR_ID = "11111111-1111-4111-8111-111111111111";
const chat = { kind: "event" as const, eventId: "e", eventTitle: "Rodaje del domingo", orgId: "o", orgName: "Club Norte" };

describe("/admin/reports", () => {
  beforeEach(() => {
    vi.mocked(getPendingReportsForAdmin).mockReset();
  });

  it("lists one row per message, without who reported, linking to its report", async () => {
    vi.mocked(getPendingReportsForAdmin).mockResolvedValue([
      {
        messageId: BigInt(42),
        chat,
        author: { nick: "Ana", email: "ana@demo.local" },
        reportCount: 2,
        firstReportedAt: new Date("2026-12-01T10:00:00Z"),
        reasons: ["harassment", "spam"],
      },
    ]);

    render(await AdminReportsPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByRole("heading", { level: 1, name: "Denuncias" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Rodaje del domingo · Club Norte" })).toHaveAttribute(
      "href",
      "/admin/reports/42",
    );
    expect(screen.getByText("Acoso")).toBeInTheDocument();
    expect(screen.getByText("Spam")).toBeInTheDocument();
  });

  it("says when there is nothing pending, and what the last decision was", async () => {
    vi.mocked(getPendingReportsForAdmin).mockResolvedValue([]);

    render(await AdminReportsPage({ searchParams: Promise.resolve({ decided: "resolved" }) }));

    expect(screen.getByText("No hay denuncias pendientes")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Mensaje retirado");
  });
});

describe("/admin/reports/[messageId]", () => {
  beforeEach(() => {
    vi.mocked(getReportedConversationForAdmin).mockReset();
  });

  it("shows the reporters, the whole conversation with the reported message marked, and the decisions", async () => {
    vi.mocked(getReportedConversationForAdmin).mockResolvedValue({
      messageId: BigInt(42),
      chat,
      reports: [{ reporterId: "r", reporterNick: "Luis", reason: "harassment", createdAt: new Date("2026-12-01T10:00:00Z") }],
      messages: [
        { id: BigInt(41), authorId: "r", authorNick: "Luis", body: "Contexto", createdAt: new Date("2026-12-01T09:00:00Z"), deletedAt: null },
        { id: BigInt(42), authorId: AUTHOR_ID, authorNick: "Ana", body: "Insulto", createdAt: new Date("2026-12-01T09:30:00Z"), deletedAt: null },
      ],
    });

    render(await AdminReportPage({ params: Promise.resolve({ messageId: "42" }) }));

    expect(getReportedConversationForAdmin).toHaveBeenCalledWith("42");
    expect(screen.getByText("Contexto")).toBeInTheDocument();
    expect(screen.getByText("Insulto")).toBeInTheDocument();
    expect(screen.getByText("Denunciado")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ver la cuenta/ })).toHaveAttribute("href", `/admin/accounts/${AUTHOR_ID}`);
    expect(screen.getByRole("button", { name: "Desestimar denuncias" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retirar mensaje" })).toBeInTheDocument();
  });

  it("is a 404 when there is nothing to open", async () => {
    vi.mocked(getReportedConversationForAdmin).mockResolvedValue(null);

    await expect(AdminReportPage({ params: Promise.resolve({ messageId: "7" }) })).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
