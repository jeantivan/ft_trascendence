// GET /api/events: the one SSE stream per browser tab (ADR 0001).
// Holding it open is what makes the user online for their Contacts (#370).
// Sends a heartbeat and the events the hub dispatches that are meant for this user
// (who gets each one is looked up once per event by the listener, recipients.ts).
// A tab that reconnects first gets what it missed (Last-Event-ID, replay.ts, #370).

import { subscribe, type RealtimeEvent } from "@/lib/realtime/hub";
import { ensureListener, withTimeout } from "@/lib/realtime/listener";
import { announceConnectionChange } from "@/lib/realtime/online-status";
import { trackConnection } from "@/lib/realtime/presence";
import { advanceCursor, eventKey, findMissed, formatCursor, parseCursor, type Cursor } from "@/lib/realtime/replay";
import { requireApiAuth } from "@/lib/permissions/require-api-auth";

// pg (LISTEN/NOTIFY) needs Node APIs, so this route cannot run on Edge.
export const runtime = "nodejs";

const PING_INTERVAL_MS = 15_000;
// Longest wait for what the tab missed: live events wait for it
const REPLAY_TIMEOUT_MS = 5000;

const RESYNC: RealtimeEvent = { channel: "resync", payload: {} };

const encoder = new TextEncoder();

export async function GET(request: Request) {
  // The proxy only checks the JWT; this checks the user in the database
  const auth = await requireApiAuth();
  if (auth instanceof Response) {
    return auth;
  }
  const userId = auth.id;

  await ensureListener();
  let pingTimer: ReturnType<typeof setInterval> | undefined;
  let unsubscribe: (() => void) | undefined;
  let stopTracking: (() => void) | undefined;
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  let closed = false;

  // Stops everything this stream started, so a closed tab leaves nothing behind.
  function cleanup() {
    if (closed) {
      return;
    }
    closed = true;
    clearInterval(pingTimer);
    if (unsubscribe) {
      unsubscribe();
    }
    if (stopTracking) {
      stopTracking();
    }
    request.signal.removeEventListener("abort", cleanup);
    try {
      if (streamController) {
        streamController.close();
      }
    } catch {
      // Already closed or cancelled by the client: nothing to do
    }
  }

  // A failed enqueue means this stream is gone: clean it up instead of throwing,
  // or the hub would stop delivering the event to the other streams.
  function send(text: string) {
    try {
      if (streamController) {
        streamController.enqueue(encoder.encode(text));
      }
    } catch {
      cleanup();
    }
  }

  // null until we know where the tab is, and if that lookup fails: then events carry no id
  // and the browser keeps the cursor it had. Known limit: after a failed lookup, the next
  // reconnection brings again what came live meanwhile
  let cursor: Cursor | null = null;
  // Events that arrive during the lookup wait here, so the missed ones go first
  let waiting: RealtimeEvent[] | null = [];
  // An event may be both found by the lookup and announced live: it is sent once
  const replayed = new Set<string>();

  // ADR 0001: the id is the cursor. Channels that are not replayed (resync, presence…)
  // carry none: the browser keeps the last one
  function sendEvent(event: RealtimeEvent) {
    const next = cursor && advanceCursor(cursor, event);
    if (next) {
      cursor = next;
    }
    const id = next ? `id: ${formatCursor(next)}\n` : "";
    send(`${id}event: ${event.channel}\ndata: ${JSON.stringify(event.payload)}\n\n`);
  }

  function sendLive(event: RealtimeEvent) {
    // Deleted on the way: an event is announced only once
    if (!replayed.delete(eventKey(event))) {
      sendEvent(event);
    }
  }

  // Never throws. If the lookup fails, "resync" makes the tab ask for everything again
  async function catchUp() {
    try {
      const lastEventId = parseCursor(request.headers.get("Last-Event-ID"));
      const missed = await withTimeout(findMissed(userId, lastEventId), REPLAY_TIMEOUT_MS);
      cursor = missed.from;
      for (const event of missed.events) {
        replayed.add(eventKey(event));
        sendEvent(event);
      }
      if (missed.tooMany) {
        sendEvent(RESYNC);
      }
      // An id without data: the browser only stores it, so a tab that gets no event before
      // its first cut also has a cursor to send
      send(`id: ${formatCursor(cursor)}\n\n`);
    } catch (error) {
      console.error("Missed realtime events not found:", error instanceof Error ? error.message : error);
      sendEvent(RESYNC);
    }
    const arrived = waiting ?? [];
    waiting = null;
    arrived.forEach(sendLive);
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      // The client may have left already: then "abort" will never fire, so stop here.
      if (request.signal.aborted) {
        cleanup();
        return;
      }
      // Lines starting with ":" are SSE comments: the browser ignores them,
      // but they keep proxies from closing an idle connection.
      send(": connected\n\n");
      // That write failed and cleaned up: nothing started from here on would be stopped
      if (closed) {
        return;
      }
      pingTimer = setInterval(() => {
        send(": ping\n\n");
      }, PING_INTERVAL_MS);

      unsubscribe = subscribe((event, canReceive) => {
        if (!canReceive(userId)) {
          return;
        }
        if (waiting) {
          waiting.push(event);
        } else {
          sendLive(event);
        }
      });
      // After subscribe, so this stream misses no change that comes from now on
      stopTracking = trackConnection(userId, announceConnectionChange);
      void catchUp();
    },
    // Called when the client stops reading (tab closed, network lost).
    cancel() {
      cleanup();
    },
  });

  // Some disconnects only show up as an aborted request, so listen to both.
  request.signal.addEventListener("abort", cleanup);

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "X-Accel-Buffering": "no",
    },
  });
}
