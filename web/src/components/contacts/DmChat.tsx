"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { mergeMessages, type SerializedChatMessage } from "@/components/events/EventChat";
import { formatEventTime, nickLabel } from "@/components/events/format";
import { useOptionalNotifications } from "@/components/notifications/NotificationsProvider";
import { ReportMessageButton } from "@/components/social/ReportMessageButton";
import { Avatar } from "@/components/ui/Avatar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import { Input } from "@/components/ui/Input";
import { DM_MESSAGE_CREATED_CHANNEL } from "@/lib/realtime/channels";
import { postDmMessageAction } from "@/lib/social/dm-actions";
import { DM_TIMEZONE } from "@/lib/social/dm-time";

type DmChatProps = {
  conversationId: string;
  initialMessages: SerializedChatMessage[];
  initialAccess: "write" | "read";
  // Who reads the chat, in lower case like authorId: "Denunciar" only on the others' messages (#442)
  viewerId: string;
  // The other deleted their account: the read-only notice says so
  otherDeleted: boolean;
};

type MessagesApiResponse = {
  access: "write" | "read";
  messages: SerializedChatMessage[];
};

// Live DM (#157), the same way as EventChat: SSR history, then dm_message_created brings
// the new ones (only ids: the text comes from GET /api/dms/<id>/messages, which checks access).
// Known limit: there is no dm_message_deleted channel, so a message an Admin withdraws
// after a report shows as withdrawn on the next load or resync, not live
export function DmChat({ conversationId, initialMessages, initialAccess, viewerId, otherDeleted }: DmChatProps) {
  const router = useRouter();
  const notifications = useOptionalNotifications();

  const [prevInitialMessages, setPrevInitialMessages] = useState(initialMessages);
  const [prevInitialAccess, setPrevInitialAccess] = useState(initialAccess);
  const [messages, setMessages] = useState<SerializedChatMessage[]>(initialMessages);
  const [access, setAccess] = useState<"write" | "read">(initialAccess);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A router.refresh() brings new props: start again from them, as EventChat.
  // Known limit (#238, Marta's and Rebeca's reviews on #469): useOnlineContacts in the header
  // refreshes on mount, "open" and "resync". A message that arrives or is sent while that
  // answer is on its way is not in it, so it leaves the screen until the next message,
  // resync or reload; it is still in the database. Two independent events at the same instant
  if (initialMessages !== prevInitialMessages) {
    setPrevInitialMessages(initialMessages);
    setMessages(initialMessages);
  }
  if (initialAccess !== prevInitialAccess) {
    setPrevInitialAccess(initialAccess);
    setAccess(initialAccess);
  }

  // The last id we have, for ?after=. A ref: the SSE handler reads it without re-subscribing
  const listRef = useRef<HTMLUListElement>(null);
  const lastIdRef = useRef<string | null>(
    initialMessages.length > 0 ? initialMessages[initialMessages.length - 1].id : null,
  );
  useEffect(() => {
    lastIdRef.current = messages.length > 0 ? messages[messages.length - 1].id : null;
  }, [messages]);

  // Keep the latest message in view on mount and whenever new ones arrive
  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length]);

  // Without afterId: the whole list (open, resync). With it: only the new ones, merged
  const fetchMessages = useCallback(
    async (afterId?: string) => {
      try {
        const query = afterId ? `?after=${encodeURIComponent(afterId)}` : "";
        const response = await fetch(`/api/dms/${encodeURIComponent(conversationId)}/messages${query}`);
        if (response.status === 404) {
          // No longer readable (an account gone): the page decides what to show
          router.refresh();
          return;
        }
        if (!response.ok) return;
        const data = (await response.json()) as MessagesApiResponse;
        setAccess(data.access);
        setMessages((prev) => (afterId ? mergeMessages(prev, data.messages) : data.messages));
      } catch {
        // Network error: keep the list until the next notice or resync
      }
    },
    [conversationId, router],
  );

  useEffect(() => {
    if (!notifications) return;
    const unsubCreated = notifications.subscribe(DM_MESSAGE_CREATED_CHANNEL, (raw) => {
      if (!isForThisDm(raw, conversationId)) return;
      void fetchMessages(lastIdRef.current ?? undefined);
    });
    const unsubOpen = notifications.subscribe("open", () => void fetchMessages());
    const unsubResync = notifications.subscribe("resync", () => void fetchMessages());
    return () => {
      unsubCreated();
      unsubOpen();
      unsubResync();
    };
  }, [notifications, conversationId, fetchMessages]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = draft.trim();
    // sending: a double click sends once (rule 1 of #238)
    if (!trimmed || sending) return;
    setSending(true);
    setError(null);
    try {
      const result = await postDmMessageAction({ conversationId, body: trimmed });
      if (!result.success) {
        setError(result.error);
        // "No eres contacto": the read brings access "read" and the form goes; the
        // refresh updates the page header too (no "En línea"), as EventChat
        await fetchMessages();
        router.refresh();
        return;
      }
      setDraft("");
      await fetchMessages(lastIdRef.current ?? undefined);
    } catch (err) {
      // Lets Next's notFound() through
      unstable_rethrow(err);
      setError("No se pudo enviar el mensaje. Inténtalo de nuevo.");
    } finally {
      setSending(false);
    }
  }

  const readOnly = access === "read";
  const readOnlyNotice = otherDeleted
    ? "Esta cuenta se eliminó: puedes leer el historial, pero no enviar mensajes."
    : "Ya no sois Contacts: podéis leer el historial, pero no enviar mensajes.";

  return (
    <Card as="section" aria-labelledby="dm-chat-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="dm-chat-heading" className="flex items-center gap-2 font-heading text-headline-sm text-text-primary">
          <Icon name="chat" size={20} className="text-volt" />
          Mensajes
        </h2>
        {readOnly && <Badge variant="neutral">Solo lectura</Badge>}
      </div>

      {messages.length === 0 ? (
        <EmptyState
          variant="plain"
          size="sm"
          title="Todavía no hay mensajes"
          description={readOnly ? readOnlyNotice : "Escribe el primer mensaje."}
        />
      ) : (
        <ul ref={listRef} className="flex max-h-96 flex-col gap-3 overflow-y-auto pr-1" aria-label="Mensajes del chat">
          {messages.map((message) => (
            <li
              key={message.id}
              className="flex items-start gap-3 rounded border border-border-subtle bg-surface-overlay p-3"
            >
              {/* Read-only: no longer Contacts, so the other's silhouette (/api/files could
                  refuse it, #23). My own photo I can always see */}
              <Avatar
                image={readOnly && message.authorId !== viewerId ? null : message.authorImage}
                alt=""
                size="sm"
              />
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
                      {/* SSR messages come formatted; the ones read live, from the API, do not */}
                      {message.createdAtLabel ?? formatEventTime(new Date(message.createdAt), DM_TIMEZONE)}
                    </time>
                    {/* Also in read-only (Marta, #157). Known limit (#238): a message withdrawn
                        before this page hears of it makes reportMessageAction answer notFound() */}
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
          <label htmlFor="dm-chat-input" className="sr-only">
            Escribe un mensaje
          </label>
          <Input
            id="dm-chat-input"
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

// The notice carries { conversationId, messageId }; uuids compared in lower case
function isForThisDm(raw: string, conversationId: string): boolean {
  try {
    const data = JSON.parse(raw) as { conversationId?: string };
    return data.conversationId?.toLowerCase() === conversationId.toLowerCase();
  } catch {
    return false;
  }
}
