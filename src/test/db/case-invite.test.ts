// @vitest-environment node
// Revision #11: a person who joins a case from an invitation must be able to open it.
import { beforeAll, describe, expect, it } from "vitest";
import { twoCompanies, type TwoCompanies } from "./two-companies";

let t: TwoCompanies;
let caseId: string;
beforeAll(async () => {
  t = await twoCompanies();
  const [row] = await t.db.as<{ r: { id: string } }>(
    t.a.users.reporter,
    "select public.submit_report($1::jsonb) as r",
    [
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
      }),
    ],
  );
  caseId = row!.r.id;
}, 120_000);

const error = (p: Promise<unknown>) =>
  p.then(
    () => "no error",
    (e: Error) => e.message,
  );
const invite = (who: string, role = "involved") =>
  t.db.as<{ r: { invite?: { token: string } } }>(
    t.a.users.hr,
    "select public.invite_to_case($1, $2, null, $3) as r",
    [caseId, who, role],
  );

describe("case invitations", () => {
  it("does not invite the reported employee before the Notice to Explain", async () => {
    expect(await error(invite(t.a.users.accused))).toMatch(/Notice to Explain/);
  });

  it("explains an invitation sent to the reported employee earlier", async () => {
    await t.db.sql(
      `insert into public.case_invites (case_id, user_id, email, name, role, token, invited_by, company_id)
       select $1, p.id, p.email, p.name, 'involved', 'OLDTOKEN', $3, p.company_id
       from public.profiles p where p.id = $2`,
      [caseId, t.a.users.accused, t.a.users.hr],
    );
    expect(
      await error(t.db.as(t.a.users.accused, "select public.accept_case_invite('OLDTOKEN')")),
    ).toMatch(/once HR issues the Notice to Explain/);
  });

  it("lets an invited person open the case after joining", async () => {
    const [{ r }] = (await invite(t.a.users.other, "witness")) as [
      { r: { invite: { token: string } } },
    ];
    await t.db.as(t.a.users.other, "select public.accept_case_invite($1)", [r.invite.token]);
    const [view] = await t.db.as<{ v: { relation: string } }>(
      t.a.users.other,
      "select public.get_case($1) as v",
      [caseId],
    );
    expect(view!.v.relation).toBe("participant");
  });
});
