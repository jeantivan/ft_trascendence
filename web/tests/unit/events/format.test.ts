import { describe, expect, it } from "vitest";
import { formatEventTime, formatTemplateSessionLabel } from "@/components/events/format";

// The expected texts are worked out by hand from each zone's offset, never with Intl:
// a test that formats the same way as the code could never disagree with it
describe("formatEventTime", () => {
  // Madrid in winter is UTC+1: 08:30 UTC is 09:30 on the club's clock
  it("writes the time on Madrid's winter clock", () => {
    expect(formatEventTime(new Date("2026-12-13T08:30:00.000Z"), "Europe/Madrid")).toBe("dom 13 dic · 09:30");
  });

  // Madrid in summer is UTC+2: the same 09:30 is 07:30 UTC
  it("writes the time on Madrid's summer clock", () => {
    expect(formatEventTime(new Date("2026-06-13T07:30:00.000Z"), "Europe/Madrid")).toBe("sáb 13 jun · 09:30");
  });

  // The Canaries in winter are UTC+0: another club's zone, not always Madrid's
  it("writes the time on the club's own clock, not Madrid's", () => {
    expect(formatEventTime(new Date("2026-12-13T09:30:00.000Z"), "Atlantic/Canary")).toBe("dom 13 dic · 09:30");
  });
});

describe("formatTemplateSessionLabel", () => {
  // A Session starts at midnight on the club's clock: 9 Dec in Madrid is 8 Dec 23:00 UTC,
  // so a label written in UTC would show the day before
  it("writes the club's day, the type and the Group", () => {
    const session = { scheduledAt: new Date("2026-12-08T23:00:00.000Z"), sessionType: "rodaje" as const, groupName: "Grupo Norte" };

    expect(formatTemplateSessionLabel(session, "Europe/Madrid")).toBe("mié 9 dic · Rodaje · Grupo Norte");
  });

  // A deleted Group leaves its Sessions with logs or an Event without a group (#310)
  it("leaves the Group out when it was deleted", () => {
    const session = { scheduledAt: new Date("2026-12-08T23:00:00.000Z"), sessionType: "tirada_larga" as const, groupName: null };

    expect(formatTemplateSessionLabel(session, "Europe/Madrid")).toBe("mié 9 dic · Tirada larga");
  });
});
