// H-028.2: two companies with matching data, for the separation tests.
// Every piece of text company B owns contains MARK, so any leak is easy to spot.
import { openDb, type TestDb } from "./harness";

export const MARK = "BETAONLY";
export const ROLES = ["admin", "hr", "approver", "reporter", "accused", "other"] as const;
export type Person = (typeof ROLES)[number];

export interface CompanyFixture {
  id: string;
  users: Record<Person, string>;
  caseId: string;
  caseCode: string;
  ids: {
    document: string;
    evidence: string;
    caseInvite: string;
    caseInviteToken: string;
    invitationToken: string;
    category: string;
    department: string;
    location: string;
    source: string;
    position: string;
  };
  evidencePath: string;
  cocPath: string;
}

export interface TwoCompanies {
  db: TestDb;
  a: CompanyFixture;
  b: CompanyFixture;
}

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const one = async <T>(rows: Promise<T[]>) => (await rows)[0]!;

/** Adds an empty second company, as the SQL Editor may (H-028.4). */
export async function addCompany(db: TestDb, name: string, code: string): Promise<string> {
  const row = await one(
    db.sql<{ id: string }>(
      "insert into public.companies (name, code) values ($1, $2) returning id",
      [name, code],
    ),
  );
  return row.id;
}

/** An account made the way sign-up makes it: an invitation, then the auth user. */
export async function addPerson(
  db: TestDb,
  company: string,
  p: { name: string; email: string; role: "admin" | "hr" | "employee"; approver?: boolean },
): Promise<string> {
  const inv = await one(
    db.sql<{ token: string }>(
      `insert into public.invitations (company_id, email, name, role, give_approver)
       values ($1, $2, $3, $4::public.hear_role, $5) returning token`,
      [company, p.email, p.name, p.role === "admin" ? "employee" : p.role, !!p.approver],
    ),
  );
  const user = await one(
    db.sql<{ id: string }>(
      `insert into auth.users (id, email, raw_user_meta_data)
       values (gen_random_uuid(), $1, $2::jsonb) returning id`,
      [p.email, JSON.stringify({ name: p.name, invite_token: inv.token, accept_terms: "true" })],
    ),
  );
  if (p.role === "admin")
    await db.sql("update public.profiles set role = 'admin' where id = $1", [user.id]);
  return user.id;
}

