import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { notFound } from "next/navigation";
import MemberClubProfilePage from "@/app/(app)/club/members/[userId]/page";
import { getMemberClubProfile } from "@/lib/org/queries";

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

vi.mock("@/lib/org/queries", () => ({
  getMemberClubProfile: vi.fn(),
}));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "00000000-0000-4000-8000-000000000002";

describe("/club/members/[userId] page", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(notFound).mockImplementation(() => {
      throw new Error("NEXT_NOT_FOUND");
    });
  });

  it("calls notFound() without querying when orgId is missing or blank", async () => {
    await expect(
      MemberClubProfilePage({
        params: Promise.resolve({ userId: USER_ID }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow("NEXT_NOT_FOUND");

    await expect(
      MemberClubProfilePage({
        params: Promise.resolve({ userId: USER_ID }),
        searchParams: Promise.resolve({ orgId: "   " }),
      }),
    ).rejects.toThrow("NEXT_NOT_FOUND");

    expect(getMemberClubProfile).not.toHaveBeenCalled();
  });

  it("normalizes ?orgId= and renders the member's Club Profile SSR", async () => {
    vi.mocked(getMemberClubProfile).mockResolvedValue({
      id: USER_ID,
      nick: "Laura",
      image: null,
      role: "athlete",
      joinedAt: new Date("2026-11-01T10:00:00Z"),
      isOwnProfile: false,
      statsPublic: true,
      stats: {
        totalDistanceM: 12000,
        completedSessionsCount: 4,
        weeklyFrequency: 1,
      },
    });

    render(
      await MemberClubProfilePage({
        params: Promise.resolve({ userId: USER_ID }),
        searchParams: Promise.resolve({ orgId: [`  ${ORG_ID}  `, "other"] }),
      }),
    );

    expect(getMemberClubProfile).toHaveBeenCalledWith(ORG_ID, USER_ID);
    expect(screen.getByRole("heading", { level: 1, name: "Laura" })).toBeInTheDocument();
    expect(screen.getByText("12 km")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Volver al club" })).toHaveAttribute(
      "href",
      `/club?orgId=${ORG_ID}`,
    );
  });
});
