import { describe, expect, it } from "vitest";
import { compareManagersFirst } from "@/lib/org/member-order";

describe("compareManagersFirst", () => {
  it("places managers before athletes and preserves relative order on ties", () => {
    const members = [
      { id: "a1", role: "athlete" as const },
      { id: "m1", role: "manager" as const },
      { id: "a2", role: "athlete" as const },
      { id: "m2", role: "manager" as const },
    ];

    expect([...members].sort(compareManagersFirst).map((m) => m.id)).toEqual(["m1", "m2", "a1", "a2"]);
  });
});
