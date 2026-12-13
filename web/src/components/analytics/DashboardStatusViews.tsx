import { buildClubScopedHref, DashboardShell } from "@/components/analytics/DashboardShell";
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
    <DashboardShell subtitle="Accesos rápidos de administración de la plataforma.">
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <Icon name="settings" className="text-volt" />
            <h2 className="font-heading text-headline-sm text-text-primary">Gestión de cuentas</h2>
          </div>
          <p className="text-body-md text-text-secondary">
            Consulta la lista y ficha de cuentas, cambia el nick, bloquea o desbloquea el acceso,
            borra cuentas y cambia el rol global.
          </p>
          <Button href="/admin/accounts" className="mt-auto self-start">
            Gestionar cuentas
          </Button>
        </Card>

        <Card className="flex flex-col gap-4">
          <div className="flex items-center gap-2">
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
    </DashboardShell>
  );
}

/**
 * Dashboard empty view for authenticated users who do not belong to any active club.
 */
export function NoClubDashboardView() {
  return (
    <DashboardShell>
      <EmptyState
        icon="groups"
        title="No perteneces a ningún club activo"
        description="Explora los clubes disponibles o acepta una invitación pendiente para empezar a registrar entrenamientos y seguir tu evolución semanal."
        action={<Button href="/club">Explorar clubes</Button>}
      />
    </DashboardShell>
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
    <DashboardShell subtitle={activeClub.name} clubs={clubs} activeClub={activeClub}>
      <EmptyState
        icon="dashboard"
        title="Analítica de Manager en preparación"
        description="El selector de Athletes y el seguimiento semanal por corredor se habilitarán próximamente. Mientras tanto puedes gestionar las sesiones o el club."
        action={
          <div className="flex flex-wrap justify-center gap-4">
            <Button href={buildClubScopedHref("/training", activeClub.id)}>
              Ir a Entrenamiento
            </Button>
            <Button variant="ghost" href={buildClubScopedHref("/club", activeClub.id)}>
              Ir al club
            </Button>
          </div>
        }
      />
    </DashboardShell>
  );
}
