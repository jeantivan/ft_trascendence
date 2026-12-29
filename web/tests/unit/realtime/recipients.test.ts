// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  ANALYTICS_UPDATED_CHANNEL,
  HEALTH_CONSENT_UPDATED_CHANNEL,
} from "@/lib/realtime/channels";
import { resolveRecipients } from "@/lib/realtime/recipients";

const ANA = "a0000000-0000-4000-8000-000000000301";
const LUIS = "a0000000-0000-4000-8000-000000000302";
const ORG = "a0000000-0000-4000-8000-000000000401";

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

  it("delivers analytics_updated to nobody when orgId or athleteId is missing, non-string, or malformed", async () => {
    const invalidPayloads = [
      {},
      { orgId: ORG },
      { athleteId: ANA },
      { orgId: 123, athleteId: ANA },
      { orgId: ORG, athleteId: 456 },
      { orgId: "not-a-uuid", athleteId: ANA },
      { orgId: ORG, athleteId: "not-a-uuid" },
    ];
    for (const payload of invalidPayloads) {
      const canReceive = await resolveRecipients({
        channel: ANALYTICS_UPDATED_CHANNEL,
        payload: payload as Record<string, string | number>,
      });
      expect(canReceive(ANA)).toBe(false);
      expect(canReceive(LUIS)).toBe(false);
    }
  });

  it("delivers health_consent_updated to nobody when athleteId is missing, non-string, or malformed", async () => {
    const invalidPayloads = [{}, { athleteId: 123 }, { athleteId: "not-a-uuid" }];
    for (const payload of invalidPayloads) {
      const canReceive = await resolveRecipients({
        channel: HEALTH_CONSENT_UPDATED_CHANNEL,
        payload: payload as Record<string, string | number>,
      });
      expect(canReceive(ANA)).toBe(false);
      expect(canReceive(LUIS)).toBe(false);
    }
  });
});
