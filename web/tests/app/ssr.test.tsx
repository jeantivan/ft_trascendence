// @vitest-environment node
import { useEffect, useState, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAccountsPageForAdmin } from "@/lib/admin/queries";
import { getDashboardPageData } from "@/lib/analytics/dashboard-queries";
import { getTrainingPageData } from "@/lib/training/queries";

// SSR module (#49): the pages below read their data on the server before they render.
// renderToString renders a page component on the server without running anything in the
// browser (no effects), so data that a page would load from the browser is missing. It
// skips the layout, the permission checks (the queries are mocked) and the rest of the
// Next.js response: the real first response is checked by hand (README, Server-Side Rendering).
// To add a page: mock its query, render it with serverHtml and look for its data.

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/admin/queries", () => ({ getAccountsPageForAdmin: vi.fn() }));
vi.mock("@/lib/analytics/dashboard-queries", () => ({ getDashboardPageData: vi.fn() }));
vi.mock("@/lib/training/queries", () => ({ getTrainingPageData: vi.fn() }));
vi.mock("@/lib/training/actions", () => ({
  createTrainingTemplateAction: vi.fn(),
  updateTrainingTemplateAction: vi.fn(),
  deleteTrainingTemplateAction: vi.fn(),
  assignTrainingTemplateAction: vi.fn(),
  createCustomizedSessionAction: vi.fn(),
  updateManagerSessionAction: vi.fn(),
  deleteManagerSessionAction: vi.fn(),
  createFreeSessionAction: vi.fn(),
  updateFreeSessionAction: vi.fn(),
  deleteFreeSessionAction: vi.fn(),
}));

import AdminAccountsPage from "@/app/(app)/admin/accounts/page";
import DashboardPage from "@/app/(app)/dashboard/page";
import TrainingPage from "@/app/(app)/training/page";

// The markup of a page component rendered on the server, before any JavaScript runs in the browser
function serverHtml(page: ReactElement): string {
  return renderToString(page);
}

// Control: a page that loads its data from the browser, as a page without SSR would.
// Its data must be missing, or serverHtml would not show which pages render on the server
function BrowserLoadedPage() {
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    // Stands for a fetch to an API route once the page is in the browser
    void Promise.resolve("ana@demo.local").then(setEmail);
  }, []);
  return <p>{email ?? "Cargando..."}</p>;
}

