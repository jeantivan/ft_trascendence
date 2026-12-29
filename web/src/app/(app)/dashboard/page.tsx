import { AthleteDashboardView } from "@/components/analytics/AthleteDashboardView";
import {
  AdminDashboardView,
  NoClubDashboardView,
} from "@/components/analytics/DashboardStatusViews";
import { ManagerDashboardView } from "@/components/analytics/ManagerDashboardView";
import { getDashboardPageData } from "@/lib/analytics/dashboard-queries";

interface DashboardPageProps {
  searchParams?: Promise<{
    orgId?: string | string[];
    athleteId?: string | string[];
    weeks?: string | string[];
    from?: string | string[];
    to?: string | string[];
    sessionType?: string | string[];
  }>;
}

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const resolvedParams = searchParams ? await searchParams : undefined;
  const data = await getDashboardPageData({
    orgId: resolvedParams?.orgId,
    athleteId: resolvedParams?.athleteId,
    weeks: resolvedParams?.weeks,
    from: resolvedParams?.from,
    to: resolvedParams?.to,
    sessionType: resolvedParams?.sessionType,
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
          athleteId={data.athleteId}
          hasHealthConsent={data.hasHealthConsent}
          evolution={data.evolution}
          filters={data.filters}
          filterError={data.filterError}
        />
      );
    case "manager":
      return (
        <ManagerDashboardView
          clubs={data.clubs}
          activeClub={data.activeClub}
          athletes={data.athletes}
          selectedAthlete={data.selectedAthlete}
          hasHealthConsent={data.hasHealthConsent}
          evolution={data.evolution}
          filters={data.filters}
          filterError={data.filterError}
        />
      );
  }
}
