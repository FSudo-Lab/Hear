import { describe, it, expect, beforeEach } from "vitest";
import { createLocalApi, type KV } from "../lib/mock/server";
import type { HearApi, ReportInput } from "../lib/types";

const kv = (): KV => {
  const m = new Map<string, string>();
  return {
    get: (k) => m.get(k) ?? null,
    set: (k, v) => void m.set(k, v),
    remove: (k) => void m.delete(k),
  };
};

let store: KV;
let clock = Date.parse("2026-11-27T06:00:00Z");
const as = async (email: string) => {
  const api = createLocalApi({ store, sessionStore: kv(), now: () => clock });
  await api.signIn(email, "hear1234");
  return api;
};
const anon = () => createLocalApi({ store, sessionStore: kv(), now: () => clock });

const report = (over: Partial<ReportInput> = {}): ReportInput => ({
  accusedId: "u_leo",
  involvedIds: [],
  categoryId: "cat5",
  subcategory: "Attendance",
  severity: "low",
  sourceId: "src1",
  incidentDateFrom: "2026-11-20",
  locationId: "loc1",
  departmentId: "dep3",
  description: "x".repeat(60),
  approverId: "u_paula",
  ...over,
});

beforeEach(() => {
  store = kv();
  clock = Date.parse("2026-11-27T06:00:00Z");
});

describe("auth", () => {
  it("rejects wrong passwords and signs in with the right one", async () => {
    const api = anon();
    await expect(api.signIn("hr@demo.com", "nope")).rejects.toThrow(/do not match/);
    expect((await api.signIn("hr@demo.com", "hear1234")).user.role).toBe("hr");
  });
  it("sign-up without invitation always creates an employee; invitations set the role", async () => {
    const api = anon();
    const s = await api.signUp({
      name: "New Person",
      email: "new@demo.com",
      password: "longpassword",
    });
    expect(s.user.role).toBe("employee");
    expect(s.user.userCode).toMatch(/^EMP-\d{4}$/);
    const admin = await as("admin@demo.com");
    const inv = await admin.inviteUser({
      name: "Nina HR",
      email: "nina@demo.com",
      role: "hr",
      departmentId: "dep4",
    });
    const s2 = await anon().signUp({
      name: "Nina HR",
      email: "nina@demo.com",
      password: "longpassword",
      inviteToken: inv.token,
    });
    expect(s2.user.role).toBe("hr");
  });
  it("HR cannot invite HR; approvers get automatic numbers", async () => {
    const hr = await as("hr@demo.com");
    await expect(
      hr.inviteUser({ name: "X", email: "x@demo.com", role: "hr", departmentId: null }),
    ).rejects.toThrow(/employees and approvers/);
    const { profile } = await hr.createApprover({
      name: "Third Approver",
      email: "a3@demo.com",
      departmentId: null,
      position: "",
    });
    expect(profile.approverNumber).toBe(3);
  });
});

describe("people in this case", () => {
  it("persists employee and external names with each role and keeps them private", async () => {
    const api = await as("ethan@demo.com");
    const people: NonNullable<ReportInput["people"]> = [
      { employeeId: "u_mia", name: "Untrusted name", role: "witness", roleOther: "" },
      { employeeId: null, name: "  Visitor A  ", role: "affected", roleOther: "" },
      { employeeId: null, name: "Visitor B", role: "co_respondent", roleOther: "" },
      { employeeId: null, name: "Visitor C", role: "other", roleOther: " Supervisor on duty " },
    ];
    const filed = await api.submitReport(report({ people }), []);
    const restored = await (await as("ethan@demo.com")).getCase(filed.id);
    expect(restored.people.map((p) => p.role)).toEqual([
      "witness",
      "affected",
      "co_respondent",
      "other",
    ]);
    expect(restored.people[0]!.name).toBe("Mia Santos");
    expect(restored.people[1]!.name).toBe("Visitor A");
    expect(restored.people[3]!.roleOther).toBe("Supervisor on duty");
    const hr = await as("hr@demo.com");
    expect((await hr.getCase(filed.id)).people).toEqual(restored.people);
    await hr.addParticipant(filed.id, "u_mia");
    expect((await (await as("mia@demo.com")).getCase(filed.id)).people).toEqual([]);
  });
  it("allows an empty section and does not cap the number of people", async () => {
    const api = await as("ethan@demo.com");
    const empty = await api.submitReport(report({ people: [] }), []);
    expect((await api.getCase(empty.id)).people).toEqual([]);
    const people = Array.from({ length: 30 }, (_, i) => ({
      employeeId: null,
      name: `Visitor ${i}`,
      role: "witness" as const,
      roleOther: "",
    }));
    const many = await api.submitReport(report({ people }), []);
    expect((await api.getCase(many.id)).people).toHaveLength(30);
  });
  it("rejects incomplete names, Other descriptions, invalid roles and unknown employees", async () => {
    const api = await as("ethan@demo.com");
    for (const person of [
      { employeeId: null, name: " ", role: "witness", roleOther: "" },
      { employeeId: null, name: "Visitor", role: "other", roleOther: " " },
      { employeeId: null, name: "Visitor", role: "invalid", roleOther: "" },
      { employeeId: "missing", name: "Visitor", role: "witness", roleOther: "" },
    ]) {
      await expect(
        api.submitReport(
          report({ people: [person as NonNullable<ReportInput["people"]>[number]] }),
          [],
        ),
      ).rejects.toThrow();
    }
  });
  it("prevents an employee listed in the case from approving it", async () => {
    const api = await as("ethan@demo.com");
    await expect(
      api.submitReport(
        report({
          people: [{ employeeId: "u_paula", name: "Paula", role: "witness", roleOther: "" }],
        }),
        [],
      ),
    ).rejects.toThrow(/approver/i);
  });
});

