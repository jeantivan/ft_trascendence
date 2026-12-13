import { EVENT_ATTENDEES_CHANNEL } from "@/lib/realtime/channels";
import { subscribe, type RealtimeEvent } from "@/lib/realtime/hub";

// Collects the announcements of the number of attendees that the hub hands to the SSE
// streams (#351), and waits until an Event has as many as a test expects. Like listen()
// in event-attendees-broadcast.db.test.ts, which waits for one only. Needs the
// listener running (ensureListener) and a real Postgres
export function listenToAttendees() {
  const received: RealtimeEvent[] = [];
  const unsubscribe = subscribe((event) => {
    // Only this channel: the real notify announces its notifications on another one
    if (event.channel === EVENT_ATTENDEES_CHANNEL) {
      received.push(event);
    }
  });
  // The announcements of that Event, in the order they arrived, once there are count
  async function waitForEvent(eventId: string, count: number): Promise<RealtimeEvent[]> {
    for (let i = 0; i < 100; i++) {
      const found = received.filter((event) => event.payload.eventId === eventId);
      if (found.length >= count) {
        return found;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`fewer than ${count} announcements for ${eventId}`);
  }
  return { received, unsubscribe, waitForEvent };
}
