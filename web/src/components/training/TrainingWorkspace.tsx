"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { FormField } from "@/components/ui/FormField";
import { Icon } from "@/components/ui/Icon";
import { Select } from "@/components/ui/Select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import type {
  AthleteOption,
  ClubOption,
  GroupOption,
  ScheduleSessionItem,
} from "@/lib/training/queries";
import type { TrainingTemplateData } from "@/lib/training/types";
import { AssignTemplateModal, type AssignmentFeedback } from "./AssignTemplateModal";
import { DeleteSessionModal } from "./DeleteSessionModal";
import { DeleteTemplateModal } from "./DeleteTemplateModal";
import { SessionFormModal, type SessionFormMode } from "./SessionFormModal";
import { TemplateFormModal } from "./TemplateFormModal";
import { TrainingScheduleView } from "./TrainingScheduleView";
import { TrainingTemplatesView } from "./TrainingTemplatesView";

type TrainingTab = "schedule" | "templates";

interface TrainingWorkspaceProps {
  clubs: ClubOption[];
  activeClub: ClubOption;
  role: "manager" | "athlete";
  templates: TrainingTemplateData[];
  groups: GroupOption[];
  athletes?: AthleteOption[];
  sessions?: ScheduleSessionItem[];
  defaultStartDate: string;
}

