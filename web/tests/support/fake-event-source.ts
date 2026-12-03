// Fake EventSource for component tests (#326, seam 3): jsdom has no EventSource.
// The test decides when the connection opens or an event arrives; nothing touches the network.

type Listener = (event: Event) => void;

export class FakeEventSource {
  // Every instance created, so a test can count the connections a tab opened (I8).
  // Each test empties it in beforeEach.
  static instances: FakeEventSource[] = [];

  url: string;
  closed = false;
  // once: the real option of addEventListener; done: a once listener that already ran
  private listeners: { type: string; listener: Listener; once: boolean; done: boolean }[] = [];

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: Listener, options?: { once?: boolean }) {
    this.listeners.push({ type, listener, once: options?.once === true, done: false });
  }

  close() {
    this.closed = true;
  }

  // Test only: the browser fires "open" when the connection is up, the first time and after each reconnection
  emitOpen() {
    this.dispatch("open", new Event("open"));
  }

  // Test only: a named server event ("event: <type>" and "data: <JSON>"), as GET /api/events sends it
  emit(type: string, data: unknown) {
    this.dispatch(type, new MessageEvent(type, { data: JSON.stringify(data) }));
  }

  private dispatch(type: string, event: Event) {
    for (const entry of this.listeners) {
      if (entry.type === type && !entry.done) {
        entry.listener(event);
        if (entry.once) {
          entry.done = true;
        }
      }
    }
  }
}
