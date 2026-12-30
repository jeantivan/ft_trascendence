import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import type { ClubProfileDetail, ClubProfileStats } from "@/lib/org/club-profile-queries";
import { formatRunnerNick, MEMBER_ROLE_BADGE } from "./member-label";
import { formatDate } from "./request-status";

interface ClubProfileViewProps {
  orgId: string;
  profile: ClubProfileDetail;
}

function buildStatTiles(stats: ClubProfileStats) {
  return [
    {
      label: "Distancia total",
      value: `${(stats.totalDistanceM / 1000).toLocaleString("es-ES", { maximumFractionDigits: 1 })} km`,
      hint: "Sesiones completadas en el club",
    },
    {
      label: "Entrenamientos",
      value: stats.completedSessionsCount.toLocaleString("es-ES"),
      hint: "Sesiones completadas",
    },
    {
      label: "Frecuencia semanal",
      value: stats.weeklyFrequency.toLocaleString("es-ES", { maximumFractionDigits: 1 }),
      hint: "Sesiones por semana (últimas 6 semanas)",
    },
  ];
}

/**
 * SSR Club Profile card showing runner identity and opt-in aggregated club stats (#344).
 */
export function ClubProfileView({ orgId, profile }: ClubProfileViewProps) {
  const displayName = formatRunnerNick(profile.nick);
  const roleMeta = MEMBER_ROLE_BADGE[profile.role];
  const statTiles = profile.stats ? buildStatTiles(profile.stats) : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <Button
          variant="ghost"
          size="sm"
          className="w-full sm:w-auto"
          href={`/club?orgId=${encodeURIComponent(orgId)}`}
        >
          Volver al club
        </Button>
        {profile.isOwnProfile && (
          <Button variant="ghost" size="sm" className="w-full sm:w-auto" href="/settings?tab=privacidad">
            Configurar privacidad
          </Button>
        )}
      </div>

      <Card as="section" aria-labelledby="club-profile-heading" className="flex flex-col gap-6">
        <header className="flex flex-wrap items-center gap-4">
          <Avatar image={profile.image} alt="" size="lg" />
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1
                id="club-profile-heading"
                className="wrap-anywhere font-heading text-headline-lg-mobile font-semibold text-text-primary md:text-headline-lg"
              >
                {displayName}
              </h1>
              <Badge variant={roleMeta.variant}>{roleMeta.label}</Badge>
            </div>
            <p className="text-body-sm text-text-secondary">
              Miembro desde el {formatDate(profile.joinedAt)}
            </p>
          </div>
        </header>

        <div className="border-t border-border-subtle pt-6">
          {statTiles ? (
            <div className="flex flex-col gap-4">
              <h2 className="font-heading text-headline-sm font-semibold text-text-primary">
                Estadísticas compartidas
              </h2>
              <div className="grid gap-4 sm:grid-cols-3">
                {statTiles.map((tile) => (
                  <div
                    key={tile.label}
                    className="flex flex-col gap-1 rounded-lg border border-border-subtle bg-surface-overlay p-4"
                  >
                    <span className="font-heading text-label-caps uppercase text-text-secondary">
                      {tile.label}
                    </span>
                    <span className="font-heading text-metric-huge tabular-nums text-text-primary">
                      {tile.value}
                    </span>
                    <span className="text-body-sm text-text-secondary">{tile.hint}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <EmptyState
              variant="plain"
              size="sm"
              icon="lock"
              title="Estadísticas privadas"
              description={
                profile.isOwnProfile
                  ? "Ahora mismo no compartes tus estadísticas con el club. Puedes activarlas en Ajustes."
                  : "Este miembro mantiene sus estadísticas agregadas en privado."
              }
              action={
                profile.isOwnProfile ? (
                  <Button variant="ghost" size="sm" className="w-full sm:w-auto" href="/settings?tab=privacidad">
                    Ir a privacidad en Ajustes
                  </Button>
                ) : undefined
              }
            />
          )}
        </div>

        <p className="flex items-center gap-2 border-t border-border-subtle pt-4 text-body-sm text-text-secondary">
          <Icon name="lock" size={16} className="shrink-0 text-text-muted" />
          <span>
            RPE, Feedback y sesiones individuales son privados y nunca se muestran en el Club Profile.
          </span>
        </p>
      </Card>
    </div>
  );
}
