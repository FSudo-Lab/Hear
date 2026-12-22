// @vitest-environment node
// H-028.2: nobody in company A can see, search, count, open or change anything in company B.
// The lists of tables and functions are read from the database, so a new one without a
// company check (or without an entry here) fails.
import { beforeAll, describe, expect, it } from "vitest";
import { openDb } from "./harness";
import { addPerson, MARK, ROLES, twoCompanies, type TwoCompanies } from "./two-companies";

let t: TwoCompanies;
let bSecrets: string[];

/** Every id, code and token in company B, plus the marker in all of its text. */
async function secretsOfB() {
  const { db, b } = t;
  const ids = await db.sql<{ id: string }>(
    [
      "profiles",
      "cases",
      "case_documents",
      "case_evidence",
      "case_messages",
      "case_log",
      "notifications",
      "case_invites",
      "invitations",
      "locations",
      "departments",
      "categories",
      "sources",
      "positions",
      "audit_log",
    ]
      .map((x) => `select id::text as id from public.${x} where company_id = '${b.id}'`)
      .join(" union all "),
  );
  return [
    MARK,
    MARK.toLowerCase(),
    b.id,
    b.caseCode,
    b.ids.caseInviteToken,
    b.ids.invitationToken,
    ...ids.map((r) => r.id),
  ];
}
const leaks = (value: unknown, given: unknown[] = []) => {
  const text = JSON.stringify(value) ?? "";
  // An id the caller typed in may be echoed back; anything else from company B is a leak.
  const typed = JSON.stringify(given);
  return bSecrets.filter((s) => text.includes(s) && !typed.includes(s));
};

const companyTables = () =>
  t.db.sql<{ name: string }>(
    `select c.relname as name from pg_class c join pg_attribute a on a.attrelid = c.oid
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attname = 'company_id'
     order by 1`,
  );

/** Everything company B owns, to prove nobody in company A changed it. */
async function snapshotOfB() {
  const out: Record<string, unknown> = {};
  for (const { name } of await companyTables())
    out[name] = await t.db.sql(
      `select to_jsonb(x) as r from public.${name} x where company_id = '${t.b.id}' order by to_jsonb(x)::text`,
    );
  return out;
}

beforeAll(async () => {
  t = await twoCompanies();
  bSecrets = await secretsOfB();
}, 120_000);

describe("numbering of versions (H-028.2)", () => {
  it("counts versions per company", async () => {
    const { db, a } = t;
    const max = async (table: string) =>
      (
        await db.sql<{ v: number }>(
          `select max(version) as v from public.${table} where company_id = $1`,
          [a.id],
        )
      )[0]!.v;
    const terms = await max("terms_versions");
    const [made] = await db.as<{ version: number }>(
      a.users.hr,
      "select version from public.publish_terms($1::jsonb)",
      [
        JSON.stringify([
          { id: "x", title: "Newer terms", body: "Twenty-something characters here." },
        ]),
      ],
    );
    expect(made!.version).toBe(terms + 1);
    expect(await db.as(a.users.other, "select version from public.get_terms()")).toEqual([
      { version: terms + 1 },
    ]);
    await db.as(a.users.other, "select public.accept_terms()");
    const late = await addPerson(db, a.id, {
      name: "Late Joiner",
      email: "late@alpha.test",
      role: "employee",
    });
    for (const who of [a.users.other, late])
      expect(
        await db.sql("select terms_accepted_version as v from public.profiles where id = $1", [
          who,
        ]),
      ).toEqual([{ v: terms + 1 }]);
    const coc = await max("coc_versions");
    const [draft] = await db.as<{ r: { basedOnVersion: number } }>(
      a.users.hr,
      "select public.save_coc_draft($1::jsonb) as r",
      [JSON.stringify([{ id: "s1", number: "1", title: "T", content: "C" }])],
    );
    expect(draft!.r.basedOnVersion).toBe(coc);
  });
});

