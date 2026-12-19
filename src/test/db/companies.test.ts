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
    const db = await openDb({ until: "20261222000000" });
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

  it("refuses a second company before H-028.4", async () => {
    const db = await openDb({ until: "20261225000000" });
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

  it("keeps the H-033.1 maintenance rule alongside the company rule", async () => {
    const db = await openDb();
    await db.seedAccounts();
    const hr = await db.userId("hr@demo.com");
    const admin = await db.userId("admin@demo.com");
    await db.sql("update public.site_maintenance set enabled = true");
    const who = "select public.my_role() as r, public.is_active_user() as a";
    expect(await db.as(hr, who)).toEqual([{ r: null, a: false }]);
    expect(await db.as(admin, who)).toEqual([{ r: "admin", a: true }]);
    await db.sql("update public.companies set status = 'suspended'");
    expect(await db.as(admin, who)).toEqual([{ r: null, a: false }]);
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

/** The auth.users insert Supabase sign-up makes; handle_new_user() runs on it. */
function insertAuthUser(email: string, meta: Record<string, string>) {
  const json = JSON.stringify({ name: "Test Person", ...meta }).replace(/'/g, "''");
  return `insert into auth.users (id, email, raw_user_meta_data)
          values (gen_random_uuid(), '${email}', '${json}'::jsonb)`;
}

describe("invite-only sign-up (H-028.1)", () => {
  it("refuses an account without an invitation", async () => {
    const db = await openDb();
    await expect(db.sql(insertAuthUser("x@acme.test", {}))).rejects.toThrow(
      "Ask your HR team for an invitation.",
    );
  }, 60_000);

  it("creates an account from an invitation sent before the migration, in that company", async () => {
    const db = await openDb({ until: "20261222000000" });
    const [inv] = await db.sql<{ token: string }>(
      "insert into public.invitations (email, name, role) values ('old@acme.test', 'Old Invite', 'hr') returning token",
    );
    await db.migrate("20261223000000");
    await db.sql(insertAuthUser("old@acme.test", { invite_token: inv!.token }));
    expect(
      await db.sql(
        "select p.role::text as role, c.code from public.profiles p join public.companies c on c.id = p.company_id where p.email = 'old@acme.test'",
      ),
    ).toEqual([{ role: "hr", code: "FSUDO" }]);
  }, 60_000);

  it("still lets HR add an account with a temporary password, in HR's company", async () => {
    const db = await openDb();
    await db.seedAccounts();
    const hr = await db.userId("hr@demo.com");
    await db.as(
      hr,
      "select public.create_account('New Person', 'new@acme.test', 'employee', null, false)",
    );
    expect(
      await db.sql(
        "select c.code from public.profiles p join public.companies c on c.id = p.company_id where p.email = 'new@acme.test'",
      ),
    ).toEqual([{ code: "FSUDO" }]);
  }, 60_000);

  it("runs the demo accounts seed under invite-only sign-up", async () => {
    const db = await openDb();
    await db.seedAccounts();
    expect(await db.sql("select count(*)::int as n from public.profiles")).toEqual([{ n: 8 }]);
  }, 60_000);
});

describe("company_id is set by the server (H-028.1 review)", () => {
  const PNG = "data:image/png;base64,iVBORw0KGgo=";

  it("refuses moving a record to another company", async () => {
    const db = await openDb();
    await db.seedAccounts();
    const ethan = await db.userId("ethan@demo.com");
    await expect(
      db.as(
        ethan,
        "update public.profiles set company_id = gen_random_uuid() where id = auth.uid()",
      ),
    ).rejects.toThrow("The company of a record cannot be changed.");
  }, 60_000);

  it("refuses a company sent by a signed-in user, and fills it in when left out", async () => {
    const db = await openDb();
    await db.seedAccounts();
    const ethan = await db.userId("ethan@demo.com");
    await expect(
      db.as(
        ethan,
        `insert into public.profile_signatures (user_id, data_url, company_id)
         values (auth.uid(), '${PNG}', gen_random_uuid())`,
      ),
    ).rejects.toThrow("The company is set by the server.");
    await db.as(
      ethan,
      `insert into public.profile_signatures (user_id, data_url) values (auth.uid(), '${PNG}')`,
    );
    expect(
      await db.sql(
        "select c.code from public.profile_signatures s join public.companies c on c.id = s.company_id",
      ),
    ).toEqual([{ code: "FSUDO" }]);
  }, 60_000);
});
