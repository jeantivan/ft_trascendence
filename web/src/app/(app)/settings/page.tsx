import { SettingsTabs, type SettingsTab } from "@/components/settings/SettingsTabs";
import { isRecentAuth } from "@/lib/auth/recent-auth";
import { getActiveExport } from "@/lib/gdpr/export/get-export-status";
import { requireAuth } from "@/lib/permissions/require-auth";
import { userSettingsService } from "@/lib/user/user-settings-service";

interface SettingsPageProps {
  searchParams?: Promise<{ tab?: string | string[] }>;
}

export default async function SettingsPage({ searchParams }: SettingsPageProps) {
  const user = await requireAuth();
  const [profile, recentAuth, activeExport, resolvedParams] = await Promise.all([
    userSettingsService.getProfile(user.id),
    isRecentAuth(),
    getActiveExport(user.id),
    searchParams,
  ]);

  const initialTab: SettingsTab =
    resolvedParams?.tab === "privacidad" ? "privacidad" : "perfil";

  return (
    <SettingsTabs
      profile={profile}
      recentAuth={recentAuth}
      activeExport={activeExport}
      initialTab={initialTab}
    />
  );
}
