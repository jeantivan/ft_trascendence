import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ClubResourcesSection } from "@/components/club/ClubResourcesSection";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

// jsdom has no showModal() or close()
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute("open");
  };
});

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const PLAN_ID = "22222222-2222-4222-8222-222222222221";
const MAP_ID = "22222222-2222-4222-8222-222222222222";

const RESOURCES = [
  {
    id: PLAN_ID,
    name: "plan.pdf",
    sizeBytes: 2_516_582, // 2.4 × 1024 × 1024
    // Already the 17th in Madrid, still the 16th in UTC
    createdAt: new Date("2026-12-16T23:30:00Z"),
  },
  { id: MAP_ID, name: "mapa.pdf", sizeBytes: 20_480, createdAt: new Date("2026-12-01T10:00:00Z") },
];

function rowOf(name: string): HTMLElement {
  return screen.getByText(name).closest("li")!;
}

describe("ClubResourcesSection: the list (#415)", () => {
  it("shows the name, the size in MB and the Madrid date of a resource", () => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage={false} />);

    expect(screen.getByRole("heading", { name: "Recursos del club" })).toBeInTheDocument();
    expect(within(rowOf("plan.pdf")).getByText("2,4 MB · 17/12/2026")).toBeInTheDocument();
  });

  it("shows in KB a file under 1 MB, not 0 MB", () => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage={false} />);

    expect(within(rowOf("mapa.pdf")).getByText("20 KB · 01/12/2026")).toBeInTheDocument();
  });

  it("opens the PDF in a new tab with Ver, and saves it with Descargar", () => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage={false} />);

    const row = within(rowOf("mapa.pdf"));
    const view = row.getByRole("link", { name: "Ver" });
    expect(view).toHaveAttribute("href", `/api/orgs/${ORG_ID}/resources/${MAP_ID}`);
    expect(view).toHaveAttribute("target", "_blank");
    const download = row.getByRole("link", { name: "Descargar" });
    expect(download).toHaveAttribute("href", `/api/orgs/${ORG_ID}/resources/${MAP_ID}?download=1`);
    // Without it, Next's Link would try to open the PDF as a page of the app
    expect(download).toHaveAttribute("download");
  });

  it("tells an Athlete that the club has not shared anything yet", () => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={[]} canManage={false} />);

    expect(screen.getByText("Tu club aún no ha compartido recursos.")).toBeInTheDocument();
    expect(screen.queryByText(/Sube un PDF/)).not.toBeInTheDocument();
  });

  it("invites a Manager to upload the first one", () => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={[]} canManage />);

    expect(screen.getByText("Aún no hay recursos. Sube un PDF para compartirlo con el club.")).toBeInTheDocument();
  });
});

// The browser's XMLHttpRequest, answered by hand: jsdom's would look for a real server
class FakeXhr {
  static sent: FakeXhr[] = [];
  upload: { onprogress?: (event: Partial<ProgressEvent>) => void } = {};
  onloadend?: () => void;
  status = 0; // What a real one keeps when the network fails
  body?: FormData;
  open = vi.fn();

  send(body: FormData) {
    this.body = body;
    FakeXhr.sent.push(this);
  }

  progress(loaded: number, total: number) {
    act(() => this.upload.onprogress?.({ lengthComputable: true, loaded, total }));
  }

  // act with async: the component goes on after its await, in a microtask
  async answer(status: number) {
    await act(async () => {
      this.status = status;
      this.onloadend?.();
    });
  }
}

function choose(file: File) {
  fireEvent.change(screen.getByLabelText("Archivo PDF"), { target: { files: [file] } });
}

