import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveAttendeesCount } from "@/components/events/LiveAttendeesCount";
import { EVENT_ATTENDEES_CHANNEL } from "@/lib/realtime/channels";
import { FakeEventSource } from "../../support/fake-event-source";
import { renderWithNotifications, stubNotificationsApi } from "../../support/render-with-notifications";

const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_EVENT_ID = "33333333-3333-4333-8333-333333333333";

describe("LiveAttendeesCount", () => {
  beforeEach(() => {
    stubNotificationsApi();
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
});
