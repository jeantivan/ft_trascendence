import { ClubSelector } from "@/components/club/ClubSelector";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import type { DashboardClubOption } from "@/lib/analytics/dashboard-queries";

/**
 * Dashboard landing view for platform Admin accounts without health telemetry.
 */
export function AdminDashboardView() {
  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      <header className="border-b border-border-subtle pb-6">
        <h1 className="font-heading text-headline-lg-mobile text-text-primary md:text-headline-lg">
          Dashboard
        </h1>
        <p className="mt-1 text-body-sm text-text-secondary">
          Accesos rápidos de administración de la plataforma.
        </p>
      </header>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <Icon name="settings" className="text-volt" />
            <h2 className="font-heading text-headline-sm text-text-primary">Gestión de cuentas</h2>
          </div>
          <p className="text-body-md text-text-secondary">
            Crea cuentas nuevas, revisa el estado de acceso y gestiona los usuarios de StrideSync.
          </p>
          <Button href="/admin/accounts" className="mt-auto self-start">
            Gestionar cuentas
          </Button>
        </Card>

        <Card className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <Icon name="groups" className="text-session-rodaje" />
            <h2 className="font-heading text-headline-sm text-text-primary">Gestión de clubes</h2>
          </div>
          <p className="text-body-md text-text-secondary">
            Consulta los clubes activos, crea nuevas organizaciones y supervisa sus membresías.
          </p>
          <Button variant="ghost" href="/club" className="mt-auto self-start">
            Gestionar clubes
          </Button>
        </Card>
      </div>

      <Alert variant="info">
        <p>Las cuentas Admin no acceden a métricas de salud individuales (RPE ni Feedback).</p>
      </Alert>
    </div>
  );
}

/**
 * Dashboard empty view for authenticated users who do not belong to any active club.
 */
export function NoClubDashboardView() {
  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      <header className="border-b border-border-subtle pb-6">
        <h1 className="font-heading text-headline-lg-mobile text-text-primary md:text-headline-lg">
          Dashboard
        </h1>
      </header>

      <EmptyState
        icon="groups"
        title="No perteneces a ningún club activo"
        description="Explora los clubes disponibles o acepta una invitación pendiente para empezar a registrar entrenamientos y seguir tu evolución semanal."
        action={<Button href="/club">Explorar clubes</Button>}
      />
    </div>
  );
}

export interface ManagerDashboardPlaceholderViewProps {
  clubs: DashboardClubOption[];
  activeClub: DashboardClubOption;
}

/**
 * Safe placeholder view for Manager role until full athlete-selector analytics land in #366.
 */
export function ManagerDashboardPlaceholderView({
  clubs,
  activeClub,
}: ManagerDashboardPlaceholderViewProps) {
  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border-subtle pb-6">
        <div>
          <h1 className="font-heading text-headline-lg-mobile text-text-primary md:text-headline-lg">
            Dashboard
          </h1>
          <p className="mt-1 text-body-sm text-text-secondary">{activeClub.name}</p>
        </div>
        <ClubSelector
          clubs={clubs.map((c) => ({ orgId: c.id, name: c.name }))}
          currentOrgId={activeClub.id}
          path="/dashboard"
        />
      </header>

      <EmptyState
        icon="dashboard"
        title="Analítica de Manager en preparación"
        description="El selector de Athletes y el seguimiento semanal por corredor se habilitarán próximamente. Mientras tanto puedes gestionar las sesiones o el club."
        action={
          <div className="flex flex-wrap justify-center gap-3">
            <Button href={`/training?orgId=${encodeURIComponent(activeClub.id)}`}>
              Ir a Entrenamiento
            </Button>
            <Button variant="ghost" href={`/club?orgId=${encodeURIComponent(activeClub.id)}`}>
              Ir al club
            </Button>
          </div>
        }
      />
    </div>
  );
}