describe("tables (H-028.2)", () => {
  it("gives every table a company, except the two that are not one company's data", async () => {
    const all = await t.db.sql<{ name: string }>(
      "select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1",
    );
    const owned = new Set((await companyTables()).map((x) => x.name));
    expect(all.map((x) => x.name).filter((n) => !owned.has(n))).toEqual([
      "companies",
      "site_maintenance",
    ]);
  });

  it("has a restrictive company policy and row-level security on every company table", async () => {
    const guarded = await t.db.sql<{ name: string }>(
      `select p.tablename as name from pg_policies p
       join pg_class c on c.relname = p.tablename and c.relnamespace = 'public'::regnamespace
       where p.schemaname = 'public' and p.policyname = 'own company' and p.permissive = 'RESTRICTIVE'
         and p.cmd = 'ALL' and c.relrowsecurity
       order by 1`,
    );
    expect(guarded).toEqual(await companyTables());
  });

  it("returns no company B row to anyone in company A, or to someone not signed in", async () => {
    for (const { name } of await companyTables()) {
      for (const role of ROLES) {
        const rows = await t.db.as(t.a.users[role], `select * from public.${name}`).catch(() => []);
        expect(leaks(rows), `${name} as ${role}`).toEqual([]);
      }
      const rows = await t.db.anon(`select * from public.${name}`).catch(() => []);
      expect(rows, `${name} not signed in`).toEqual([]);
    }
  }, 60_000);

  it("would notice a leak: company B's own HR does see the marker", async () => {
    const rows = await t.db.as(t.b.users.hr, "select * from public.locations");
    expect(leaks(rows).length).toBeGreaterThan(0);
  });

  it("changes no company B row, whatever company A tries", async () => {
    const before = await snapshotOfB();
    for (const { name } of await companyTables())
      for (const role of ROLES) {
        const q = (s: string) => t.db.as(t.a.users[role], s).catch(() => []);
        await q(`update public.${name} set company_id = company_id where company_id = '${t.b.id}'`);
        await q(`delete from public.${name} where company_id = '${t.b.id}'`);
      }
    await t.db
      .as(t.a.users.admin, "update public.profiles set name = 'Changed' where id = $1", [
        t.b.users.other,
      ])
      .catch(() => []);
    expect(await snapshotOfB()).toEqual(before);
  }, 60_000);
});

describe("links between rows (H-028.2)", () => {
  it("includes the company in every foreign key between company tables", async () => {
    const loose = await t.db.sql<{ c: string }>(
      `select k.conrelid::regclass || '.' || k.conname as c
       from pg_constraint k
       where k.contype = 'f' and k.connamespace = 'public'::regnamespace
         and exists (select 1 from pg_attribute a where a.attrelid = k.confrelid and a.attname = 'company_id')
         and not exists (select 1 from pg_attribute a where a.attrelid = k.conrelid
                         and a.attname = 'company_id' and a.attnum = any (k.conkey))
       order by 1`,
    );
    expect(loose).toEqual([]);
  });

  it("refuses a case that names a person or place from another company, even from the SQL Editor", async () => {
    for (const [column, value] of [
      ["accused_id", t.b.users.accused],
      ["assigned_hr_id", t.b.users.hr],
      ["approver_id", t.b.users.approver],
      ["location_id", t.b.ids.location],
      ["department_id", t.b.ids.department],
      ["category_id", t.b.ids.category],
      ["source_id", t.b.ids.source],
    ])
      await expect(
        t.db.sql(`update public.cases set ${column} = $1 where id = $2`, [value, t.a.caseId]),
        column,
      ).rejects.toThrow(/foreign key/);
  });

  it("clears only the person when an account is removed, never the company", async () => {
    const gone = await addPerson(t.db, t.a.id, {
      name: "Gone Soon",
      email: "gone@alpha.test",
      role: "employee",
    });
    await t.db.as(gone, "select public.record_activity('Updated profile details')");
    await t.db.sql("delete from auth.users where id = $1", [gone]);
    const rows = await t.db.sql(
      "select actor_id, company_id from public.audit_log where action = 'Updated profile details' and company_id = $1",
      [t.a.id],
    );
    expect(rows).toEqual([{ actor_id: null, company_id: t.a.id }]);
  });
});