describe("report submission rules", () => {
  it("rejects future dates, short descriptions and conflicted approvers", async () => {
    const ethan = await as("ethan@demo.com");
    await expect(
      ethan.submitReport(report({ incidentDateFrom: "2027-01-01" }), []),
    ).rejects.toThrow(/future/);
    await expect(ethan.submitReport(report({ description: "short" }), [])).rejects.toThrow(
      /at least 50/,
    );
    await expect(ethan.submitReport(report({ subcategory: "Payroll" }), [])).rejects.toThrow(
      /does not belong/,
    );
    const paulaReportsLeo = await as("approver@demo.com");
    await expect(
      paulaReportsLeo.submitReport(report({ approverId: "u_paula" }), []),
    ).rejects.toThrow(/approver from the list|part of this report/);
  });
  it("rate limits after 3 reports in an hour", async () => {
    const ethan = await as("ethan@demo.com");
    for (let i = 0; i < 3; i++) await ethan.submitReport(report(), []);
    await expect(ethan.submitReport(report(), [])).rejects.toThrow(/last hour/);
    clock += 3600_001;
    await expect(ethan.submitReport(report(), [])).resolves.toBeTruthy();
  });
  it("generates unique non-sequential codes and a separate tracking key", async () => {
    const ethan = await as("ethan@demo.com");
    const a = await ethan.submitReport(report(), []);
    const b = await ethan.submitReport(report(), []);
    expect(a.code).not.toBe(b.code);
    expect(a.code).toMatch(/^HEAR-\d{2}-[A-Z2-9]{4}$/);
    expect(a.trackingToken).toHaveLength(6);
  });
});

describe("confidentiality", () => {
  it("the accused cannot see a case before an NTE is issued", async () => {
    const ethan = await as("ethan@demo.com"); // accused in c2 (pending)
    const list = await ethan.listCases({});
    expect(list.find((c) => c.id === "c2")).toBeUndefined();
    await expect(ethan.getCase("c2")).rejects.toThrow(/do not have access/);
  });
  it("the accused sees the reporter identity but not the raw report or evidence", async () => {
    const leo = await as("leo@demo.com"); // accused in c1 (NTE issued)
    const c = await leo.getCase("c1");
    expect(c.reporter).toEqual({ id: "u_ethan", name: "Ethan Cruz" });
    expect(c.description).toBeNull();
    expect(await leo.listEvidence("c1")).toEqual([]);
    await expect(leo.listMessages("c1", "private")).rejects.toThrow();
  });
  it("reporters, approvers and HR see the reporter name", async () => {
    const paula = await as("approver@demo.com");
    const c = await paula.getCase("c2");
    expect(c.reporter).toEqual({ id: "u_mia", name: "Mia Santos" });
    const hr = await as("hr@demo.com");
    expect((await hr.getCase("c2")).reporter?.name).toBe("Mia Santos");
    const mia = await as("mia@demo.com");
    expect((await mia.getCase("c2")).reporter?.name).toBe("Mia Santos");
  });
  it("an uninvolved employee cannot open a case even with its code", async () => {
    const mia = await as("mia@demo.com"); // involved witness in c1 but not reporter/accused/participant
    await expect(mia.getCase("c1")).rejects.toThrow(/do not have access/);
    const track = await anon().trackPublic("HEAR-26-7KQ4", "K9P2XM");
    expect(JSON.stringify(track)).not.toMatch(/Leo|Ethan|fuel/i);
    await expect(anon().trackPublic("HEAR-26-7KQ4", "WRONG1")).rejects.toThrow();
  });
  it("recent activity only includes visible cases", async () => {
    const mia = await as("mia@demo.com");
    const act = await mia.getRecentActivity();
    expect(act.every((a) => a.caseId === "c2")).toBe(true);
  });
  it("signed-out users cannot open evidence", async () => {
    await expect(anon().openEvidence("anything")).rejects.toThrow(/session/);
  });
});

