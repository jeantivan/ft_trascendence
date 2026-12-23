import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EventChat, type SerializedChatMessage } from "@/components/events/EventChat";
import {
  EVENT_MESSAGE_CREATED_CHANNEL,
  EVENT_MESSAGE_DELETED_CHANNEL,
} from "@/lib/realtime/channels";
import { FakeEventSource } from "../../support/fake-event-source";
import { renderWithNotifications } from "../../support/render-with-notifications";

const refresh = vi.hoisted(() => vi.fn());
const postEventMessageAction = vi.hoisted(() => vi.fn());
const deleteEventMessageAction = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));
vi.mock("@/lib/events/chat-actions", () => ({
  postEventMessageAction,
  deleteEventMessageAction,
}));
// No test here sends a report: ReportMessageButton.test.tsx covers that
vi.mock("@/lib/social/report-actions", () => ({
  reportMessageAction: vi.fn(),
}));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";
// Who reads the chat: none of INITIAL_MESSAGES is theirs
const VIEWER_ID = "33333333-3333-4333-8333-333333333333";

beforeAll(() => {
  // jsdom does not implement showModal() or close() on <dialog> (as in Modal.test.tsx)
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

// The <li> of the message that shows this text, to look only inside it
function messageItem(text: string) {
  const item = screen.getByText(text).closest("li");
  if (!item) throw new Error(`No message shows "${text}"`);
  return within(item);
}

const INITIAL_MESSAGES: SerializedChatMessage[] = [
  {
    id: "1",
    authorId: "user-1",
    authorNick: "lucia",
    authorImage: "/api/files/lucia-avatar",
    body: "Nos vemos en la pista",
    createdAt: "2026-12-13T09:00:00.000Z",
    deleted: false,
  },
  {
    id: "2",
    authorId: "user-2",
    authorNick: "alvaro",
    authorImage: null,
    body: null,
    createdAt: "2026-12-13T09:05:00.000Z",
    deleted: true,
  },
];

describe("EventChat", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
    fetchMock = vi.fn((url: string) => {
      if (url === "/api/notifications") {
        return Promise.resolve(Response.json({ notifications: [], unreadCount: 0 }));
      }
      if (url.includes("?after=2")) {
        return Promise.resolve(
          Response.json({
            access: "write",
            messages: [
              {
                id: "3",
                authorId: "user-3",
                authorNick: "carmen",
                authorImage: "/api/files/carmen-avatar",
                body: "Llevo agua",
                createdAt: "2026-12-13T09:10:00.000Z",
                deleted: false,
              },
            ],
          }),
        );
      }
      return Promise.resolve(
        Response.json({
          access: "write",
          messages: [
            { ...INITIAL_MESSAGES[0], body: null, deleted: true },
            INITIAL_MESSAGES[1],
          ],
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    refresh.mockReset();
    postEventMessageAction.mockReset();
    deleteEventMessageAction.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders initial messages and hides delete buttons for non-moderators", () => {
    const { container } = renderWithNotifications(
      <EventChat
        orgId={ORG_ID}
        eventId={EVENT_ID}
        initialMessages={INITIAL_MESSAGES}
        initialAccess="write"
        cancelled={false}
        canModerate={false}
        timezone="Europe/Madrid"
        viewerId={VIEWER_ID}
      />,
    );

    expect(screen.getByText("lucia")).toBeInTheDocument();
    expect(screen.getByText("Nos vemos en la pista")).toBeInTheDocument();
    expect(screen.getByText("Mensaje eliminado")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Eliminar" })).not.toBeInTheDocument();

    const avatars = container.querySelectorAll("li img");
    expect(avatars).toHaveLength(2);
    expect(avatars[0]).toHaveAttribute("src", "/api/files/lucia-avatar");
    expect(avatars[0]).toHaveAttribute("alt", "");
    expect(avatars[0]).toHaveAttribute("aria-hidden", "true");
    expect(avatars[1]).toHaveAttribute("src", expect.stringMatching(/^data:image\/svg\+xml/));
    expect(avatars[1]).toHaveAttribute("alt", "");
    expect(avatars[1]).toHaveAttribute("aria-hidden", "true");
  });

  it("fetches ?after on event_message_created (case-insensitive ids) and hides on event_message_deleted", async () => {
    const { container } = renderWithNotifications(
      <EventChat
        orgId={ORG_ID}
        eventId={EVENT_ID}
        initialMessages={INITIAL_MESSAGES}
        initialAccess="write"
        cancelled={false}
        canModerate={false}
        timezone="Europe/Madrid"
        viewerId={VIEWER_ID}
      />,
    );

    const source = FakeEventSource.instances[0];
    act(() => {
      source.emit(EVENT_MESSAGE_CREATED_CHANNEL, {
        orgId: ORG_ID.toUpperCase(),
        eventId: EVENT_ID.toUpperCase(),
        messageId: "3",
      });
    });

    await waitFor(() => expect(screen.getByText("Llevo agua")).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/orgs/${ORG_ID}/events/${EVENT_ID}/messages?after=2`,
    );
    const avatarsAfterSse = container.querySelectorAll("li img");
    expect(avatarsAfterSse).toHaveLength(3);
    expect(avatarsAfterSse[2]).toHaveAttribute("src", "/api/files/carmen-avatar");

    act(() => {
      source.emit(EVENT_MESSAGE_DELETED_CHANNEL, {
        orgId: ORG_ID,
        eventId: EVENT_ID,
        messageId: "1",
      });
    });

    expect(screen.queryByText("Nos vemos en la pista")).not.toBeInTheDocument();
  });

  it("reloads full chat without ?after on resync", async () => {
    renderWithNotifications(
      <EventChat
        orgId={ORG_ID}
        eventId={EVENT_ID}
        initialMessages={INITIAL_MESSAGES}
        initialAccess="write"
        cancelled={false}
        canModerate={false}
        timezone="Europe/Madrid"
        viewerId={VIEWER_ID}
      />,
    );

    const source = FakeEventSource.instances[0];
    act(() => {
      source.emit("resync", undefined);
    });

    await waitFor(() =>
      expect(screen.queryByText("Nos vemos en la pista")).not.toBeInTheDocument(),
    );
    expect(fetchMock).toHaveBeenCalledWith(`/api/orgs/${ORG_ID}/events/${EVENT_ID}/messages`);
  });

  it("shows read-only state and hides input when cancelled or access is read", () => {
    const { rerender } = renderWithNotifications(
      <EventChat
        orgId={ORG_ID}
        eventId={EVENT_ID}
        initialMessages={INITIAL_MESSAGES}
        initialAccess="read"
        cancelled={false}
        canModerate={false}
        timezone="Europe/Madrid"
        viewerId={VIEWER_ID}
      />,
    );
    expect(screen.getByText("Solo lectura")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Enviar" })).not.toBeInTheDocument();

    rerender(
      <EventChat
        orgId={ORG_ID}
        eventId={EVENT_ID}
        initialMessages={INITIAL_MESSAGES}
        initialAccess="write"
        cancelled={true}
        canModerate={true}
        timezone="Europe/Madrid"
        viewerId={VIEWER_ID}
      />,
    );
    expect(screen.getByText(/cancelado/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Enviar" })).not.toBeInTheDocument();
  });

  it("disables submit while sending and allows Manager to delete non-deleted messages", async () => {
    let resolvePost!: (value: { success: true; data: { messageId: string } }) => void;
    postEventMessageAction.mockReturnValue(
      new Promise((resolve) => {
        resolvePost = resolve;
      }),
    );
    deleteEventMessageAction.mockResolvedValue({ success: true, data: { changed: true } });

    renderWithNotifications(
      <EventChat
        orgId={ORG_ID}
        eventId={EVENT_ID}
        initialMessages={INITIAL_MESSAGES}
        initialAccess="write"
        cancelled={false}
        canModerate={true}
        timezone="Europe/Madrid"
        viewerId={VIEWER_ID}
      />,
    );

    const input = screen.getByLabelText("Escribe un mensaje");
    fireEvent.change(input, { target: { value: "Voy para allá" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));

    expect(screen.getByRole("button", { name: "Enviando..." })).toBeDisabled();
    expect(postEventMessageAction).toHaveBeenCalledWith(ORG_ID, {
      eventId: EVENT_ID,
      body: "Voy para allá",
    });

    await act(async () => {
      resolvePost({ success: true, data: { messageId: "3" } });
    });

    await waitFor(() => expect(input).toHaveValue(""));

    const deleteButtons = screen.getAllByRole("button", { name: "Eliminar" });
    expect(deleteButtons).toHaveLength(2);
    fireEvent.click(deleteButtons[0]);

    await waitFor(() =>
      expect(deleteEventMessageAction).toHaveBeenCalledWith(ORG_ID, {
        eventId: EVENT_ID,
        messageId: "1",
      }),
    );
    expect(screen.queryByText("Nos vemos en la pista")).not.toBeInTheDocument();
  });

  it("scrolls the message list to the bottom when a new message arrives via SSE", async () => {
    renderWithNotifications(
      <EventChat
        orgId={ORG_ID}
        eventId={EVENT_ID}
        initialMessages={INITIAL_MESSAGES}
        initialAccess="write"
        cancelled={false}
        canModerate={false}
        timezone="Europe/Madrid"
        viewerId={VIEWER_ID}
      />,
    );

    const list = screen.getByRole("list", { name: "Mensajes del chat" });
    Object.defineProperty(list, "scrollHeight", { value: 420, configurable: true });
    list.scrollTop = 0;

    const source = FakeEventSource.instances[0];
    act(() => {
      source.emit(EVENT_MESSAGE_CREATED_CHANNEL, {
        orgId: ORG_ID,
        eventId: EVENT_ID,
        messageId: "3",
      });
    });

    await waitFor(() => expect(screen.getByText("Llevo agua")).toBeInTheDocument());
    await waitFor(() => expect(list.scrollTop).toBe(420));
  });

  it("syncs to read-only and refreshes the page when sending fails after cancel or expulsion", async () => {
    postEventMessageAction.mockResolvedValue({
      success: false,
      error: "El Event está cancelado.",
    });
    fetchMock.mockImplementation((url: string) => {
      if (url === "/api/notifications") {
        return Promise.resolve(Response.json({ notifications: [], unreadCount: 0 }));
      }
      return Promise.resolve(
        Response.json({
          access: "read",
          messages: INITIAL_MESSAGES,
        }),
      );
    });

    renderWithNotifications(
      <EventChat
        orgId={ORG_ID}
        eventId={EVENT_ID}
        initialMessages={INITIAL_MESSAGES}
        initialAccess="write"
        cancelled={false}
        canModerate={false}
        timezone="Europe/Madrid"
        viewerId={VIEWER_ID}
      />,
    );

    fireEvent.change(screen.getByLabelText("Escribe un mensaje"), {
      target: { value: "Llego en 5 min" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("El Event está cancelado."));
    await waitFor(() => expect(screen.getByText("Solo lectura")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Enviar" })).not.toBeInTheDocument();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  // #442: the others' messages, also from a deleted account; never one's own nor a withdrawn one
  it("offers Denunciar only on the others' messages that are not deleted", () => {
    renderWithNotifications(
      <EventChat
        orgId={ORG_ID}
        eventId={EVENT_ID}
        initialMessages={[
          ...INITIAL_MESSAGES,
          { ...INITIAL_MESSAGES[0], id: "3", authorId: VIEWER_ID, authorNick: "yo", body: "Llevo las cintas" },
          { ...INITIAL_MESSAGES[0], id: "4", authorId: null, authorNick: null, authorImage: null, body: "Hola a todos" },
        ]}
        initialAccess="write"
        cancelled={false}
        canModerate={false}
        timezone="Europe/Madrid"
        viewerId={VIEWER_ID}
      />,
    );

    expect(messageItem("Nos vemos en la pista").getByRole("button", { name: "Denunciar" })).toBeInTheDocument();
    expect(messageItem("Hola a todos").getByRole("button", { name: "Denunciar" })).toBeInTheDocument();
    expect(messageItem("Llevo las cintas").queryByRole("button", { name: "Denunciar" })).not.toBeInTheDocument();
    expect(messageItem("Mensaje eliminado").queryByRole("button", { name: "Denunciar" })).not.toBeInTheDocument();
  });

  // #442: reading the chat is enough to report, and the Manager can report as well as delete
  it("offers Denunciar in read-only and next to Eliminar for the Manager", () => {
    const { rerender } = renderWithNotifications(
      <EventChat
        orgId={ORG_ID}
        eventId={EVENT_ID}
        initialMessages={INITIAL_MESSAGES}
        initialAccess="read"
        cancelled={false}
        canModerate={false}
        timezone="Europe/Madrid"
        viewerId={VIEWER_ID}
      />,
    );
    expect(messageItem("Nos vemos en la pista").getByRole("button", { name: "Denunciar" })).toBeInTheDocument();

    rerender(
      <EventChat
        orgId={ORG_ID}
        eventId={EVENT_ID}
        initialMessages={INITIAL_MESSAGES}
        initialAccess="write"
        cancelled={true}
        canModerate={true}
        timezone="Europe/Madrid"
        viewerId={VIEWER_ID}
      />,
    );
    const item = messageItem("Nos vemos en la pista");
    expect(item.getByRole("button", { name: "Eliminar" })).toBeInTheDocument();
    expect(item.getByRole("button", { name: "Denunciar" })).toBeInTheDocument();
  });

  // #442: a withdrawn message admits no report, so its open Modal goes with it
  it("removes Denunciar and its Modal when the message is withdrawn while it is open", () => {
    renderWithNotifications(
      <EventChat
        orgId={ORG_ID}
        eventId={EVENT_ID}
        initialMessages={INITIAL_MESSAGES}
        initialAccess="write"
        cancelled={false}
        canModerate={false}
        timezone="Europe/Madrid"
        viewerId={VIEWER_ID}
      />,
    );
    fireEvent.click(messageItem("Nos vemos en la pista").getByRole("button", { name: "Denunciar" }));
    expect(screen.getByRole("dialog", { name: "Denunciar mensaje" })).toBeInTheDocument();

    const source = FakeEventSource.instances[0];
    act(() => {
      source.emit(EVENT_MESSAGE_DELETED_CHANNEL, { orgId: ORG_ID, eventId: EVENT_ID, messageId: "1" });
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Denunciar" })).not.toBeInTheDocument();
  });
});