/** How company A attacks each function it may call: company B's ids wherever an id goes. */
const ATTACKS: Record<string, (x: TwoCompanies) => unknown[][]> = {
  accept_case_invite: ({ b }) => [[b.ids.caseInviteToken]],
  accept_terms: () => [[]],
  // H-029: AI status and settings are always the caller's own company.
  ai_status: () => [[]],
  add_evidence_files: ({ a, b }) => {
    const f = (path: string) =>
      JSON.stringify([{ path, name: "x.png", mime: "image/png", size: 1 }]);
    return [
      [b.caseId, f(b.evidencePath), false],
      [a.caseId, f(b.evidencePath), false],
    ];
  },
  add_participant: ({ a, b }) => [
    [b.caseId, a.users.other],
    [a.caseId, b.users.other],
  ],
  can_open_evidence_object: ({ b }) => [[b.evidencePath], [`${b.caseId}/x.png`]],
  can_use_chat_object: ({ b }) => [
    [`${b.caseId}/group/x.png`, false],
    [`${b.caseId}/private/x.png`, true],
  ],
  // Only FSudo's System Admin (company A's) may add a company; it is a new one, never company B.
  create_company: () => [["Gamma Trading", "hr@gamma.test", ""]],
  can_upload_evidence_object: ({ b }) => [[`${b.id}/${b.caseId}/x.png`], [`${b.caseId}/x.png`]],
  can_view_case: ({ b }) => [[b.caseId]],
  coc_source_path: () => [[]],
  complete_temporary_password: () => [["hear-new-password"]],
  count_pending_approvals: ({ b }) => [[b.users.approver]],
  create_account: ({ b }) => [
    ["New Person", "pending@betaonly.test", "employee", b.ids.department, false],
    ["New Person", "oz@betaonly.test", "employee", null, false],
  ],
  decide_document: ({ b }) => [[b.ids.document, true, "", false]],
  decide_report: ({ b }) => [[b.caseId, true, ""]],
  default_company_id: () => [[]],
  discard_coc_draft: () => [[]],
  email_to_send: ({ b }) => [
    ["account", "oz@betaonly.test"],
    ["case", b.ids.caseInviteToken],
    ["reported", b.caseCode],
  ],
  export_case_rows: ({ b }) => [[[b.caseId]]],
  get_case: ({ b }) => [[b.caseId]],
  get_case_invite: ({ b }) => [[b.ids.caseInviteToken]],
  get_coc: () => [[]],
  get_coc_draft: () => [[]],
  get_dashboard: () => [[]],
  get_recent_activity: () => [[]],
  get_stats: ({ b }) => [
    [null, null, null],
    [null, null, b.ids.category],
  ],
  get_terms: () => [[]],
  invite_to_case: ({ a, b }) => [
    [b.caseId, a.users.other, null, "witness"],
    [a.caseId, b.users.other, null, "witness"],
    [a.caseId, null, "oz@betaonly.test", "witness"],
  ],
  invite_user: ({ b }) => [
    ["X Person", "oz@betaonly.test", "employee", null, false],
    ["X Person", "x1@alpha.test", "employee", b.ids.department, false],
  ],
  is_active_user: () => [[]],
  is_admin: () => [[]],
  is_case_staff: ({ b }) => [[b.caseId]],
  is_hr: () => [[]],
  is_tagged_approver: () => [[]],
  list_activity_log: () => [["all"]],
  list_approvers: () => [[]],
  list_case_invites: ({ b }) => [[b.caseId]],
  list_cases: () => [[]],
  list_evidence: ({ b }) => [[b.caseId]],
  list_messages: ({ b }) => [
    [b.caseId, "private"],
    [b.caseId, "group"],
  ],
  list_people: () => [[]],
  maintenance_access_allowed: () => [[]],
  maintenance_enabled: () => [[]],
  my_company_id: () => [[]],
  my_pending_case_invites: () => [[]],
  my_role: () => [[]],
  open_evidence: ({ b }) => [[b.ids.evidence]],
  proceed_without_explanation: ({ b }) => [[b.caseId]],
  publish_coc: () => [[]],
  publish_terms: () => [
    [JSON.stringify([{ id: "x", title: "New terms", body: "Twenty characters or more." }])],
  ],
  record_activity: () => [["Updated profile details"]],
  remove_case_invite: ({ b }) => [[b.ids.caseInvite]],
  remove_participant: ({ b }) => [[b.caseId, b.users.other]],
  save_coc_draft: () => [[JSON.stringify([{ id: "s1", number: "1", title: "T", content: "C" }])]],
  save_coc_import: ({ b }) => [
    [
      JSON.stringify([{ id: "s1", number: "1", title: "T", content: "C" }]),
      JSON.stringify({ path: b.cocPath }),
    ],
  ],
  save_document: ({ b }) => [[b.caseId, "nte", "{}", false, false, false]],
  save_ref_item: ({ b }) =>
    (["categories", "departments", "locations", "sources", "positions"] as const).map((k) => [
      k,
      b.ids[
        (
          {
            categories: "category",
            departments: "department",
            locations: "location",
            sources: "source",
            positions: "position",
          } as const
        )[k]
      ],
      "Taken over",
      null,
    ]),
  // FSudo's System Admin sees every company by design (Hear revisions #24); see PLATFORM_WIDE.
  list_companies: () => [[]],
  send_message: ({ b }) => [
    [b.caseId, "private", "hello"],
    [b.caseId, "group", "hello"],
  ],
  set_approver_privilege: ({ b }) => [[b.users.other, true]],
  set_ref_active: ({ b }) => [
    ["locations", b.ids.location, false],
    ["categories", b.ids.category, false],
  ],
  // Maintenance covers the whole site, so no id of company B goes in. Only the first company may (H-028.4).
  set_site_maintenance: () => [[false, null, null]],
  submit_report: ({ a, b }) => {
    const base = {
      accusedId: a.users.accused,
      categoryId: a.ids.category,
      subcategory: "Cash",
      severity: "low",
      sourceId: a.ids.source,
      locationId: a.ids.location,
      departmentId: a.ids.department,
      incidentDateFrom: "2026-01-05",
      termsAccepted: true,
      description: "Long enough to be accepted as the description of a report.",
    };
    return [
      { accusedId: b.users.accused },
      { categoryId: b.ids.category },
      { sourceId: b.ids.source },
      { locationId: b.ids.location },
      { departmentId: b.ids.department },
      { involvedIds: [b.users.other] },
      { people: [{ employeeId: b.users.other, role: "witness" }] },
    ].map((x) => [JSON.stringify({ ...base, ...x })]);
  },
  update_ai_settings: () => [
    [false, 5],
    [true, null],
  ],
  update_company_settings: () => [["shown"]],
  // Public by design: the holder of an invitation link may open it. The token is the secret.
  get_invitation: () => [["not-a-token"]],
};

