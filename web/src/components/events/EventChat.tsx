"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useOptionalNotifications } from "@/components/notifications/NotificationsProvider";
import { ReportMessageButton } from "@/components/social/ReportMessageButton";
import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import { Input } from "@/components/ui/Input";
import { deleteEventMessageAction, postEventMessageAction } from "@/lib/events/chat-actions";
import {
  EVENT_MESSAGE_CREATED_CHANNEL,
  EVENT_MESSAGE_DELETED_CHANNEL,
} from "@/lib/realtime/channels";
import { formatEventTime, nickLabel } from "./format";

export type SerializedChatMessage = {
  id: string;
  authorId: string | null;
  authorNick: string | null;
  authorImage: string | null;
  body: string | null;
  createdAt: string;
  // Pre-formatted on the server for SSR messages so Node and browser Intl never mismatch
  createdAtLabel?: string;
  deleted: boolean;
};

type EventChatProps = {
  orgId: string;
  eventId: string;
  initialMessages: SerializedChatMessage[];
  initialAccess: "write" | "read";
  cancelled: boolean;
  canModerate: boolean;
  timezone: string;
  // Who reads the chat, in lower case like authorId: "Denunciar" only on the others' messages (#442)
  viewerId: string;
};

type MessagesApiResponse = {
  access: "write" | "read";
  messages: SerializedChatMessage[];
};

// Exported for DmChat (#157): a DM merges its messages the same way
export function mergeMessages(
  current: SerializedChatMessage[],
  incoming: SerializedChatMessage[],
): SerializedChatMessage[] {
  if (incoming.length === 0) return current;
  const seen = new Set(current.map((m) => m.id));
  const fresh = incoming.filter((m) => !seen.has(m.id));
  return fresh.length === 0 ? current : [...current, ...fresh];
}

