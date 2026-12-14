import { describe, expect, it } from "vitest";
import { chooseDemoDb } from "./demo-sync";

describe("shared demo database", () => {
  it("keeps the copy with more changes", () => {
    const older = JSON.stringify({ rev: 2, users: [] });
    const newer = JSON.stringify({ rev: 9, users: [{ id: "u1" }] });
    expect(chooseDemoDb(older, newer)).toEqual({ db: newer, upload: false });
    expect(chooseDemoDb(newer, older)).toEqual({ db: newer, upload: true });
  });

  it("uploads this browser when the server has nothing yet", () => {
    const local = JSON.stringify({ rev: 4 });
    expect(chooseDemoDb(local, null)).toEqual({ db: local, upload: true });
    expect(chooseDemoDb(null, null)).toEqual({ db: null, upload: false });
  });
});
