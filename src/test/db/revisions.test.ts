// @vitest-environment node
// Hear revisions: report form, auto-approval, one case chat, chat files and companies.
import { beforeAll, describe, expect, it } from "vitest";
import { twoCompanies, type TwoCompanies } from "./two-companies";

let t: TwoCompanies;
beforeAll(async () => {
  t = await twoCompanies();
}, 120_000);

const report = (x: Record<string, unknown> = {}) =>
  JSON.stringify({
    accusedId: t.a.users.accused,
    categoryId: t.a.ids.category,
    subcategory: "Cash",
    severity: "low",
    sourceId: t.a.ids.source,
    locationId: t.a.ids.location,
    departmentId: t.a.ids.department,
    incidentDateFrom: "2026-01-05",
    termsAccepted: true,
    description: "Long enough to be accepted as the description of a report.",
    ...x,
  });
const file = (who: string, x: Record<string, unknown> = {}) =>
  t.db
    .as<{ r: { id: string } }>(who, "select public.submit_report($1::jsonb) as r", [report(x)])
    .then((rows) => rows[0]!.r.id);
const error = (p: Promise<unknown>) =>
  p.then(
    () => "no error",
    (e: Error) => e.message,
  );

describe("report form", () => {
  it("needs the reporter's eSignature", async () => {
    // The approver has one in the shared setup (an approved notice carries it), so take it away.
    const [saved] = await t.db.sql<{ data_url: string }>(
      "delete from public.profile_signatures where user_id = $1 returning data_url",
      [t.a.users.approver],
    );
    try {
      expect(await error(file(t.a.users.approver))).toMatch(/eSignature/);
    } finally {
      await t.db.sql(
        "insert into public.profile_signatures (user_id, data_url, company_id) values ($1, $2, $3)",
        [t.a.users.approver, saved!.data_url, t.a.id],
      );
    }
  });

  it('takes "I don\'t remember" for the date', async () => {
    const id = await file(t.a.users.reporter, { incidentDateFrom: "", incidentDateUnknown: true });
    const [row] = await t.db.sql<{ u: boolean }>(
      "select incident_date_unknown as u from public.cases where id = $1",
      [id],
    );
    expect(row!.u).toBe(true);
    expect(await error(file(t.a.users.reporter, { incidentDateFrom: "" }))).toMatch(
      /I don't remember/,
    );
  });

  it("needs no department when the location is not remembered", async () => {
    expect(await error(file(t.a.users.other, { departmentId: "" }))).toMatch(/department/);
    const id = await file(t.a.users.other, { departmentId: "", locationId: "unknown" });
    expect(
      await t.db.sql("select department_id, location_id from public.cases where id = $1", [id]),
    ).toEqual([{ department_id: null, location_id: null }]);
  });
});