function clickButton(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function askToDelete(name: string) {
  fireEvent.click(within(rowOf(name)).getByRole("button", { name: "Borrar" }));
}

function dialogButton(name: string): HTMLElement {
  return within(screen.getByRole("dialog", { name: "¿Borrar este recurso?" })).getByRole("button", { name });
}

// act with async: the component goes on after its await, in a microtask
async function confirmDelete() {
  await act(async () => {
    fireEvent.click(dialogButton("Borrar"));
  });
}

describe("ClubResourcesSection: the upload (#415)", () => {
  const PDF = new File(["%PDF-1.7"], "guia.pdf", { type: "application/pdf" });

  beforeEach(() => {
    FakeXhr.sent = [];
    refresh.mockClear();
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("offers the upload to a Manager, saying who will see the PDF", () => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    expect(screen.getByRole("button", { name: "Subir PDF" })).toBeEnabled();
    expect(
      screen.getByText(
        "Solo PDF, hasta 8 MB. Lo verán todos los miembros del club: no subas datos de salud ni datos personales.",
      ),
    ).toBeInTheDocument();
  });

  it("does not offer it to an Athlete", () => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage={false} />);

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(/Solo PDF/)).not.toBeInTheDocument();
  });

  it("opens the file picker with Subir PDF", () => {
    const openPicker = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    clickButton("Subir PDF");

    expect(openPicker).toHaveBeenCalledOnce();
    expect(openPicker.mock.contexts[0]).toBe(screen.getByLabelText("Archivo PDF"));
    openPicker.mockRestore();
  });

  it("uploads the chosen file at once, with its percentage, and then reloads the list", async () => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    choose(PDF);

    const [xhr] = FakeXhr.sent;
    expect(xhr.open).toHaveBeenCalledWith("POST", `/api/orgs/${ORG_ID}/resources`);
    expect((xhr.body?.get("file") as File).name).toBe("guia.pdf");

    xhr.progress(2, 5);
    expect(screen.getByRole("button", { name: "Subiendo... 40 %" })).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();

    await xhr.answer(201);
    expect(refresh).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Subir PDF" })).toBeEnabled();
  });

  it("does not take another file while one is sent", () => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    choose(PDF);
    expect(screen.getByRole("button", { name: "Subiendo... 0 %" })).toBeDisabled();
    expect(screen.getByLabelText("Archivo PDF")).toBeDisabled();
    choose(PDF);

    expect(FakeXhr.sent).toHaveLength(1);
  });

  const MIB = 1024 * 1024;

  it.each([
    ["not a PDF", new File(["hi"], "notas.txt"), "El archivo debe ser un PDF."],
    ["over 8 MB", new File([new Uint8Array(8 * MIB + 1)], "grande.pdf"), "El PDF supera los 8 MB."],
    [
      "with a name of 201 characters",
      new File(["%PDF-1.7"], `${"a".repeat(197)}.pdf`),
      "El nombre del archivo es demasiado largo (máximo 200 caracteres).",
    ],
  ])("refuses a file %s without sending it", (_case, file, message) => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    choose(file);

    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("button", { name: "Subir PDF" })).toBeEnabled();
    expect(FakeXhr.sent).toHaveLength(0);
  });

  it.each([
    ["of exactly 8 MB", new File([new Uint8Array(8 * MIB)], "justo.pdf")],
    ["with a name of 200 characters", new File(["%PDF-1.7"], `${"a".repeat(196)}.pdf`)],
    ["ending in .PDF", new File(["%PDF-1.7"], "ESCANEO.PDF")],
  ])("accepts a file %s, and clears the previous error", (_case, file) => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    choose(new File(["hi"], "notas.txt"));
    choose(file);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(FakeXhr.sent).toHaveLength(1);
  });

  it.each([
    [401, "Tu sesión ha caducado; vuelve a iniciar sesión."],
    [413, "El PDF supera los 8 MB."],
    [415, "El archivo no es un PDF válido."],
    [500, "No se pudo subir el PDF. Inténtalo de nuevo."],
    [0, "No se pudo subir el PDF. Inténtalo de nuevo."],
  ])("explains a %i from the server, and the next try starts clean", async (status, message) => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    choose(PDF);
    await FakeXhr.sent[0].answer(status);

    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(refresh).not.toHaveBeenCalled();

    choose(PDF);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await FakeXhr.sent[1].answer(201);
    expect(refresh).toHaveBeenCalledOnce();
  });
});

describe("ClubResourcesSection: the deletion (#415)", () => {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

  beforeEach(() => {
    refresh.mockClear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks first, naming the resource, and deletes nothing on Cancelar", () => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    askToDelete("mapa.pdf");
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Se borrará «mapa.pdf» para todos los miembros del club.",
    );
    fireEvent.click(dialogButton("Cancelar"));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("deletes it once, stays open meanwhile, and then reloads the list", async () => {
    let answer!: (response: Response) => void;
    fetchMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    askToDelete("mapa.pdf");
    await confirmDelete();
    expect(fetchMock).toHaveBeenCalledWith(`/api/orgs/${ORG_ID}/resources/${MAP_ID}`, { method: "DELETE" });

    // Neither a second click nor Escape
    expect(dialogButton("Cancelar")).toBeDisabled();
    expect(dialogButton("Borrando...")).toBeDisabled();
    fireEvent.click(dialogButton("Borrando..."));
    fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();

    await act(async () => answer(Response.json({ deleted: true })));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("says that it is already gone, and reloads the list", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: "Not found" }, { status: 404 }));
    const { rerender } = render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    askToDelete("mapa.pdf");
    await confirmDelete();
    expect(refresh).toHaveBeenCalledOnce();

    // The reloaded list: the message must outlive the row it talks about
    rerender(<ClubResourcesSection orgId={ORG_ID} resources={[RESOURCES[0]]} canManage />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Ese recurso ya no existe.");
  });

  it("says that the session has expired on a 401, instead of asking to try again", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: "Unauthorized" }, { status: 401 }));
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    askToDelete("mapa.pdf");
    await confirmDelete();

    expect(screen.getByRole("alert")).toHaveTextContent("Tu sesión ha caducado; vuelve a iniciar sesión.");
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each([
    ["the server fails", () => Promise.resolve(Response.json({}, { status: 500 }))],
    ["the network fails", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("lets the Manager try again when %s", async (_case, failure) => {
    fetchMock.mockImplementationOnce(failure);
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    askToDelete("mapa.pdf");
    await confirmDelete();
    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo borrar el recurso. Inténtalo de nuevo.");
    expect(refresh).not.toHaveBeenCalled();

    // The second try starts clean
    askToDelete("mapa.pdf");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(dialogButton("Borrar")).toBeEnabled();
  });
});

describe("ClubResourcesSection: one error message for both actions (#431)", () => {
  const PDF = new File(["%PDF-1.7"], "guia.pdf", { type: "application/pdf" });
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

  beforeEach(() => {
    FakeXhr.sent = [];
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(Response.json({}, { status: 500 }));
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows only the last error when the upload and then the deletion fail", async () => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    choose(PDF);
    await FakeXhr.sent[0].answer(415);
    askToDelete("mapa.pdf");
    await confirmDelete();

    // getByRole fails if there are two
    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo borrar el recurso. Inténtalo de nuevo.");
  });

  it("clears the upload error when a deletion starts", () => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    choose(new File(["hi"], "notas.txt"));
    expect(screen.getByRole("alert")).toHaveTextContent("El archivo debe ser un PDF.");
    askToDelete("mapa.pdf");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("clears the deletion error when an upload starts", async () => {
    render(<ClubResourcesSection orgId={ORG_ID} resources={RESOURCES} canManage />);

    askToDelete("mapa.pdf");
    await confirmDelete();
    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo borrar el recurso. Inténtalo de nuevo.");
    choose(PDF);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(FakeXhr.sent).toHaveLength(1);
  });
});
