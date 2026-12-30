"use client";

import { useState } from "react";
import type { SessionOrigin } from "@/generated/prisma/client";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Icon } from "@/components/ui/Icon";
import { Select } from "@/components/ui/Select";
import type {
  AthleteOption,
  GroupOption,
  ScheduleSessionItem,
} from "@/lib/training/queries";
import {
  ATHLETE_STATUS_META,
  SESSION_ORIGIN_LABELS,
  SESSION_TYPE_LABELS,
  formatScheduleDateLabel,
  formatSessionMetrics,
  groupSessionsByDate,
} from "./format";

interface TrainingScheduleViewProps {
  role: "manager" | "athlete";
  clubName: string;
  todayDate: string;
  sessions: readonly ScheduleSessionItem[];
  groups: readonly GroupOption[];
  athletes: readonly AthleteOption[];
  onCreateFree: () => void;
  onCreateFreeWithLog?: () => void;
  onEditFree: (session: ScheduleSessionItem) => void;
  onLogSession?: (session: ScheduleSessionItem) => void;
  onEditSessionLog?: (session: ScheduleSessionItem) => void;
  onCreateCustomized: (sourceSession?: ScheduleSessionItem) => void;
  onEditManagerSession: (session: ScheduleSessionItem) => void;
  onDeleteSession: (session: ScheduleSessionItem) => void;
}

const ORIGIN_FILTER_OPTIONS: ReadonlyArray<{
  value: "all" | SessionOrigin;
  label: string;
}> = [
  { value: "all", label: "Todos los orígenes" },
  { value: "template", label: "Sesiones de grupo" },
  { value: "customized", label: "Sesiones personalizadas" },
  { value: "free", label: "Sesiones libres" },
];

function hasDefinedTargets(session: ScheduleSessionItem): boolean {
  return (
    session.targetDistanceM != null ||
    session.targetPaceSPerKm != null ||
    session.targetDurationS != null
  );
}

function getOriginBadge(
  session: ScheduleSessionItem,
  isManager: boolean,
): { variant: "info" | "warning" | "neutral"; label: string } {
  if (session.origin === "template") {
    return {
      variant: "info",
      label: session.groupName ? `Grupo · ${session.groupName}` : "Grupo",
    };
  }
  if (session.origin === "customized") {
    return {
      variant: "warning",
      label:
        isManager && session.athleteLabel
          ? `Personalizada · ${session.athleteLabel}`
          : SESSION_ORIGIN_LABELS.customized,
    };
  }
  return {
    variant: "neutral",
    label:
      isManager && session.athleteLabel
        ? `Libre · ${session.athleteLabel}`
        : SESSION_ORIGIN_LABELS.free,
  };
}