// Live Event chat (#338): renders SSR history, appends/hides messages via the shared SSE
// stream, disables submit while sending, and switches to read-only when cancelled/expelled
export function EventChat({
  orgId,
  eventId,
  initialMessages,
  initialAccess,
  cancelled,
  canModerate,
  timezone,
  viewerId,
}: EventChatProps) {
  const router = useRouter();
  const notifications = useOptionalNotifications();

  const [prevInitialMessages, setPrevInitialMessages] = useState(initialMessages);
  const [prevInitialAccess, setPrevInitialAccess] = useState(initialAccess);
  const [messages, setMessages] = useState<SerializedChatMessage[]>(initialMessages);
  const [access, setAccess] = useState<"write" | "read">(initialAccess);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (initialMessages !== prevInitialMessages) {
    setPrevInitialMessages(initialMessages);
    setMessages(initialMessages);
  }
  if (initialAccess !== prevInitialAccess) {
    setPrevInitialAccess(initialAccess);
    setAccess(initialAccess);
  }

  const listRef = useRef<HTMLUListElement>(null);
  const lastIdRef = useRef<string | null>(
    initialMessages.length > 0 ? initialMessages[initialMessages.length - 1].id : null,
  );

  useEffect(() => {
    lastIdRef.current = messages.length > 0 ? messages[messages.length - 1].id : null;
  }, [messages]);

  // Keep the latest message in view on mount and whenever new messages arrive
  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length]);

  const fetchMessages = useCallback(
    async (afterId?: string) => {
      try {
        const query = afterId ? `?after=${encodeURIComponent(afterId)}` : "";
        const response = await fetch(`/api/orgs/${orgId}/events/${eventId}/messages${query}`);
        if (response.status === 403 || response.status === 404) {
          router.refresh();
          return;
        }
        if (!response.ok) return;

        const data = (await response.json()) as MessagesApiResponse;
        setAccess(data.access);
        setMessages((prev) => (afterId ? mergeMessages(prev, data.messages) : data.messages));
      } catch {
        // Network error: keep current list until next SSE event or resync
      }
    },
    [orgId, eventId, router],
  );

  useEffect(() => {
    if (!notifications) return;

    const matchesThisEvent = (raw: string): { messageId?: string } | null => {
      try {
        const data = JSON.parse(raw) as { orgId?: string; eventId?: string; messageId?: string };
        if (
          data.orgId?.toLowerCase() === orgId.toLowerCase() &&
          data.eventId?.toLowerCase() === eventId.toLowerCase()
        ) {
          return data;
        }
      } catch {
        // Ignore malformed payloads
      }
      return null;
    };

    const unsubCreated = notifications.subscribe(EVENT_MESSAGE_CREATED_CHANNEL, (raw) => {
      if (!matchesThisEvent(raw)) return;
      void fetchMessages(lastIdRef.current ?? undefined);
    });

    const unsubDeleted = notifications.subscribe(EVENT_MESSAGE_DELETED_CHANNEL, (raw) => {
      const data = matchesThisEvent(raw);
      if (!data?.messageId) return;
      setMessages((prev) =>
        prev.map((m) => (m.id === data.messageId ? { ...m, deleted: true, body: null } : m)),
      );
    });

    const unsubOpen = notifications.subscribe("open", () => {
      void fetchMessages();
    });

    const unsubResync = notifications.subscribe("resync", () => {
      void fetchMessages();
    });

    return () => {
      unsubCreated();
      unsubDeleted();
      unsubOpen();
      unsubResync();
    };
  }, [notifications, orgId, eventId, fetchMessages]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setError(null);
    try {
      const result = await postEventMessageAction(orgId, { eventId, body: trimmed });
      if (!result.success) {
        setError(result.error);
        // Sync read-only state and Event header if cancelled or expelled from another tab
        await fetchMessages();
        router.refresh();
        return;
      }
      setDraft("");
      await fetchMessages(lastIdRef.current ?? undefined);
    } catch (err) {
      unstable_rethrow(err);
      setError("No se pudo enviar el mensaje. Inténtalo de nuevo.");
    } finally {
      setSending(false);
    }
  }

  async function handleDelete(messageId: string) {
    if (deletingId !== null) return;
    setDeletingId(messageId);
    setError(null);
    try {
      const result = await deleteEventMessageAction(orgId, { eventId, messageId });
      if (!result.success) {
        setError(result.error);
        return;
      }
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, deleted: true, body: null } : m)),
      );
    } catch (err) {
      unstable_rethrow(err);
      setError("No se pudo eliminar el mensaje. Inténtalo de nuevo.");
    } finally {
      setDeletingId(null);
    }
  }

  const readOnly = cancelled || access === "read";
  const readOnlyNotice = cancelled
    ? "El Event está cancelado: el chat queda en modo solo lectura."
    : "Ya no tienes plaza en este Event: puedes leer el historial, pero no enviar mensajes.";

  return (
    <Card as="section" aria-labelledby="event-chat-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="event-chat-heading" className="flex items-center gap-2 font-heading text-headline-sm text-text-primary">
          <Icon name="chat" size={20} className="text-volt" />
          Chat del Event
        </h2>
        {readOnly && <Badge variant="neutral">Solo lectura</Badge>}
      </div>

      {messages.length === 0 ? (
        <EmptyState
          variant="plain"
          size="sm"
          title="Todavía no hay mensajes"
          description={readOnly ? readOnlyNotice : "Escribe el primer mensaje para el grupo."}
        />
      ) : (
        <ul ref={listRef} className="flex max-h-96 flex-col gap-3 overflow-y-auto pr-1" aria-label="Mensajes del chat">
          {messages.map((message) => (
            <li
              key={message.id}
              className="flex items-start gap-3 rounded border border-border-subtle bg-surface-overlay p-3"
            >
              <Avatar image={message.authorImage} alt="" size="sm" />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="wrap-anywhere font-heading text-body-sm font-medium text-text-primary">
                    {message.authorId === null ? "Cuenta eliminada" : nickLabel(message.authorNick ?? "")}
                  </span>
                  <div className="flex items-center gap-2">
                    <time
                      dateTime={message.createdAt}
                      className="font-heading text-label-badge text-text-muted tabular-nums"
                    >
                      {message.createdAtLabel ?? formatEventTime(new Date(message.createdAt), timezone)}
                    </time>
                    {canModerate && !message.deleted && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="px-2 py-1 text-rpe-max sm:min-h-0"
                        disabled={deletingId === message.id}
                        onClick={() => void handleDelete(message.id)}
                      >
                        {deletingId === message.id ? "Eliminando..." : "Eliminar"}
                      </Button>
                    )}
                    {/* Also in read-only and on a deleted account's messages (authorId null).
                        Inside the <li>: once event_message_deleted marks it withdrawn, the button
                        and its open Modal go with it.
                        Known limit (#238): if the message is withdrawn before the report is sent
                        and this page has not heard of it yet, reportMessageAction throws notFound()
                        and the 404 page shows. For an admitted Athlete or a Manager the gap is the
                        SSE delay; for an Athlete who withdrew or was expelled it lasts until the
                        page is reloaded, because event_message_deleted does not reach them
                        (realtime/recipients.ts) */}
                    {!message.deleted && message.authorId !== viewerId && (
                      <ReportMessageButton messageId={message.id} />
                    )}
                  </div>
                </div>
                {message.deleted ? (
                  <p className="text-body-sm italic text-text-muted">Mensaje eliminado</p>
                ) : (
                  <p className="whitespace-pre-wrap break-words text-body-md text-text-secondary">
                    {message.body}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p role="alert" className="text-body-sm text-rpe-max">
          {error}
        </p>
      )}

      {readOnly ? (
        messages.length > 0 && <p className="text-body-sm text-text-muted">{readOnlyNotice}</p>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="event-chat-input" className="sr-only">
            Escribe un mensaje
          </label>
          <Input
            id="event-chat-input"
            name="body"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Escribe un mensaje..."
            maxLength={2000}
            disabled={sending}
            aria-invalid={Boolean(error)}
            className="flex-1"
          />
          <Button type="submit" disabled={sending || draft.trim().length === 0} className="gap-2">
            <Icon name="send" size={16} />
            {sending ? "Enviando..." : "Enviar"}
          </Button>
        </form>
      )}
    </Card>
  );
}
