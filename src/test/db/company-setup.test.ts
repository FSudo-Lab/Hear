// @vitest-environment node
// H-028.4: companies and their first accounts, created in the SQL Editor.
import { beforeAll, describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./harness";

let db: TestDb;
const admins: Record<string, string> = {};
const temps: Record<string, string> = {};
const COMPANIES = [
  ["First Client", "ONE", "admin@one.test"],
  ["Second Client", "TWO", "admin@two.test"],
  ["Third Client", "THREE", "admin@three.test"],
] as const;

beforeAll(async () => {
  db = await openDb();
  await db.seedAccounts();
  for (const [name, code, email] of COMPANIES) {
    await db.sql("select public.setup_company($1, $2)", [name, code]);
    const [r] = await db.sql<{ t: string }>(
      "select public.setup_company_account($1, $2, $3) as t",
      [code, `${name} Admin`, email],
    );
    temps[code] = r!.t;
    admins[code] = await db.userId(email);
  }
}, 120_000);

describe("setting up companies (H-028.4)", () => {
  it("gives three companies three different System Admins, each in their own company", async () => {
    expect(
      await db.sql(
        `select c.code, p.email, p.role::text as role, p.user_code, p.must_change_password as must
         from public.profiles p join public.companies c on c.id = p.company_id
         where p.id = any ($1::uuid[]) order by c.code`,
        [Object.values(admins)],
      ),
    ).toEqual([
      { code: "ONE", email: "admin@one.test", role: "admin", user_code: "ADM-0001", must: true },
      {
        code: "THREE",
        email: "admin@three.test",
        role: "admin",
        user_code: "ADM-0001",
        must: true,
      },
      { code: "TWO", email: "admin@two.test", role: "admin", user_code: "ADM-0001", must: true },
    ]);
    expect(new Set(Object.values(temps)).size).toBe(3);
  });

  it("stores the temporary password so that it works, and lets the person replace it", async () => {
    const [ok] = await db.sql<{ ok: boolean }>(
      "select extensions.crypt($1, encrypted_password) = encrypted_password as ok from auth.users where id = $2",
      [temps["ONE"], admins["ONE"]],
    );
    expect(ok!.ok).toBe(true);
    await db.as(admins["ONE"]!, "select public.complete_temporary_password('my-own-password')");
    expect(
      await db.sql("select must_change_password as m from public.profiles where id = $1", [
        admins["ONE"],
      ]),
    ).toEqual([{ m: false }]);
  });

  it("starts each company with options, settings and Terms of its own", async () => {
    for (const [, code] of COMPANIES) {
      const who = admins[code]!;
      const count = async (t: string) =>
        (await db.as<{ n: number }>(who, `select count(*)::int as n from public.${t}`))[0]!.n;
      expect(await count("categories")).toBeGreaterThan(0);
      expect(await count("sources")).toBeGreaterThan(0);
      expect(await count("positions")).toBeGreaterThan(0);
      expect(await count("company_settings")).toBe(1);
      expect(await count("profiles")).toBe(1);
      expect(await count("locations")).toBe(0);
      expect(await db.as(who, "select version from public.get_terms()")).toEqual([{ version: 1 }]);
    }
  });

  it("shows each person the name of their own company only", async () => {
    for (const [name, code] of COMPANIES)
      expect(await db.as(admins[code]!, "select name, code from public.companies")).toEqual([
        { name, code },
      ]);
  });

  it("lets a new company work from start to finish without touching the others", async () => {
    const admin = admins["TWO"]!;
    const invite = async (name: string, email: string, role: string) => {
      await db.as(
        admin,
        "select public.create_account($1, $2, $3::public.hear_role, null, false)",
        [name, email, role],
      );
      return db.userId(email);
    };
    const hr = await invite("Two HR", "hr@two.test", "hr");
    const rey = await invite("Two Reporter", "rey@two.test", "employee");
    const al = await invite("Two Accused", "al@two.test", "employee");
    const pia = await invite("Two Approver", "pia@two.test", "employee");
    await db.as(hr, "select public.set_approver_privilege($1, true)", [pia]);
    await db.as(hr, "select public.save_ref_item('locations', null, 'Main site')");
    const [ref] = await db.as<{ c: string; sub: string; s: string; l: string }>(
      rey,
      `select (select id from public.categories order by name limit 1) as c,
              (select subcategories[1] from public.categories order by name limit 1) as sub,
              (select id from public.sources limit 1) as s, (select id from public.locations) as l`,
    );
    await db.as(
      rey,
      "insert into public.profile_signatures (user_id, data_url) values (auth.uid(), $1)",
      ["data:image/png;base64,iVBORw0KGgo="],
    );
    const [filed] = await db.as<{ r: { id: string } }>(
      rey,
      "select public.submit_report($1::jsonb) as r",
      [
        JSON.stringify({
          accusedId: al,
          categoryId: ref!.c,
          subcategory: ref!.sub,
          severity: "low",
          sourceId: ref!.s,
          locationId: ref!.l,
          departmentId: "other",
          departmentOther: "Warehouse",
          incidentDateFrom: "2026-01-05",
          termsAccepted: true,
          description: "Long enough to be accepted as the description of a report.",
        }),
      ],
    );
    await db.as(pia, "select public.decide_report($1, true, '')", [filed!.r.id]);
    expect(
      await db.sql(
        "select c.code as company, x.assigned_hr_id as hr, x.status::text as status from public.cases x join public.companies c on c.id = x.company_id where x.id = $1",
        [filed!.r.id],
      ),
    ).toEqual([{ company: "TWO", hr, status: "investigation" }]);
    for (const other of [admins["ONE"]!, admins["THREE"]!, await db.userId("hr@demo.com")]) {
      await expect(db.as(other, "select public.get_case($1)", [filed!.r.id])).rejects.toThrow(
        "This case does not exist or you do not have access to it.",
      );
      const [d] = await db.as<{ r: { open: number } }>(other, "select public.get_dashboard() as r");
      expect(d!.r.open).toBe(0);
    }
  });

  it("refuses the same code or email twice, and adds nothing when it does", async () => {
    const n = () =>
      db.sql(
        "select (select count(*) from public.companies)::int as c, (select count(*) from auth.users)::int as u",
      );
    const before = await n();
    await expect(db.sql("select public.setup_company('Again', 'ONE')")).rejects.toThrow();
    await expect(
      db.sql("select public.setup_company_account('TWO', 'Someone', 'ADMIN@one.test')"),
    ).rejects.toThrow("already has an account");
    await expect(
      db.sql("select public.setup_company_account('NOPE', 'Someone', 'x@one.test')"),
    ).rejects.toThrow("There is no company with the code NOPE.");
    expect(await n()).toEqual(before);
  });

  it("cannot be used from the app, by anyone", async () => {
    for (const who of [admins["ONE"]!, await db.userId("admin@demo.com")])
      for (const q of [
        "select public.setup_company('Mine', 'MINE')",
        "select public.setup_company_account('ONE', 'Me Too', 'me@one.test')",
        "insert into public.companies (name, code) values ('Mine', 'MINE')",
      ])
        await expect(db.as(who, q), q).rejects.toThrow(/permission denied/);
    await expect(db.anon("select public.setup_company('Mine', 'MINE')")).rejects.toThrow(
      /permission denied/,
    );
  });

  it("lets only the first company's System Admin switch maintenance for the whole site", async () => {
    await expect(db.as(admins["ONE"]!, "select public.set_site_maintenance(true)")).rejects.toThrow(
      "Maintenance mode covers every company.",
    );
    const demo = await db.userId("admin@demo.com");
    await db.as(demo, "select public.set_site_maintenance(true)");
    await db.as(demo, "select public.set_site_maintenance(false)");
  });

  it("still shows Terms to people who are not signed in", async () => {
    expect(await db.anon("select version from public.get_terms()")).toHaveLength(1);
  });
});
