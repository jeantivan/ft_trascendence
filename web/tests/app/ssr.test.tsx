// @vitest-environment node
import { useEffect, useState, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getAccountForAdmin,
  getAccountsPageForAdmin,
  getPendingReportsForAdmin,
  getReportedConversationForAdmin,
} from "@/lib/admin/queries";
import { getDashboardPageData } from "@/lib/analytics/dashboard-queries";
import { isRecentAuth } from "@/lib/auth/recent-auth";
import { getEventPage, getEventsPage } from "@/lib/events/queries";
import { getActiveExport } from "@/lib/gdpr/export/get-export-status";
import { getContactsPage, getDmPage } from "@/lib/social/queries";
import {
  getClubGroups,
  getClubProfileMembers,
  getClubResources,
  getMemberClubProfile,
  getMyClubs,
  getOrganizationPage,
} from "@/lib/org/queries";
import { requireAuth } from "@/lib/permissions/require-auth";
import { getTrainingPageData } from "@/lib/training/queries";
import { userSettingsService } from "@/lib/user/user-settings-service";

// SSR module (#49): the pages below read their data on the server before they render.
// renderToString renders a page component on the server without running anything in the
// browser (no effects), so data that a page would load from the browser is missing. It
// skips the layout, the permission checks (the queries are mocked) and the rest of the
// Next.js response: the real first response is checked by hand (README, Server-Side Rendering).
// To add a page: mock its query, render it with serverHtml and look for its data.
// Exception: /notifications reads nothing on the server; its list loads in the browser (GET
// /api/notifications + SSE), so its test only checks the server shell.

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/permissions/require-auth", () => ({ requireAuth: vi.fn() }));
vi.mock("@/lib/admin/queries", () => ({
  getAccountForAdmin: vi.fn(),
  getAccountsPageForAdmin: vi.fn(),
  getPendingReportsForAdmin: vi.fn(),
  getReportedConversationForAdmin: vi.fn(),
}));
vi.mock("@/lib/admin/actions", () => ({
  blockAccountAction: vi.fn(),
  deleteAccountAction: vi.fn(),
  dismissReportAction: vi.fn(),
  makeAdminAction: vi.fn(),
  removeAdminAction: vi.fn(),
  unblockAccountAction: vi.fn(),
  updateAccountNickAction: vi.fn(),
  withdrawMessageAction: vi.fn(),
}));
vi.mock("@/lib/auth/recent-auth", () => ({ isRecentAuth: vi.fn() }));
vi.mock("@/lib/gdpr/actions", () => ({ requestDeleteCodeAction: vi.fn(), deleteAccountAction: vi.fn() }));
vi.mock("@/lib/gdpr/export/get-export-status", () => ({ getActiveExport: vi.fn() }));
vi.mock("@/lib/user/user-settings-service", () => ({ userSettingsService: { getProfile: vi.fn() } }));
vi.mock("@/lib/user/actions", () => ({
  reauthenticateAction: vi.fn(),
  updateNickAction: vi.fn(),
  updateEmailAction: vi.fn(),
  updatePasswordAction: vi.fn(),
  updatePrivacyAction: vi.fn(),
  giveHealthConsentAction: vi.fn(),
  withdrawHealthConsentAction: vi.fn(),
  purgeHealthDataAction: vi.fn(),
}));
vi.mock("@/lib/analytics/dashboard-queries", () => ({ getDashboardPageData: vi.fn() }));
vi.mock("@/lib/events/queries", () => ({
  getEventsPage: vi.fn(),
  getEventPage: vi.fn(),
}));
vi.mock("@/lib/events/actions", () => ({
  createEventAction: vi.fn(),
  requestSpotAction: vi.fn(),
  withdrawSpotAction: vi.fn(),
  reviewSpotAction: vi.fn(),
  cancelEventAction: vi.fn(),
  deleteEventAction: vi.fn(),
  updateEventAction: vi.fn(),
  createFeedbackAction: vi.fn(),
}));
vi.mock("@/lib/events/chat-actions", () => ({
  postEventMessageAction: vi.fn(),
  deleteEventMessageAction: vi.fn(),
}));
vi.mock("@/lib/org/queries", () => ({
  getAdminClubWorkspace: vi.fn(),
  getCatalog: vi.fn(),
  getClubGroupPeople: vi.fn(),
  getClubGroups: vi.fn(),
  getClubProfileMembers: vi.fn(),
  getClubResources: vi.fn(),
  getManagerClubData: vi.fn(),
  getMemberClubProfile: vi.fn(),
  getMyClubs: vi.fn(),
  getMyMembershipRequests: vi.fn(),
  getOrganizationPage: vi.fn(),
}));
vi.mock("@/lib/org/actions", () => ({
  createOrganizationAction: vi.fn(),
  assignManagerAction: vi.fn(),
  removeManagerAction: vi.fn(),
  leaveClubAction: vi.fn(),
  requestToJoinAction: vi.fn(),
  withdrawRequestAction: vi.fn(),
  answerInvitationAction: vi.fn(),
  inviteByEmailAction: vi.fn(),
  revokeInvitationAction: vi.fn(),
  expelMemberAction: vi.fn(),
}));
vi.mock("@/lib/org/group-actions", () => ({
  createGroupAction: vi.fn(),
  updateGroupAction: vi.fn(),
  deleteGroupAction: vi.fn(),
  addGroupMemberAction: vi.fn(),
  removeGroupMemberAction: vi.fn(),
}));
vi.mock("@/lib/social/queries", () => ({ getContactsPage: vi.fn(), getDmPage: vi.fn() }));
vi.mock("@/lib/social/actions", () => ({
  acceptContactAction: vi.fn(),
  cancelContactAction: vi.fn(),
  deleteContactAction: vi.fn(),
  rejectContactAction: vi.fn(),
  requestContactAction: vi.fn(),
}));
vi.mock("@/lib/social/dm-actions", () => ({ postDmMessageAction: vi.fn() }));
vi.mock("@/lib/social/report-actions", () => ({ reportMessageAction: vi.fn() }));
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

