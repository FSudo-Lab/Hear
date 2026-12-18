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

/** Every table that holds one company's data (H-028). */
const TABLES = [
  "locations",
  "departments",
  "categories",
  "sources",
  "positions",
  "profiles",
  "profile_signatures",
  "invitations",
  "company_settings",
  "audit_log",
  "coc_versions",
  "coc_draft",
  "cases",
  "case_participants",
  "case_documents",
  "case_evidence",
  "case_messages",
  "case_log",
  "notifications",
  "terms_versions",
  "case_invites",
];

async function counts(db: Awaited<ReturnType<typeof openDb>>) {
  const out: Record<string, number> = {};
  for (const t of TABLES)
    out[t] = (await db.sql<{ n: number }>(`select count(*)::int as n from public.${t}`))[0]!.n;
  return out;
}

describe("companies (H-028.1)", () => {
  it("moves every existing row into FSudo Lab without changing counts", async () => {
    const db = await openDb({ until: "20261221000000" });
    await db.seedAccounts();
    const before = await counts(db);
    await db.migrate("20261223000000");
    expect(await counts(db)).toEqual(before);
    expect(await db.sql("select name, code, status::text as status from public.companies")).toEqual(
      [{ name: "FSudo Lab", code: "FSUDO", status: "active" }],
    );
    for (const t of TABLES)
      expect(
        await db.sql(`select count(*)::int as n from public.${t} where company_id is null`),
      ).toEqual([{ n: 0 }]);
  }, 60_000);

  it("gives rows written without a signed-in user the only company", async () => {
    const db = await openDb();
    await db.sql("insert into public.locations (name) values ('Iloilo branch')");
    expect(
      await db.sql(
        "select c.code from public.locations l join public.companies c on c.id = l.company_id where l.name = 'Iloilo branch'",
      ),
    ).toEqual([{ code: "FSUDO" }]);
  }, 60_000);

  it("refuses a second company", async () => {
    const db = await openDb();
    await expect(
      db.sql("insert into public.companies (name, code) values ('Other Inc', 'OTHER')"),
    ).rejects.toThrow("Only one company is allowed until H-028.4.");
  }, 60_000);

  it("treats people in a suspended company as signed out", async () => {
    const db = await openDb();
    await db.seedAccounts();
    const hr = await db.userId("hr@demo.com");
    await db.sql("update public.companies set status = 'suspended'");
    expect(
      await db.as(
        hr,
        "select public.my_role() as r, public.is_active_user() as a, public.my_company_id() as c",
      ),
    ).toEqual([{ r: null, a: false, c: null }]);
    expect(await db.as(hr, "select count(*)::int as n from public.cases")).toEqual([{ n: 0 }]);
  }, 60_000);

  it("lets people read only their own company row", async () => {
    const db = await openDb();
    await db.seedAccounts();
    const ethan = await db.userId("ethan@demo.com");
    expect(await db.as(ethan, "select code from public.companies")).toEqual([{ code: "FSUDO" }]);
    await expect(
      db.as(ethan, "insert into public.companies (name, code) values ('X Co', 'XCO')"),
    ).rejects.toThrow();
  }, 60_000);
});
