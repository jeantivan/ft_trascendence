"use client";

import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Modal } from "@/components/ui/Modal";
import { expelMemberAction } from "@/lib/org/actions";
import type { ClubMemberItem } from "@/lib/org/manager-club-queries";
import { clubMemberProfileHref, formatMemberLabel, MEMBER_ROLE_BADGE } from "./member-label";
import { formatDate } from "./request-status";

interface ClubMembersSectionProps {
  orgId: string;
  currentUserId: string;
  members: ClubMemberItem[];
}

/**
 * Manager view of club members with role badges and Modal-confirmed expulsion.
 */
export function ClubMembersSection({ orgId, currentUserId, members }: ClubMembersSectionProps) {
  const [targetMember, setTargetMember] = useState<ClubMemberItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function openConfirm(member: ClubMemberItem) {
    setError(null);
    setTargetMember(member);
  }

  function closeConfirm() {
    if (pending) return;
    setError(null);
    setTargetMember(null);
  }

  function confirmExpel() {
    if (!targetMember || pending) return;
    const memberId = targetMember.id;
    const formData = new FormData();
    formData.set("userId", memberId);

    setError(null);
    startTransition(async () => {
      try {
        const result = await expelMemberAction(orgId, null, formData);
        if (result.success) {
          setTargetMember(null);
        } else {
          setError(result.error);
        }
      } catch {
        setError("No se pudo expulsar al miembro. Inténtalo de nuevo.");
      }
    });
  }

  return (
    <Card as="section" aria-labelledby="club-members-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="club-members-heading" className="font-heading text-headline-md text-text-primary">
          Miembros del club
        </h2>
        <Badge variant="neutral">{members.length}</Badge>
      </div>

      {members.length === 0 ? (
        <p className="text-sm text-text-secondary">Este club aún no tiene miembros registrados.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {members.map((member) => {
            const roleMeta = MEMBER_ROLE_BADGE[member.role];
            const label = formatMemberLabel(member);
            const isSelf = member.id === currentUserId;

            return (
              <li
                key={member.id}
                className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-overlay p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium wrap-anywhere text-text-primary">{label}</span>
                    <Badge variant={roleMeta.variant}>{roleMeta.label}</Badge>
                  </div>
                  <p className="text-sm text-text-secondary">Miembro desde el {formatDate(member.joinedAt)}</p>
                </div>

                <div
                  className={
                    isSelf
                      ? "flex w-full sm:w-auto sm:shrink-0"
                      : "grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:shrink-0 sm:items-center"
                  }
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    href={clubMemberProfileHref(orgId, member.id)}
                    className={isSelf ? "w-full sm:w-auto" : undefined}
                  >
                    Ver perfil
                  </Button>
                  {!isSelf && (
                    <Button variant="destructive" size="sm" onClick={() => openConfirm(member)}>
                      Expulsar
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Modal
        open={targetMember !== null}
        onClose={closeConfirm}
        title="Expulsar miembro"
        footer={
          <>
            <Button variant="ghost" disabled={pending} onClick={closeConfirm}>
              Cancelar
            </Button>
            <Button variant="destructive" disabled={pending} onClick={confirmExpel}>
              {pending ? "Expulsando..." : "Confirmar expulsión"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {error && <Alert variant="error">{error}</Alert>}
          <p className="wrap-anywhere text-text-primary">
            ¿Seguro que quieres expulsar a{" "}
            <strong>{targetMember ? formatMemberLabel(targetMember) : ""}</strong> del club?
          </p>
          <p className="text-sm text-text-secondary">
            Perderá el acceso al club, a sus grupos y se retirarán sus plazas en los próximos eventos.
          </p>
        </div>
      </Modal>
    </Card>
  );
}