import AdminAccountPage from "@/app/(app)/admin/accounts/[id]/page";
import AdminAccountsPage from "@/app/(app)/admin/accounts/page";
import AdminReportPage from "@/app/(app)/admin/reports/[messageId]/page";
import AdminReportsPage from "@/app/(app)/admin/reports/page";
import MemberClubProfilePage from "@/app/(app)/club/members/[userId]/page";
import ClubPage from "@/app/(app)/club/page";
import DmPage from "@/app/(app)/contacts/[id]/page";
import ContactsPage from "@/app/(app)/contacts/page";
import DashboardPage from "@/app/(app)/dashboard/page";
import EventPage from "@/app/(app)/events/[id]/page";
import EventsPage from "@/app/(app)/events/page";
import NotificationsPage from "@/app/(app)/notifications/page";
import SettingsPage from "@/app/(app)/settings/page";
import TrainingPage from "@/app/(app)/training/page";
import { NotificationsProvider } from "@/components/notifications/NotificationsProvider";

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const CLUB = { orgId: ORG_ID, name: "Retiro Trail", role: "athlete", isLastManager: false } as const;
const EVENT = {
  id: "evt-ssr-1",
  orgId: ORG_ID,
  title: "Rodaje del domingo",
  location: "Parque del Retiro",
  startsAt: new Date("2026-12-20T08:30:00.000Z"),
  sessionId: null,
  cancelledAt: null,
  approvedCount: 4,
  mySpotRequest: null,
};