describe("conflict of interest", () => {
  it("an HR officer who is reported is not assigned and cannot see the case", async () => {
    const ethan = await as("ethan@demo.com");
    const { id } = await ethan.submitReport(report({ accusedId: "u_hr" }), []);
    const ramon = await as("hr2@demo.com");
    expect((await ramon.getCase(id)).assignedHr?.name).toBe("Ramon Dela Cruz");
    const hannah = await as("hr@demo.com");
    await expect(hannah.getCase(id)).rejects.toThrow(/do not have access/);
  });
  it("only the chosen approver can decide, and only once", async () => {
    const dante = await as("approver2@demo.com");
    await expect(dante.decideReport("c2", true, "")).rejects.toThrow(/chosen for this report/);
    const paula = await as("approver@demo.com");
    await expect(paula.decideReport("c2", false, "no")).rejects.toThrow(/reason/);
    await paula.decideReport("c2", true, "");
    await expect(paula.decideReport("c2", true, "")).rejects.toThrow(/already approved/);
  });
});

describe("full workflow", () => {
  it("report → approval → NTE → explanation → NOD → closed, with rejection and versions", async () => {
    const paula = await as("approver@demo.com");
    const hr = await as("hr@demo.com");
    const ethan = await as("ethan@demo.com");
    await paula.decideReport("c2", true, "Proceed.");
    const nte = {
      to: "Ethan Cruz",
      subject: "NTE",
      allegations: "You shouted at a colleague.",
      policy: "Section 1.1",
      instructions: "Reply in 5 days.",
    };
    await expect(hr.saveDocument("c2", "nod", {}, { submit: true })).rejects.toThrow(
      /NOD can be drafted only/,
    );
    await hr.saveDocument("c2", "nte", nte, { submit: true });
    const pending = (await paula.getCase("c2")).documents.find(
      (d) => d.status === "pending_approval",
    )!;
    await paula.decideDocument(pending.id, false, "Add the date and place of the meeting.", false);
    expect((await hr.getCase("c2")).status).toBe("investigation");
    await hr.saveDocument(
      "c2",
      "nte",
      { ...nte, allegations: "On Monday in the meeting room…" },
      { submit: true },
    );
    const v2 = (await paula.getCase("c2")).documents.find((d) => d.status === "pending_approval")!;
    expect(v2.version).toBe(2);
    await paula.decideDocument(v2.id, true, "", false);
    // accused now sees the approved NTE only
    const asAccused = await ethan.getCase("c2");
    expect(asAccused.relation).toBe("accused");
    expect(asAccused.documents.map((d) => d.version)).toEqual([2]);
    expect(asAccused.reporter).toEqual({ id: "u_mia", name: "Mia Santos" });
    await ethan.saveDocument(
      "c2",
      "explanation",
      { body: "I disagree with the claims." },
      { submit: true },
    );
    await hr.saveDocument(
      "c2",
      "nod",
      {
        to: "Ethan",
        subject: "NOD",
        findings: "Found liable.",
        penalty: "Written warning",
        resolutionSummary: "Warning issued.",
      },
      { submit: true },
    );
    const nod = (await paula.getCase("c2")).documents.find((d) => d.kind === "nod")!;
    await paula.decideDocument(nod.id, true, "", false);
    const closed = await hr.getCase("c2");
    expect(closed.status).toBe("closed");
    expect(closed.resolutionSummary).toBe("Warning issued.");
    expect((await ethan.getCase("c2")).resolutionSummary).toBeNull();
    await expect(hr.sendMessage("c2", "group", "hi")).rejects.toThrow(/closed/);
  });
  it("HR can proceed after the explanation deadline lapses (no deadlock)", async () => {
    const hr = await as("hr@demo.com");
    const c = await hr.getCase("c1");
    expect(c.permissions.proceedWithoutExplanation).toBe(true);
    await hr.proceedWithoutExplanation("c1");
    expect((await hr.getCase("c1")).permissions.draftNod).toBe(true);
  });
});

