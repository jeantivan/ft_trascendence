// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  ACCOUNT_NICK_UPDATED,
  ACCOUNT_ROLE_CHANGED,
  ACCOUNT_UNBLOCKED,
  CLUB_GROUP_MEMBER_ADDED,
  CLUB_GROUP_MEMBER_REMOVED,
  CLUB_MANAGER_ADDED,
  CLUB_MANAGER_REMOVED,
  CLUB_RESOURCE_CREATED,
  CLUB_RESOURCE_DELETED,
  EVENT_CREATED,
  GROUP_CREATED,
  GROUP_DELETED,
  GROUP_MEMBER_ADDED,
  GROUP_MEMBER_REMOVED,
  GROUP_UPDATED,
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

describe("notification catalog (#443)", () => {
  const newTypes = [
    EVENT_CREATED,
    GROUP_CREATED,
    GROUP_UPDATED,
    GROUP_DELETED,
    GROUP_MEMBER_ADDED,
    GROUP_MEMBER_REMOVED,
    CLUB_GROUP_MEMBER_ADDED,
    CLUB_GROUP_MEMBER_REMOVED,
    CLUB_RESOURCE_CREATED,
    CLUB_RESOURCE_DELETED,
  ];

  it("defines specific Spanish text for every Event, Group and Club Resource notification type", () => {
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

  // The text only sees the type: the Athlete and the other Managers need one type each
  it("gives the Athlete and the other Managers different texts when an Athlete joins or leaves a Group", () => {
    expect(notificationText(GROUP_MEMBER_ADDED)).not.toBe(notificationText(CLUB_GROUP_MEMBER_ADDED));
    expect(notificationText(GROUP_MEMBER_REMOVED)).not.toBe(notificationText(CLUB_GROUP_MEMBER_REMOVED));
  });
});
