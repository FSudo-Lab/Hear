// @vitest-environment node
// H-029: the AI request log and the company AI settings. The hear-assist Edge Function writes
// the log with the service role; people only read it (System Admin) or ask for the totals.
import { beforeAll, describe, expect, it } from "vitest";
import { twoCompanies, type TwoCompanies } from "./two-companies";

let t: TwoCompanies;

beforeAll(async () => {
  t = await twoCompanies();
}, 120_000);

/** Writes a log row the way the Edge Function does: as the service role. */
async function log(
  user: string,
  caseId: string | null,
  inTok: number,
  outTok: number,
  status = "ok",
) {
  await t.db.sql(
    `set role service_role;
     select public.log_ai_request('${user}', ${caseId ? `'${caseId}'` : "null"}, 'chat', 'gemini',
       'test-model', false, ${inTok}, ${outTok}, '${status}');
     reset role;`,
  );
}

describe("AI request log (H-029)", () => {
  it("is written by the service role in the user's company, with token counts and no text", async () => {
    await log(t.a.users.hr, t.a.caseId, 120, 30);
    const rows = await t.db.sql<Record<string, unknown>>(
      "select * from public.ai_requests where user_id = $1",
      [t.a.users.hr],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      company_id: t.a.id,
      case_id: t.a.caseId,
      task: "chat",
      provider: "gemini",
      model: "test-model",
      fallback_used: false,
      input_tokens: 120,
      output_tokens: 30,
      status: "ok",
    });
    expect(Object.keys(rows[0]!).some((k) => /prompt|answer|text|body/.test(k))).toBe(false);
  });

  it("cannot be written by a signed-in person or someone not signed in", async () => {
    const call = `select public.log_ai_request('${t.a.users.hr}', null, 'chat', 'gemini', 'm', false, 1, 1, 'ok')`;
    await expect(t.db.as(t.a.users.admin, call)).rejects.toThrow(/permission denied/);
    await expect(t.db.anon(call)).rejects.toThrow(/permission denied/);
    await expect(
      t.db.as(
        t.a.users.admin,
        `insert into public.ai_requests (user_id, task, provider, model, status) values ('${t.a.users.admin}', 'chat', 'x', 'y', 'ok')`,
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("refuses a case from another company and an unknown status", async () => {
    await expect(log(t.a.users.hr, t.b.caseId, 1, 1)).rejects.toThrow();
    await expect(log(t.a.users.hr, null, 1, 1, "maybe")).rejects.toThrow();
  });

  it("is readable by the company's System Admin only", async () => {
    await log(t.b.users.hr, t.b.caseId, 5, 5);
    const read = (who: string) =>
      t.db.as<{ company_id: string }>(who, "select company_id from public.ai_requests");
    const mine = await read(t.a.users.admin);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.company_id === t.a.id)).toBe(true);
    expect(await read(t.a.users.hr)).toEqual([]);
    expect(await read(t.a.users.approver)).toEqual([]);
    expect(await read(t.a.users.reporter)).toEqual([]);
  });
});

describe("company AI settings (H-029)", () => {
  it("starts on with no limit, and counts this month's tokens for the company only", async () => {
    const [{ s }] = await t.db.as<{ s: Record<string, unknown> }>(
      t.a.users.reporter,
      "select public.ai_status() as s",
    );
    expect(s).toMatchObject({ enabled: true, limit: null });
    // 120 + 30 from the first test; company B's row is not counted.
    expect(s["used"]).toBe(150);
    await t.db.sql(
      "update public.ai_requests set created_at = now() - interval '40 days' where company_id = $1",
      [t.b.id],
    );
  });

  it("lets only the System Admin switch AI off and set a monthly limit, and records it", async () => {
    await expect(
      t.db.as(t.a.users.hr, "select public.update_ai_settings(false, null)"),
    ).rejects.toThrow(/System Admin/);
    const [{ s }] = await t.db.as<{ s: Record<string, unknown> }>(
      t.a.users.admin,
      "select public.update_ai_settings(false, 100000) as s",
    );
    expect(s).toMatchObject({ enabled: false, limit: 100000 });
    const [{ s: seen }] = await t.db.as<{ s: Record<string, unknown> }>(
      t.a.users.hr,
      "select public.ai_status() as s",
    );
    expect(seen).toMatchObject({ enabled: false, limit: 100000 });
    const audit = await t.db.sql<{ action: string }>(
      "select action from public.audit_log where company_id = $1 and action like '%AI assistant%'",
      [t.a.id],
    );
    expect(audit.map((a) => a.action)).toEqual([
      "Turned the AI assistant off and set its monthly limit to 100000 tokens",
    ]);
    // Company B keeps its own settings.
    const [{ s: other }] = await t.db.as<{ s: Record<string, unknown> }>(
      t.b.users.hr,
      "select public.ai_status() as s",
    );
    expect(other).toMatchObject({ enabled: true, limit: null });
  });

  it("refuses a limit below 1 and clears the limit with null", async () => {
    await expect(
      t.db.as(t.a.users.admin, "select public.update_ai_settings(true, 0)"),
    ).rejects.toThrow(/at least 1/);
    const [{ s }] = await t.db.as<{ s: Record<string, unknown> }>(
      t.a.users.admin,
      "select public.update_ai_settings(true, null) as s",
    );
    expect(s).toMatchObject({ enabled: true, limit: null });
  });
});