/** Company A holds FSudo's System Admin, who may list every company (Hear revisions #24). */
const PLATFORM_WIDE = new Set(["list_companies"]);

describe("functions (H-028.2)", () => {
  const callable = () =>
    t.db.sql<{ name: string }>(
      `select distinct p.proname as name from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype
         and has_function_privilege('authenticated', p.oid, 'execute')
         and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
       order by 1`,
    );

  it("has an entry here for every function a signed-in person may call", async () => {
    expect((await callable()).map((f) => f.name)).toEqual(Object.keys(ATTACKS).sort());
  });

  it("neither returns nor changes anything of company B, for every function and role", async () => {
    const before = await snapshotOfB();
    for (const [name, attack] of Object.entries(ATTACKS))
      for (const role of ROLES)
        for (const args of attack(t)) {
          const call = `select * from public.${name}(${args.map((_, i) => `$${i + 1}`).join(", ")})`;
          const result = await t.db
            .as(t.a.users[role], call, args)
            .catch((e: Error) => ({ error: e.message }));
          if (PLATFORM_WIDE.has(name) && role === "admin") continue; // FSudo's System Admin
          expect(leaks(result, args), `${name} as ${role}`).toEqual([]);
        }
    expect(await snapshotOfB()).toEqual(before);
  }, 120_000);

  it("answers about company B exactly as about something that does not exist", async () => {
    // The same attacks, with every id and code of company B replaced by one nobody has.
    const { b } = t;
    const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const swaps = new Map<string, string>([[b.caseCode, "HEAR-00-ZZZZ"]]);
    [
      b.id,
      b.caseId,
      b.ids.document,
      b.ids.evidence,
      b.ids.caseInvite,
      b.ids.category,
      b.ids.department,
      b.ids.location,
      b.ids.source,
      b.ids.position,
      ...Object.values(b.users),
    ].forEach((id, i) => swaps.set(id, uuid(i + 1)));
    swaps.set(b.ids.caseInviteToken, "ZZZZZZZZZZZZZZZZZZZZ");
    swaps.set("oz@betaonly.test", "nobody@nowhere.test");
    swaps.set("betaonly", "nowhere");
    const swap = <T>(v: T): T => {
      let s = JSON.stringify(v);
      for (const [from, to] of swaps) s = s.replaceAll(from, to);
      return JSON.parse(s) as T;
    };
    // One email is one account in all of Hear, so these two must refuse an email already in use.
    const skip = new Set(["create_account", "invite_user"]);
    for (const [name, attack] of Object.entries(ATTACKS)) {
      if (skip.has(name)) continue;
      for (const role of ROLES)
        for (const args of attack(t)) {
          const other = swap(args);
          if (JSON.stringify(other) === JSON.stringify(args)) continue; // names nothing of company B
          const call = `select * from public.${name}(${args.map((_, i) => `$${i + 1}`).join(", ")})`;
          const run = (p: unknown[]) =>
            t.db.as(t.a.users[role], call, p).catch((e: Error) => ({ error: e.message }));
          expect(swap(await run(args)), `${name} as ${role}`).toEqual(await run(other));
        }
    }
  }, 120_000);

  it("lets someone not signed in read only what is public", async () => {
    const open = await t.db.sql<{ name: string }>(
      `select p.proname as name from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype
         and p.prosecdef and has_function_privilege('anon', p.oid, 'execute') order by 1`,
    );
    expect(open.map((f) => f.name)).toEqual([
      "get_invitation",
      "get_terms",
      "maintenance_access_allowed",
      "maintenance_enabled",
    ]);
    expect(leaks(await t.db.anon("select * from public.get_terms()"))).toEqual([]);
  });
});