describe("chat privacy", () => {
  it("group chat shows the reporter's name to all chat viewers", async () => {
    const hr = await as("hr@demo.com");
    await hr.addParticipant("c1", "u_ethan");
    const ethan = await as("ethan@demo.com");
    await ethan.sendMessage("c1", "group", "Hello from the reporter");
    const leo = await as("leo@demo.com");
    const msgs = await leo.listMessages("c1", "group");
    const last = msgs[msgs.length - 1];
    expect(last!.senderLabel).toBe("Ethan Cruz");
    expect((await hr.listMessages("c1", "group")).at(-1)!.senderLabel).toBe("Ethan Cruz");
  });
});

describe("exports", () => {
  it("CSV never contains reporter names", async () => {
    const hr = await as("hr@demo.com");
    const csv = await hr.exportCsv({});
    expect(csv).not.toContain("Mia Santos"); // reporter of HEAR-26-M3TD
    expect(csv.split("\n")[0]).not.toMatch(/Reporter/);
    const emp = await as("ethan@demo.com");
    await expect(emp.exportCsv({})).rejects.toThrow();
  });
});

describe("eSignature", () => {
  it("saves PNG and JPG signatures up to 2 MB and reuses them on documents", async () => {
    const emp = await as("ethan@demo.com");
    const smallPng = "data:image/png;base64,iVBORw0KGgo=";
    await emp.saveSignature(smallPng);
    expect((await emp.getSession())?.signature).toBe(smallPng);

    // ~1.5 MB base64 JPEG (would have failed the old 400 KB cap)
    const largeJpg = `data:image/jpeg;base64,${"A".repeat(2_000_000)}`;
    await emp.saveSignature(largeJpg);
    expect((await emp.getSession())?.signature).toBe(largeJpg);

    // Reused when signing a document
    const hr = await as("hr@demo.com");
    const paula = await as("approver@demo.com");
    await paula.decideReport("c2", true, "Proceed.");
    await hr.saveDocument(
      "c2",
      "nte",
      {
        to: "Ethan Cruz",
        subject: "NTE",
        allegations: "Details.",
        policy: "Section 1.1",
        instructions: "Reply in 5 days.",
      },
      { submit: true },
    );
    const nte = (await paula.getCase("c2")).documents.find((d) => d.kind === "nte")!;
    await paula.decideDocument(nte.id, true, "", false);
    const doc = await emp.saveDocument(
      "c2",
      "explanation",
      { body: "My explanation." },
      { submit: true, signature: true },
    );
    expect(doc.signature?.image).toBe(largeJpg);
  });

  it("rejects invalid file types or signatures over 2 MB", async () => {
    const emp = await as("ethan@demo.com");
    await expect(emp.saveSignature("data:image/gif;base64,R0lGODlh")).rejects.toThrow(
      "Please upload a PNG or JPG image under 2 MB.",
    );
    const overTwoMb = `data:image/png;base64,${"A".repeat(2_800_000)}`;
    await expect(emp.saveSignature(overTwoMb)).rejects.toThrow(
      "Please upload a PNG or JPG image under 2 MB.",
    );
    expect((await emp.getSession())?.signature).toBeNull();
  });

  it("lets HR save an uploaded signature and apply it to NTEs", async () => {
    const hr = await as("hr@demo.com");
    const hrPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";
    await hr.saveSignature(hrPng);
    expect((await hr.getSession())?.signature).toBe(hrPng);

    const paula = await as("approver@demo.com");
    await paula.decideReport("c2", true, "Proceed.");
    const nte = await hr.saveDocument(
      "c2",
      "nte",
      {
        to: "Ethan Cruz",
        subject: "NTE",
        allegations: "Details.",
        policy: "Section 1.1",
        instructions: "Reply in 5 days.",
      },
      { submit: true, signature: true },
    );
    expect(nte.signature?.image).toBe(hrPng);
  });
});

export type _ = HearApi;
