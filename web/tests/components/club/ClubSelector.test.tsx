import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ClubSelector } from "@/components/club/ClubSelector";

const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

const CLUB_A = { orgId: "11111111-1111-4111-8111-111111111111", name: "Club Norte", role: "manager" as const, isLastManager: false };
const CLUB_B = { orgId: "22222222-2222-4222-8222-222222222222", name: "Club Sur", role: "athlete" as const, isLastManager: false };

beforeEach(() => {
  vi.resetAllMocks();
});

describe("ClubSelector", () => {
  it("renders nothing when the user belongs to a single club", () => {
    const { container } = render(<ClubSelector clubs={[CLUB_A]} currentOrgId={CLUB_A.orgId} path="/club" />);

    expect(container.firstChild).toBeNull();
  });

  it("shows the active club select with sm:w-72 wrapper and navigates with ?orgId on change", () => {
    render(<ClubSelector clubs={[CLUB_A, CLUB_B]} currentOrgId={CLUB_A.orgId} path="/club" />);

    const select = screen.getByLabelText("Club activo") as HTMLSelectElement;
    expect(select.closest(".sm\\:w-72")).toHaveClass("sm:w-72");
    expect(select.value).toBe(CLUB_A.orgId);

    fireEvent.change(select, { target: { value: CLUB_B.orgId } });

    expect(push).toHaveBeenCalledWith(`/club?orgId=${CLUB_B.orgId}`);
  });

  // /events uses it too: the club changes, the page stays
  it("navigates to the page it is given", () => {
    render(<ClubSelector clubs={[CLUB_A, CLUB_B]} currentOrgId={CLUB_A.orgId} path="/events" />);

    fireEvent.change(screen.getByLabelText("Club activo"), { target: { value: CLUB_B.orgId } });

    expect(push).toHaveBeenCalledWith(`/events?orgId=${CLUB_B.orgId}`);
  });
});
