import { describe, expect, it } from "vitest";
import {
  caseReturnPath,
  caseSignInSearch,
  rememberCaseInvite,
  storedCaseInvite,
  storedCaseReturn,
  tourShouldWait,
} from "./safe-redirect";

describe("case sign-in return", () => {
  it("keeps the invite token beside the case path", () => {
    expect(caseSignInSearch("/cases/c1?invite=ABCDEFGHJK")).toEqual({
      redirect: "/cases/c1",
      invite: "ABCDEFGHJK",
    });
    expect(caseReturnPath("/cases/c1?invite=ABCDEFGHJK")).toBe("/cases/c1?invite=ABCDEFGHJK");
  });

  it("drops anything that is not a case link", () => {
    expect(caseSignInSearch("/dashboard")).toBeUndefined();
    expect(caseSignInSearch("//evil.example/cases/c1")).toBeUndefined();
    expect(caseSignInSearch("/cases/c1?invite=bad")).toEqual({ redirect: "/cases/c1" });
  });

  it("keeps the invite in this tab when the address bar loses it", () => {
    sessionStorage.clear();
    rememberCaseInvite("/cases/c1?invite=ABCDEFGHJK");
    expect(storedCaseInvite("c1")).toBe("ABCDEFGHJK");
    expect(storedCaseInvite("c2")).toBeUndefined();
    expect(storedCaseReturn()).toEqual({
      redirect: "/cases/c1",
      invite: "ABCDEFGHJK",
    });
    expect(tourShouldWait("/dashboard")).toBe(true);
    sessionStorage.clear();
    expect(tourShouldWait("/dashboard")).toBe(false);
    expect(tourShouldWait("/cases/c1?invite=ABCDEFGHJK")).toBe(true);
  });
});
