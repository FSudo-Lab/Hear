// @vitest-environment node
// Case chat (review call of Dec 21): HR adds people directly, the people named in a report join
// the case chat once the Notice to Explain is issued, and the private chat is between the
// reporter and the reported employee only.
import { beforeAll, describe, expect, it } from "vitest";
import { twoCompanies, type TwoCompanies } from "./two-companies";

let t: TwoCompanies;
let caseId: string;

const error = (p: Promise<unknown>) =>
  p.then(
    () => "no error",
    (e: Error) => e.message,
  );
const view = async (who: string) =>
  (
    await t.db.as<{ v: { relation: string; permissions: Record<string, boolean> } }>(
      who,
      "select public.get_case($1) as v",
      [caseId],
    )
  )[0]!.v;
const messages = (who: string, channel: string) =>
  t.db.as<{ m: { body: string }[] }>(who, "select public.list_messages($1, $2) as m", [
    caseId,
    channel,
  ]);
const send = (who: string, channel: string, body: string) =>
  t.db.as(who, "select public.send_message($1, $2, $3)", [caseId, channel, body]);

beforeAll(async () => {
  t = await twoCompanies();
  const u = t.a.users;
  const [row] = await t.db.as<{ r: { id: string } }>(
    u.reporter,
    "select public.submit_report($1::jsonb) as r",
    [
      JSON.stringify({
        accusedId: u.accused,
        categoryId: t.a.ids.category,
        subcategory: "Cash",
        severity: "low",
        sourceId: t.a.ids.source,
        locationId: t.a.ids.location,
        departmentId: t.a.ids.department,
        incidentDateFrom: "2026-01-05",
        termsAccepted: true,
        description: "Long enough to be accepted as the description of a report.",
        people: [{ employeeId: u.other, name: "", role: "witness" }],
      }),
    ],
  );
  caseId = row!.r.id;
  await t.db.as(u.approver, "select public.decide_report($1, true, '')", [caseId]);
}, 120_000);

async function issueNotice() {
  const u = t.a.users;
  const [nte] = await t.db.as<{ r: { id: string } }>(
    u.hr,
    "select public.save_document($1, 'nte', $2::jsonb, true, false, false) as r",
    [
      caseId,
      JSON.stringify({
        to: "Al Accused",
        subject: "Notice",
        allegations: "Accepted an envelope.",
        policy: "Section 1",
        instructions: "Reply in five days.",
      }),
    ],
  );
  await t.db.as(u.approver, "select public.decide_document($1, true, '', false)", [nte!.r.id]);
}

describe("case chat", () => {
  it("adds the people named in the report only once the Notice to Explain is issued", async () => {
    expect(await error(view(t.a.users.other))).toMatch(/do not have access|does not exist/);
    await issueNotice();
    const v = await view(t.a.users.other);
    expect(v.relation).toBe("participant");
    expect(v.permissions["viewGroupChat"]).toBe(true);
  });

  it("lets HR add a person directly, without an invitation to accept", async () => {
    const [{ r }] = (await t.db
      .as(t.a.users.hr, "select public.invite_to_case($1, $2, null, 'witness') as r", [
        caseId,
        t.a.users.admin,
      ])
      .catch(() => [{ r: null }])) as [{ r: unknown }];
    expect(r).toBeNull(); // System Admin accounts are not added to a case

    await t.db.as(t.a.users.hr, "select public.remove_participant($1, $2)", [
      caseId,
      t.a.users.other,
    ]);
    await t.db.as(t.a.users.hr, "select public.invite_to_case($1, $2, null, 'witness')", [
      caseId,
      t.a.users.other,
    ]);
    expect((await view(t.a.users.other)).relation).toBe("participant");
  });

  it("keeps the private chat between the reporter and the reported employee", async () => {
    const u = t.a.users;
    await send(u.reporter, "parties", "Can we talk about the envelope?");
    await send(u.accused, "parties", "Yes.");
    const [row] = await messages(u.accused, "parties");
    expect(row!.m.map((x) => x.body)).toEqual(["Can we talk about the envelope?", "Yes."]);

    for (const who of [u.hr, u.approver, u.other]) {
      expect(await error(messages(who, "parties"))).toMatch(/not part of this conversation/);
      expect(await error(send(who, "parties", "Hello"))).toMatch(/cannot post/);
    }
    expect((await view(u.hr)).permissions["viewPartiesChat"]).toBe(false);
  });

  it("takes no new messages in the earlier reporter–HR chat", async () => {
    expect(await error(send(t.a.users.hr, "private", "Hello"))).toMatch(/has closed/);
    expect(await error(send(t.a.users.reporter, "private", "Hello"))).toMatch(/has closed/);
  });
});

describe("other fixes from the call of Dec 21", () => {
  it("lets the people in the case chat read what happened", async () => {
    const v = (await view(t.a.users.other)) as unknown as { description: string | null };
    expect(v.description).toBe("Long enough to be accepted as the description of a report.");
  });

  it("signs the approved notice with the approver's eSignature", async () => {
    const v = (await view(t.a.users.hr)) as unknown as {
      documents: { kind: string; approval: { signature: { image: string } | null } | null }[];
    };
    const nte = v.documents.find((d) => d.kind === "nte")!;
    expect(nte.approval?.signature?.image).toMatch(/^data:image\/png/);
  });

  it("does not approve a notice for an approver with no eSignature", async () => {
    const u = t.a.users;
    const [row] = await t.db.as<{ r: { id: string } }>(
      u.reporter,
      "select public.submit_report($1::jsonb) as r",
      [
        JSON.stringify({
          accusedId: u.accused,
          categoryId: t.a.ids.category,
          subcategory: "Cash",
          severity: "low",
          sourceId: t.a.ids.source,
          locationId: t.a.ids.location,
          departmentId: t.a.ids.department,
          incidentDateFrom: "2026-01-06",
          termsAccepted: true,
          description: "A second report, long enough to be accepted as a description.",
        }),
      ],
    );
    const second = row!.r.id;
    await t.db.as(u.approver, "select public.decide_report($1, true, '')", [second]);
    const [nte] = await t.db.as<{ r: { id: string } }>(
      u.hr,
      "select public.save_document($1, 'nte', $2::jsonb, true, false, false) as r",
      [
        second,
        JSON.stringify({
          to: "Al Accused",
          subject: "Notice",
          allegations: "Accepted a second envelope.",
          policy: "Section 1",
          instructions: "Reply in five days.",
        }),
      ],
    );
    const [saved] = await t.db.sql<{ data_url: string }>(
      "delete from public.profile_signatures where user_id = $1 returning data_url",
      [u.approver],
    );
    try {
      expect(
        await error(
          t.db.as(u.approver, "select public.decide_document($1, true, '', false)", [nte!.r.id]),
        ),
      ).toMatch(/Save your eSignature in Settings/);
      await t.db.as(
        u.approver,
        "select public.decide_document($1, false, 'Please add the dates.', false)",
        [nte!.r.id],
      );
    } finally {
      await t.db.sql(
        "insert into public.profile_signatures (user_id, data_url, company_id) values ($1, $2, $3)",
        [u.approver, saved!.data_url, t.a.id],
      );
    }
  });
});
