import { describe, expect, it } from "vitest";
import { advanceCursor, formatCursor, parseCursor } from "@/lib/realtime/replay";

const cursor = (messageId: number, notificationId: number) => ({
  messageId: BigInt(messageId),
  notificationId: BigInt(notificationId),
});

// The cursor of ADR 0001: "<last message id>-<last notification id>" (#370)
describe("SSE cursor", () => {
  it("reads what it writes", () => {
    expect(formatCursor(cursor(57, 42))).toBe("57-42");
    expect(parseCursor("57-42")).toEqual(cursor(57, 42));
  });

  it.each([null, "", "57", "57-", "-42", "57-42-1", "a-b", "-1-2", "1.5-2", " 57-42", "1-" + "9".repeat(19)])(
    "%s is not a cursor",
    (value) => {
      expect(parseCursor(value)).toBeNull();
    },
  );

  it("each kind of event moves its own part, and never backwards", () => {
    const notification = (notificationId: string) => ({ channel: "notification", payload: { notificationId, userId: "u" } });
    const dm = (messageId: string) => ({ channel: "dm_message_created", payload: { messageId, conversationId: "c" } });

    expect(advanceCursor(cursor(57, 42), notification("43"))).toEqual(cursor(57, 43));
    expect(advanceCursor(cursor(57, 42), dm("60"))).toEqual(cursor(60, 42));
    expect(advanceCursor(cursor(57, 42), notification("41"))).toEqual(cursor(57, 42));
  });

  it("an event that is not replayed has no cursor", () => {
    expect(advanceCursor(cursor(57, 42), { channel: "resync", payload: {} })).toBeNull();
    expect(advanceCursor(cursor(57, 42), { channel: "presence_changed", payload: { userId: "u", online: true } })).toBeNull();
  });
});
