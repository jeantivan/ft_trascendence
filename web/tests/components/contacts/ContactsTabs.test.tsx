import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContactsTabs } from "@/components/contacts/ContactsTabs";
import { PRESENCE_CHANNEL } from "@/lib/realtime/channels";
import type { ContactsPageData } from "@/lib/social/queries";
import { FakeEventSource } from "../../support/fake-event-source";
import { renderWithNotifications, stubNotificationsApi } from "../../support/render-with-notifications";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));
// The buttons of the rows call Server Actions; these tests never click them
vi.mock("@/lib/social/actions", () => ({}));

const ANA = { id: "00000000-0000-4000-8000-0000000000a1", nick: "Ana", image: null };
const BEA = { id: "00000000-0000-4000-8000-0000000000b2", nick: "Bea", image: null };
const MATE = { id: "00000000-0000-4000-8000-0000000000c3", nick: "Carla", image: null };

function data(onlineIds: string[]): ContactsPageData {
  const contacts = [ANA, BEA].map((person) => ({ ...person, conversationId: null }));
  return { contacts, incoming: [], outgoing: [], groupmates: [MATE], onlineIds, pastConversations: [] };
}

// The closed delete Modal of the row repeats the nick, inside the same <li>: take the first
function row(nick: string) {
  return screen.getAllByText(nick)[0].closest("li")!;
}

describe("ContactsTabs online status (#371)", () => {
  beforeEach(() => {
    stubNotificationsApi();
    refresh.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("starts with the server's list: En línea only for the Contacts in onlineIds", () => {
    renderWithNotifications(<ContactsTabs {...data([ANA.id])} />);

    expect(within(row("Ana")).getByText("En línea")).toBeInTheDocument();
    expect(within(row("Bea")).queryByText("En línea")).not.toBeInTheDocument();
  });

  it("follows presence_changed without reloading", () => {
    renderWithNotifications(<ContactsTabs {...data([ANA.id])} />);
    const source = FakeEventSource.instances[0];

    act(() => {
      source.emit(PRESENCE_CHANNEL, { userId: BEA.id.toUpperCase(), online: true });
      source.emit(PRESENCE_CHANNEL, { userId: ANA.id, online: false });
    });

    expect(within(row("Bea")).getByText("En línea")).toBeInTheDocument();
    expect(within(row("Ana")).queryByText("En línea")).not.toBeInTheDocument();
  });

  it("never shows the status in Compañeros, even if it arrives", () => {
    renderWithNotifications(<ContactsTabs {...data([])} />);
    act(() => {
      FakeEventSource.instances[0].emit(PRESENCE_CHANNEL, { userId: MATE.id, online: true });
    });

    fireEvent.click(screen.getByRole("tab", { name: "Compañeros" }));

    expect(within(row("Carla")).queryByText("En línea")).not.toBeInTheDocument();
  });

  // Back button: Next.js shows the page it kept, with an old onlineIds (#466)
  it("asks the server again on mount", () => {
    renderWithNotifications(<ContactsTabs {...data([])} />);

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  // A change between the server's answer and the opening of the stream reaches nobody (#466)
  it("asks the server again when the stream first opens", () => {
    renderWithNotifications(<ContactsTabs {...data([])} />);
    refresh.mockClear();

    act(() => {
      FakeEventSource.instances[0].emitOpen();
    });

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("asks the server again on resync", () => {
    renderWithNotifications(<ContactsTabs {...data([])} />);
    refresh.mockClear();

    act(() => {
      FakeEventSource.instances[0].emit("resync", undefined);
    });

    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("ContactsTabs DMs (#157)", () => {
  beforeEach(() => {
    stubNotificationsApi();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("links each Contact with a DM to /contacts/<conversationId>, and no link without one", () => {
    const page = data([]);
    page.contacts = [
      { ...ANA, conversationId: "11111111-1111-4111-8111-111111111111" },
      { ...BEA, conversationId: null },
    ];
    renderWithNotifications(<ContactsTabs {...page} />);

    expect(within(row("Ana")).getByRole("link", { name: "Mensajes" })).toHaveAttribute(
      "href",
      "/contacts/11111111-1111-4111-8111-111111111111",
    );
    expect(within(row("Bea")).queryByRole("link", { name: "Mensajes" })).toBeNull();
  });

  it("lists past conversations as read-only, a deleted account included", () => {
    const page = data([]);
    page.pastConversations = [
      { conversationId: "22222222-2222-4222-8222-222222222222", other: { ...MATE, image: null } },
      { conversationId: "33333333-3333-4333-8333-333333333333", other: null },
    ];
    renderWithNotifications(<ContactsTabs {...page} />);

    const section = screen.getByRole("region", { name: "Conversaciones anteriores" });
    expect(within(section).getAllByText("Solo lectura")).toHaveLength(2);
    expect(within(section).getByText("Cuenta eliminada")).toBeInTheDocument();
    const links = within(section).getAllByRole("link", { name: "Ver historial" });
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/contacts/22222222-2222-4222-8222-222222222222",
      "/contacts/33333333-3333-4333-8333-333333333333",
    ]);
  });

  it("shows no past conversations section when there are none", () => {
    renderWithNotifications(<ContactsTabs {...data([])} />);

    expect(screen.queryByRole("region", { name: "Conversaciones anteriores" })).toBeNull();
  });
});
