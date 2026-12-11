import { describe, expect, it } from "vitest";
import { deleteEventMessageSchema, postEventMessageSchema } from "@/lib/events/schemas";

const EVENT_ID = "00000000-0000-4000-8000-000000000337";

describe("Event chat Zod schemas (#337)", () => {
  it("trims the message and accepts up to 2000 characters", () => {
    expect(postEventMessageSchema.parse({ eventId: EVENT_ID, body: "  Hola  " }).body).toBe("Hola");
    expect(postEventMessageSchema.safeParse({ eventId: EVENT_ID, body: "a".repeat(2000) }).success).toBe(true);
  });
  it("refuses an empty message, only spaces, or more than 2000 characters", () => {
    expect(postEventMessageSchema.safeParse({ eventId: EVENT_ID, body: "" }).success).toBe(false);
    expect(postEventMessageSchema.safeParse({ eventId: EVENT_ID, body: "   " }).success).toBe(false);
    expect(postEventMessageSchema.safeParse({ eventId: EVENT_ID, body: "a".repeat(2001) }).success).toBe(false);
  });
  it("turns the message id into a bigint and refuses what is not a positive whole number", () => {
    expect(deleteEventMessageSchema.parse({ eventId: EVENT_ID, messageId: "42" }).messageId).toBe(BigInt(42));
    for (const messageId of ["0", "-1", "1.5", "abc", "", "1".repeat(19)]) {
      expect(deleteEventMessageSchema.safeParse({ eventId: EVENT_ID, messageId }).success).toBe(false);
    }
  });
});
