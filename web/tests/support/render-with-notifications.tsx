// Mounts a component inside NotificationsProvider (#326), as the app layout does, with a
// FakeEventSource and a fake GET /api/notifications. Call vi.unstubAllGlobals() in afterEach.
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { NotificationsProvider } from "@/components/notifications/NotificationsProvider";
import { FakeEventSource } from "./fake-event-source";

// In beforeEach: the list is empty and the count is the one given (0 by default)
export function stubNotificationsApi(unreadCount = 0) {
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ notifications: [], unreadCount })));
}

export function renderWithNotifications(ui: ReactNode) {
  return render(<NotificationsProvider>{ui}</NotificationsProvider>);
}