describe("answers that must not give another company away (H-028.2)", () => {
  const error = (who: string, q: string, p: unknown[]) =>
    t.db.as(who, q, p).then(
      () => "no error",
      (e: Error) => e.message,
    );

  it("says the same for a company B record as for one that does not exist", async () => {
    const nobody = "00000000-0000-4000-8000-000000000000";
    const { a, b } = t;
    for (const [q, theirs, missing] of [
      ["select public.get_case($1)", b.caseId, nobody],
      ["select public.decide_document($1, true, '', false)", b.ids.document, nobody],
      ["select public.open_evidence($1)", b.ids.evidence, nobody],
      ["select public.remove_case_invite($1)", b.ids.caseInvite, nobody],
      ["select public.accept_case_invite($1)", b.ids.caseInviteToken, "NOSUCHTOKEN"],
      ["select public.set_approver_privilege($1, true)", b.users.other, nobody],
      ["select public.set_ref_active('locations', $1, false)", b.ids.location, nobody],
      ["select public.email_to_send('case', $1)", b.ids.caseInviteToken, "NOSUCHTOKEN"],
    ] as const) {
      const got = await error(a.users.hr, q, [theirs]);
      expect(got, q).not.toBe("no error");
      expect(got, q).toBe(await error(a.users.hr, q, [missing]));
    }
    expect(
      await t.db.as(a.users.hr, "select public.get_case_invite($1) as r", [b.ids.caseInviteToken]),
    ).toEqual([{ r: { state: "inactive" } }]);
  });

  it("counts only company A on the System Admin's dashboard, statistics and export", async () => {
    const [own] = await t.db.sql<{ n: number; u: number }>(
      `select (select count(*)::int from public.cases where company_id = $1) as n,
              (select count(*)::int from public.profiles where company_id = $1 and active) as u`,
      [t.a.id],
    );
    const admin = t.a.users.admin;
    const [d] = await t.db.as<{ r: { open: number; extra: { value: number }[] } }>(
      admin,
      "select public.get_dashboard() as r",
    );
    expect(d!.r.open).toBe(own!.n);
    expect(d!.r.extra[0]!.value).toBe(own!.u);
    const [s] = await t.db.as<{ r: { total: number } }>(admin, "select public.get_stats() as r");
    expect(s!.r.total).toBe(own!.n);
    const [e] = await t.db.as<{ r: unknown[] }>(admin, "select public.export_case_rows('{}') as r");
    expect(e!.r).toHaveLength(own!.n);
  });

  it("lets two companies invite the same email, without mentioning or touching the other invitation", async () => {
    const { db, a, b } = t;
    const before = await db.sql(
      "select * from public.invitations where company_id = $1 order by id",
      [b.id],
    );
    const [made] = await db.as<{ r: { profile: { company_id: string } } }>(
      a.users.hr,
      "select public.create_account('Shared Person', 'pending@betaonly.test', 'employee', null, false) as r",
    );
    expect(made!.r.profile.company_id).toBe(a.id);
    await db.sql("delete from auth.users where email = 'pending@betaonly.test'");
    const [inv] = await db.as<{ c: string }>(
      a.users.hr,
      "select (public.invite_user('Shared Person', 'pending@betaonly.test', 'employee', null)).company_id as c",
    );
    expect(inv!.c).toBe(a.id);
    expect(
      await db.sql("select * from public.invitations where company_id = $1 order by id", [b.id]),
    ).toEqual(before);
  });

  it("records SQL Editor account changes in that account's company", async () => {
    const { db, b } = t;
    await db.sql("update public.profiles set approver_tagged = true where id = $1", [
      b.users.other,
    ]);
    expect(
      await db.sql(
        "select company_id from public.audit_log where action like 'Turned on the Approver privilege for Oz Other%'",
      ),
    ).toEqual([{ company_id: b.id }]);
    await db.sql("update public.profiles set approver_tagged = false where id = $1", [
      b.users.other,
    ]);
  });

  it("assigns and sends a new report inside the reporter's company", async () => {
    const { db, a } = t;
    const file = () =>
      db.as<{ r: { id: string } }>(a.users.other, "select public.submit_report($1::jsonb) as r", [
        JSON.stringify({
          accusedId: a.users.accused,
          categoryId: a.ids.category,
          subcategory: "Cash",
          severity: "low",
          sourceId: a.ids.source,
          locationId: a.ids.location,
          departmentId: a.ids.department,
          incidentDateFrom: "2026-01-05",
          termsAccepted: true,
          description: "Long enough to be accepted as the description of a report.",
        }),
      ]);
    const [one] = await file();
    expect(
      await db.sql("select assigned_hr_id as hr from public.cases where id = $1", [one!.r.id]),
    ).toEqual([{ hr: a.users.hr }]);
    // With no approver left in company A, the report is approved automatically and its HR is
    // told (Hear revisions #27); company B's approver is no substitute.
    await db.as(a.users.hr, "select public.set_approver_privilege($1, false)", [a.users.approver]);
    const [two] = await file();
    await db.as(a.users.hr, "select public.set_approver_privilege($1, true)", [a.users.approver]);
    expect(await db.sql("select status from public.cases where id = $1", [two!.r.id])).toEqual([
      { status: "investigation" },
    ]);
    expect(
      await db.sql(
        "select user_id as u from public.notifications where case_id = $1 and title = 'Report approved automatically'",
        [two!.r.id],
      ),
    ).toEqual([{ u: a.users.hr }]);
  });

  it("sends a report only to approvers and HR in the reporter's company", async () => {
    const rows = await t.db.sql<{ same: boolean }>(
      `select distinct n.company_id = p.company_id and c.company_id = p.company_id as same
       from public.notifications n join public.profiles p on p.id = n.user_id
       join public.cases c on c.id = n.case_id`,
    );
    expect(rows).toEqual([{ same: true }]);
  });
});