const REPORTED_CHAT = {
  kind: "event",
  eventId: EVENT.id,
  eventTitle: EVENT.title,
  orgId: ORG_ID,
  orgName: CLUB.name,
} as const;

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

  it("/admin/accounts/[id] renders the account and its clubs", async () => {
    vi.mocked(getAccountForAdmin).mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      email: "ana@demo.local",
      nick: "Ana",
      roleGlobal: "user",
      blockedAt: null,
      createdAt: new Date("2026-11-14T10:00:00Z"),
      clubs: [{ id: ORG_ID, name: "Retiro Trail", role: "athlete" }],
      isSelf: false,
    });

    const html = serverHtml(
      await AdminAccountPage({ params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) }),
    );

    expect(html).toContain("ana@demo.local");
    expect(html).toContain("Retiro Trail");
  });

  it("/admin/reports renders the pending reports", async () => {
    vi.mocked(getPendingReportsForAdmin).mockResolvedValue([
      {
        messageId: BigInt(42),
        chat: REPORTED_CHAT,
        author: { nick: "Ana", email: "ana@demo.local" },
        reportCount: 1,
        firstReportedAt: new Date("2026-12-01T10:00:00Z"),
        reasons: ["harassment"],
      },
    ]);

    const html = serverHtml(await AdminReportsPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("Rodaje del domingo");
    expect(html).toContain("Acoso");
  });

  it("/admin/reports/[messageId] renders the reported conversation", async () => {
    vi.mocked(getReportedConversationForAdmin).mockResolvedValue({
      messageId: BigInt(42),
      chat: REPORTED_CHAT,
      reports: [
        { reporterId: "user-luis", reporterNick: "Luis", reason: "harassment", createdAt: new Date("2026-12-01T10:00:00Z") },
      ],
      messages: [
        {
          id: BigInt(42),
          authorId: "user-ana",
          authorNick: "Ana",
          body: "Mensaje denunciado de Ana",
          createdAt: new Date("2026-12-01T09:30:00Z"),
          deletedAt: null,
        },
      ],
    });

    const html = serverHtml(await AdminReportPage({ params: Promise.resolve({ messageId: "42" }) }));

    expect(html).toContain("Mensaje denunciado de Ana");
    expect(html).toContain("Luis");
  });

  it("/settings renders the profile of the user", async () => {
    vi.mocked(requireAuth).mockResolvedValue({
      id: "user-ssr-1",
      // Not what the test looks for: the page must show the profile it reads, not this
      email: "session@demo.local",
      nick: "session",
      roleGlobal: "user",
    });
    vi.mocked(isRecentAuth).mockResolvedValue(false);
    vi.mocked(getActiveExport).mockResolvedValue(null);
    vi.mocked(userSettingsService.getProfile).mockResolvedValue({
      id: "user-ssr-1",
      email: "elena@demo.local",
      nick: "Elena",
      image: null,
      hasPassword: true,
      statsPublic: false,
      showOnline: true,
      notificationsEnabled: true,
      healthConsentAt: null,
      healthConsentVersion: null,
    });

    const html = serverHtml(await SettingsPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("elena@demo.local");
    expect(html).toContain("Elena");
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
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const club = {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Retiro Trail",
        role: "athlete" as const,
        timezone: "Europe/Madrid",
      };
      const weeks = [
        { weekStart: "2026-10-19", isCurrentWeek: false, volumeMeters: 15000, completedSessionsCount: 2, averagePaceSecondsPerKm: 310, averageRpe: 5.0 },
        { weekStart: "2026-10-26", isCurrentWeek: false, volumeMeters: 18000, completedSessionsCount: 2, averagePaceSecondsPerKm: 300, averageRpe: 5.5 },
        { weekStart: "2026-11-02", isCurrentWeek: false, volumeMeters: 20000, completedSessionsCount: 3, averagePaceSecondsPerKm: 295, averageRpe: 6.0 },
        { weekStart: "2026-11-09", isCurrentWeek: false, volumeMeters: 22000, completedSessionsCount: 3, averagePaceSecondsPerKm: 290, averageRpe: 6.5 },
        { weekStart: "2026-11-16", isCurrentWeek: false, volumeMeters: 24000, completedSessionsCount: 3, averagePaceSecondsPerKm: 285, averageRpe: 6.2 },
        { weekStart: "2026-11-23", isCurrentWeek: true, volumeMeters: 31200, completedSessionsCount: 4, averagePaceSecondsPerKm: 280, averageRpe: 7.4 },
      ];

      vi.mocked(getDashboardPageData).mockResolvedValue({
        status: "athlete",
        clubs: [club],
        activeClub: club,
        filters: { mode: "preset", weeks: 6 },
        filterError: null,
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
          summary: {
            totalVolumeMeters: 130200,
            totalCompletedSessions: 17,
            averagePaceSecondsPerKm: 291,
            averageRpe: 6.2,
          },
          bySessionType: [
            {
              sessionType: "rodaje",
              volumeMeters: 90000,
              completedSessionsCount: 11,
              sharePercent: 69.1,
            },
            {
              sessionType: "intervalos",
              volumeMeters: 40200,
              completedSessionsCount: 6,
              sharePercent: 30.9,
            },
          ],
        },
      });

      const html = serverHtml(await DashboardPage({ searchParams: Promise.resolve({}) }));

      expect(html).toContain("Retiro Trail");
      expect(html).toContain("31,2 km");
      expect(html).toContain("Volume Alert");
      expect(html).toContain("+30%");
      expect(html).toContain("RPE 7");
      expect(html).toContain("Evolución de volumen (6 semanas)");
      expect(html).toContain("Ritmo medio y RPE semanal");
      expect(html).toContain("Distribución por tipo de sesión");
      expect(html).toContain("Detalle semanal");
      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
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
      { weekStart: "2026-10-19", isCurrentWeek: false, volumeMeters: 15000, completedSessionsCount: 2, averagePaceSecondsPerKm: 310, averageRpe: 5.0 },
      { weekStart: "2026-10-26", isCurrentWeek: false, volumeMeters: 18000, completedSessionsCount: 2, averagePaceSecondsPerKm: 300, averageRpe: 5.5 },
      { weekStart: "2026-11-02", isCurrentWeek: false, volumeMeters: 20000, completedSessionsCount: 3, averagePaceSecondsPerKm: 295, averageRpe: 6.0 },
      { weekStart: "2026-11-09", isCurrentWeek: false, volumeMeters: 22000, completedSessionsCount: 3, averagePaceSecondsPerKm: 290, averageRpe: 6.5 },
      { weekStart: "2026-11-16", isCurrentWeek: false, volumeMeters: 24000, completedSessionsCount: 3, averagePaceSecondsPerKm: 285, averageRpe: 6.2 },
      { weekStart: "2026-11-23", isCurrentWeek: true, volumeMeters: 31200, completedSessionsCount: 4, averagePaceSecondsPerKm: 280, averageRpe: 7.4 },
    ];

    vi.mocked(getDashboardPageData).mockResolvedValue({
      status: "manager",
      clubs: [club],
      activeClub: club,
      filters: { mode: "preset", weeks: 6 },
      filterError: null,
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
        summary: {
          totalVolumeMeters: 130200,
          totalCompletedSessions: 17,
          averagePaceSecondsPerKm: 291,
          averageRpe: 6.2,
        },
        bySessionType: [
          {
            sessionType: "rodaje",
            volumeMeters: 130200,
            completedSessionsCount: 17,
            sharePercent: 100,
          },
        ],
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
    expect(html).toContain("Ritmo medio y RPE semanal");
    expect(html).toContain("Distribución por tipo de sesión");
    expect(html).toContain("Detalle semanal");
    expect(html).toContain("RPE medio");
  });

  it("/dashboard omits RPE and renders consent notice on the server for Manager when hasHealthConsent is false", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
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
        { weekStart: "2026-10-19", isCurrentWeek: false, volumeMeters: 15000, completedSessionsCount: 2, averagePaceSecondsPerKm: 310, averageRpe: null },
        { weekStart: "2026-10-26", isCurrentWeek: false, volumeMeters: 18000, completedSessionsCount: 2, averagePaceSecondsPerKm: 300, averageRpe: null },
        { weekStart: "2026-11-02", isCurrentWeek: false, volumeMeters: 20000, completedSessionsCount: 3, averagePaceSecondsPerKm: 295, averageRpe: null },
        { weekStart: "2026-11-09", isCurrentWeek: false, volumeMeters: 22000, completedSessionsCount: 3, averagePaceSecondsPerKm: 290, averageRpe: null },
        { weekStart: "2026-11-16", isCurrentWeek: false, volumeMeters: 24000, completedSessionsCount: 3, averagePaceSecondsPerKm: 285, averageRpe: null },
        { weekStart: "2026-11-23", isCurrentWeek: true, volumeMeters: 25200, completedSessionsCount: 4, averagePaceSecondsPerKm: 280, averageRpe: null },
      ];

      vi.mocked(getDashboardPageData).mockResolvedValue({
        status: "manager",
        clubs: [club],
        activeClub: club,
        filters: { mode: "preset", weeks: 6 },
        filterError: null,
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
          summary: {
            totalVolumeMeters: 124200,
            totalCompletedSessions: 17,
            averagePaceSecondsPerKm: 291,
            averageRpe: null,
          },
          bySessionType: [
            {
              sessionType: "rodaje",
              volumeMeters: 124200,
              completedSessionsCount: 17,
              sharePercent: 100,
            },
          ],
        },
      });

      const html = serverHtml(await DashboardPage({ searchParams: Promise.resolve({}) }));

      expect(html).toContain("Retiro Trail");
      expect(html).toContain("Marco (marco@example.com)");
      expect(html).toContain("25,2 km");
      expect(html).toContain("Sin consentimiento de salud");
      expect(html).toContain("no ha activado el consentimiento de salud");
      expect(html).toContain("Evolución de volumen (6 semanas)");
      expect(html).toContain("Ritmo medio semanal");
      expect(html).toContain("Distribución por tipo de sesión");
      expect(html).toContain("Detalle semanal");
      expect(html).not.toMatch(/RPE \d/);
      expect(html).not.toContain("RPE medio</th>");
      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it("/club renders active club header, groups, members, and resources on the server", async () => {
    vi.mocked(requireAuth).mockResolvedValue({
      id: "user-ssr-1",
      email: "elena@demo.local",
      nick: "Elena",
      roleGlobal: "user",
    });
    vi.mocked(getMyClubs).mockResolvedValue([
      CLUB,
    ]);
    vi.mocked(getOrganizationPage).mockResolvedValue({
      id: ORG_ID,
      name: "Retiro Trail",
      description: "Club de montaña",
      timezone: "Europe/Madrid",
      deleteAt: null,
    });
    vi.mocked(getClubGroups).mockResolvedValue([
      {
        id: "grp-1",
        orgId: ORG_ID,
        name: "Trail Medio",
        level: "Intermedio",
        objective: "21K",
        memberCount: 5,
      },
    ]);
    vi.mocked(getClubProfileMembers).mockResolvedValue([
      {
        id: "ath-1",
        nick: "Elena",
        image: null,
        role: "athlete",
        joinedAt: new Date("2026-11-01T10:00:00Z"),
      },
    ]);
    vi.mocked(getClubResources).mockResolvedValue([
      { id: "res-1", name: "plan-de-montana.pdf", sizeBytes: 20_480, createdAt: new Date("2026-12-01T10:00:00Z") },
    ]);

    const html = serverHtml(await ClubPage({ searchParams: Promise.resolve({}) }));

    expect(html).toContain("Retiro Trail");
    expect(html).toContain("Trail Medio");
    expect(html).toContain("Elena");
    expect(html).toContain("plan-de-montana.pdf");
  });

  it("/club/members/[userId] renders member nick, role, and public stats on the server", async () => {
    const userId = "33333333-3333-4333-8333-333333333333";
    vi.mocked(getMemberClubProfile).mockResolvedValue({
      id: userId,
      nick: "Laura",
      image: null,
      role: "athlete",
      joinedAt: new Date("2026-11-01T10:00:00Z"),
      isOwnProfile: false,
      statsPublic: true,
      stats: {
        totalDistanceM: 12000,
        completedSessionsCount: 37,
        weeklyFrequency: 1,
      },
    });

    const html = serverHtml(
      await MemberClubProfilePage({
        params: Promise.resolve({ userId }),
        searchParams: Promise.resolve({ orgId: ORG_ID }),
      }),
    );

    expect(html).toContain("Laura");
    expect(html).toContain("12 km");
    expect(html).toContain("37");
  });

  it("/events renders active club and upcoming events on the server", async () => {
    vi.mocked(getEventsPage).mockResolvedValue({
      status: "ok",
      clubs: [CLUB],
      activeClub: CLUB,
      timezone: "Europe/Madrid",
      role: "athlete",
      templateSessions: [],
      upcoming: [EVENT],
      recent: [],
    });

    const html = serverHtml(await EventsPage({ searchParams: Promise.resolve({ orgId: ORG_ID }) }));

    expect(html).toContain("Rodaje del domingo");
    expect(html).toContain("Parque del Retiro");
    expect(html).toContain("4 apuntados");
  });

  it("/events/[id] renders event detail, attendees count, and initial chat history on the server", async () => {
    vi.mocked(getEventPage).mockResolvedValue({
      role: "athlete",
      timezone: "Europe/Madrid",
      started: false,
      event: EVENT,
      feedback: { role: "athlete", feedback: [] },
      chat: {
        access: "write",
        messages: [
          {
            id: "msg-ssr-1",
            authorId: "ath-1",
            authorNick: "Elena",
            authorImage: "/api/files/elena-avatar",
            body: "Nos vemos en la puerta norte",
            createdAt: "2026-12-19T18:00:00.000Z",
            createdAtLabel: "sáb 19 dic · 19:00",
            deleted: false,
          },
        ],
        viewerId: "viewer-1",
      },
    });

    const html = serverHtml(await EventPage({ params: Promise.resolve({ id: EVENT.id }) }));

    expect(html).toContain("Rodaje del domingo");
    expect(html).toContain("Parque del Retiro");
    expect(html).toContain("4 apuntados");
    expect(html).toContain("Elena");
    expect(html).toContain("/api/files/elena-avatar");
    expect(html).toContain("Nos vemos en la puerta norte");
  });

  it("/contacts renders the Contacts with their DM link and the past conversations (#157)", async () => {
    vi.mocked(getContactsPage).mockResolvedValue({
      contacts: [{ id: "ath-1", nick: "Elena", image: null, conversationId: "dm-ssr-1" }],
      incoming: [],
      outgoing: [],
      groupmates: [],
      onlineIds: ["ath-1"],
      pastConversations: [
        { conversationId: "dm-ssr-2", other: { id: "ath-2", nick: "Marcos", image: null } },
        { conversationId: "dm-ssr-3", other: null },
      ],
    });

    const html = serverHtml(await ContactsPage());

    expect(html).toContain("Elena");
    expect(html).toContain("En línea");
    expect(html).toContain('href="/contacts/dm-ssr-1"');
    expect(html).toContain("Conversaciones anteriores");
    expect(html).toContain("Marcos");
    expect(html).toContain("Cuenta eliminada");
    expect(html).toContain('href="/contacts/dm-ssr-3"');
  });

  it("/contacts/[id] renders the other person, their status and the DM history (#157)", async () => {
    vi.mocked(getDmPage).mockResolvedValue({
      conversationId: "dm-ssr-1",
      access: "write",
      viewerId: "viewer-1",
      other: { id: "ath-1", nick: "Elena", image: "/api/files/elena-avatar" },
      onlineIds: ["ath-1"],
      messages: [
        {
          id: "msg-ssr-1",
          authorId: "ath-1",
          authorNick: "Elena",
          authorImage: "/api/files/elena-avatar",
          body: "¿Rodaje el domingo?",
          createdAt: "2026-12-19T18:00:00.000Z",
          createdAtLabel: "sáb 19 dic · 19:00",
          deleted: false,
        },
      ],
    });

    const html = serverHtml(await DmPage({ params: Promise.resolve({ id: "dm-ssr-1" }) }));

    expect(getDmPage).toHaveBeenCalledWith("dm-ssr-1");
    expect(html).toContain("Elena");
    expect(html).toContain("En línea");
    expect(html).toContain("/api/files/elena-avatar");
    expect(html).toContain("¿Rodaje el domingo?");
    expect(html).toContain("sáb 19 dic · 19:00");
    expect(html).toContain("Escribe un mensaje");
  });
});

describe("SSR (#49): server shell for browser-loaded pages", () => {
  it("/notifications renders its server shell while notifications load in the browser via NotificationsProvider", () => {
    const html = serverHtml(
      <NotificationsProvider>
        <NotificationsPage />
      </NotificationsProvider>,
    );

    expect(html).toContain("Notificaciones");
    expect(html).toContain("No tienes notificaciones");
  });
});
