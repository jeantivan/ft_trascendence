import { describe, expect, it } from "vitest";
import { REQUEST_STATUS, formatDate } from "@/components/club/request-status";

describe("REQUEST_STATUS", () => {
  it("maps every request status to its label and badge variant", () => {
    expect(REQUEST_STATUS).toEqual({
      pending: { label: "Pendiente", variant: "info" },
      accepted: { label: "Aceptada", variant: "success" },
      rejected: { label: "Rechazada", variant: "destructive" },
      revoked: { label: "Retirada", variant: "neutral" },
    });
  });
});

describe("formatDate", () => {
  it("formats dates in dd/mm/yyyy using Europe/Madrid", () => {
    // 23:30 UTC on Nov 24 is already Nov 25 00:30 in Europe/Madrid (UTC+1 in winter)
    expect(formatDate(new Date("2026-11-24T23:30:00Z"))).toBe("25/11/2026");
  });
});
