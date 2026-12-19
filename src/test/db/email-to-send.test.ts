// @vitest-environment node
// email_to_send(): the send-email Edge Function asks it, as the signed-in user, who an email
// goes to. It answers only when that user may send it.
import { describe, expect, it } from "vitest";
import { openDb, type TestDb } from "./harness";

async function setup() {
  const db = await openDb();
  await db.seedAccounts();
  const id = (email: string) => db.userId(email);
  const [hr, ethan, mia, leo, approver] = await Promise.all(
    ["hr@demo.com", "ethan@demo.com", "mia@demo.com", "leo@demo.com", "approver@demo.com"].map(id),
  );
  // Ethan reports Leo.
  const [c] = await db.sql<{ id: string }>(
    `insert into public.cases (code, reporter_id, accused_id, subcategory,
       severity, incident_date_from, description, approver_id)
     values ('HEAR-26-TEST', $1, $2, 'Other', 'low', current_date, repeat('a', 60), $3)
     returning id`,
    [ethan, leo, approver],
  );
  return { db, hr: hr!, ethan: ethan!, mia: mia!, leo: leo!, caseId: c!.id };
}

const ask = (db: TestDb, user: string, kind: string, ref: string) =>
  db
    .as<{ r: Record<string, unknown> }>(user, "select public.email_to_send($1, $2) as r", [
      kind,
      ref,
    ])
    .then((rows) => rows[0]!.r);

describe("email_to_send (send-email Edge Function)", () => {
  it("gives HR the new account's details, and nobody else", async () => {
    const { db, hr, ethan } = await setup();
    await db.as(
      hr,
      "select public.create_account('Nina New', 'nina@acme.test', 'hr', null, false)",
    );
    expect(await ask(db, hr, "account", "NINA@acme.test")).toEqual({
      to: "nina@acme.test",
      name: "Nina New",
      role: "hr",
      invitedBy: "Hannah Reyes",
    });
    await expect(ask(db, ethan, "account", "nina@acme.test")).rejects.toThrow(
      "You cannot send invitations.",
    );
  }, 60_000);

  it("refuses an account that already chose its password", async () => {
    const { db, hr } = await setup();
    await expect(ask(db, hr, "account", "mia@demo.com")).rejects.toThrow(
      "This account no longer has a temporary password to send.",
    );
  }, 60_000);

  it("lets the reporter, and only the reporter, notify the reported employee", async () => {
    const { db, ethan, mia } = await setup();
    expect(await ask(db, ethan, "reported", "hear-26-test")).toEqual({
      to: "leo@demo.com",
      name: "Leo Garcia",
      code: "HEAR-26-TEST",
    });
    await expect(ask(db, mia, "reported", "HEAR-26-TEST")).rejects.toThrow(
      "Only the person who filed this report can send this notice.",
    );
  }, 60_000);

  it("gives a case manager a pending case invitation, and refuses the reporter", async () => {
    const { db, hr, ethan, mia, caseId } = await setup();
    const [inv] = await db.sql<{ token: string }>(
      `insert into public.case_invites (case_id, user_id, email, name, role, token, invited_by)
       values ($1, $2, 'mia@demo.com', 'Mia Santos', 'witness', 'ABCDEFGHJK', $3) returning token`,
      [caseId, mia, hr],
    );
    expect(await ask(db, hr, "case", inv!.token)).toMatchObject({
      to: "mia@demo.com",
      role: "witness",
      code: "HEAR-26-TEST",
      caseId,
      invitedBy: "Hannah Reyes",
    });
    await expect(ask(db, ethan, "case", inv!.token)).rejects.toThrow(
      "Only HR can invite people to a case.",
    );
    await db.sql("update public.case_invites set removed_at = now()");
    await expect(ask(db, hr, "case", inv!.token)).rejects.toThrow(
      "This invitation was accepted or removed.",
    );
  }, 60_000);

  it("refuses a signed-out caller", async () => {
    const { db } = await setup();
    await expect(
      db.sql("set role anon; select public.email_to_send('reported', 'HEAR-26-TEST')"),
    ).rejects.toThrow();
    await db.sql("reset role");
  }, 60_000);
});
