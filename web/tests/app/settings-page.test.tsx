import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/permissions/require-auth", () => ({
  requireAuth: vi.fn(async () => ({ id: "user-1" })),
}));
vi.mock("@/lib/user/user-settings-service", () => ({
  userSettingsService: {
    getProfile: vi.fn(async () => ({
      id: "user-1",
      email: "marcos@retirovolt.es",
      nick: "marcos.soler",
      image: null,
      hasPassword: true,
      statsPublic: false,
      showOnline: true,
      notificationsEnabled: true,
      healthConsentAt: null,
      healthConsentVersion: null,
    })),
  },
}));
vi.mock("@/lib/auth/recent-auth", () => ({
  isRecentAuth: vi.fn(async () => true),
}));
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
vi.mock("@/lib/gdpr/actions", () => ({
  requestDeleteCodeAction: vi.fn(),
  deleteAccountAction: vi.fn(async () => ({ success: true })),
}));
vi.mock("@/lib/gdpr/export/get-export-status", () => ({
  getActiveExport: vi.fn(async () => null),
}));

import SettingsPage from "@/app/(app)/settings/page";
import { getActiveExport } from "@/lib/gdpr/export/get-export-status";

describe("/settings page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("opens the Privacidad tab when the URL includes ?tab=privacidad", async () => {
    render(await SettingsPage({ searchParams: Promise.resolve({ tab: "privacidad" }) }));

    expect(screen.getByRole("heading", { name: "Visibilidad y Notificaciones" })).toBeInTheDocument();
  });

  it("opens Perfil by default when tab is missing or arrives as an array", async () => {
    render(await SettingsPage({ searchParams: Promise.resolve({ tab: ["privacidad", "perfil"] }) }));

    expect(screen.getByRole("heading", { name: "Avatar" })).toBeInTheDocument();
  });

  it("shows the active export loaded via SSR in Privacidad", async () => {
    vi.mocked(getActiveExport).mockResolvedValueOnce({
      id: "exp-1",
      status: "ready",
      expiresAt: new Date("2026-12-07T10:00:00Z"),
    });

    render(await SettingsPage({ searchParams: Promise.resolve({ tab: "privacidad" }) }));

    expect(screen.getByText("Lista")).toBeInTheDocument();
    expect(screen.getByText(/Tu exportación está lista/)).toBeInTheDocument();
  });
});
