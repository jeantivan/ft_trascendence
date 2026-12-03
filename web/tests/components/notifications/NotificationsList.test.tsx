import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationsList } from "@/components/notifications/NotificationsList";
import { UnreadCountBadge } from "@/components/notifications/UnreadCountBadge";
import { FakeEventSource } from "../../support/fake-event-source";
import { renderWithNotifications, stubNotificationsApi } from "../../support/render-with-notifications";

// Unread, for the tests that mark it as read
const UNREAD = { id: "7", type: "training_session_updated", payload: {}, readAt: null, createdAt: "2026-12-03T10:00:00.000Z" };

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
      { id: "1", type: "type_not_in_catalog", payload: {}, readAt: null, createdAt: "2026-12-03T10:00:00.000Z" },
    ]);
    renderWithNotifications(<NotificationsList />);
    await act(async () => {
      FakeEventSource.instances[0].emitOpen();
    });

    expect(screen.getByRole("listitem")).toHaveTextContent("Aviso de StrideSync");
  });

  it("shows the catalog text of a known type", async () => {
    stubNotificationsApi(1, [
      { id: "2", type: "training_session_updated", payload: {}, readAt: null, createdAt: "2026-12-03T10:00:00.000Z" },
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
      { id: "3", type: "training_session_updated", payload: {}, readAt: null, createdAt: "2026-12-03T10:00:00.000Z" },
    ]);
    renderWithNotifications(<NotificationsList />);
    await act(async () => {
      FakeEventSource.instances[0].emitOpen();
    });

    expect(screen.getByRole("listitem")).toHaveTextContent("3 dic 2026, 11:00");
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
