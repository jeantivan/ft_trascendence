"use client";

import type { ReactNode } from "react";
import { formatRunnerNick } from "@/components/club/member-label";
import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { cancelContactAction, requestContactAction } from "@/lib/social/actions";
import type { ContactListItem } from "@/lib/social/contact-list-queries";
import { ContactActionButton } from "./ContactActionButton";
import { DeleteContactButton } from "./DeleteContactButton";
import { IncomingRequestActions } from "./IncomingRequestActions";
import { OnlineBadge } from "./OnlineBadge";
import { useOnlineContacts } from "./use-online-contacts";
import type { ContactsPageData } from "@/lib/social/queries";

/**
 * /contacts (#157): accepted Contacts, pending requests and groupmates, one tab each.
 */
export function ContactsTabs({ contacts, incoming, outgoing, groupmates, onlineIds }: ContactsPageData) {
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

      <TabsContent value="contactos">
        <PersonList
          people={contacts}
          emptyTitle="Aún no tienes Contacts"
          emptyDescription="Envía una solicitud a un compañero de tu Group desde la pestaña Compañeros."
          // Only here: the status is for accepted Contacts, never requests or groupmates (#371)
          badge={(person) => <OnlineBadge online={isOnline(person.id)} />}
          actions={(person) => <DeleteContactButton contact={person} />}
        />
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

interface PersonListProps {
  people: ContactListItem[];
  emptyTitle: string;
  emptyDescription?: string;
  // Next to the nick (the online status of #371)
  badge?: (person: ContactListItem) => ReactNode;
  // The buttons of one row (#157 steps 6b and 6c)
  actions?: (person: ContactListItem) => ReactNode;
}

// One row per person, as in ClubMembersSection: avatar and nick on the left, buttons on the right
function PersonList({ people, emptyTitle, emptyDescription, badge, actions }: PersonListProps) {
  if (people.length === 0) {
    return <EmptyState icon="groups" size="sm" title={emptyTitle} description={emptyDescription} />;
  }
  return (
    <ul className="flex flex-col gap-3">
      {people.map((person) => (
        <li
          key={person.id}
          className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border-subtle bg-surface-overlay p-4"
        >
          <div className="flex items-center gap-3">
            <Avatar image={person.image} alt="" size="md" />
            <span className="font-medium text-text-primary">{formatRunnerNick(person.nick)}</span>
            {badge?.(person)}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions(person)}</div>}
        </li>
      ))}
    </ul>
  );
}