export function TrainingScheduleView({
  role,
  clubName,
  todayDate,
  sessions,
  groups,
  athletes,
  onCreateFree,
  onCreateFreeWithLog,
  onEditFree,
  onLogSession,
  onEditSessionLog,
  onCreateCustomized,
  onEditManagerSession,
  onDeleteSession,
}: TrainingScheduleViewProps) {
  const isManager = role === "manager";
  const [originFilter, setOriginFilter] = useState<"all" | SessionOrigin>("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [athleteFilter, setAthleteFilter] = useState("all");

  const selectedAthlete =
    athleteFilter === "all"
      ? null
      : (athletes.find((athlete) => athlete.id === athleteFilter) ?? null);

  const filteredSessions = isManager
    ? sessions.filter((session) => {
        if (originFilter !== "all" && session.origin !== originFilter) {
          return false;
        }
        if (groupFilter !== "all" && session.groupId !== groupFilter) {
          return false;
        }
        if (selectedAthlete) {
          const belongsDirectly = session.athleteId === selectedAthlete.id;
          const belongsViaGroup =
            session.origin === "template" &&
            ((session.groupId !== null &&
              selectedAthlete.groupIds.includes(session.groupId)) ||
              session.loggedAthleteIds.includes(selectedAthlete.id));
          if (!belongsDirectly && !belongsViaGroup) {
            return false;
          }
        }
        return true;
      })
    : sessions;

  const dateGroups = groupSessionsByDate(filteredSessions);
  const hasActiveFilters =
    originFilter !== "all" || groupFilter !== "all" || athleteFilter !== "all";

  function resetFilters() {
    setOriginFilter("all");
    setGroupFilter("all");
    setAthleteFilter("all");
  }

  if (sessions.length === 0) {
    return (
      <EmptyState
        icon="calendar"
        title={
          isManager
            ? "Aún no hay sesiones programadas en este club"
            : "Tu agenda aún no tiene sesiones"
        }
        description={
          isManager
            ? `Asigna una plantilla a un grupo o crea una sesión personalizada para un atleta en ${clubName}.`
            : `Aquí aparecerán las sesiones asignadas a tus grupos en ${clubName}, tus adaptaciones y tus sesiones libres.`
        }
        action={
          isManager ? (
            <Button onClick={() => onCreateCustomized()}>
              Nueva sesión personalizada
            </Button>
          ) : (
            <div className="flex flex-wrap justify-center gap-3">
              {onCreateFreeWithLog && (
                <Button className="gap-2" onClick={onCreateFreeWithLog}>
                  <Icon name="plus" size={18} />
                  <span>Registrar sesión libre</span>
                </Button>
              )}
              <Button
                variant={onCreateFreeWithLog ? "ghost" : "primary"}
                onClick={onCreateFree}
              >
                Planificar sesión libre
              </Button>
            </div>
          )
        }
      />
    );
  }

  return (
    <section aria-labelledby="training-schedule-heading" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="training-schedule-heading"
          className="font-heading text-headline-md text-text-primary"
        >
          {isManager ? "Agenda del club" : "Mi agenda"}
        </h2>
        <span className="font-heading text-label-caps uppercase tabular-nums text-text-secondary">
          {filteredSessions.length === sessions.length
            ? `${sessions.length} ${sessions.length === 1 ? "sesión" : "sesiones"}`
            : `${filteredSessions.length} de ${sessions.length} sesiones`}{" "}
          en {clubName}
        </span>
      </div>

      {isManager && (
        <Card className="flex flex-col gap-4 p-4 sm:p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField label="Origen" htmlFor="schedule-filter-origin">
              <Select
                id="schedule-filter-origin"
                value={originFilter}
                onChange={(event) =>
                  setOriginFilter(event.target.value as "all" | SessionOrigin)
                }
                options={ORIGIN_FILTER_OPTIONS}
              />
            </FormField>

            <FormField label="Grupo" htmlFor="schedule-filter-group">
              <Select
                id="schedule-filter-group"
                value={groupFilter}
                onChange={(event) => setGroupFilter(event.target.value)}
                options={[
                  { value: "all", label: "Todos los grupos" },
                  ...groups.map((group) => ({ value: group.id, label: group.name })),
                ]}
              />
            </FormField>

            <FormField label="Atleta" htmlFor="schedule-filter-athlete">
              <Select
                id="schedule-filter-athlete"
                value={athleteFilter}
                onChange={(event) => setAthleteFilter(event.target.value)}
                options={[
                  { value: "all", label: "Todos los atletas" },
                  ...athletes.map((athlete) => ({
                    value: athlete.id,
                    label: athlete.label,
                  })),
                ]}
              />
            </FormField>
          </div>

          {hasActiveFilters && (
            <div className="flex justify-end">
              <Button variant="ghost" size="sm" className="w-full sm:w-auto" onClick={resetFilters}>
                Limpiar filtros
              </Button>
            </div>
          )}
        </Card>
      )}

      {dateGroups.length === 0 ? (
        <EmptyState
          live
          icon="search"
          size="sm"
          title="Ninguna sesión coincide con los filtros"
          description="Prueba a cambiar o limpiar los filtros de origen, grupo o atleta."
          action={
            <Button variant="ghost" size="sm" className="w-full sm:w-auto" onClick={resetFilters}>
              Limpiar filtros
            </Button>
          }
        />
      ) : (
        <div className="flex flex-col gap-8">
          {dateGroups.map((group) => {
            const headingId = `schedule-day-${group.date}`;
            return (
              <section
                key={group.date}
                aria-labelledby={headingId}
                className="flex flex-col gap-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2">
                  <h3
                    id={headingId}
                    className="font-heading text-headline-sm tabular-nums text-text-primary"
                  >
                    {formatScheduleDateLabel(group.date, todayDate)}
                  </h3>
                  <span className="font-heading text-label-caps uppercase tabular-nums text-text-secondary">
                    {group.sessions.length}{" "}
                    {group.sessions.length === 1 ? "sesión" : "sesiones"}
                  </span>
                </div>

                <div className="flex flex-col gap-3">
                  {group.sessions.map((session) => {
                    const originBadge = getOriginBadge(session, isManager);
                    const statusMeta = session.athleteStatus
                      ? ATHLETE_STATUS_META[session.athleteStatus]
                      : null;
                    const targetsDefined = hasDefinedTargets(session);
                    const isManagerEditableOrigin =
                      isManager && session.origin !== "free";
                    const editDisabled = isManagerEditableOrigin && session.hasLogs;
                    const deleteDisabled =
                      isManagerEditableOrigin &&
                      (session.hasLogs || session.hasActiveEvent);
                    const canAdaptGroupSession =
                      isManager &&
                      session.origin === "template" &&
                      session.groupId !== null &&
                      athletes.some((athlete) =>
                        athlete.groupIds.includes(session.groupId!),
                      );

                    return (
                      <Card
                        key={session.id}
                        accent={session.sessionType}
                        className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between"
                      >
                        <div className="flex min-w-0 flex-col gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={session.sessionType}>
                              {SESSION_TYPE_LABELS[session.sessionType]}
                            </Badge>
                            <Badge
                              variant={originBadge.variant}
                              className="max-w-full whitespace-normal wrap-anywhere"
                            >
                              {originBadge.label}
                            </Badge>
                            {statusMeta && (
                              <Badge variant={statusMeta.variant}>
                                {statusMeta.icon && <Icon name={statusMeta.icon} size={12} />}
                                {statusMeta.label}
                              </Badge>
                            )}
                            {isManagerEditableOrigin && session.hasLogs && (
                              <Badge variant="success">Con registros</Badge>
                            )}
                            {isManagerEditableOrigin && session.hasActiveEvent && (
                              <Badge variant="info">Evento activo</Badge>
                            )}
                          </div>

                          <p
                            className={
                              targetsDefined
                                ? "font-heading text-headline-sm tabular-nums text-text-primary"
                                : "text-body-md text-text-muted"
                            }
                          >
                            {formatSessionMetrics(session)}
                          </p>

                          {session.customizesSessionId !== null && (
                            <p className="text-body-sm text-text-secondary">
                              {isManager
                                ? "Adapta una sesión de grupo para este atleta."
                                : "Adaptada por tu Manager sobre la sesión de tu grupo."}
                            </p>
                          )}

                          {isManagerEditableOrigin && session.hasLogs && (
                            <p className="flex items-center gap-1.5 text-body-sm text-text-secondary">
                              <Icon name="lock" size={16} className="shrink-0 text-volume-alert" />
                              <span>
                                Ya tiene registros de atletas; no se puede editar ni eliminar.
                              </span>
                            </p>
                          )}

                          {isManagerEditableOrigin &&
                            !session.hasLogs &&
                            session.hasActiveEvent && (
                              <p className="flex items-center gap-1.5 text-body-sm text-text-secondary">
                                <Icon name="info" size={16} className="shrink-0 text-session-rodaje" />
                                <span>
                                  Enlazada a un evento sin cancelar; no se puede eliminar.
                                </span>
                              </p>
                            )}
                        </div>

                        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center lg:shrink-0">
                          {!isManager && session.athleteStatus === "pending" && (
                            <Button
                              size="sm"
                              className="col-span-2 w-full sm:w-auto"
                              onClick={() => onLogSession?.(session)}
                            >
                              Registrar métricas
                            </Button>
                          )}

                          {!isManager &&
                            (session.athleteStatus === "completed" ||
                              session.athleteStatus === "incomplete") && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="col-span-2 w-full sm:w-auto"
                                onClick={() => onEditSessionLog?.(session)}
                              >
                                Editar registro
                              </Button>
                            )}

                          {!isManager && session.origin === "free" && (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="w-full sm:w-auto"
                                onClick={() => onEditFree(session)}
                              >
                                Editar
                              </Button>
                              <Button
                                variant="destructive"
                                size="sm"
                                className="w-full sm:w-auto"
                                onClick={() => onDeleteSession(session)}
                              >
                                Eliminar
                              </Button>
                            </>
                          )}

                          {isManager && session.origin === "free" && (
                            <span className="col-span-2 inline-flex items-center gap-1.5 text-body-sm text-text-secondary">
                              <Icon name="eye" size={16} />
                              <span>Solo lectura</span>
                            </span>
                          )}

                          {isManager && session.origin === "template" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="col-span-2 w-full sm:w-auto"
                              disabled={!canAdaptGroupSession}
                              onClick={() => onCreateCustomized(session)}
                            >
                              Adaptar a atleta
                            </Button>
                          )}

                          {isManagerEditableOrigin && (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="w-full sm:w-auto"
                                disabled={editDisabled}
                                onClick={() => onEditManagerSession(session)}
                              >
                                Editar
                              </Button>
                              <Button
                                variant="destructive"
                                size="sm"
                                className="w-full sm:w-auto"
                                disabled={deleteDisabled}
                                onClick={() => onDeleteSession(session)}
                              >
                                Eliminar
                              </Button>
                            </>
                          )}
                        </div>
                      </Card>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