describe("case chat", () => {
  it("lets the reporter and the reported employee use the case chat", async () => {
    const { db, a } = t;
    const [{ s }] = (await db.sql<{ s: string }>(
      "select status::text as s from public.cases where id = $1",
      [a.caseId],
    )) as [{ s: string }];
    if (!["nte_issued", "explanation_received", "nod_review", "closed"].includes(s))
      await db.sql("update public.cases set status = 'nte_issued' where id = $1", [a.caseId]);
    await db.as(a.users.reporter, "select public.send_message($1, 'group', 'From the reporter')", [
      a.caseId,
    ]);
    await db.as(a.users.accused, "select public.send_message($1, 'group', 'From the employee')", [
      a.caseId,
    ]);
    const [{ r }] = (await db.as<{
      r: { body: string; senderLabel: string; senderRole: string }[];
    }>(a.users.accused, "select public.list_messages($1, 'group') as r", [a.caseId])) as [
      { r: { body: string; senderLabel: string; senderRole: string }[] },
    ];
    const mine = r.filter((m) => m.body.startsWith("From the"));
    expect(mine.map((m) => m.senderRole)).toEqual(["Reporter", "Reported employee"]);
    // The reporter's name stays hidden from the reported employee.
    expect(mine[0]!.senderLabel).toBe("Confidential reporter");
    // The private chat stays between the reporter and HR.
    expect(
      await error(db.as(a.users.accused, "select public.list_messages($1, 'private')", [a.caseId])),
    ).toMatch(/not part/);
  });

  it("sends a picture from the case's chat folder only", async () => {
    const { db, a } = t;
    const path = `${a.caseId}/group/photo.png`;
    await db.as(
      a.users.reporter,
      "insert into storage.objects (bucket_id, name, owner) values ('chat-files', $1, auth.uid())",
      [path],
    );
    const att = (p: string) =>
      JSON.stringify({ path: p, name: "photo.png", mime: "image/png", size: 10 });
    await db.as(a.users.reporter, "select public.send_message($1, 'group', '', $2::jsonb)", [
      a.caseId,
      att(path),
    ]);
    expect(
      await error(
        db.as(a.users.reporter, "select public.send_message($1, 'group', '', $2::jsonb)", [
          a.caseId,
          att(`${t.b.caseId}/group/photo.png`),
        ]),
      ),
    ).toMatch(/could not be sent/);
    // Someone outside the case cannot put a file in its folder.
    await db.as(a.users.hr, "select public.remove_participant($1, $2)", [a.caseId, a.users.other]);
    expect(
      await error(
        db.as(
          a.users.other,
          "insert into storage.objects (bucket_id, name, owner) values ('chat-files', $1, auth.uid())",
          [`${a.caseId}/group/x.png`],
        ),
      ),
    ).not.toBe("no error");
  });

  it("shows the reported employee the description", async () => {
    const [{ r }] = (await t.db.as<{ r: { description: string | null } }>(
      t.a.users.accused,
      "select public.get_case($1) as r",
      [t.a.caseId],
    )) as [{ r: { description: string | null } }];
    expect(r.description).toBeTruthy();
  });
});

describe("companies", () => {
  it("lets FSudo's System Admin add a company and see it, and no one else", async () => {
    const { db, a, b } = t;
    expect(
      await error(db.as(b.users.admin, "select public.create_company('Nope Co', 'hr@nope.test')")),
    ).toMatch(/Only the Hear System Admin/);
    const [{ r }] = (await db.as<{ r: { companyId: string; tempPassword: string } }>(
      a.users.admin,
      "select public.create_company('Delta Foods', 'hr@delta.test', '') as r",
    )) as [{ r: { companyId: string; tempPassword: string } }];
    expect(r.tempPassword).toMatch(/^Hear-/);
    const list = async () =>
      (
        (await db.as<{ r: { id: string; status: string; hrEmail: string; people: number }[] }>(
          a.users.admin,
          "select public.list_companies() as r",
        )) as [{ r: { id: string; status: string; hrEmail: string; people: number }[] }]
      )[0].r;
    const delta = (await list()).find((c) => c.id === r.companyId)!;
    expect(delta).toMatchObject({ status: "inactive", hrEmail: "hr@delta.test", people: 1 });
    // Starter lists, so the report form has categories.
    const [{ n }] = (await db.sql<{ n: number }>(
      "select count(*)::int as n from public.categories where company_id = $1",
      [r.companyId],
    )) as [{ n: number }];
    expect(n).toBeGreaterThan(0);
    // The password email may be sent by FSudo's System Admin.
    expect(
      await error(db.as(a.users.admin, "select public.email_to_send('account', 'hr@delta.test')")),
    ).toBe("no error");
    // Active once the HR officer chooses a password.
    const hr = await db.userId("hr@delta.test");
    await db.as(hr, "select public.complete_temporary_password('a-new-password')");
    expect((await list()).find((c) => c.id === r.companyId)!.status).toBe("active");
    expect(await error(db.as(a.users.hr, "select public.list_companies()"))).toMatch(/Only/);
  });

  it("invites a person without a name", async () => {
    const { db, a } = t;
    await db.as(
      a.users.hr,
      "select public.create_account('', 'noname@alpha.test', 'employee', null)",
    );
    const [p] = await db.sql<{ name: string }>(
      "select name from public.profiles where email = $1",
      ["noname@alpha.test"],
    );
    expect(p!.name).toBe("noname");
  });
});
