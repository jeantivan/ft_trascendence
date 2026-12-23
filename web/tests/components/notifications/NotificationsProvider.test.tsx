import { act, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  NotificationsProvider,
  useNotifications,
  type NotificationItem,
} from "@/components/notifications/NotificationsProvider";
import {
  ANALYTICS_UPDATED_CHANNEL,
  HEALTH_CONSENT_UPDATED_CHANNEL,
} from "@/lib/realtime/channels";
import { FakeEventSource } from "../../support/fake-event-source";

// One unread notification as GET /api/notifications returns it
const UNREAD: NotificationItem = {
  id: "7",
  type: "training_session_updated",
  payload: {},
  readAt: null,
  createdAt: "2026-12-03T10:00:00.000Z",
  detail: null,
};

// Reads the provider the way the sidebar badge will
function UnreadCount() {
  const { unreadCount } = useNotifications();
  return <p>{unreadCount}</p>;
}

describe("NotificationsProvider", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
    // A new Response on each call: a body can be read only once, and some tests ask twice
    fetchMock = vi.fn(() => Promise.resolve(Response.json({ notifications: [], unreadCount: 0 })));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("asks for the notifications only once the stream is open (I4)", () => {
    render(<NotificationsProvider>contenido</NotificationsProvider>);

    expect(FakeEventSource.instances).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();

    act(() => {
      FakeEventSource.instances[0].emitOpen();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/notifications");
  });

  it("shares the unread count of the list it fetched (I4)", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(Response.json({ notifications: [], unreadCount: 3 })));
    render(
      <NotificationsProvider>
        <UnreadCount />
      </NotificationsProvider>,
    );

    act(() => {
      FakeEventSource.instances[0].emitOpen();
    });

    expect(await screen.findByText("3")).toBeInTheDocument();
  });

  it("asks for the notifications again after each reconnection (I4)", () => {
    render(<NotificationsProvider>contenido</NotificationsProvider>);

    // The browser reconnects on its own and fires "open" again each time
    act(() => {
      FakeEventSource.instances[0].emitOpen();
    });
    act(() => {
      FakeEventSource.instances[0].emitOpen();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("asks for the notifications again on resync (I4)", () => {
    render(<NotificationsProvider>contenido</NotificationsProvider>);
    act(() => {
      FakeEventSource.instances[0].emitOpen();
    });

    // The server lost LISTEN/NOTIFY for a while: the stream stayed open, so no new "open" comes
    act(() => {
      FakeEventSource.instances[0].emit("resync", {});
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the last list when a GET fails", async () => {
    fetchMock
      .mockImplementationOnce(() => Promise.resolve(Response.json({ notifications: [], unreadCount: 3 })))
      // From the second call on: the server is restarting and answers an HTML error page
      .mockImplementation(() => Promise.resolve(new Response("<html>Internal Server Error</html>", { status: 500 })));
    render(
      <NotificationsProvider>
        <UnreadCount />
      </NotificationsProvider>,
    );
    act(() => {
      FakeEventSource.instances[0].emitOpen();
    });
    expect(await screen.findByText("3")).toBeInTheDocument();

    await act(async () => {
      FakeEventSource.instances[0].emit("resync", {});
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("keeps the last list when the network is down", async () => {
    fetchMock
      .mockImplementationOnce(() => Promise.resolve(Response.json({ notifications: [], unreadCount: 3 })))
      // From the second call on: no network, so fetch rejects and there is no response at all
      .mockImplementation(() => Promise.reject(new TypeError("Failed to fetch")));
    render(
      <NotificationsProvider>
        <UnreadCount />
      </NotificationsProvider>,
    );
    act(() => {
      FakeEventSource.instances[0].emitOpen();
    });
    expect(await screen.findByText("3")).toBeInTheDocument();

    await act(async () => {
      FakeEventSource.instances[0].emit("resync", {});
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("asks for the notifications again when an event brings a new id (ADR 0001)", () => {
    render(<NotificationsProvider>contenido</NotificationsProvider>);
    act(() => {
      FakeEventSource.instances[0].emitOpen();
    });

    // Same payload notify() publishes: ids only, the content comes from the GET
    act(() => {
      FakeEventSource.instances[0].emit("notification", { notificationId: "8", userId: "user-1" });
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not ask again when the event id is already in the list (I4)", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(Response.json({ notifications: [UNREAD], unreadCount: 1 })));
    render(
      <NotificationsProvider>
        <UnreadCount />
      </NotificationsProvider>,
    );
    act(() => {
      FakeEventSource.instances[0].emitOpen();
    });
    // Wait until the list is in the state: before that, "7" would be a new id
    await screen.findByText("1");

    // The event of a notification the GET already brought (it arrived during that GET)
    act(() => {
      FakeEventSource.instances[0].emit("notification", { notificationId: "7", userId: "user-1" });
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("closes the stream when it unmounts, so logging out leaves no connection behind (I8)", () => {
    const { unmount } = render(<NotificationsProvider>contenido</NotificationsProvider>);
    expect(FakeEventSource.instances[0].closed).toBe(false);

    unmount();

    expect(FakeEventSource.instances[0].closed).toBe(true);
  });

  it("fails with a clear error when the hook is used outside the provider", () => {
    // React also logs the thrown error: keep the test output clean
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => render(<UnreadCount />)).toThrow(/inside NotificationsProvider/);
  });

  it("forwards analytics_updated and health_consent_updated over the single EventSource without refetching notifications", () => {
    const receivedAnalytics: string[] = [];
    const receivedConsent: string[] = [];

    function AnalyticsSubscriber() {
      const { subscribe } = useNotifications();
      useEffect(() => {
        const unsubAnalytics = subscribe(ANALYTICS_UPDATED_CHANNEL, (data) => {
          receivedAnalytics.push(data);
        });
        const unsubConsent = subscribe(HEALTH_CONSENT_UPDATED_CHANNEL, (data) => {
          receivedConsent.push(data);
        });
        return () => {
          unsubAnalytics();
          unsubConsent();
        };
      }, [subscribe]);
      return null;
    }

    render(
      <NotificationsProvider>
        <AnalyticsSubscriber />
      </NotificationsProvider>,
    );

    expect(FakeEventSource.instances).toHaveLength(1);
    const analyticsPayload = { orgId: "org-1", athleteId: "ath-1", sessionId: "sess-1" };
    const consentPayload = { athleteId: "ath-1" };

    act(() => {
      FakeEventSource.instances[0].emit(ANALYTICS_UPDATED_CHANNEL, analyticsPayload);
      FakeEventSource.instances[0].emit(HEALTH_CONSENT_UPDATED_CHANNEL, consentPayload);
    });

    expect(receivedAnalytics).toEqual([JSON.stringify(analyticsPayload)]);
    expect(receivedConsent).toEqual([JSON.stringify(consentPayload)]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
