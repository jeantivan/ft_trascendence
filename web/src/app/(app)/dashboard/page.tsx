import { AthleteDashboardView } from "@/components/analytics/AthleteDashboardView";
import {
  AdminDashboardView,
  ManagerDashboardPlaceholderView,
  NoClubDashboardView,
} from "@/components/analytics/DashboardStatusViews";
import { getDashboardPageData } from "@/lib/analytics/dashboard-queries";

interface DashboardPageProps {
  searchParams?: Promise<{
    orgId?: string | string[];
    athleteId?: string | string[];
  }>;
}

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const resolvedParams = searchParams ? await searchParams : undefined;
  const data = await getDashboardPageData({
    orgId: resolvedParams?.orgId,
    athleteId: resolvedParams?.athleteId,
    // Until #366 renders the Manager analytics view, avoid reading an Athlete's RPE and logging a phantom AuditLog entry.
    loadManagerMetrics: false,
  });

  switch (data.status) {
    case "admin":
      return <AdminDashboardView />;
    case "no-club":
      return <NoClubDashboardView />;
    case "athlete":
      return (
        <AthleteDashboardView
          clubs={data.clubs}
          activeClub={data.activeClub}
          hasHealthConsent={data.hasHealthConsent}
          evolution={data.evolution}
        />
      );
    case "manager":
      return (
        <ManagerDashboardPlaceholderView
          clubs={data.clubs}
          activeClub={data.activeClub}
        />
      );
  }
}
