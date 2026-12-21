import { describe, expect, it } from "vitest";
import { repeatReported } from "@/lib/repeat-reports";
import type { CaseSummary } from "@/lib/types";

const c = (accusedName: string, status: CaseSummary["status"]) =>
  ({ accusedName, status }) as CaseSummary;

describe("repeatReported", () => {
  it("lists people in two or more reports, rejected ones left out", () => {
    expect(
      repeatReported([
        c("Ana", "investigation"),
        c("Ana", "closed"),
        c("Ben", "pending_approval"),
        c("Ben", "rejected"),
        c("Cy", "closed"),
        c("Cy", "closed"),
        c("Cy", "nte_issued"),
      ]),
    ).toEqual([
      { name: "Cy", reports: 3, open: 1 },
      { name: "Ana", reports: 2, open: 1 },
    ]);
  });
});
