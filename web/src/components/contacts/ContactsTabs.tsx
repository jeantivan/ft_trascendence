"use client";

import type { ReactNode } from "react";
import { formatRunnerNick } from "@/components/club/member-label";
import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { cancelContactAction, requestContactAction } from "@/lib/social/actions";
import type { ContactListItem, PastConversation } from "@/lib/social/contact-list-queries";
import { ContactActionButton } from "./ContactActionButton";
import { DeleteContactButton } from "./DeleteContactButton";
import { IncomingRequestActions } from "./IncomingRequestActions";
import { OnlineBadge } from "./OnlineBadge";
import { useOnlineContacts } from "./use-online-contacts";
import type { ContactsPageData } from "@/lib/social/queries";

/**
 * /contacts (#157): accepted Contacts, pending requests and groupmates, one tab each.
 */
export function ContactsTabs({
  contacts,
  incoming,
  outgoing,
  groupmates,
  onlineIds,
  pastConversations,
}: ContactsPageData) {
  const isOnline = useOnlineContacts(onlineIds);
  return (
    <Tabs defaultValue="contactos" className="flex flex-col gap-6">
      <TabsList aria-label="Secciones de contactos">
        <TabsTrigger value="contactos">Contactos</TabsTrigger>
        <TabsTrigger
          value="solicitudes"
          badge={incoming.length > 0 ? <Badge variant="info">{incoming.length}</Badge> : null}
        >
          Solicitudes
        </TabsTrigger>
        <TabsTrigger value="companeros">Compañeros</TabsTrigger>
      </TabsList>

      <TabsContent value="contactos" className="flex flex-col gap-6">
        <PersonList
          people={contacts}
          emptyTitle="Aún no tienes Contacts"
          emptyDescription="Envía una solicitud a un compañero de tu Group desde la pestaña Compañeros."
          // Only here: the status is for accepted Contacts, never requests or groupmates (#371)
          badge={(person) => <OnlineBadge online={isOnline(person.id)} />}
          actions={(person) => (
            <div
              className={
                person.conversationId !== null
                  ? "grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:items-center"
                  : "flex w-full sm:w-auto"
              }
            >
              {person.conversationId !== null && (
                <Button variant="ghost" size="sm" href={dmHref(person.conversationId)}>
                  Mensajes
                </Button>
              )}
              <DeleteContactButton
                contact={person}
                className={person.conversationId === null ? "w-full sm:w-auto" : undefined}
              />
            </div>
          )}
        />
        {pastConversations.length > 0 && <PastConversationList conversations={pastConversations} />}
      </TabsContent>

      <TabsContent value="solicitudes" className="flex flex-col gap-6">
        <section aria-labelledby="incoming-heading" className="flex flex-col gap-3">
          <h2 id="incoming-heading" className="font-heading text-headline-sm text-text-primary">
            Recibidas
          </h2>
          <PersonList
            people={incoming}
            emptyTitle="No tienes solicitudes pendientes"
            actions={(person) => <IncomingRequestActions userId={person.id} />}
          />
        </section>
        <section aria-labelledby="outgoing-heading" className="flex flex-col gap-3">
          <h2 id="outgoing-heading" className="font-heading text-headline-sm text-text-primary">
            Enviadas
          </h2>
          <PersonList
            people={outgoing}
            emptyTitle="No has enviado solicitudes pendientes"
            actions={(person) => (
              <ContactActionButton
                run={() => cancelContactAction({ userId: person.id })}
                label="Cancelar solicitud"
                pendingLabel="Cancelando..."
                variant="ghost"
              />
            )}
          />
        </section>
      </TabsContent>

      <TabsContent value="companeros">
        <PersonList
          people={groupmates}
          emptyTitle="No hay compañeros a los que enviar solicitud"
          emptyDescription="Aquí aparecen los miembros de tus Groups que aún no son tus Contacts."
          actions={(person) => (
            <ContactActionButton
              // requestContactAction names the other user targetId
              run={() => requestContactAction({ targetId: person.id })}
              label="Enviar solicitud"
              pendingLabel="Enviando..."
            />
          )}
        />
      </TabsContent>
    </Tabs>
  );
}

// The DM page; the id is a uuid, encoded anyway as the other links of the app
function dmHref(conversationId: string): string {
  return `/contacts/${encodeURIComponent(conversationId)}`;
}

// T: the kind of row the list gets (AcceptedContact for Contactos), so badge and
// actions see its extra fields such as conversationId
interface PersonListProps<T extends ContactListItem> {
  people: T[];
  emptyTitle: string;
  emptyDescription?: string;
  // Next to the nick (the online status of #371)
  badge?: (person: T) => ReactNode;
  // The buttons of one row (#157 steps 6b and 6c)
  actions?: (person: T) => ReactNode;
}

// One row per person, as in ClubMembersSection: avatar and nick on the left, buttons on the right
function PersonList<T extends ContactListItem>({
  people,
  emptyTitle,
  emptyDescription,
  badge,
  actions,
}: PersonListProps<T>) {
  if (people.length === 0) {
    return <EmptyState icon="groups" size="sm" title={emptyTitle} description={emptyDescription} />;
  }
  return (
    <ul className="flex flex-col gap-3">
      {people.map((person) => (
        <li
          key={person.id}
          className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-overlay p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4"
        >
          <div className="flex min-w-0 items-center gap-3">
            <Avatar image={person.image} alt="" size="md" />
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium wrap-anywhere text-text-primary">
                {formatRunnerNick(person.nick)}
              </span>
              {badge?.(person)}
            </div>
          </div>
          {actions && <div className="flex w-full sm:w-auto sm:shrink-0">{actions(person)}</div>}
        </li>
      ))}
    </ul>
  );
}

// Read-only DMs (Contact deleted, or the other deleted their account): the history
// stays readable for both (#34). Same row look as PersonList; shown only when there is one
function PastConversationList({ conversations }: { conversations: PastConversation[] }) {
  return (
    <section aria-labelledby="past-heading" className="flex flex-col gap-3">
      <h2 id="past-heading" className="font-heading text-headline-sm text-text-primary">
        Conversaciones anteriores
      </h2>
      <ul className="flex flex-col gap-3">
        {conversations.map(({ conversationId, other }) => (
          <li
            key={conversationId}
            className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-overlay p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4"
          >
            <div className="flex min-w-0 items-center gap-3">
              <Avatar image={null} alt="" size="md" />
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium wrap-anywhere text-text-primary">
                  {other === null ? "Cuenta eliminada" : formatRunnerNick(other.nick)}
                </span>
                <Badge variant="neutral">Solo lectura</Badge>
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              href={dmHref(conversationId)}
              className="w-full sm:w-auto sm:shrink-0"
            >
              Ver historial
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
