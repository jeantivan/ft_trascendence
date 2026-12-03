// @vitest-environment node

import { describe, expect, it } from "vitest";
import { isRecipient, resolveRecipients } from "@/lib/realtime/recipients";

const ANA = "a0000000-0000-4000-8000-000000000301";
const LUIS = "a0000000-0000-4000-8000-000000000302";

describe("isRecipient", () => {
  it("delivers a notification to its own user", () => {
    const event = { channel: "notification", payload: { notificationId: "42", userId: ANA } };
    expect(isRecipient(event, ANA)).toBe(true);
  });

  it("Does not deliver a notification not meant for user", () => {
    const event = { channel: "notification", payload: { notificationId: "42", userId: ANA } };
    expect(isRecipient(event, LUIS)).toBe(false);
  });

  it("delivers events of other channels to everyone", () => {
    const event = { channel: "resync", payload: {} };
    expect(isRecipient(event, LUIS)).toBe(true);
  });
});

// The rules that need no database; the club members are tested against Postgres in
// tests/integration/realtime-recipients.db.test.ts (#336)
describe("resolveRecipients", () => {
  it("delivers a notification only to its own user", async () => {
    const canReceive = await resolveRecipients({
      channel: "notification",
      payload: { notificationId: "42", userId: ANA },
    });
    expect(canReceive(ANA)).toBe(true);
    expect(canReceive(LUIS)).toBe(false);
  });

  it("delivers resync to every stream", async () => {
    const canReceive = await resolveRecipients({ channel: "resync", payload: {} });
    expect(canReceive(ANA)).toBe(true);
    expect(canReceive(LUIS)).toBe(true);
  });

  it("delivers a channel without a recipient rule to nobody", async () => {
    const canReceive = await resolveRecipients({ channel: "not_a_channel", payload: { userId: ANA } });
    expect(canReceive(ANA)).toBe(false);
  });
});
