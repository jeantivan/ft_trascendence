import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardLiveUpdater } from "@/components/analytics/DashboardLiveUpdater";
import { NotificationsProvider } from "@/components/notifications/NotificationsProvider";
import {
  ANALYTICS_UPDATED_CHANNEL,
  HEALTH_CONSENT_UPDATED_CHANNEL,
} from "@/lib/realtime/channels";
import { FakeEventSource } from "../../support/fake-event-source";
import {
  renderWithNotifications,
  stubNotificationsApi,
} from "../../support/render-with-notifications";

const refresh = vi.hoisted(() => vi.fn());
const useRouterSpy = vi.hoisted(() => vi.fn(() => ({ refresh })));

vi.mock("next/navigation", () => ({
  useRouter: useRouterSpy,
}));

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG_ID = "22222222-2222-4222-8222-222222222222";
const ATHLETE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ATHLETE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SESSION_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

describe("DashboardLiveUpdater", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    stubNotificationsApi();
    refresh.mockReset();
    useRouterSpy.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders nothing and never invokes useRouter outside NotificationsProvider", () => {
    const { container } = render(
      <DashboardLiveUpdater orgId={ORG_ID} athleteId={ATHLETE_ID} />,
    );

    expect(container).toBeEmptyDOMElement();
    expect(useRouterSpy).not.toHaveBeenCalled();
  });

  it("renders a subtle aria-live='polite' indicator using the single EventSource", () => {
    renderWithNotifications(
      <DashboardLiveUpdater orgId={ORG_ID} athleteId={ATHLETE_ID} />,
    );

    expect(FakeEventSource.instances).toHaveLength(1);
    const indicator = screen.getByText("En vivo");
    expect(indicator).toHaveAttribute("aria-live", "polite");
    expect(indicator).toHaveAttribute("aria-atomic", "true");
    expect(indicator).not.toHaveAttribute("role", "status");
  });

  it("skips router.refresh on the first open event and refreshes on subsequent reconnections", () => {
    renderWithNotifications(
      <DashboardLiveUpdater orgId={ORG_ID} athleteId={ATHLETE_ID} />,
    );
    const source = FakeEventSource.instances[0];

    act(() => {
      source.emitOpen();
      vi.advanceTimersByTime(500);
    });
    expect(refresh).not.toHaveBeenCalled();

    act(() => {
      source.emitOpen();
      vi.advanceTimersByTime(200);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes on resync", () => {
    renderWithNotifications(
      <DashboardLiveUpdater orgId={ORG_ID} athleteId={ATHLETE_ID} />,
    );
    const source = FakeEventSource.instances[0];

    act(() => {
      source.emit("resync", {});
      vi.advanceTimersByTime(200);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes on matching analytics_updated (case-insensitive) and ignores other clubs, athletes, or malformed payloads", () => {
    renderWithNotifications(
      <DashboardLiveUpdater orgId={ORG_ID} athleteId={ATHLETE_ID} />,
    );
    const source = FakeEventSource.instances[0];

    act(() => {
      source.emit(ANALYTICS_UPDATED_CHANNEL, {
        orgId: OTHER_ORG_ID,
        athleteId: ATHLETE_ID,
        sessionId: SESSION_ID,
      });
      source.emit(ANALYTICS_UPDATED_CHANNEL, {
        orgId: ORG_ID,
        athleteId: OTHER_ATHLETE_ID,
        sessionId: SESSION_ID,
      });
      source.emit(ANALYTICS_UPDATED_CHANNEL, "not-an-object");
      vi.advanceTimersByTime(500);
    });
    expect(refresh).not.toHaveBeenCalled();

    act(() => {
      source.emit(ANALYTICS_UPDATED_CHANNEL, {
        orgId: ORG_ID.toUpperCase(),
        athleteId: ATHLETE_ID.toUpperCase(),
        sessionId: SESSION_ID,
      });
      vi.advanceTimersByTime(200);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes on matching health_consent_updated (case-insensitive) and ignores other athletes", () => {
    renderWithNotifications(
      <DashboardLiveUpdater orgId={ORG_ID} athleteId={ATHLETE_ID} />,
    );
    const source = FakeEventSource.instances[0];

    act(() => {
      source.emit(HEALTH_CONSENT_UPDATED_CHANNEL, { athleteId: OTHER_ATHLETE_ID });
      vi.advanceTimersByTime(500);
    });
    expect(refresh).not.toHaveBeenCalled();

    act(() => {
      source.emit(HEALTH_CONSENT_UPDATED_CHANNEL, {
        athleteId: ATHLETE_ID.toUpperCase(),
      });
      vi.advanceTimersByTime(200);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("coalesces bursts into one router.refresh, updates indicator state, and clears timers on unmount", () => {
    const { unmount } = renderWithNotifications(
      <DashboardLiveUpdater orgId={ORG_ID} athleteId={ATHLETE_ID} />,
    );
    const source = FakeEventSource.instances[0];

    act(() => {
      source.emit(HEALTH_CONSENT_UPDATED_CHANNEL, { athleteId: ATHLETE_ID });
      vi.advanceTimersByTime(100);
      source.emit(ANALYTICS_UPDATED_CHANNEL, {
        orgId: ORG_ID,
        athleteId: ATHLETE_ID,
        sessionId: SESSION_ID,
      });
    });

    expect(screen.getByText("Actualizando…")).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(screen.getByText("En vivo")).toBeInTheDocument();

    // Schedule another refresh and unmount before debounce elapses
    act(() => {
      source.emit(ANALYTICS_UPDATED_CHANNEL, {
        orgId: ORG_ID,
        athleteId: ATHLETE_ID,
        sessionId: SESSION_ID,
      });
    });
    unmount();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes on the very first reconnection after mounting when the stream already opened on another route", () => {
    const { rerender } = render(
      <NotificationsProvider>{null}</NotificationsProvider>,
    );
    const source = FakeEventSource.instances[0];

    // Stream opened while user was on another route (e.g. /training)
    act(() => {
      source.emitOpen();
      vi.advanceTimersByTime(500);
    });

    // User navigates client-side to /dashboard
    rerender(
      <NotificationsProvider>
        <DashboardLiveUpdater orgId={ORG_ID} athleteId={ATHLETE_ID} />
      </NotificationsProvider>,
    );

    // First reconnect observed by DashboardLiveUpdater must trigger router.refresh()
    act(() => {
      source.emitOpen();
      vi.advanceTimersByTime(200);
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("resets updating indicator when switching away from an athlete mid-refresh and returning back", () => {
    const { rerender } = render(
      <NotificationsProvider>
        <DashboardLiveUpdater orgId={ORG_ID} athleteId={ATHLETE_ID} />
      </NotificationsProvider>,
    );
    const source = FakeEventSource.instances[0];

    // Event arrives for Athlete A -> indicator switches to "Actualizando…"
    act(() => {
      source.emit(ANALYTICS_UPDATED_CHANNEL, {
        orgId: ORG_ID,
        athleteId: ATHLETE_ID,
        sessionId: SESSION_ID,
      });
    });
    expect(screen.getByText("Actualizando…")).toBeInTheDocument();

    // Manager switches to Athlete B before debounce/indicator timers complete
    rerender(
      <NotificationsProvider>
        <DashboardLiveUpdater orgId={ORG_ID} athleteId={OTHER_ATHLETE_ID} />
      </NotificationsProvider>,
    );
    expect(screen.getByText("En vivo")).toBeInTheDocument();

    // Pending refresh from Athlete A was cancelled on switch
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(refresh).not.toHaveBeenCalled();

    // Manager switches back to Athlete A -> must not be stuck on "Actualizando…"
    rerender(
      <NotificationsProvider>
        <DashboardLiveUpdater orgId={ORG_ID} athleteId={ATHLETE_ID} />
      </NotificationsProvider>,
    );
    expect(screen.getByText("En vivo")).toBeInTheDocument();
  });
});