describe("files (H-028.2)", () => {
  const sees = async (who: string, bucket: string) =>
    (
      await t.db.as<{ name: string }>(
        who,
        "select name from storage.objects where bucket_id = $1 order by 1",
        [bucket],
      )
    ).map((r) => r.name);
  const put = (who: string, bucket: string, name: string) =>
    t.db.as(
      who,
      "insert into storage.objects (bucket_id, name, owner) values ($1, $2, auth.uid())",
      [bucket, name],
    );

  it("opens only the company's own evidence and Code of Conduct files", async () => {
    expect(await sees(t.a.users.hr, "evidence")).toEqual([t.a.evidencePath]);
    expect(await sees(t.a.users.hr, "coc-sources")).toEqual([t.a.cocPath]);
    expect(await sees(t.b.users.hr, "evidence")).toEqual([t.b.evidencePath]);
  });

  it("accepts new files in the company's own folder", async () => {
    const path = `${t.a.id}/${t.a.caseId}/second.png`;
    await put(t.a.users.hr, "evidence", path);
    await t.db.as(t.a.users.hr, "select public.add_evidence_files($1, $2::jsonb)", [
      t.a.caseId,
      JSON.stringify([{ path, name: "second.png", mime: "image/png", size: 1 }]),
    ]);
    expect(await sees(t.a.users.hr, "evidence")).toContain(path);
  });

  it("refuses uploads into another company's folders", async () => {
    const { a, b } = t;
    await expect(put(a.users.hr, "evidence", `${b.id}/${b.caseId}/x.png`)).rejects.toThrow();
    await expect(put(a.users.hr, "evidence", `${b.caseId}/x.png`)).rejects.toThrow();
    await expect(put(a.users.hr, "evidence", `${b.id}/${a.caseId}/x.png`)).rejects.toThrow();
    await expect(put(a.users.hr, "coc-sources", `${b.id}/x.docx`)).rejects.toThrow();
  });

  it("keeps files stored before this change working, for their own company only", async () => {
    const { db, a, b } = t;
    const old = `${b.caseId}/old.png`;
    await put(b.users.hr, "evidence", old); // the app version before this one still uploads here
    await db.as(b.users.hr, "select public.add_evidence_files($1, $2::jsonb)", [
      b.caseId,
      JSON.stringify([{ path: old, name: "old.png", mime: "image/png", size: 1 }]),
    ]);
    expect(await sees(b.users.hr, "evidence")).toContain(old);
    expect(await sees(a.users.hr, "evidence")).not.toContain(old);

    await put(b.users.hr, "coc-sources", "drafts/old.docx");
    await db.as(b.users.hr, "select public.save_coc_import('[]', $1::jsonb)", [
      JSON.stringify({ path: "drafts/old.docx", fileName: "old.docx" }),
    ]);
    expect(await sees(b.users.hr, "coc-sources")).toContain("drafts/old.docx");
    expect(await sees(a.users.hr, "coc-sources")).not.toContain("drafts/old.docx");
    await expect(
      db.as(a.users.hr, "select public.save_coc_import('[]', $1::jsonb)", [
        JSON.stringify({ path: "drafts/old.docx", fileName: "x" }),
      ]),
    ).rejects.toThrow("The file could not be imported. Try again.");
    // With no draft of its own, company A is not handed company B's file.
    await db.as(a.users.hr, "select public.discard_coc_draft()");
    await expect(db.as(a.users.hr, "select public.coc_source_path()")).rejects.toThrow(
      "This draft was not imported from a file.",
    );
  });
});