describe("SSR (#49): the page is rendered on the server with its data", () => {
  // Each case sets its own mocked data: resetAllMocks (not clearAllMocks, which keeps the
  // resolved values) so none leaks into the next one
  beforeEach(() => vi.resetAllMocks());

  it("a page that loads its data in the browser renders without it", () => {
    const html = serverHtml(<BrowserLoadedPage />);

    expect(html).toContain("Cargando...");
    expect(html).not.toContain("ana@demo.local");
  });

  it("/admin/accounts renders with its accounts", async () => {
    vi.mocked(getAccountsPageForAdmin).mockResolvedValue({
      accounts: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          email: "ana@demo.local",
          nick: "Ana",
          roleGlobal: "user",
          blockedAt: null,
          createdAt: new Date("2026-11-14T10:00:00Z"),
        },
      ],
      hasNextPage: false,
      page: 1,
    });

    const html = serverHtml(await AdminAccountsPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("ana@demo.local");
  });

  it("/training renders with the active club and its scheduled sessions", async () => {
    const club = { id: "22222222-2222-4222-8222-222222222222", name: "Retiro Trail" };
    vi.mocked(getTrainingPageData).mockResolvedValue({
      status: "ready",
      clubs: [club],
      activeClub: club,
      role: "athlete",
      templates: [
        {
          id: "tpl-1",
          orgId: club.id,
          name: "Base Trail",
          createdBy: "manager-1",
          sessions: [
            {
              sessionType: "cuestas",
              dayOffset: 0,
              position: 0,
              targetDistanceM: 8000,
              targetPaceSPerKm: 280,
              targetDurationS: 2240,
            },
          ],
        },
      ],
      groups: [],
      athletes: [],
      sessions: [
        {
          id: "sess-1",
          orgId: club.id,
          origin: "template",
          sessionType: "cuestas",
          targetDistanceM: 8000,
          targetDurationS: 2240,
          targetPaceSPerKm: 280,
          scheduledDate: "2026-11-24",
          groupId: "grp-trail",
          groupName: "Trail Medio",
          athleteId: null,
          athleteLabel: null,
          customizesSessionId: null,
          athleteStatus: "pending",
          hasLogs: false,
          loggedAthleteIds: [],
          customizedAthleteIds: [],
          hasActiveEvent: false,
        },
      ],
      defaultStartDate: "2026-11-24",
      clubTimezone: "Europe/Madrid",
      hasHealthConsent: true,
    });

    const html = serverHtml(await TrainingPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("Retiro Trail");
    expect(html).toContain("Trail Medio");
    expect(html).toContain("8 km");
  });

  it("/dashboard renders Athlete KPIs, Volume Alert, RPE, and 6-week evolution on the server", async () => {
    const club = {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Retiro Trail",
      role: "athlete" as const,
      timezone: "Europe/Madrid",
    };
    const weeks = [
      { weekStart: "2026-10-19", volumeMeters: 15000, completedSessionsCount: 2, averageRpe: 5.0 },
      { weekStart: "2026-10-26", volumeMeters: 18000, completedSessionsCount: 2, averageRpe: 5.5 },
      { weekStart: "2026-11-02", volumeMeters: 20000, completedSessionsCount: 3, averageRpe: 6.0 },
      { weekStart: "2026-11-09", volumeMeters: 22000, completedSessionsCount: 3, averageRpe: 6.5 },
      { weekStart: "2026-11-16", volumeMeters: 24000, completedSessionsCount: 3, averageRpe: 6.2 },
      { weekStart: "2026-11-23", volumeMeters: 31200, completedSessionsCount: 4, averageRpe: 7.4 },
    ];

    vi.mocked(getDashboardPageData).mockResolvedValue({
      status: "athlete",
      clubs: [club],
      activeClub: club,
      role: "athlete",
      orgId: club.id,
      athleteId: "ath-ssr-1",
      hasHealthConsent: true,
      evolution: {
        weeks,
        currentWeek: { ...weeks[5] },
        weeklyFrequency: 2.8,
        volumeTrend: {
          currentWeekMeters: 31200,
          previousWeekMeters: 24000,
          deltaPercent: 30,
          volumeAlertTriggered: true,
        },
      },
    });

    const html = serverHtml(await DashboardPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("Retiro Trail");
    expect(html).toContain("31,2 km");
    expect(html).toContain("Volume Alert");
    expect(html).toContain("+30%");
    expect(html).toContain("RPE 7");
    expect(html).toContain("Evolución de volumen (6 semanas)");
    expect(html).toContain("Detalle semanal");
  });

  it("/dashboard renders Manager Athlete selector, KPIs, Volume Alert, RPE, and 6-week evolution on the server", async () => {
    const club = {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Retiro Trail",
      role: "manager" as const,
      timezone: "Europe/Madrid",
    };
    const athleteA = {
      id: "ath-ssr-a",
      nick: "Elena",
      email: "elena@example.com",
      label: "Elena (elena@example.com)",
      hasHealthConsent: true,
    };
    const athleteB = {
      id: "ath-ssr-b",
      nick: "Marco",
      email: "marco@example.com",
      label: "Marco (marco@example.com)",
      hasHealthConsent: false,
    };
    const weeks = [
      { weekStart: "2026-10-19", volumeMeters: 15000, completedSessionsCount: 2, averageRpe: 5.0 },
      { weekStart: "2026-10-26", volumeMeters: 18000, completedSessionsCount: 2, averageRpe: 5.5 },
      { weekStart: "2026-11-02", volumeMeters: 20000, completedSessionsCount: 3, averageRpe: 6.0 },
      { weekStart: "2026-11-09", volumeMeters: 22000, completedSessionsCount: 3, averageRpe: 6.5 },
      { weekStart: "2026-11-16", volumeMeters: 24000, completedSessionsCount: 3, averageRpe: 6.2 },
      { weekStart: "2026-11-23", volumeMeters: 31200, completedSessionsCount: 4, averageRpe: 7.4 },
    ];

    vi.mocked(getDashboardPageData).mockResolvedValue({
      status: "manager",
      clubs: [club],
      activeClub: club,
      role: "manager",
      orgId: club.id,
      athletes: [athleteA, athleteB],
      selectedAthlete: athleteA,
      hasHealthConsent: true,
      evolution: {
        weeks,
        currentWeek: { ...weeks[5] },
        weeklyFrequency: 2.8,
        volumeTrend: {
          currentWeekMeters: 31200,
          previousWeekMeters: 24000,
          deltaPercent: 30,
          volumeAlertTriggered: true,
        },
      },
    });

    const html = serverHtml(await DashboardPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("Retiro Trail");
    expect(html).toContain("Elena (elena@example.com)");
    expect(html).toContain("Marco (marco@example.com)");
    expect(html).toContain("31,2 km");
    expect(html).toContain("Volume Alert");
    expect(html).toContain("+30%");
    expect(html).toContain("RPE 7");
    expect(html).toContain("Evolución de volumen (6 semanas)");
    expect(html).toContain("Detalle semanal");
    expect(html).toContain("RPE medio");
  });

  it("/dashboard omits RPE and renders consent notice on the server for Manager when hasHealthConsent is false", async () => {
    const club = {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Retiro Trail",
      role: "manager" as const,
      timezone: "Europe/Madrid",
    };
    const athleteB = {
      id: "ath-ssr-b",
      nick: "Marco",
      email: "marco@example.com",
      label: "Marco (marco@example.com)",
      hasHealthConsent: false,
    };
    const weeks = [
      { weekStart: "2026-10-19", volumeMeters: 15000, completedSessionsCount: 2, averageRpe: null },
      { weekStart: "2026-10-26", volumeMeters: 18000, completedSessionsCount: 2, averageRpe: null },
      { weekStart: "2026-11-02", volumeMeters: 20000, completedSessionsCount: 3, averageRpe: null },
      { weekStart: "2026-11-09", volumeMeters: 22000, completedSessionsCount: 3, averageRpe: null },
      { weekStart: "2026-11-16", volumeMeters: 24000, completedSessionsCount: 3, averageRpe: null },
      { weekStart: "2026-11-23", volumeMeters: 25200, completedSessionsCount: 4, averageRpe: null },
    ];

    vi.mocked(getDashboardPageData).mockResolvedValue({
      status: "manager",
      clubs: [club],
      activeClub: club,
      role: "manager",
      orgId: club.id,
      athletes: [athleteB],
      selectedAthlete: athleteB,
      hasHealthConsent: false,
      evolution: {
        weeks,
        currentWeek: { ...weeks[5] },
        weeklyFrequency: 2.7,
        volumeTrend: {
          currentWeekMeters: 25200,
          previousWeekMeters: 24000,
          deltaPercent: 5,
          volumeAlertTriggered: false,
        },
      },
    });

    const html = serverHtml(await DashboardPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("Retiro Trail");
    expect(html).toContain("Marco (marco@example.com)");
    expect(html).toContain("25,2 km");
    expect(html).toContain("Sin consentimiento de salud");
    expect(html).toContain("no ha activado el consentimiento de salud");
    expect(html).toContain("Evolución de volumen (6 semanas)");
    expect(html).toContain("Detalle semanal");
    expect(html).not.toMatch(/RPE \d/);
    expect(html).not.toContain("RPE medio</th>");
  });
});
