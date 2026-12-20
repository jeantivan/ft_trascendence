import { describe, expect, it } from "vitest";
import { hasPrismaCode } from "@/lib/prisma-errors";

describe("hasPrismaCode", () => {
  it("is true for an error with that code", () => {
    expect(hasPrismaCode(Object.assign(new Error("Unique constraint failed"), { code: "P2002" }), "P2002")).toBe(true);
  });

  it.each([
    ["an error with another code", Object.assign(new Error("Not found"), { code: "P2025" })],
    ["an error without a code", new Error("P2002")],
    ["an object whose code is not a text", { code: 2002 }],
    ["a text", "P2002"],
    ["null", null],
    ["undefined", undefined],
  ])("is false for %s", (_case, error) => {
    expect(hasPrismaCode(error, "P2002")).toBe(false);
  });
});
