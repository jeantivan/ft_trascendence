import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isOnline, OFFLINE_DELAY_MS, trackConnection } from "@/lib/realtime/presence";

// Who has a tab open (#370): only memory, so no database. Each test uses its own user,
// because the register is one per process
describe("presence", () => {
  const changes: [string, boolean][] = [];
  const onChange = (userId: string) => {
    changes.push([userId, isOnline(userId)]);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    changes.length = 0;
  });
  afterEach(() => {
    // Lets every pending "offline" run, so nothing is left for the next test
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it("nobody is online before opening a tab", () => {
    expect(isOnline("nobody")).toBe(false);
  });

  it("the first tab puts the user online, and closing it offline after the delay", () => {
    const close = trackConnection("ana", onChange);
    expect(changes).toEqual([["ana", true]]);

    close();
    vi.advanceTimersByTime(OFFLINE_DELAY_MS - 1);
    expect(isOnline("ana")).toBe(true);
    expect(changes).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(isOnline("ana")).toBe(false);
    expect(changes).toEqual([["ana", true], ["ana", false]]);
  });

  it("with two tabs, only the first one opened and the last one closed count", () => {
    const closeFirst = trackConnection("bea", onChange);
    const closeSecond = trackConnection("bea", onChange);
    closeFirst();
    vi.advanceTimersByTime(OFFLINE_DELAY_MS * 2);
    expect(isOnline("bea")).toBe(true);
    expect(changes).toEqual([["bea", true]]);

    closeSecond();
    vi.advanceTimersByTime(OFFLINE_DELAY_MS);
    expect(changes).toEqual([["bea", true], ["bea", false]]);
  });

  it("a reload or a short network cut changes nothing", () => {
    const close = trackConnection("carl", onChange);
    close();
    vi.advanceTimersByTime(OFFLINE_DELAY_MS - 1);
    const closeAgain = trackConnection("carl", onChange);
    vi.advanceTimersByTime(OFFLINE_DELAY_MS * 2);

    expect(isOnline("carl")).toBe(true);
    expect(changes).toEqual([["carl", true]]);
    closeAgain();
  });

  it("closing the same tab twice counts once", () => {
    const close = trackConnection("dora", onChange);
    trackConnection("dora", onChange);
    close();
    close();
    vi.advanceTimersByTime(OFFLINE_DELAY_MS);

    expect(isOnline("dora")).toBe(true);
  });

  it("one user's tabs do not count for another", () => {
    trackConnection("eva", onChange);

    expect(isOnline("fran")).toBe(false);
  });
});
