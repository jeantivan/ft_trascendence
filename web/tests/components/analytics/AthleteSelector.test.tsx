import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AthleteSelector,
  buildManagerDashboardHref,
} from "@/components/analytics/AthleteSelector";
import type { DashboardAthleteOption } from "@/lib/analytics/dashboard-queries";

const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

const ATHLETE_A: DashboardAthleteOption = {
  id: "11111111-1111-4111-8111-111111111111",
  nick: "Elena",
  email: "elena@example.com",
  label: "Elena (elena@example.com)",
  hasHealthConsent: true,
};

const ATHLETE_B: DashboardAthleteOption = {
  id: "22222222-2222-4222-8222-222222222222",
  nick: null,
  email: "marco@example.com",
  label: "marco@example.com",
  hasHealthConsent: false,
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe("buildManagerDashboardHref", () => {
  it("builds the dashboard href with encoded orgId and athleteId query parameters", () => {
    expect(buildManagerDashboardHref("org 1/a", "ath&2=b")).toBe(
      "/dashboard?orgId=org%201%2Fa&athleteId=ath%262%3Db",
    );
  });
});

describe("AthleteSelector", () => {
  it("renders all athlete options and selects the active athlete", () => {
    render(
      <AthleteSelector
        orgId="org-1"
        athletes={[ATHLETE_A, ATHLETE_B]}
        selectedAthleteId={ATHLETE_A.id}
      />,
    );

    const select = screen.getByLabelText("Atleta") as HTMLSelectElement;
    expect(select.value).toBe(ATHLETE_A.id);

    const options = Array.from(select.options).map((option) => ({
      value: option.value,
      label: option.textContent,
    }));
    expect(options).toEqual([
      { value: ATHLETE_A.id, label: ATHLETE_A.label },
      { value: ATHLETE_B.id, label: ATHLETE_B.label },
    ]);
  });

  it("navigates to the selected athlete dashboard when another athlete is chosen", () => {
    render(
      <AthleteSelector
        orgId="org-1"
        athletes={[ATHLETE_A, ATHLETE_B]}
        selectedAthleteId={ATHLETE_A.id}
      />,
    );

    fireEvent.change(screen.getByLabelText("Atleta"), {
      target: { value: ATHLETE_B.id },
    });

    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith(
      `/dashboard?orgId=org-1&athleteId=${ATHLETE_B.id}`,
    );
  });

  it("does not navigate when selecting the already-selected athlete", () => {
    render(
      <AthleteSelector
        orgId="org-1"
        athletes={[ATHLETE_A, ATHLETE_B]}
        selectedAthleteId={ATHLETE_A.id}
      />,
    );

    fireEvent.change(screen.getByLabelText("Atleta"), {
      target: { value: ATHLETE_A.id },
    });

    expect(push).not.toHaveBeenCalled();
  });
});
