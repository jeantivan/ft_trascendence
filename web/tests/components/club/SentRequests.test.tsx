import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SentRequests } from "@/components/club/SentRequests";

vi.mock("@/lib/org/actions", () => ({
  withdrawRequestAction: vi.fn(),
}));

const REQUESTS = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    orgId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    orgName: "Club Pendiente",
    kind: "request" as const,
    status: "pending" as const,
    createdAt: new Date("2026-11-24T10:00:00Z"),
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    orgId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    orgName: "Club Rechazado",
    kind: "request" as const,
    status: "rejected" as const,
    createdAt: new Date("2026-11-20T10:00:00Z"),
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    orgId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    orgName: "Club Retirado",
    kind: "request" as const,
    status: "revoked" as const,
    createdAt: new Date("2026-11-18T10:00:00Z"),
  },
];

describe("SentRequests", () => {
  it("renders nothing when the user has no sent requests", () => {
    const { container } = render(<SentRequests requests={[]} />);

    expect(container.firstChild).toBeNull();
  });

  it("shows status badges and allows withdrawing only pending requests", () => {
    render(<SentRequests requests={REQUESTS} />);

    expect(screen.getByRole("heading", { name: "Mis solicitudes enviadas" })).toBeInTheDocument();

    const pendingRow = screen.getByText("Club Pendiente").closest("li")!;
    expect(pendingRow).toHaveTextContent("Enviada el 24/11/2026");
    expect(within(pendingRow).getByText("Pendiente")).toBeInTheDocument();
    expect(pendingRow.querySelector('input[name="requestId"]')).toHaveValue(REQUESTS[0].id);
    expect(within(pendingRow).getByRole("button", { name: "Retirar" })).toBeInTheDocument();

    const rejectedRow = screen.getByText("Club Rechazado").closest("li")!;
    expect(within(rejectedRow).getByText("Rechazada")).toBeInTheDocument();
    expect(within(rejectedRow).queryByRole("button", { name: "Retirar" })).not.toBeInTheDocument();

    const revokedRow = screen.getByText("Club Retirado").closest("li")!;
    expect(within(revokedRow).getByText("Retirada")).toBeInTheDocument();
    expect(within(revokedRow).queryByRole("button", { name: "Retirar" })).not.toBeInTheDocument();
  });
});