async function fill(db: TestDb, company: string, mark: string): Promise<CompanyFixture> {
  const m = mark ? ` ${mark}` : "";
  const mail = (who: string) => `${who}@${mark ? mark.toLowerCase() : "alpha"}.test`;
  const ref = async (table: string, name: string, extra = "") =>
    (
      await one(
        db.sql<{ id: string }>(
          `insert into public.${table} (company_id, name${extra ? ", subcategories" : ""})
           values ($1, $2${extra ? `, array['${extra}']` : ""}) returning id`,
          [company, name],
        ),
      )
    ).id;
  const location = await ref("locations", `Pasig site${m}`);
  const department = await ref("departments", `Field team${m}`);
  const category = await ref("categories", `Bribery${m}`, "Cash");
  const source = await ref("sources", `Overheard${m}`);
  const position = await ref("positions", `Analyst${m}`);

  const users = {
    admin: await addPerson(db, company, {
      name: `Ada Admin${m}`,
      email: mail("admin"),
      role: "admin",
    }),
    hr: await addPerson(db, company, { name: `Hana HR${m}`, email: mail("hr"), role: "hr" }),
    approver: await addPerson(db, company, {
      name: `Pia Approver${m}`,
      email: mail("approver"),
      role: "employee",
      approver: true,
    }),
    reporter: await addPerson(db, company, {
      name: `Rey Reporter${m}`,
      email: mail("rey"),
      role: "employee",
    }),
    accused: await addPerson(db, company, {
      name: `Al Accused${m}`,
      email: mail("al"),
      role: "employee",
    }),
    other: await addPerson(db, company, {
      name: `Oz Other${m}`,
      email: mail("oz"),
      role: "employee",
    }),
  };

  await db.as(users.hr, "select public.publish_terms($1::jsonb)", [
    JSON.stringify([
      { id: "use", title: `Using Hear${m}`, body: `How people may use Hear here.${m}` },
    ]),
  ]);
  const section = { id: "s1", number: "1", title: `Honesty${m}`, content: `Be honest.${m}` };
  await db.as(users.hr, "select public.save_coc_draft($1::jsonb)", [JSON.stringify([section])]);
  await db.as(users.hr, "select public.publish_coc()");

  // A report needs the reporter's eSignature (Hear revisions #28), and an approved notice
  // carries the approver's (call of Dec 21).
  for (const who of [users.reporter, users.other, users.approver])
    await db.sql(
      "insert into public.profile_signatures (user_id, data_url, company_id) values ($1, $2, $3)",
      [who, PNG, company],
    );
  const filed = await one(
    db.as<{ r: { id: string; code: string } }>(
      users.reporter,
      "select public.submit_report($1::jsonb) as r",
      [
        JSON.stringify({
          accusedId: users.accused,
          categoryId: category,
          subcategory: "Cash",
          severity: "high",
          sourceId: source,
          locationId: location,
          departmentId: department,
          incidentDateFrom: "2026-01-05",
          description: `A supplier handed over an envelope during the site visit.${m}`,
          evidenceLinks: [`https://files.test/${mark || "alpha"}`],
          termsAccepted: true,
        }),
      ],
    ),
  );
  const caseId = filed.r.id;

  const evidencePath = `${company}/${caseId}/photo-${mark || "alpha"}.png`;
  await db.as(
    users.hr,
    "insert into storage.objects (bucket_id, name, owner) values ('evidence', $1, auth.uid())",
    [evidencePath],
  );
  await db.as(users.hr, "select public.add_evidence_files($1, $2::jsonb)", [
    caseId,
    JSON.stringify([{ path: evidencePath, name: `photo${m}.png`, mime: "image/png", size: 10 }]),
  ]);
  await db.as(users.hr, "select public.send_message($1, 'group', $2)", [caseId, `Thank you.${m}`]);
  await db.as(users.approver, "select public.decide_report($1, true, $2)", [
    caseId,
    `Go ahead.${m}`,
  ]);
  const invite = await one(
    db.as<{ r: { invite: { id: string; token: string } } }>(
      users.hr,
      "select public.invite_to_case($1, $2, null, 'witness') as r",
      [caseId, users.other],
    ),
  );
  const nte = await one(
    db.as<{ r: { id: string } }>(
      users.hr,
      "select public.save_document($1, 'nte', $2::jsonb, true, false, false) as r",
      [
        caseId,
        JSON.stringify({
          to: `Al Accused${m}`,
          subject: `Notice${m}`,
          allegations: `Accepted an envelope.${m}`,
          policy: `Section 1${m}`,
          instructions: `Reply in five days.${m}`,
        }),
      ],
    ),
  );
  const invitation = await one(
    db.as<{ token: string }>(
      users.hr,
      "select (public.invite_user($1, $2, 'employee', $3)).token as token",
      [`Pending Person${m}`, mail("pending"), department],
    ),
  );
  const cocPath = `${company}/source-${mark || "alpha"}.docx`;
  await db.as(
    users.hr,
    "insert into storage.objects (bucket_id, name, owner) values ('coc-sources', $1, auth.uid())",
    [cocPath],
  );
  await db.as(users.hr, "select public.save_coc_import($1::jsonb, $2::jsonb)", [
    JSON.stringify([{ ...section, title: `Draft title${m}` }]),
    JSON.stringify({
      path: cocPath,
      fileName: `source${m}.docx`,
      text: `Source text${m}`,
      size: 5,
    }),
  ]);
  await db.as(
    users.hr,
    "insert into public.profile_signatures (user_id, data_url) values (auth.uid(), $1)",
    [PNG],
  );
  const evidence = await one(
    db.sql<{ id: string }>("select id from public.case_evidence where storage_path = $1", [
      evidencePath,
    ]),
  );
  return {
    id: company,
    users,
    caseId,
    caseCode: filed.r.code,
    ids: {
      document: nte.r.id,
      evidence: evidence.id,
      caseInvite: invite.r.invite.id,
      caseInviteToken: invite.r.invite.token,
      invitationToken: invitation.token,
      category,
      department,
      location,
      source,
      position,
    },
    evidencePath,
    cocPath,
  };
}

export async function twoCompanies(): Promise<TwoCompanies> {
  const db = await openDb();
  const first = await one(db.sql<{ id: string }>("select id from public.companies"));
  const second = await addCompany(db, `Other Inc ${MARK}`, "OTHER");
  const a = await fill(db, first.id, "");
  const b = await fill(db, second, MARK);
  // Company B is further along, so a version counted across companies gives a wrong answer.
  for (const n of [1, 2, 3])
    await db.as(b.users.hr, "select public.publish_terms($1::jsonb)", [
      JSON.stringify([
        { id: "use", title: `Using Hear ${MARK}`, body: `Revision ${n} of the terms. ${MARK}` },
      ]),
    ]);
  for (const n of [1, 2, 3]) {
    await db.as(b.users.hr, "select public.save_coc_draft($1::jsonb)", [
      JSON.stringify([
        { id: "s1", number: "1", title: `Honesty ${MARK}`, content: `${n} ${MARK}` },
      ]),
    ]);
    if (n < 3) await db.as(b.users.hr, "select public.publish_coc()");
  }
  // An HR officer in company B with no cases: the least busy person in the whole database.
  await addPerson(db, second, { name: `Idle HR ${MARK}`, email: "idle@betaonly.test", role: "hr" });
  return { db, a, b };
}
