import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ClubRequestsSection } from "@/components/club/ClubRequestsSection";
import { reviewRequestAction } from "@/lib/org/actions";

vi.mock("@/lib/org/actions", () => ({
  reviewRequestAction: vi.fn(),
}));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const REQUEST_ID = "33333333-3333-4333-8333-333333333333";

const REQUESTS = [
  {
    requestId: REQUEST_ID,
    userId: "00000000-0000-4000-8000-000000000005",
    email: "aspirante@demo.local",
    nick: "Lucía",
    createdAt: new Date("2026-11-22T10:00:00Z"),
  },
];

beforeEach(() => {
  vi.resetAllMocks();
});

describe("ClubRequestsSection", () => {
  it("approves or rejects a pending request and disables both buttons while pending", async () => {
    let resolveReview!: (value: { success: true }) => void;
    vi.mocked(reviewRequestAction).mockImplementation(
      () => new Promise((resolve) => {
        resolveReview = resolve;
      }),
    );

    render(<ClubRequestsSection orgId={ORG_ID} pendingRequests={REQUESTS} />);

    const row = screen.getByText("Lucía (aspirante@demo.local)").closest("li")!;
    act(() => {
      fireEvent.click(within(row).getByRole("button", { name: "Aprobar" }));
    });

    expect(within(row).getByRole("button", { name: "Aprobar" })).toBeDisabled();
    expect(within(row).getByRole("button", { name: "Rechazar" })).toBeDisabled();

    await act(async () => {
      resolveReview({ success: true });
    });

    const [calledOrgId, , formData] = vi.mocked(reviewRequestAction).mock.calls[0];
    expect(calledOrgId).toBe(ORG_ID);
    expect(formData.get("requestId")).toBe(REQUEST_ID);
    expect(formData.get("decision")).toBe("approve");
  });

  it("displays an error Alert if reviewing the request fails", async () => {
    vi.mocked(reviewRequestAction).mockResolvedValue({
      success: false,
      error: "La solicitud ya está resuelta",
    });

    render(<ClubRequestsSection orgId={ORG_ID} pendingRequests={REQUESTS} />);

    fireEvent.click(screen.getByRole("button", { name: "Rechazar" }));
    await act(async () => {});

    const [, , formData] = vi.mocked(reviewRequestAction).mock.calls[0];
    expect(formData.get("decision")).toBe("reject");
    expect(screen.getByRole("alert")).toHaveTextContent("La solicitud ya está resuelta");
  });
});
