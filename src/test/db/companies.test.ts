// @vitest-environment node
// H-028.1: database tests run every migration in a throwaway local Postgres (PGlite), never Supabase.
import { describe, expect, it } from "vitest";
import { openDb } from "./harness";

describe("local database harness", () => {
  it("runs every migration and applies row-level security as a signed-in user", async () => {
    const db = await openDb();
    await db.seedAccounts();
    const ethan = await db.userId("ethan@demo.com");
    expect(await db.as(ethan, "select public.my_role() as r")).toEqual([{ r: "employee" }]);
    expect(await db.as(ethan, "select count(*)::int as n from public.profiles")).toEqual([
      { n: 1 },
    ]);
  }, 60_000);
});
