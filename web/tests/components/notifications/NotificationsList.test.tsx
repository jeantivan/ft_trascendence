import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationsList } from "@/components/notifications/NotificationsList";
import { FakeEventSource } from "../../support/fake-event-source";
import { renderWithNotifications, stubNotificationsApi } from "../../support/render-with-notifications";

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
});
