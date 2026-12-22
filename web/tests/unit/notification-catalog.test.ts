// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  ACCOUNT_NICK_UPDATED,
  ACCOUNT_ROLE_CHANGED,
  ACCOUNT_UNBLOCKED,
  CLUB_MANAGER_ADDED,
  CLUB_MANAGER_REMOVED,
  MANAGER_ASSIGNED,
  MANAGER_REMOVED,
  MANDATORY_TYPES,
  ORGANIZATION_CREATED,
  ORGANIZATION_UPDATED,
  notificationText,
} from "@/lib/notifications/catalog";

describe("notification catalog (#444)", () => {
  const newTypes = [
    ORGANIZATION_CREATED,
    ORGANIZATION_UPDATED,
    MANAGER_ASSIGNED,
    CLUB_MANAGER_ADDED,
    MANAGER_REMOVED,
    CLUB_MANAGER_REMOVED,
    ACCOUNT_ROLE_CHANGED,
    ACCOUNT_NICK_UPDATED,
    ACCOUNT_UNBLOCKED,
  ];

  it("defines specific Spanish text for every organization and admin account notification type", () => {
    for (const type of newTypes) {
      const text = notificationText(type);
      expect(text).not.toBe("Aviso de StrideSync");
      expect(text.length).toBeGreaterThan(0);
    }
  });

  it("marks every new type as optional (mandatory: false)", () => {
    for (const type of newTypes) {
      expect(MANDATORY_TYPES).not.toContain(type);
    }
  });
});
