// Mounts a component inside NotificationsProvider (#326), as the app layout does, with a
// FakeEventSource and a fake GET /api/notifications. Call vi.unstubAllGlobals() in afterEach.
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { NotificationsProvider, type NotificationItem } from "@/components/notifications/NotificationsProvider";
import { FakeEventSource } from "./fake-event-source";

// In beforeEach, or again inside a test to change the answer (empty list and 0 by default)
export function stubNotificationsApi(unreadCount = 0, notifications: NotificationItem[] = []) {
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  // A new Response on each call: a body can be read only once
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json({ notifications, unreadCount }))));
}

export function renderWithNotifications(ui: ReactNode) {
  return render(<NotificationsProvider>{ui}</NotificationsProvider>);
}