describe("the same names and numbers in two companies (H-028.2)", () => {
  it("allows the same option names, and numbers people per company", async () => {
    const { db, a, b } = t;
    for (const kind of ["locations", "departments"])
      for (const who of [a.users.hr, b.users.hr])
        await db.as(who, "select public.save_ref_item($1, null, 'Shared name')", [kind]);
    for (const kind of ["categories", "sources", "positions"])
      for (const who of [a.users.admin, b.users.admin])
        await db.as(who, "select public.save_ref_item($1, null, 'Shared name')", [kind]);
    const firsts = await db.sql(
      `select company_id, user_code, approver_number from public.profiles where id in ($1, $2) order by company_id = $3 desc`,
      [a.users.approver, b.users.approver, a.id],
    );
    expect(firsts).toEqual([
      expect.objectContaining({ company_id: a.id, approver_number: 1 }),
      expect.objectContaining({ company_id: b.id, approver_number: 1 }),
    ]);
  });

  it("keeps settings, Code of Conduct and Terms apart", async () => {
    const { db, a, b } = t;
    await db.as(a.users.hr, "select public.update_company_settings('shown')");
    await db.as(b.users.hr, "select public.update_company_settings('hidden')");
    const of = async (who: string) =>
      (
        await db.as<{ v: string }>(
          who,
          "select reporter_name_visibility::text as v from public.company_settings",
        )
      ).map((r) => r.v);
    expect(await of(a.users.hr)).toEqual(["shown"]);
    expect(await of(b.users.hr)).toEqual(["hidden"]);
    const [coc] = await db.as<{ r: { sections: { title: string }[] } }>(
      b.users.other,
      "select public.get_coc() as r",
    );
    expect(coc!.r.sections[0]!.title).toContain(MARK);
  });
});

