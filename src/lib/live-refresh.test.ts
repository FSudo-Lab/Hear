import { describe, expect, it } from "vitest";
import { isReferenceQuery } from "./live-refresh";

describe("isReferenceQuery", () => {
  it("is true for settings-like data that case activity does not change", () => {
    for (const key of [
      ["u1", "ref", "all"],
      ["u1", "terms"],
      ["u1", "coc"],
      ["u1", "coc-draft"],
      ["u1", "company-settings"],
      ["u1", "chat-file", "p"],
    ])
      expect(isReferenceQuery(key)).toBe(true);
  });

  it("is false for what other people's actions change", () => {
    for (const key of [
      ["u1", "case", "c1"],
      ["u1", "messages", "c1", "group"],
      ["u1", "dashboard"],
      ["u1", "cases", {}],
    ])
      expect(isReferenceQuery(key)).toBe(false);
  });
});