export function TrainingWorkspace({
  clubs,
  activeClub,
  role,
  templates,
  groups,
  athletes = [],
  sessions = [],
  defaultStartDate,
}: TrainingWorkspaceProps) {
  const router = useRouter();
  const isManager = role === "manager";

  const [activeTab, setActiveTab] = useState<TrainingTab>("schedule");

  const [formOpen, setFormOpen] = useState(false);
  const [formModalKey, setFormModalKey] = useState(0);
  const [editingTemplate, setEditingTemplate] = useState<TrainingTemplateData | null>(null);

  const [assigningTemplate, setAssigningTemplate] = useState<TrainingTemplateData | null>(null);
  const [assignModalKey, setAssignModalKey] = useState(0);

  const [deletingTemplate, setDeletingTemplate] = useState<TrainingTemplateData | null>(null);
  const [deleteModalKey, setDeleteModalKey] = useState(0);

  const [sessionFormMode, setSessionFormMode] = useState<SessionFormMode | null>(null);
  const [sessionFormOrgId, setSessionFormOrgId] = useState<string | null>(null);
  const [sessionFormKey, setSessionFormKey] = useState(0);

  const [deletingSession, setDeletingSession] = useState<ScheduleSessionItem | null>(null);
  const [deleteSessionKey, setDeleteSessionKey] = useState(0);

  const [notice, setNotice] = useState<{
    orgId: string;
    message: string;
  } | null>(null);

  function openCreateTemplateModal() {
    setNotice(null);
    setEditingTemplate(null);
    setFormModalKey((k) => k + 1);
    setFormOpen(true);
  }

  function openEditTemplateModal(template: TrainingTemplateData) {
    setNotice(null);
    setEditingTemplate(template);
    setFormModalKey((k) => k + 1);
    setFormOpen(true);
  }

  function openAssignModal(template: TrainingTemplateData) {
    setNotice(null);
    setAssigningTemplate(template);
    setAssignModalKey((k) => k + 1);
  }

  function openDeleteTemplateModal(template: TrainingTemplateData) {
    setNotice(null);
    setDeletingTemplate(template);
    setDeleteModalKey((k) => k + 1);
  }

  function openSessionForm(mode: SessionFormMode) {
    setNotice(null);
    setSessionFormMode(mode);
    setSessionFormOrgId(activeClub.id);
    setSessionFormKey((k) => k + 1);
  }

  function openDeleteSessionModal(session: ScheduleSessionItem) {
    setNotice(null);
    setDeletingSession(session);
    setDeleteSessionKey((k) => k + 1);
  }

  function handleAssigned({ templateName, groupName, startDate }: AssignmentFeedback) {
    setNotice({
      orgId: activeClub.id,
      message: `Plantilla "${templateName}" asignada a ${groupName} a partir del ${startDate}.`,
    });
    router.refresh();
  }

  function handleSessionSaved(message: string) {
    setNotice({ orgId: activeClub.id, message });
    router.refresh();
  }

  function handleSessionDeleted() {
    setNotice({
      orgId: activeClub.id,
      message: "Sesión eliminada correctamente.",
    });
    router.refresh();
  }

  return (
    <div className="mx-auto flex w-full max-w-content flex-col gap-6">
      <header className="flex flex-col gap-4 border-b border-border-subtle pb-6 xl:flex-row xl:items-end xl:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-headline-lg-mobile md:text-headline-lg text-text-primary">
              Entrenamiento
            </h1>
            <Badge variant="info">{isManager ? "Manager" : "Atleta"}</Badge>
          </div>
          <p className="max-w-2xl text-body-md text-text-secondary">
            {isManager
              ? "Gestiona la agenda de sesiones del club, adaptaciones individuales y plantillas de entrenamiento."
              : "Consulta tu agenda cronológica de entrenamientos, gestiona tus sesiones libres y revisa las plantillas de tus grupos."}
          </p>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          {clubs.length > 1 && (
            <div className="sm:w-72">
              <FormField label="Club activo" htmlFor="club-selector">
                <Select
                  id="club-selector"
                  value={activeClub.id}
                  onChange={(event) => {
                    router.push(
                      `/training?orgId=${encodeURIComponent(event.target.value)}`,
                    );
                  }}
                  options={clubs.map((club) => ({ value: club.id, label: club.name }))}
                />
              </FormField>
            </div>
          )}

          {!isManager && (
            <Button
              className="gap-2"
              onClick={() => openSessionForm({ kind: "create-free" })}
            >
              <Icon name="plus" size={18} />
              <span>Nueva sesión libre</span>
            </Button>
          )}

          {isManager && activeTab === "schedule" && (
            <Button
              className="gap-2"
              onClick={() => openSessionForm({ kind: "create-customized" })}
            >
              <Icon name="plus" size={18} />
              <span>Nueva sesión personalizada</span>
            </Button>
          )}

          {isManager && activeTab === "templates" && (
            <Button className="gap-2" onClick={openCreateTemplateModal}>
              <Icon name="plus" size={18} />
              <span>Nueva plantilla</span>
            </Button>
          )}
        </div>
      </header>

      {notice?.orgId === activeClub.id && (
        <Alert variant="success">
          <p>{notice.message}</p>
        </Alert>
      )}

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as TrainingTab)}
        className="flex flex-col gap-6"
      >
        <TabsList aria-label="Secciones de entrenamiento" className="self-start">
          <TabsTrigger
            value="schedule"
            icon="calendar"
            badge={<span className="tabular-nums opacity-80">({sessions.length})</span>}
          >
            Agenda
          </TabsTrigger>
          <TabsTrigger
            value="templates"
            icon="groups"
            badge={<span className="tabular-nums opacity-80">({templates.length})</span>}
          >
            Plantillas
          </TabsTrigger>
        </TabsList>

        <TabsContent value="schedule">
          <TrainingScheduleView
            key={activeClub.id}
            role={role}
            clubName={activeClub.name}
            todayDate={defaultStartDate}
            sessions={sessions}
            groups={groups}
            athletes={athletes}
            onCreateFree={() => openSessionForm({ kind: "create-free" })}
            onEditFree={(session) => openSessionForm({ kind: "edit-free", session })}
            onCreateCustomized={(sourceSession) =>
              openSessionForm({ kind: "create-customized", sourceSession })
            }
            onEditManagerSession={(session) =>
              openSessionForm({ kind: "edit-manager", session })
            }
            onDeleteSession={openDeleteSessionModal}
          />
        </TabsContent>

        <TabsContent value="templates">
          <TrainingTemplatesView
            isManager={isManager}
            clubName={activeClub.name}
            templates={templates}
            onCreateTemplate={openCreateTemplateModal}
            onAssignTemplate={openAssignModal}
            onEditTemplate={openEditTemplateModal}
            onDeleteTemplate={openDeleteTemplateModal}
          />
        </TabsContent>
      </Tabs>

      <SessionFormModal
        key={`${activeClub.id}-session-form-${sessionFormKey}`}
        open={sessionFormMode !== null && sessionFormOrgId === activeClub.id}
        orgId={activeClub.id}
        mode={sessionFormMode}
        defaultDate={defaultStartDate}
        athletes={athletes}
        onClose={() => setSessionFormMode(null)}
        onSaved={handleSessionSaved}
      />

      <DeleteSessionModal
        key={`${activeClub.id}-session-delete-${deleteSessionKey}`}
        open={deletingSession !== null && deletingSession.orgId === activeClub.id}
        orgId={activeClub.id}
        role={role}
        session={deletingSession}
        todayDate={defaultStartDate}
        onClose={() => setDeletingSession(null)}
        onDeleted={handleSessionDeleted}
      />

      {isManager && (
        <>
          <TemplateFormModal
            key={`${activeClub.id}-form-${formModalKey}`}
            open={formOpen}
            orgId={activeClub.id}
            template={editingTemplate}
            onClose={() => setFormOpen(false)}
            onSaved={() => router.refresh()}
          />
          <AssignTemplateModal
            key={`${activeClub.id}-assign-${assignModalKey}`}
            open={assigningTemplate !== null && assigningTemplate.orgId === activeClub.id}
            orgId={activeClub.id}
            template={assigningTemplate}
            groups={groups}
            defaultStartDate={defaultStartDate}
            onClose={() => setAssigningTemplate(null)}
            onAssigned={handleAssigned}
          />
          <DeleteTemplateModal
            key={`${activeClub.id}-delete-${deleteModalKey}`}
            open={deletingTemplate !== null && deletingTemplate.orgId === activeClub.id}
            orgId={activeClub.id}
            template={deletingTemplate}
            onClose={() => setDeletingTemplate(null)}
            onDeleted={() => router.refresh()}
          />
        </>
      )}
    </div>
  );
}
