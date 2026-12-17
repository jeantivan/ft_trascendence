import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationsList } from "@/components/notifications/NotificationsList";
import { UnreadCountBadge } from "@/components/notifications/UnreadCountBadge";
import { FakeEventSource } from "../../support/fake-event-source";
import { renderWithNotifications, stubNotificationsApi } from "../../support/render-with-notifications";

// Unread, for the tests that mark it as read
const UNREAD = { id: "7", type: "training_session_updated", payload: {}, readAt: null, createdAt: "2026-12-03T10:00:00.000Z", detail: null };

describe("NotificationsList", () => {
  beforeEach(() => {
    stubNotificationsApi();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("says so when there are no notifications", async () => {
    renderWithNotifications(<NotificationsList />);
    await act(async () => {
      FakeEventSource.instances[0].emitOpen();
    });

    expect(screen.getByRole("heading", { name: "No tienes notificaciones" })).toBeInTheDocument();
  });

  it("shows a type the catalog does not know with the generic text (I7)", async () => {
    stubNotificationsApi(1, [
      // A name the catalog will never have, so this test keeps checking the unknown case
      { id: "1", type: "type_not_in_catalog", payload: {}, readAt: null, createdAt: "2026-12-03T10:00:00.000Z", detail: null },
    ]);
    renderWithNotifications(<NotificationsList />);
    await act(async () => {
      FakeEventSource.instances[0].emitOpen();
    });

    expect(screen.getByRole("listitem")).toHaveTextContent("Aviso de StrideSync");
  });

  it("shows the catalog text of a known type", async () => {
    stubNotificationsApi(1, [
      { id: "2", type: "training_session_updated", payload: {}, readAt: null, createdAt: "2026-12-03T10:00:00.000Z", detail: null },
    ]);
    renderWithNotifications(<NotificationsList />);
    await act(async () => {
      FakeEventSource.instances[0].emitOpen();
    });

    expect(screen.getByRole("listitem")).toHaveTextContent("Una sesión de tu grupo ha cambiado");
  });

  it("shows when each notification arrived, in Madrid time", async () => {
    // 10:00 UTC is 11:00 in Madrid in December: a date printed in UTC would show 10:00
    stubNotificationsApi(1, [
      { id: "3", type: "training_session_updated", payload: {}, readAt: null, createdAt: "2026-12-03T10:00:00.000Z", detail: null },
    ]);
    renderWithNotifications(<NotificationsList />);
    await act(async () => {
      FakeEventSource.instances[0].emitOpen();
    });

    expect(screen.getByRole("listitem")).toHaveTextContent("3 dic 2026, 11:00");
  });

  it("shows the date and chat of a withdrawn message", async () => {
    // Sent at 17:30 UTC, 18:30 in Madrid in December. One card per kind of chat (#402)
    const withdrawn = { type: "message_withdrawn", readAt: null, createdAt: "2026-12-04T09:00:00.000Z" };
    stubNotificationsApi(3, [
      { ...withdrawn, id: "11", payload: { messageId: "21" }, detail: { sentAt: "2026-12-03T17:30:00.000Z", chat: "event", eventTitle: "Rodaje largo" } },
      { ...withdrawn, id: "12", payload: { messageId: "22" }, detail: { sentAt: "2026-12-03T17:30:00.000Z", chat: "event", eventTitle: null } },
      { ...withdrawn, id: "13", payload: { messageId: "23" }, detail: { sentAt: "2026-12-03T17:30:00.000Z", chat: "dm", eventTitle: null } },
    ]);
    renderWithNotifications(<NotificationsList />);
    await act(async () => {
      FakeEventSource.instances[0].emitOpen();
    });

    const [inClub, outOfClub, dm] = screen.getAllByRole("listitem");
    expect(inClub).toHaveTextContent("Mensaje enviado el 3 dic 2026, 18:30 en el chat de «Rodaje largo».");
    expect(outOfClub).toHaveTextContent("Mensaje enviado el 3 dic 2026, 18:30 en el chat de un Event.");
    expect(dm).toHaveTextContent("Mensaje privado enviado el 3 dic 2026, 18:30.");
    // A screen reader announces it as a date
    expect(within(inClub).getByText("3 dic 2026, 18:30")).toHaveAttribute("datetime", "2026-12-03T17:30:00.000Z");
  });

  it("dims the withdrawn message line once the notification is read", async () => {
    // The same kind of card twice, unread and read (#402; design approved by Jean in #405)
    const withdrawn = { type: "message_withdrawn", createdAt: "2026-12-04T09:00:00.000Z" };
    stubNotificationsApi(1, [
      { ...withdrawn, id: "15", payload: { messageId: "25" }, readAt: null, detail: { sentAt: "2026-12-03T17:30:00.000Z", chat: "dm", eventTitle: null } },
      { ...withdrawn, id: "16", payload: { messageId: "26" }, readAt: "2026-12-04T10:00:00.000Z", detail: { sentAt: "2026-12-03T17:30:00.000Z", chat: "dm", eventTitle: null } },
    ]);
    renderWithNotifications(<NotificationsList />);
    await act(async () => {
      FakeEventSource.instances[0].emitOpen();
    });

    const [unread, read] = screen.getAllByRole("listitem");
    const unreadLine = within(unread).getByText(/Mensaje privado enviado el/);
    const readLine = within(read).getByText(/Mensaje privado enviado el/);
    expect(unreadLine).toHaveClass("text-text-secondary");
    // Read: no color of its own, so it takes the text-text-muted of its Card
    expect(readLine).not.toHaveClass("text-text-secondary");
    expect(readLine.parentElement).toHaveClass("text-text-muted");
  });

  it("shows a withdrawn message without detail with the catalog text only", async () => {
    // The message no longer exists (its Event was deleted): the card stays as before #402
    stubNotificationsApi(1, [
      { id: "14", type: "message_withdrawn", payload: { messageId: "24" }, readAt: null, createdAt: "2026-12-04T09:00:00.000Z", detail: null },
    ]);
    renderWithNotifications(<NotificationsList />);
    await act(async () => {
      FakeEventSource.instances[0].emitOpen();
    });

    const card = screen.getByRole("listitem");
    expect(card).toHaveTextContent("Hemos retirado un mensaje tuyo tras una denuncia");
    expect(card).not.toHaveTextContent("enviado el");
  });

  it("sends one POST on a double click and lowers the count once (I5)", async () => {
    // The POST waits until the test answers it, to look at the button while it is being sent
    let answerPost: (response: Response) => void = () => {};
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return new Promise<Response>((resolve) => {
          answerPost = resolve;
        });
      }
      return Promise.resolve(Response.json({ notifications: [UNREAD], unreadCount: 1 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithNotifications(
      <>
        <UnreadCountBadge />
        <NotificationsList />
      </>,
    );
    await act(async () => {
      FakeEventSource.instances[0].emitOpen();
    });

    const button = screen.getByRole("button", { name: "Marcar como leída" });
    fireEvent.click(button);
    fireEvent.click(button);

    expect(button).toBeDisabled();
    const posts = fetchMock.mock.calls.filter((call) => call[1]?.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0][0]).toBe("/api/notifications/7/read");

    await act(async () => {
      answerPost(new Response(null, { status: 204 }));
    });
    // Neither ", 0 sin leer" nor ", -1 sin leer": with 0 the badge is not drawn
    expect(screen.queryByText(/sin leer/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Marcar como leída" })).not.toBeInTheDocument();
  });

  it("lets the user try again when marking as read fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          return Promise.resolve(new Response(null, { status: 500 }));
        }
        return Promise.resolve(Response.json({ notifications: [UNREAD], unreadCount: 1 }));
      }),
    );
    renderWithNotifications(
      <>
        <UnreadCountBadge />
        <NotificationsList />
      </>,
    );
    await act(async () => {
      FakeEventSource.instances[0].emitOpen();
    });

    // Async act: the click starts the POST, and its answer arrives after the click
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Marcar como leída" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("No se ha podido marcar como leída. Inténtalo de nuevo.");
    expect(screen.getByRole("button", { name: "Marcar como leída" })).toBeEnabled();
    expect(screen.getByText(", 1 sin leer")).toBeInTheDocument();
  });
});
