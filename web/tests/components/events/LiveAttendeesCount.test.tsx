import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveAttendeesCount } from "@/components/events/LiveAttendeesCount";
import { EVENT_ATTENDEES_CHANNEL } from "@/lib/realtime/channels";
import { FakeEventSource } from "../../support/fake-event-source";
import { renderWithNotifications, stubNotificationsApi } from "../../support/render-with-notifications";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_EVENT_ID = "33333333-3333-4333-8333-333333333333";

describe("LiveAttendeesCount", () => {
  beforeEach(() => {
    stubNotificationsApi();
    refresh.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders initialCount and updates when event_attendees_updated arrives for this event", () => {
    renderWithNotifications(<LiveAttendeesCount eventId={EVENT_ID} initialCount={2} />);
    expect(screen.getByText("2 apuntados")).toBeInTheDocument();

    const source = FakeEventSource.instances[0];
    act(() => {
      source.emit(EVENT_ATTENDEES_CHANNEL, {
        eventId: EVENT_ID.toUpperCase(),
        approvedCount: 1,
      });
    });
    expect(screen.getByText("1 apuntado")).toBeInTheDocument();
  });

  it("ignores event_attendees_updated for another event", () => {
    renderWithNotifications(<LiveAttendeesCount eventId={EVENT_ID} initialCount={2} />);

    const source = FakeEventSource.instances[0];
    act(() => {
      source.emit(EVENT_ATTENDEES_CHANNEL, {
        eventId: OTHER_EVENT_ID,
        approvedCount: 9,
      });
    });
    expect(screen.getByText("2 apuntados")).toBeInTheDocument();
  });

  it("clears the SSE override and refreshes the route on SSE resync", () => {
    renderWithNotifications(<LiveAttendeesCount eventId={EVENT_ID} initialCount={2} />);

    const source = FakeEventSource.instances[0];
    act(() => {
      source.emit(EVENT_ATTENDEES_CHANNEL, {
        eventId: EVENT_ID,
        approvedCount: 3,
      });
    });
    expect(screen.getByText("3 apuntados")).toBeInTheDocument();

    act(() => {
      source.emit("resync", undefined);
    });

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByText("2 apuntados")).toBeInTheDocument();
  });

  // The number may have changed while the stream was down (#370). The first "open" comes
  // right after the server rendered the page: nothing to ask then
  it("refreshes the route when the stream reconnects, but not when it first opens", () => {
    renderWithNotifications(<LiveAttendeesCount eventId={EVENT_ID} initialCount={2} />);
    const source = FakeEventSource.instances[0];

    act(() => {
      source.emitOpen();
    });
    expect(refresh).not.toHaveBeenCalled();

    act(() => {
      source.emitOpen();
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
