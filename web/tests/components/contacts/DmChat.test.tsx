import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DmChat } from "@/components/contacts/DmChat";
import type { SerializedChatMessage } from "@/components/events/EventChat";
import { DM_MESSAGE_CREATED_CHANNEL } from "@/lib/realtime/channels";
import { FakeEventSource } from "../../support/fake-event-source";
import { renderWithNotifications } from "../../support/render-with-notifications";

const refresh = vi.hoisted(() => vi.fn());
const postDmMessageAction = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
  // DmChat lets Next's notFound() through; nothing here throws one
  unstable_rethrow: () => {},
}));
vi.mock("@/lib/social/dm-actions", () => ({ postDmMessageAction }));
// No test here sends a report: ReportMessageButton.test.tsx covers that
vi.mock("@/lib/social/report-actions", () => ({ reportMessageAction: vi.fn() }));

const DM_ID = "44444444-4444-4444-8444-444444444444";
const VIEWER_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_ID = "55555555-5555-4555-8555-555555555555";

beforeAll(() => {
  // jsdom does not implement showModal() or close() on <dialog> (as in EventChat.test.tsx)
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

// One of mine, one of the other's, one withdrawn and one by a deleted account
const INITIAL: SerializedChatMessage[] = [
  { id: "1", authorId: VIEWER_ID, authorNick: "uno", authorImage: "/api/files/uno", body: "Hola", createdAt: "2026-12-27T09:00:00.000Z", createdAtLabel: "sáb 27 dic · 10:00", deleted: false },
  { id: "2", authorId: OTHER_ID, authorNick: "tres", authorImage: "/api/files/tres", body: "¿Rodaje mañana?", createdAt: "2026-12-27T09:01:00.000Z", createdAtLabel: "sáb 27 dic · 10:01", deleted: false },
  { id: "3", authorId: OTHER_ID, authorNick: "tres", authorImage: null, body: null, createdAt: "2026-12-27T09:02:00.000Z", deleted: true },
  { id: "4", authorId: null, authorNick: null, authorImage: null, body: "Antiguo", createdAt: "2026-12-27T09:03:00.000Z", deleted: false },
];

const NEW_MESSAGE: SerializedChatMessage = {
  id: "5", authorId: OTHER_ID, authorNick: "tres", authorImage: null, body: "Sí, a las 8", createdAt: "2026-12-27T09:04:00.000Z", deleted: false,
};

// The <li> of the message that shows this text, to look only inside it
function messageItem(text: string) {
  const item = screen.getByText(text).closest("li");
  if (!item) throw new Error(`No message shows "${text}"`);
  return within(item);
}

function renderChat(props: Partial<{ initialAccess: "write" | "read"; otherDeleted: boolean }> = {}) {
  return renderWithNotifications(
    <DmChat
      conversationId={DM_ID}
      initialMessages={INITIAL}
      initialAccess={props.initialAccess ?? "write"}
      viewerId={VIEWER_ID}
      otherDeleted={props.otherDeleted ?? false}
    />,
  );
}

describe("DmChat (#157)", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  // What GET /api/dms/<id>/messages answers; a test changes it to switch to read-only
  let access: "write" | "read";

  beforeEach(() => {
    access = "write";
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
    fetchMock = vi.fn((url: string) => {
      if (url === "/api/notifications") {
        return Promise.resolve(Response.json({ notifications: [], unreadCount: 0 }));
      }
      // ?after=4: only the new one. Without ?after: the whole list
      const messages = url.includes("?after=4") ? [NEW_MESSAGE] : [...INITIAL, NEW_MESSAGE];
      return Promise.resolve(Response.json({ access, messages }));
    });
    vi.stubGlobal("fetch", fetchMock);
    refresh.mockReset();
    postDmMessageAction.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // The DM's calls only, not the provider's GET /api/notifications
  function dmCalls(): string[] {
    return fetchMock.mock.calls.map(([url]) => url as string).filter((url) => url.startsWith("/api/dms/"));
  }

  it("shows the history, withdrawn and deleted-account messages, and Denunciar only on the other's", () => {
    renderChat();

    expect(screen.getByText("Mensaje eliminado")).toBeInTheDocument();
    expect(messageItem("Antiguo").getByText("Cuenta eliminada")).toBeInTheDocument();
    expect(messageItem("Hola").queryByRole("button", { name: /Denunciar/ })).toBeNull();
    expect(messageItem("¿Rodaje mañana?").getByRole("button", { name: /Denunciar/ })).toBeInTheDocument();
    expect(messageItem("Mensaje eliminado").queryByRole("button", { name: /Denunciar/ })).toBeNull();
    expect(screen.queryByText("Solo lectura")).toBeNull();
  });

  it("asks ?after=<last id> on a notice of this DM (any case), and nothing on another DM's", async () => {
    renderChat();
    const source = FakeEventSource.instances[0];

    act(() => {
      source.emit(DM_MESSAGE_CREATED_CHANNEL, { conversationId: "66666666-6666-4666-8666-666666666666", messageId: "9" });
    });
    expect(dmCalls()).toEqual([]);

    act(() => {
      source.emit(DM_MESSAGE_CREATED_CHANNEL, { conversationId: DM_ID.toUpperCase(), messageId: "5" });
    });
    await waitFor(() => expect(screen.getByText("Sí, a las 8")).toBeInTheDocument());
    expect(dmCalls()).toEqual([`/api/dms/${DM_ID}/messages?after=4`]);
  });

  it("reads the whole list again on resync", async () => {
    renderChat();

    act(() => {
      FakeEventSource.instances[0].emit("resync", undefined);
    });

    await waitFor(() => expect(screen.getByText("Sí, a las 8")).toBeInTheDocument());
    expect(dmCalls()).toEqual([`/api/dms/${DM_ID}/messages`]);
  });

  it("sends once while sending, then empties the box", async () => {
    let answer!: (value: { success: true; data: { messageId: string } }) => void;
    postDmMessageAction.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderChat();

    const input = screen.getByLabelText("Escribe un mensaje");
    fireEvent.change(input, { target: { value: "Vale" } });
    const form = input.closest("form")!;
    fireEvent.submit(form);
    // A double click: the second submit arrives while the first is on its way
    fireEvent.submit(form);

    expect(screen.getByRole("button", { name: "Enviando..." })).toBeDisabled();
    expect(postDmMessageAction).toHaveBeenCalledExactlyOnceWith({ conversationId: DM_ID, body: "Vale" });

    await act(async () => {
      answer({ success: true, data: { messageId: "5" } });
    });
    await waitFor(() => expect(input).toHaveValue(""));
  });

  it("goes read-only and refreshes the page when the Contact was deleted meanwhile", async () => {
    postDmMessageAction.mockResolvedValue({ success: false, error: "No eres contacto de este usuario" });
    access = "read";
    renderChat();

    fireEvent.change(screen.getByLabelText("Escribe un mensaje"), { target: { value: "¿Sigues ahí?" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("No eres contacto de este usuario"));
    await waitFor(() => expect(screen.getByText("Solo lectura")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Enviar" })).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("in read-only: no form, the notice says why, the other's photo is a silhouette and Denunciar stays", () => {
    const { container, unmount } = renderChat({ initialAccess: "read" });

    expect(screen.getByText("Solo lectura")).toBeInTheDocument();
    expect(screen.queryByLabelText("Escribe un mensaje")).toBeNull();
    expect(screen.getByText(/Ya no sois Contacts/)).toBeInTheDocument();
    expect(messageItem("¿Rodaje mañana?").getByRole("button", { name: /Denunciar/ })).toBeInTheDocument();
    // My photo still shows; the other's does not
    const images = [...container.querySelectorAll("img")].map((img) => img.getAttribute("src"));
    expect(images.some((src) => src?.includes("/api/files/uno"))).toBe(true);
    expect(images.some((src) => src?.includes("/api/files/tres"))).toBe(false);
    unmount();

    renderChat({ initialAccess: "read", otherDeleted: true });
    expect(screen.getByText(/Esta cuenta se eliminó/)).toBeInTheDocument();
  });
});