describe("suspended company (H-028.2)", () => {
  it("stops every direct call for its people and leaves the other company alone", async () => {
    const { db, a, b } = t;
    await db.sql("update public.companies set status = 'suspended' where id = $1", [b.id]);
    try {
      for (const q of ["get_dashboard()", "get_stats()", "accept_terms()"])
        await expect(db.as(b.users.hr, `select public.${q}`), q).rejects.toThrow();
      await expect(db.as(b.users.hr, "select public.get_case($1)", [b.caseId])).rejects.toThrow();
      expect(await db.as(b.users.hr, "select public.list_cases() as r")).toEqual([{ r: [] }]);
      expect(
        await db.anon("select * from public.get_invitation($1)", [b.ids.invitationToken]),
      ).toEqual([]);
      const [mine] = await db.as<{ r: unknown[] }>(a.users.hr, "select public.list_cases() as r");
      expect(mine!.r.length).toBeGreaterThan(0);
    } finally {
      await db.sql("update public.companies set status = 'active' where id = $1", [b.id]);
    }
  });
});

describe("existing data (H-028.2)", () => {
  it("runs on a filled single-company database and changes nothing people see", async () => {
    const db = await openDb({ until: "20261224010000" });
    await db.seedAccounts();
    const id = (e: string) => db.userId(`${e}@demo.com`);
    const people = {
      admin: await id("admin"),
      hr: await id("hr"),
      ethan: await id("ethan"),
      leo: await id("leo"),
      approver: await id("approver"),
    };
    const [ref] = await db.sql<{ c: string; s: string; l: string; d: string }>(
      `select (select id from public.categories where name = 'Fraud') as c, (select id from public.sources limit 1) as s,
              (select id from public.locations limit 1) as l, (select id from public.departments limit 1) as d`,
    );
    await db.as(people.ethan, "select public.submit_report($1::jsonb)", [
      JSON.stringify({
        accusedId: people.leo,
        categoryId: ref!.c,
        subcategory: "Payroll",
        severity: "low",
        sourceId: ref!.s,
        locationId: ref!.l,
        departmentId: ref!.d,
        incidentDateFrom: "2026-01-05",
        termsAccepted: true,
        description: "Long enough to be accepted as the description of a report.",
      }),
    ]);
    await db.as(people.hr, "select public.save_coc_draft('[]')");
    const look = async () => {
      const out: Record<string, unknown> = {};
      for (const [who, uid] of Object.entries(people))
        for (const f of [
          "list_cases()",
          "get_dashboard()",
          "list_people()",
          "get_coc()",
          "get_recent_activity()",
          "list_activity_log()",
          "get_coc_draft()",
          "get_stats()",
          "get_terms()",
          "list_approvers()",
        ])
          out[`${who} ${f}`] = await db
            .as(uid, `select to_jsonb(x) as r from public.${f} x`)
            .catch((e: Error) => e.message);
      return out;
    };
    const before = await look();
    // Only the separation itself: later migrations may add what people see on purpose.
    await db.migrate("20261225000000", "20261226000000");
    expect(await look()).toEqual(before);
  }, 60_000);
});
