"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/Input";
import { Modal } from "@/components/ui/Modal";
import { Select } from "@/components/ui/Select";
import {
  addGroupMemberAction,
  createGroupAction,
  deleteGroupAction,
  removeGroupMemberAction,
  updateGroupAction,
  type GroupActionResult,
} from "@/lib/org/group-actions";
import type { GroupDetail } from "@/lib/org/group-repository";
import type { GroupPersonItem } from "@/lib/org/manager-club-queries";
import { GROUP_ATTRIBUTE_MAX_LENGTH, NAME_MAX_LENGTH } from "@/lib/org/schemas";

type Dialog =
  | { kind: "create" }
  | { kind: "edit"; group: GroupDetail }
  | { kind: "delete"; group: GroupDetail }
  | { kind: "members"; groupId: string };

// A Group deleted from another tab answers 404, which reaches the client as a thrown error
const STALE_NOTICE = "No se pudo completar la acción: puede que el grupo ya no exista. Se ha actualizado la lista.";

const personLabel = (person: GroupPersonItem) => person.nick ?? person.email;

// Runs a Server Action and keeps its error for the Alert of the dialog
// onStale runs when the action throws instead of answering
function useAction(onStale: () => void) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(action: () => Promise<GroupActionResult>, onDone?: () => void) {
    if (pending) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (result.success) {
          onDone?.();
        } else {
          setError(result.error);
        }
      } catch {
        onStale();
      }
    });
  }

  return { error, pending, run };
}

function GroupFormModal({
  orgId,
  group,
  onClose,
  onStale,
}: {
  orgId: string;
  group?: GroupDetail;
  onClose: () => void;
  onStale: () => void;
}) {
  const { error, pending, run } = useAction(onStale);
  const [name, setName] = useState(group?.name ?? "");
  const [level, setLevel] = useState(group?.level ?? "");
  const [objective, setObjective] = useState(group?.objective ?? "");
  const [missing, setMissing] = useState<string | null>(null);
  const formId = group ? "edit-group-form" : "create-group-form";

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The three fields are required: name the empty ones instead of a generic server error
    const empty = [
      ["Nombre", name],
      ["Nivel", level],
      ["Objetivo", objective],
    ]
      .filter(([, value]) => value.trim() === "")
      .map(([label]) => label);
    if (empty.length > 0) {
      setMissing(`Rellena ${empty.length > 1 ? "los campos" : "el campo"}: ${empty.join(", ")}.`);
      return;
    }
    setMissing(null);
    const formData = new FormData();
    formData.set("name", name);
    formData.set("level", level);
    formData.set("objective", objective);
    run(
      () =>
        group
          ? updateGroupAction(orgId, group.id, null, formData)
          : createGroupAction(orgId, null, formData),
      onClose,
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={group ? "Editar grupo" : "Crear grupo"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} disabled={pending}>
            {pending ? "Guardando..." : "Guardar"}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {(missing ?? error) && <Alert variant="error">{missing ?? error}</Alert>}
        <FormField label="Nombre" htmlFor={`${formId}-name`}>
          <Input
            id={`${formId}-name`}
            value={name}
            maxLength={NAME_MAX_LENGTH}
            onChange={(event) => setName(event.target.value)}
          />
        </FormField>
        <FormField label="Nivel" htmlFor={`${formId}-level`}>
          <Input
            id={`${formId}-level`}
            value={level}
            maxLength={GROUP_ATTRIBUTE_MAX_LENGTH}
            onChange={(event) => setLevel(event.target.value)}
          />
        </FormField>
        <FormField label="Objetivo" htmlFor={`${formId}-objective`}>
          <Input
            id={`${formId}-objective`}
            value={objective}
            maxLength={GROUP_ATTRIBUTE_MAX_LENGTH}
            onChange={(event) => setObjective(event.target.value)}
          />
        </FormField>
      </form>
    </Modal>
  );
}

function DeleteGroupModal({
  orgId,
  group,
  onClose,
  onStale,
}: {
  orgId: string;
  group: GroupDetail;
  onClose: () => void;
  onStale: () => void;
}) {
  const { error, pending, run } = useAction(onStale);

  return (
    <Modal
      open
      onClose={onClose}
      title="Eliminar grupo"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="destructive" disabled={pending} onClick={() => run(() => deleteGroupAction(orgId, group.id), onClose)}>
            {pending ? "Eliminando..." : "Eliminar"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <Alert variant="error">{error}</Alert>}
        <p className="text-text-secondary">
          ¿Eliminar el grupo <span className="font-medium text-text-primary">{group.name}</span>? Se quitará a sus
          Athletes del grupo. Esta acción no se puede deshacer.
        </p>
      </div>
    </Modal>
  );
}

