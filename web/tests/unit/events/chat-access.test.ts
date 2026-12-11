import { describe, expect, it } from "vitest";
import { chatAccess } from "@/lib/events/chat-access";

// The rules agreed in #147 (answers a and b): read = member now and (Manager or a
// row in the chat); write = the same, plus removedAt null for an Athlete and the
// Event not cancelled
const ADMITTED = { removedAt: null };
const LEFT = { removedAt: new Date("2026-12-01T10:00:00Z") };

describe("chatAccess (#337)", () => {
  it("lets a Manager of the club write, with no row in the chat", () => {
    expect(chatAccess({ role: "manager", participant: null, cancelled: false })).toBe("write");
  });
  it("lets an admitted Athlete write", () => {
    expect(chatAccess({ role: "athlete", participant: ADMITTED, cancelled: false })).toBe("write");
  });
  it("lets an Athlete who withdrew or was expelled read the history only", () => {
    expect(chatAccess({ role: "athlete", participant: LEFT, cancelled: false })).toBe("read");
  });
  it("gives no access to an Athlete who was never admitted", () => {
    expect(chatAccess({ role: "athlete", participant: null, cancelled: false })).toBe("none");
  });
  it("gives no access to someone no longer in the club, even with a row in the chat", () => {
    expect(chatAccess({ role: null, participant: ADMITTED, cancelled: false })).toBe("none");
  });
  it("leaves a cancelled Event read only for everyone, also the Manager", () => {
    expect(chatAccess({ role: "manager", participant: null, cancelled: true })).toBe("read");
    expect(chatAccess({ role: "athlete", participant: ADMITTED, cancelled: true })).toBe("read");
    expect(chatAccess({ role: "athlete", participant: LEFT, cancelled: true })).toBe("read");
    expect(chatAccess({ role: "athlete", participant: null, cancelled: true })).toBe("none");
  });
});
