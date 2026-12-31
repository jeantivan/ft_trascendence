import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import type { OrganizationDetail, UserClub } from "@/lib/org/organization-repository";
import { EditClubButton } from "./EditClubButton";
import { LeaveClubButton } from "./LeaveClubButton";
import { formatDate } from "./request-status";

// Name, description, time zone, role and club actions of the club the member is looking at (#219, #435)
export function ClubHeader({ club, membership }: { club: OrganizationDetail; membership: UserClub }) {
  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-heading text-headline-lg-mobile font-semibold wrap-anywhere md:text-headline-lg">
              {club.name}
            </h1>
            <Badge variant={membership.role === "manager" ? "info" : "neutral"}>
              {membership.role === "manager" ? "Manager" : "Atleta"}
            </Badge>
          </div>
          {club.description && <p className="wrap-anywhere text-text-secondary">{club.description}</p>}
          <p className="text-body-sm text-text-secondary">Zona horaria: {club.timezone}</p>
        </div>
        <div
          className={
            membership.role === "manager"
              ? "grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:shrink-0 sm:items-center"
              : "flex w-full flex-col sm:w-auto sm:shrink-0 sm:flex-row sm:items-center"
          }
        >
          {membership.role === "manager" && (
            <EditClubButton
              key={`edit-${club.id}`}
              orgId={club.id}
              clubName={club.name}
              initialDescription={club.description}
              initialTimezone={club.timezone}
            />
          )}
          <LeaveClubButton
            key={`leave-${club.id}`}
            orgId={club.id}
            clubName={club.name}
            isLastManager={membership.isLastManager}
          />
        </div>
      </header>

      {club.deleteAt && (
        <Alert variant="warning">
          Este club tiene programado su borrado para el {formatDate(new Date(club.deleteAt))}. Hasta
          entonces puedes seguir usándolo con normalidad y descargar tus datos desde tu cuenta, pero
          no se admiten nuevos miembros.
        </Alert>
      )}
    </div>
  );
}
