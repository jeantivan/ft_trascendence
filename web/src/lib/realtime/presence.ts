// Who has the app open right now (#370): how many SSE streams each user holds.
// In memory only, like the hub: there is one Node process (ADR 0001). After a restart
// it fills again by itself, as every tab reconnects. It knows nothing of Contacts or of
// User.showOnline: online-status.ts and online-contacts.ts decide who may see it.

// A reload closes the stream and opens another about 0.1 s later, and a browser that
// lost the connection tries again after about 3 s: neither is going offline.
export const OFFLINE_DELAY_MS = 5000;

// Known limits: logging out in one tab leaves the user online while another tab stays open,
// because a stream checks the session only when it opens; and a computer that loses the
// network without closing the connection counts until the server notices.

type Presence = { streams: number; offlineTimer?: ReturnType<typeof setTimeout> };

// On globalThis so dev reloads keep one register, like the hub
const globalForPresence = globalThis as unknown as { presence?: Map<string, Presence> };
const presence = (globalForPresence.presence ??= new Map<string, Presence>());

// True from the first tab until OFFLINE_DELAY_MS after the last one closes
export function isOnline(userId: string): boolean {
  return presence.has(userId);
}

// Counts one open stream. onChange runs when the user goes online or offline, not for
// every tab. Returns the function to call when the stream closes; calling it again does nothing.
export function trackConnection(userId: string, onChange: (userId: string) => void): () => void {
  let current = presence.get(userId);
  if (current === undefined) {
    current = { streams: 0 };
    presence.set(userId, current);
    onChange(userId);
  }
  const entry = current;
  clearTimeout(entry.offlineTimer);
  entry.streams += 1;

  let closed = false;
  return () => {
    if (closed) {
      return;
    }
    closed = true;
    entry.streams -= 1;
    if (entry.streams > 0) {
      return;
    }
    entry.offlineTimer = setTimeout(() => {
      presence.delete(userId);
      onChange(userId);
    }, OFFLINE_DELAY_MS);
    // Never keeps the process alive just to say someone left
    entry.offlineTimer.unref?.();
  };
}
