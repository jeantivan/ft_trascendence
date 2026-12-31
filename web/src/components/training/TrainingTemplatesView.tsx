"use client";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import type { TrainingTemplateData } from "@/lib/training/types";
import { SESSION_TYPE_LABELS, formatSessionMetrics } from "./format";

interface TrainingTemplatesViewProps {
  isManager: boolean;
  clubName: string;
  templates: readonly TrainingTemplateData[];
  onCreateTemplate: () => void;
  onAssignTemplate: (template: TrainingTemplateData) => void;
  onEditTemplate: (template: TrainingTemplateData) => void;
  onDeleteTemplate: (template: TrainingTemplateData) => void;
}

export function TrainingTemplatesView({
  isManager,
  clubName,
  templates,
  onCreateTemplate,
  onAssignTemplate,
  onEditTemplate,
  onDeleteTemplate,
}: TrainingTemplatesViewProps) {
  if (templates.length === 0) {
    return (
      <EmptyState
        icon="calendar"
        title={
          isManager
            ? "Aún no hay plantillas en este club"
            : "Tus grupos aún no tienen plantillas asignadas"
        }
        description={
          isManager
            ? `Crea la primera plantilla de entrenamiento en ${clubName} para asignarla a tus grupos.`
            : `Cuando tu Manager asigne una plantilla a tus grupos en ${clubName}, aparecerá aquí.`
        }
        action={
          isManager ? (
            <Button onClick={onCreateTemplate}>Nueva plantilla</Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <section aria-labelledby="training-templates-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="training-templates-heading"
          className="font-heading text-headline-md text-text-primary"
        >
          {isManager ? "Plantillas de entrenamiento" : "Plantillas asignadas"}
        </h2>
        <span className="font-heading text-label-caps uppercase tabular-nums wrap-anywhere text-text-secondary">
          {templates.length} {templates.length === 1 ? "plantilla" : "plantillas"} en{" "}
          {clubName}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {templates.map((template) => (
          <Card key={template.id} className="flex flex-col justify-between gap-6">
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border-subtle pb-4">
                <h3 className="min-w-0 font-heading text-headline-sm wrap-anywhere text-text-primary">
                  {template.name}
                </h3>
                <Badge variant="neutral">
                  {template.sessions.length}{" "}
                  {template.sessions.length === 1 ? "sesión" : "sesiones"}
                </Badge>
              </div>

              <div className="flex flex-col gap-2">
                {template.sessions.map((session) => (
                  <Card
                    key={`${template.id}-${session.position}`}
                    accent={session.sessionType}
                    className="flex flex-col gap-1 rounded bg-surface-overlay p-3 sm:flex-row sm:items-center sm:justify-between sm:px-4 sm:py-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-heading text-label-badge tabular-nums text-text-secondary">
                        Día +{session.dayOffset}
                      </span>
                      <Badge variant={session.sessionType}>
                        {SESSION_TYPE_LABELS[session.sessionType]}
                      </Badge>
                    </div>
                    <span className="font-heading text-label-badge tabular-nums text-text-primary">
                      {formatSessionMetrics(session)}
                    </span>
                  </Card>
                ))}
              </div>
            </div>

            {isManager && (
              <div className="flex flex-col gap-2 border-t border-border-subtle pt-4 sm:flex-row sm:items-center sm:justify-between">
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full sm:w-auto"
                  onClick={() => onAssignTemplate(template)}
                >
                  Asignar a grupo
                </Button>
                <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onEditTemplate(template)}
                  >
                    Editar
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => onDeleteTemplate(template)}
                  >
                    Eliminar
                  </Button>
                </div>
              </div>
            )}
          </Card>
        ))}
      </div>
    </section>
  );
}
