import { describe, expect, it } from "vitest";
import { dmAccess } from "@/lib/social/dm-access";

// The rules of a DM (#155): read = one of its two participants, also after the
// Contact is deleted (#34). Write = the same, plus removedAt null and the Contact
// still accepted (the other deleting their account leaves removedAt null: note of #399)
const ACTIVE = { removedAt: null };
const REMOVED = { removedAt: new Date("2026-12-01T10:00:00Z") };

describe("dmAccess (#155)", () => {
  it("lets both Contacts write", () => {
    expect(dmAccess({ participant: ACTIVE, contactAccepted: true })).toBe("write");
  });
  it("leaves the history read only once the Contact is deleted", () => {
    expect(dmAccess({ participant: REMOVED, contactAccepted: false })).toBe("read");
  });
  it("is read only with no removedAt if they are no longer Contacts", () => {
    expect(dmAccess({ participant: ACTIVE, contactAccepted: false })).toBe("read");
  });
  it("is read only with removedAt even if the Contact row says accepted", () => {
    expect(dmAccess({ participant: REMOVED, contactAccepted: true })).toBe("read");
  });
  it("gives no access to anyone who is not one of the two, Manager or Admin too", () => {
    expect(dmAccess({ participant: null, contactAccepted: false })).toBe("none");
    expect(dmAccess({ participant: null, contactAccepted: true })).toBe("none");
  });
});