function GroupMembersModal({
  orgId,
  group,
  members,
  athletes,
  onClose,
  onStale,
}: {
  orgId: string;
  group: GroupDetail;
  members: GroupPersonItem[];
  athletes: GroupPersonItem[];
  onClose: () => void;
  onStale: () => void;
}) {
  const { error, pending, run } = useAction(onStale);
  const [selected, setSelected] = useState("");
  const memberIds = new Set(members.map((member) => member.userId));
  const candidates = athletes.filter((athlete) => !memberIds.has(athlete.userId));

  function change(action: typeof addGroupMemberAction, userId: string, onDone?: () => void) {
    const formData = new FormData();
    formData.set("userId", userId);
    run(() => action(orgId, group.id, null, formData), onDone);
  }

  return (
    <Modal open onClose={onClose} title={`Athletes de ${group.name}`}>
      <div className="flex flex-col gap-6">
        {error && <Alert variant="error">{error}</Alert>}

        {candidates.length === 0 ? (
          <p className="text-sm text-text-secondary">No quedan Athletes del club por añadir.</p>
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <FormField label="Añadir Athlete" htmlFor="group-add-member">
                <Select
                  id="group-add-member"
                  value={selected}
                  placeholder="Elige un Athlete"
                  options={candidates.map((athlete) => ({ value: athlete.userId, label: personLabel(athlete) }))}
                  onChange={(event) => setSelected(event.target.value)}
                />
              </FormField>
            </div>
            <Button
              size="sm"
              className="w-full sm:w-auto"
              disabled={pending || selected === ""}
              onClick={() => change(addGroupMemberAction, selected, () => setSelected(""))}
            >
              Añadir
            </Button>
          </div>
        )}

        {members.length === 0 ? (
          <p className="text-sm text-text-secondary">Este grupo todavía no tiene Athletes.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {members.map((member) => (
              <li
                key={member.userId}
                className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border-subtle bg-surface-overlay p-4"
              >
                <span className="min-w-0 font-medium wrap-anywhere text-text-primary">
                  {personLabel(member)}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="shrink-0"
                  disabled={pending}
                  aria-label={`Quitar a ${personLabel(member)} del grupo`}
                  onClick={() => change(removeGroupMemberAction, member.userId)}
                >
                  Quitar
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

interface ClubGroupsManagerSectionProps {
  orgId: string;
  groups: GroupDetail[];
  membersByGroup: Record<string, GroupPersonItem[]>;
  athletes: GroupPersonItem[];
}

// The Manager's Groups of the club: list, create, edit, delete and who is in each one (#220)
export function ClubGroupsManagerSection({ orgId, groups, membersByGroup, athletes }: ClubGroupsManagerSectionProps) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const router = useRouter();
  const close = () => setDialog(null);
  function handleStale() {
    setDialog(null);
    setNotice(STALE_NOTICE);
    router.refresh();
  }
  const membersGroup = dialog?.kind === "members" ? groups.find((group) => group.id === dialog.groupId) : undefined;

  return (
    <Card as="section" aria-labelledby="club-groups-heading" className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <h2 id="club-groups-heading" className="font-heading text-headline-md text-text-primary">
            Grupos
          </h2>
          <Badge variant="neutral">{groups.length}</Badge>
        </div>
        <Button
          size="sm"
          className="w-full sm:w-auto"
          onClick={() => {
            setNotice(null);
            setDialog({ kind: "create" });
          }}
        >
          Crear grupo
        </Button>
      </div>

      {notice && <Alert variant="error">{notice}</Alert>}

      {groups.length === 0 ? (
        <EmptyState size="sm" title="Todavía no hay grupos" description="Crea uno para organizar a tus Athletes." />
      ) : (
        <ul className="flex flex-col gap-3">
          {groups.map((group) => (
            <li
              key={group.id}
              className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-overlay p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <h3 className="font-heading text-headline-sm wrap-anywhere text-text-primary">
                  {group.name}
                </h3>
                {group.level && (
                  <p className="text-sm wrap-anywhere text-text-secondary">Nivel: {group.level}</p>
                )}
                {group.objective && (
                  <p className="text-sm wrap-anywhere text-text-secondary">
                    Objetivo: {group.objective}
                  </p>
                )}
                <p className="text-sm text-text-secondary">
                  {group.memberCount} {group.memberCount === 1 ? "Athlete" : "Athletes"}
                </p>
              </div>
              <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:shrink-0">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Athletes de ${group.name}`}
                  onClick={() => setDialog({ kind: "members", groupId: group.id })}
                >
                  Athletes
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Editar ${group.name}`}
                  onClick={() => setDialog({ kind: "edit", group })}
                >
                  Editar
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  className="col-span-2 sm:col-span-1"
                  aria-label={`Eliminar ${group.name}`}
                  onClick={() => setDialog({ kind: "delete", group })}
                >
                  Eliminar
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {dialog?.kind === "create" && <GroupFormModal orgId={orgId} onClose={close} onStale={handleStale} />}
      {dialog?.kind === "edit" && <GroupFormModal key={dialog.group.id} orgId={orgId} group={dialog.group} onClose={close} onStale={handleStale} />}
      {dialog?.kind === "delete" && <DeleteGroupModal orgId={orgId} group={dialog.group} onClose={close} onStale={handleStale} />}
      {membersGroup && (
        <GroupMembersModal
          orgId={orgId}
          group={membersGroup}
          members={membersByGroup[membersGroup.id] ?? []}
          athletes={athletes}
          onClose={close}
          onStale={handleStale}
        />
      )}
    </Card>
  );
}
