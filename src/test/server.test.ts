import fs from "node:fs";
import { describe, it, expect, beforeEach } from "vitest";
import { createLocalApi, type KV } from "../lib/mock/server";
import type { HearApi, ReportInput } from "../lib/types";
import { MAX_EVIDENCE_BYTES, MAX_EVIDENCE_LINKS } from "../lib/types";
import { assistReply } from "../lib/mock/assist";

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
const TEST_SIGNATURE = "data:image/png;base64,iVBORw0KGgo=";
const as = async (email: string) => {
  const api = createLocalApi({ store, sessionStore: kv(), now: () => clock });
  const session = await api.signIn(email, "hear1234");
  // Filing a report needs an eSignature (Hear revisions #28); demo accounts start without one.
  if (!session.signature && session.user.role !== "admin")
    await api.saveSignature(TEST_SIGNATURE).catch(() => undefined); // e.g. during maintenance
  return api;
};
const anon = () => createLocalApi({ store, sessionStore: kv(), now: () => clock });
/** A pending invitation link, written into the stored demo data. Returns its token. */
const pendingInvite = async (email: string, role: "hr" | "employee" = "employee") => {
  await (await as("hr@demo.com")).getSession(); // make sure the demo data is stored
  const db = JSON.parse(store.get("hear.db.v1")!);
  const token = `tok_${email}`;
  db.invitations.unshift({
    id: `inv_${email}`,
    email,
    name: "Invited Person",
    role,
    departmentId: null,
    token,
    invitedById: "u_hr",
    createdAt: new Date(clock).toISOString(),
    acceptedAt: null,
    companyId: "co_demo",
  });
  store.set("hear.db.v1", JSON.stringify(db));
  return token;
};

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
  termsAccepted: true,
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
  it("refuses sign-up without an invitation; an invitation creates the account (H-028.1)", async () => {
    await expect(
      anon().signUp({
        name: "New Person",
        email: "new@demo.com",
        password: "longpassword",
        acceptTerms: true,
      }),
    ).rejects.toThrow("Ask your HR team for an invitation.");
    const token = await pendingInvite("new@demo.com");
    const s = await anon().signUp({
      name: "New Person",
      email: "new@demo.com",
      password: "longpassword",
      acceptTerms: true,
      inviteToken: token,
    });
    expect(s.user.role).toBe("employee");
    expect(s.user.userCode).toMatch(/^EMP-\d{4}$/);
    expect(s.user.companyId).toBe("co_demo");
    const admin = await as("admin@demo.com");
    const created = await admin.inviteUser({
      name: "Nina HR",
      email: "nina@demo.com",
      role: "hr",
      departmentId: "dep4",
    });
    if (!("profile" in created)) throw new Error("expected an account");
    expect(created.profile.role).toBe("hr");
    expect(created.profile.mustChangePassword).toBe(true);
    const nina = anon();
    const signedIn = await nina.signIn("nina@demo.com", created.tempPassword);
    expect(signedIn.user.mustChangePassword).toBe(true);
    await expect(nina.completeTemporaryPassword(created.tempPassword)).rejects.toThrow(
      /different from the temporary/,
    );
    const replaced = await nina.completeTemporaryPassword("longpassword");
    expect(replaced.user.mustChangePassword).toBe(false);
    expect(replaced.user.role).toBe("hr");
    expect((await nina.signIn("nina@demo.com", "longpassword")).user.role).toBe("hr");
  });
  it("HR invites HR and employees and can give the Approver privilege with the invitation", async () => {
    const hr = await as("hr@demo.com");
    const hrInvite = await hr.inviteUser({
      name: "New HR Officer",
      email: "x@demo.com",
      role: "hr",
      departmentId: null,
    });
    if (!("tempPassword" in hrInvite)) throw new Error("expected a temporary password");
    expect(hrInvite.profile.role).toBe("hr");
    const hired = anon();
    expect((await hired.signIn("x@demo.com", hrInvite.tempPassword)).user.mustChangePassword).toBe(
      true,
    );
    expect((await hired.completeTemporaryPassword("longpassword")).user.role).toBe("hr");
    await expect(
      hr.inviteUser({ name: "Z", email: "z@demo.com", role: "admin", departmentId: null }),
    ).rejects.toThrow(/cannot send invitations/);
    const inv = await hr.inviteUser({
      name: "Third Approver",
      email: "a3@demo.com",
      role: "employee",
      departmentId: null,
      giveApprover: true,
    });
    if (!("tempPassword" in inv)) throw new Error("expected a temporary password");
    expect(inv.profile.isApprover).toBe(true);
    const third = anon();
    const s = await third.signIn("a3@demo.com", inv.tempPassword);
    expect(s.user.role).toBe("employee");
    expect(s.user.isApprover).toBe(true);
    expect(s.user.approverNumber).toBe(3);
    expect(s.user.userCode).toMatch(/^EMP-/);
    const admin = await as("admin@demo.com");
    await expect(
      admin.inviteUser({
        name: "Y",
        email: "y@demo.com",
        role: "employee",
        departmentId: null,
        giveApprover: true,
      }),
    ).rejects.toThrow(/Only HR can give the Approver privilege/);
  });
});

describe("Approver privilege (H-020)", () => {
  it("is no longer an account type: demo approvers are Employees with the privilege", async () => {
    const paula = await as("approver@demo.com");
    const me = (await paula.getSession())!.user;
    expect(me.role).toBe("employee");
    expect(me.isApprover).toBe(true);
    expect(me.approverNumber).toBe(1);
    expect(me.userCode).toBe("APR-0001");
    const hr = await as("hr@demo.com");
    const { rows } = await hr.listAccounts({ approversOnly: true, pageSize: 50 });
    expect(rows.map((r) => r.id).sort()).toEqual(["u_dante", "u_paula"]);
    expect(rows.every((r) => r.role === "employee" && r.isApprover)).toBe(true);
    const roles = new Set(
      (await (await as("admin@demo.com")).listAccounts({ pageSize: 50 })).rows.map((r) => r.role),
    );
    expect([...roles].sort()).toEqual(["admin", "employee", "hr"]);
  });

  it.each([
    ["mia@demo.com", "u_mia"],
    ["hr@demo.com", "u_hr"],
  ])("HR switches it for %s; turning it off removes them from pending items", async (email, id) => {
    const hr = await as("hr@demo.com");
    const reporter = await as("ethan@demo.com");
    const approver = await as(email);
    await hr.setApproverPrivilege(id, true);
    expect((await approver.getSession())!.user.isApprover).toBe(true);
    expect((await approver.listApprovers()).map((x) => x.id)).toContain(id);
    const before = await hr.countPendingApprovals(id);
    const filed = await reporter.submitReport(report(), []);
    expect(await hr.countPendingApprovals(id)).toBe(before + 1);
    expect((await approver.getCase(filed.id)).permissions.decideReport).toBe(true);
    await hr.setApproverPrivilege(id, false);
    expect((await reporter.listApprovers()).map((x) => x.id)).not.toContain(id);
    expect(await hr.countPendingApprovals(id)).toBe(0);
    // Without the privilege they can no longer decide; the other approvers still can.
    if (id !== "u_hr")
      await expect(approver.getCase(filed.id)).rejects.toThrow(/do not have access/);
    else expect((await approver.getCase(filed.id)).permissions.decideReport).toBe(false);
    await expect(approver.decideReport(filed.id, true, "")).rejects.toThrow(
      /do not have access|not part of this report/,
    );
    expect(
      (await (await as("approver2@demo.com")).getCase(filed.id)).permissions.decideReport,
    ).toBe(true);
  });

  it("keeps the same number when turned off and on again, and never gives one to an admin", async () => {
    const hr = await as("hr@demo.com");
    await hr.setApproverPrivilege("u_mia", true);
    const first = (await hr.listApproverPrivileges()).find((x) => x.person.id === "u_mia")!;
    expect(first.person.approverNumber).toBe(3);
    await hr.setApproverPrivilege("u_mia", false);
    await hr.setApproverPrivilege("u_leo", true);
    await hr.setApproverPrivilege("u_mia", true);
    const list = await hr.listApproverPrivileges();
    expect(list.find((x) => x.person.id === "u_mia")!.person.approverNumber).toBe(3);
    expect(list.find((x) => x.person.id === "u_leo")!.person.approverNumber).toBe(4);
    expect(list.some((x) => x.person.id === "u_admin")).toBe(false);
    await expect(hr.setApproverPrivilege("u_admin", true)).rejects.toThrow(
      /System Admin accounts cannot be approvers/,
    );
  });

  it("only HR can change it, and every change is in the audit log", async () => {
    for (const email of ["admin@demo.com", "ethan@demo.com", "approver@demo.com"]) {
      await expect((await as(email)).setApproverPrivilege("u_mia", true)).rejects.toThrow(
        /Only HR/,
      );
    }
    const hr = await as("hr@demo.com");
    await hr.setApproverPrivilege("u_mia", true);
    await hr.setApproverPrivilege("u_mia", false);
    const audit = await (await as("admin@demo.com")).listAudit();
    expect(audit[0]!.action).toBe("Turned off the Approver privilege for Mia Santos (EMP-0002)");
    expect(audit[0]!.actorLabel).toMatch(/Hannah Reyes/);
    expect(audit[1]!.action).toBe(
      "Turned on the Approver privilege for Mia Santos (EMP-0002) as Approver 3",
    );
    for (const person of await hr.listApprovers()) await hr.setApproverPrivilege(person.id, false);
    expect(await hr.listApprovers()).toEqual([]);
  });

  it("every approver who is not part of a case sees it (H-021)", async () => {
    const dante = await as("approver2@demo.com");
    const paula = await as("approver@demo.com");
    const ids = async (api: Awaited<ReturnType<typeof as>>) =>
      (await api.listCases({}))
        .filter((c) => c.relation === "approver")
        .map((c) => c.id)
        .sort();
    expect(await ids(dante)).toEqual(await ids(paula));
    expect(await ids(dante)).toContain("c2");
    expect((await dante.getCase("c2")).approver).toBeNull();
  });

  it("upgrades saved demo data that still has approver accounts and invitations", async () => {
    await as("hr@demo.com"); // seeds the store
    const raw = JSON.parse(store.get("hear.db.v1")!);
    const paula = raw.users.find((u: { id: string }) => u.id === "u_paula");
    paula.role = "approver";
    delete paula.approverTagged;
    raw.invitations.push({
      id: "inv_old",
      email: "old@demo.com",
      name: "Old Invite",
      role: "approver",
      departmentId: null,
      token: "oldtoken",
      invitedById: "u_hr",
      createdAt: new Date(clock).toISOString(),
      acceptedAt: null,
    });
    store.set("hear.db.v1", JSON.stringify(raw));
    const hr = await as("hr@demo.com");
    const p = (await hr.listAccounts({ q: "APR-0001" })).rows[0]!;
    expect(p.role).toBe("employee");
    expect(p.isApprover).toBe(true);
    const inv = (await hr.listInvitations()).find((i) => i.email === "old@demo.com")!;
    expect(inv.role).toBe("employee");
    expect(inv.giveApprover).toBe(true);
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
    const filed = await api.submitReport(
      report({
        people: [{ employeeId: "u_paula", name: "Paula", role: "witness", roleOther: "" }],
      }),
      [],
    );
    const paula = await as("approver@demo.com");
    await expect(paula.getCase(filed.id)).rejects.toThrow(/do not have access/);
    await expect(paula.decideReport(filed.id, true, "")).rejects.toThrow(/do not have access/);
    await (await as("approver2@demo.com")).decideReport(filed.id, true, "");
  });
});

describe("report submission rules", () => {
  it.each(["ethan@demo.com", "hr@demo.com"])(
    "accepts an unremembered location for %s",
    async (email) => {
      const reporter = await as(email);
      const filed = await reporter.submitReport(report({ locationId: "unknown" }), []);
      const restored = await (await as(email)).getCase(filed.id);
      expect(restored.location).toBe("I can't remember");
      const author = { name: "Test HR", position: "HR" };
      expect(assistReply(restored, [], "summarize", author, clock).text).toContain(
        "at a location the reporter could not recall",
      );
      expect(
        assistReply(restored, [], "draft NTE", author, clock).draft?.fields["allegations"],
      ).toContain("at a location the reporter could not recall");
    },
  );
  it("requires 50 non-padding description characters", async () => {
    const ethan = await as("ethan@demo.com");
    for (const description of ["x".repeat(49), ` ${"x".repeat(49)} `, " ".repeat(50)]) {
      await expect(ethan.submitReport(report({ description }), [])).rejects.toThrow(/at least 50/);
    }
    await expect(
      ethan.submitReport(report({ description: "x".repeat(50) }), []),
    ).resolves.toBeTruthy();
    await expect(ethan.submitReport(report({ locationId: "invalid" }), [])).rejects.toThrow(
      /Choose where/,
    );
  });
  it.each(["ethan@demo.com", "hr@demo.com"])(
    "persists a custom source of knowledge for %s",
    async (email) => {
      const reporter = await as(email);
      const filed = await reporter.submitReport(
        report({ sourceId: "other", sourceOther: "  Learned during an internal review.  " }),
        [],
      );
      const reloaded = await as(email);
      expect((await reloaded.getCase(filed.id)).source).toBe(
        "Other: Learned during an internal review.",
      );
    },
  );
  it.each([undefined, "   ", "ab", "x".repeat(301)])(
    "rejects missing or invalid custom source text (%#)",
    async (sourceOther) => {
      const ethan = await as("ethan@demo.com");
      await expect(
        ethan.submitReport(
          report({ sourceId: "other", ...(sourceOther === undefined ? {} : { sourceOther }) }),
          [],
        ),
      ).rejects.toThrow(/Describe how you know/);
    },
  );
  it("ignores custom source text when a predefined source is selected", async () => {
    const ethan = await as("ethan@demo.com");
    const filed = await ethan.submitReport(report({ sourceOther: "Unused draft text" }), []);
    expect((await ethan.getCase(filed.id)).source).toBe("I saw it happen");
    expect(store.get("hear.db.v1")).not.toContain("Unused draft text");
  });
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
    // An approver may file a report; they are simply left out of deciding it.
    const paula = await as("approver@demo.com");
    const own = await paula.submitReport(report(), []);
    expect((await paula.getCase(own.id)).permissions.decideReport).toBe(false);
  });
  it("rate limits after 3 reports in an hour", async () => {
    const ethan = await as("ethan@demo.com");
    for (let i = 0; i < 3; i++) await ethan.submitReport(report(), []);
    await expect(ethan.submitReport(report(), [])).rejects.toThrow(/last hour/);
    clock += 3600_001;
    await expect(ethan.submitReport(report(), [])).resolves.toBeTruthy();
  });
  it("generates unique non-sequential case codes", async () => {
    const ethan = await as("ethan@demo.com");
    const a = await ethan.submitReport(report(), []);
    const b = await ethan.submitReport(report(), []);
    expect(a.code).not.toBe(b.code);
    expect(a.code).toMatch(/^HEAR-\d{2}-[A-Z2-9]{4}$/);
    expect(a.reported).toEqual({ name: "Leo Garcia", email: "leo@demo.com" });
  });
});

describe("evidence attachments", () => {
  it("persists shared links and lets authorized reviewers open them", async () => {
    const ethan = await as("ethan@demo.com");
    const urls = [
      "https://drive.google.com/file/d/demo/view",
      "https://onedrive.live.com/?id=demo",
    ];
    const filed = await ethan.submitReport(
      report({ evidenceLinks: urls.map((url) => `  ${url}  `) }),
      [],
    );
    const reloaded = await as("ethan@demo.com");
    const evidence = await reloaded.listEvidence(filed.id);
    expect(evidence.map((e) => e.mime)).toEqual(["text/uri-list", "text/uri-list"]);
    expect(await reloaded.openEvidence(evidence[0]!.id)).toBe(urls[0]);
    const hr = await as("hr@demo.com");
    expect(await hr.openEvidence(evidence[1]!.id)).toBe(urls[1]);
    const paula = await as("approver@demo.com");
    expect(await paula.openEvidence(evidence[0]!.id)).toBe(urls[0]);
    const mia = await as("mia@demo.com");
    await expect(mia.openEvidence(evidence[0]!.id)).rejects.toThrow(/do not have access/);
    await expect(anon().openEvidence(evidence[0]!.id)).rejects.toThrow(/session/);

    await paula.decideReport(filed.id, true, "");
    await hr.saveDocument(
      filed.id,
      "nte",
      {
        to: "Leo Garcia",
        subject: "NTE",
        allegations: "Synthetic allegations.",
        policy: "Section 1.1",
        instructions: "Reply in 5 days.",
      },
      { submit: true },
    );
    const nte = (await paula.getCase(filed.id)).documents.find((d) => d.kind === "nte")!;
    await paula.decideDocument(nte.id, true, "", false);
    const leo = await as("leo@demo.com");
    expect(await leo.listEvidence(filed.id)).toEqual([]);
    await expect(leo.openEvidence(evidence[0]!.id)).rejects.toThrow(/do not have access/);
  });
  it.each([
    "javascript:alert(1)",
    "data:text/html,test",
    "ftp://example.com/file",
    "not-a-url",
    "https://user:password@example.com/file",
  ])("rejects unsafe or invalid evidence links (%#)", async (url) => {
    const ethan = await as("ethan@demo.com");
    await expect(ethan.submitReport(report({ evidenceLinks: [url] }), [])).rejects.toThrow(
      /valid evidence link/,
    );
  });
  it("limits the number of evidence links", async () => {
    const ethan = await as("ethan@demo.com");
    await expect(
      ethan.submitReport(
        report({
          evidenceLinks: Array.from(
            { length: MAX_EVIDENCE_LINKS + 1 },
            (_, i) => `https://example.com/${i}`,
          ),
        }),
        [],
      ),
    ).rejects.toThrow(/evidence links/);
  });
  it("accepts files up to 500 MB and rejects larger files on submission and later upload", async () => {
    // Override metadata to test the boundary without allocating 500 MB in the test runner.
    const file = (size: number) => {
      const attachment = new File(["synthetic PDF"], "test.pdf", { type: "application/pdf" });
      Object.defineProperty(attachment, "size", { value: size });
      return attachment;
    };
    expect(MAX_EVIDENCE_BYTES).toBe(500 * 1024 * 1024);
    const ethan = await as("ethan@demo.com");
    await expect(ethan.submitReport(report(), [file(MAX_EVIDENCE_BYTES + 1)])).rejects.toThrow(
      /500 MB/,
    );
    const filed = await ethan.submitReport(report(), [file(MAX_EVIDENCE_BYTES)]);
    expect((await ethan.listEvidence(filed.id))[0]!.size).toBe(MAX_EVIDENCE_BYTES);
    await expect(
      ethan.uploadEvidence(filed.id, [file(MAX_EVIDENCE_BYTES)]),
    ).resolves.toBeUndefined();
    await expect(ethan.uploadEvidence(filed.id, [file(MAX_EVIDENCE_BYTES + 1)])).rejects.toThrow(
      /500 MB/,
    );
  });
});

describe("confidentiality", () => {
  it("does not expose custom source text to case participants", async () => {
    const ethan = await as("ethan@demo.com");
    const filed = await ethan.submitReport(
      report({ sourceId: "other", sourceOther: "Reporter-specific source details" }),
      [],
    );
    const hr = await as("hr@demo.com");
    await hr.addParticipant(filed.id, "u_mia");
    const mia = await as("mia@demo.com");
    const visible = await mia.getCase(filed.id);
    expect(visible.source).toBe("Other");
    expect(JSON.stringify(visible)).not.toContain("Reporter-specific source details");
    expect((await hr.getCase(filed.id)).source).toContain("Reporter-specific source details");
  });
  it("the accused cannot see a case before an NTE is issued", async () => {
    const ethan = await as("ethan@demo.com"); // accused in c2 (pending)
    const list = await ethan.listCases({});
    expect(list.find((c) => c.id === "c2")).toBeUndefined();
    await expect(ethan.getCase("c2")).rejects.toThrow(/do not have access/);
  });
  it("by default (Hidden), the accused sees Confidential reporter and not the reporter identity, raw report or evidence", async () => {
    const leo = await as("leo@demo.com"); // accused in c1 (NTE issued)
    const c = await leo.getCase("c1");
    expect(c.reporter).toBeNull();
    expect(c.reporterNameVisibility).toBe("hidden");
    // The reported employee reads what was reported (Hear revisions #31), not who reported it.
    expect(c.description).toBeTruthy();
    expect(JSON.stringify(c)).not.toContain("Ethan");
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
  it("any eligible approver can decide; the first decision counts (H-021)", async () => {
    const dante = await as("approver2@demo.com");
    const paula = await as("approver@demo.com");
    await expect(paula.decideReport("c2", false, "no")).rejects.toThrow(/reason/);
    await dante.decideReport("c2", true, "");
    await expect(paula.decideReport("c2", true, "")).rejects.toThrow(
      /already decided by Dante Villanueva/,
    );
    const seen = await paula.getCase("c2");
    expect(seen.approver?.name).toBe("Dante Villanueva");
    expect(seen.permissions.decideReport).toBe(false);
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
    // accused now sees the approved NTE only; c2 was filed while Hidden
    const asAccused = await ethan.getCase("c2");
    expect(asAccused.relation).toBe("accused");
    expect(asAccused.documents.map((d) => d.version)).toEqual([2]);
    expect(asAccused.reporter).toBeNull();
    expect(asAccused.reporterNameVisibility).toBe("hidden");
    await ethan.saveDocument(
      "c2",
      "explanation",
      { body: "I disagree with the claims." },
      { submit: true },
    );
    await expect(
      hr.saveDocument(
        "c2",
        "nod",
        { to: "Ethan", subject: "NOD", findings: "Found liable.", penalty: "Written warning" },
        { submit: true },
      ),
    ).rejects.toThrow(/Employment status/);
    const nodFields = {
      to: "Ethan",
      subject: "NOD",
      employmentStatus: "Regular",
      findings: "Found liable.",
      penalty: "Written warning",
      resolutionSummary: "Warning issued.",
    };
    await expect(hr.saveDocument("c2", "nod", nodFields, { submit: true })).rejects.toThrow(
      /valid effectivity/,
    );
    await expect(
      hr.saveDocument(
        "c2",
        "nod",
        {
          ...nodFields,
          effectivity: "Effective from 2026-12-15 to 2026-12-19",
        },
        { submit: true },
      ),
    ).rejects.toThrow(/valid effectivity/);
    await hr.saveDocument(
      "c2",
      "nod",
      { ...nodFields, effectivity: "Effective immediately" },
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
  it("group chat shows Confidential reporter to the accused on Hidden cases and full name to HR", async () => {
    const hr = await as("hr@demo.com");
    await hr.addParticipant("c1", "u_ethan");
    const ethan = await as("ethan@demo.com");
    await ethan.sendMessage("c1", "group", "Hello from the reporter");
    const leo = await as("leo@demo.com");
    const leoCase = await leo.getCase("c1");
    expect(leoCase.participants.map((p) => p.name)).toContain("Confidential reporter");
    expect(leoCase.participants.map((p) => p.name)).not.toContain("Ethan Cruz");
    const msgs = await leo.listMessages("c1", "group");
    const last = msgs[msgs.length - 1];
    expect(last!.senderLabel).toBe("Confidential reporter");
    expect((await hr.listMessages("c1", "group")).at(-1)!.senderLabel).toBe("Ethan Cruz");
  });
});

describe("reporter visibility setting (H-018)", () => {
  it("defaults new companies to Hidden", async () => {
    const emp = await as("ethan@demo.com");
    expect(await emp.getCompanySettings()).toMatchObject({ reporterNameVisibility: "hidden" });
  });

  it("allows only HR and System Admin (Owner) to change the setting and records activity history", async () => {
    const emp = await as("ethan@demo.com");
    await expect(emp.updateCompanySettings({ reporterNameVisibility: "shown" })).rejects.toThrow(
      /Only HR or the System Admin/,
    );

    const approver = await as("approver@demo.com");
    await expect(
      approver.updateCompanySettings({ reporterNameVisibility: "shown" }),
    ).rejects.toThrow(/Only HR or the System Admin/);

    const hr = await as("hr@demo.com");
    expect(await hr.updateCompanySettings({ reporterNameVisibility: "shown" })).toMatchObject({
      reporterNameVisibility: "shown",
    });

    clock += 60_000;
    const admin = await as("admin@demo.com");
    expect(await admin.updateCompanySettings({ reporterNameVisibility: "hidden" })).toMatchObject({
      reporterNameVisibility: "hidden",
    });

    const hrLog = await hr.listActivityLog("all");
    const hrChange = hrLog.find((e) =>
      e.action.includes(
        'Changed "Reporter name visible to reported employee" from Hidden to Shown',
      ),
    );
    const adminChange = hrLog.find((e) =>
      e.action.includes(
        'Changed "Reporter name visible to reported employee" from Shown to Hidden',
      ),
    );
    expect(hrChange).toBeDefined();
    expect(hrChange!.actorLabel).toBe("You");
    expect(hrChange!.at).toBeTruthy();
    expect(adminChange).toBeDefined();
    expect(adminChange!.actorLabel).toBe("Alex Admin");
    expect(adminChange!.at).toBeTruthy();

    const auditLog = await admin.listAudit();
    expect(
      auditLog.some((a) =>
        a.action.includes(
          'Changed "Reporter name visible to reported employee" from Hidden to Shown',
        ),
      ),
    ).toBe(true);
    expect(
      auditLog.some((a) =>
        a.action.includes(
          'Changed "Reporter name visible to reported employee" from Shown to Hidden',
        ),
      ),
    ).toBe(true);
  });

  it("snapshots visibility onto new cases and does not change existing cases", async () => {
    const hr = await as("hr@demo.com");
    const paula = await as("approver@demo.com");
    const mia = await as("mia@demo.com");
    const leo = await as("leo@demo.com");

    // Case filed while Hidden
    const hiddenCase = await mia.submitReport(report({ accusedId: "u_leo" }), []);

    // Switch setting to Shown
    await hr.updateCompanySettings({ reporterNameVisibility: "shown" });

    // Existing cases (c1 and hiddenCase) stay Hidden
    expect((await leo.getCase("c1")).reporter).toBeNull();
    expect((await leo.getCase("c1")).reporterNameVisibility).toBe("hidden");

    // New case filed while Shown
    const shownCase = await mia.submitReport(report({ accusedId: "u_leo" }), []);

    // Switch back to Hidden; shownCase must keep Shown
    await hr.updateCompanySettings({ reporterNameVisibility: "hidden" });

    for (const id of [hiddenCase.id, shownCase.id]) {
      await paula.decideReport(id, true, "Proceed.");
      await hr.saveDocument(
        id,
        "nte",
        {
          to: "Leo Garcia",
          subject: "NTE",
          allegations: "Allegations.",
          policy: "Section 1",
          instructions: "Reply in 5 days.",
        },
        { submit: true },
      );
      const doc = (await paula.getCase(id)).documents.find((d) => d.status === "pending_approval")!;
      await paula.decideDocument(doc.id, true, "", false);
    }

    const accusedHidden = await leo.getCase(hiddenCase.id);
    expect(accusedHidden.reporter).toBeNull();
    expect(accusedHidden.reporterNameVisibility).toBe("hidden");

    const accusedShown = await leo.getCase(shownCase.id);
    expect(accusedShown.reporter).toEqual({ id: "u_mia", name: "Mia Santos" });
    expect(accusedShown.reporterNameVisibility).toBe("shown");

    // Other roles are unaffected and always see the reporter's name
    expect((await hr.getCase(hiddenCase.id)).reporter).toEqual({ id: "u_mia", name: "Mia Santos" });
    expect((await paula.getCase(hiddenCase.id)).reporter).toEqual({
      id: "u_mia",
      name: "Mia Santos",
    });
    expect((await mia.getCase(hiddenCase.id)).reporter).toEqual({
      id: "u_mia",
      name: "Mia Santos",
    });
    await hr.addParticipant(hiddenCase.id, "u_ramon");
    const ramon = await as("hr2@demo.com");
    expect((await ramon.getCase(hiddenCase.id)).reporter).toEqual({
      id: "u_mia",
      name: "Mia Santos",
    });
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

describe("Hear revisions: report form and case chat", () => {
  const input = (over: Partial<ReportInput> = {}): ReportInput => ({
    accusedId: "u_leo",
    involvedIds: [],
    categoryId: "cat1",
    subcategory: "Expense claims",
    severity: "low",
    sourceId: "src1",
    incidentDateFrom: "2026-11-20",
    locationId: "loc1",
    departmentId: "dep1",
    description: "A long enough description of what happened, well past fifty characters.",
    termsAccepted: true,
    ...over,
  });

  it("needs an eSignature to file a report", async () => {
    const raw = createLocalApi({ store, sessionStore: kv(), now: () => clock });
    await raw.signIn("ethan@demo.com", "hear1234");
    await expect(raw.submitReport(input(), [])).rejects.toThrow(/eSignature/);
  });

  it("takes an unremembered date, and no department when the location is unremembered", async () => {
    const ethan = await as("ethan@demo.com");
    await expect(ethan.submitReport(input({ incidentDateFrom: "" }), [])).rejects.toThrow(/date/);
    await expect(ethan.submitReport(input({ departmentId: "" }), [])).rejects.toThrow(/department/);
    const filed = await ethan.submitReport(
      input({
        incidentDateFrom: "",
        incidentDateUnknown: true,
        departmentId: "",
        locationId: "unknown",
      }),
      [],
    );
    const view = await ethan.getCase(filed.id);
    expect(view.incidentDateUnknown).toBe(true);
    expect(view.location).toBe("I can't remember");
  });

  it("lets the reporter post in the case chat, with a file, and shows each sender's part", async () => {
    const ethan = await as("ethan@demo.com");
    const pic = new File([new Uint8Array([1, 2, 3])], "photo.png", { type: "image/png" });
    await ethan.sendMessage("c1", "group", "", pic);
    await (await as("hr@demo.com")).sendMessage("c1", "group", "Thanks, noted.");
    const msgs = await (await as("leo@demo.com")).listMessages("c1", "group");
    const last = msgs.slice(-2);
    expect(last.map((m) => [m.senderLabel, m.senderRole])).toEqual([
      ["Confidential reporter", "Reporter"],
      [expect.any(String), "HR"],
    ]);
    expect(last[0]!.attachment?.name).toBe("photo.png");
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
    const emp = createLocalApi({ store, sessionStore: kv(), now: () => clock });
    await emp.signIn("ethan@demo.com", "hear1234");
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

describe("Independent locations and departments", () => {
  it("restricts changes to HR and reserves names within each list", async () => {
    const hr = await as("hr@demo.com");
    for (const kind of ["locations", "departments"] as const) {
      for (const email of ["ethan@demo.com", "admin@demo.com"]) {
        await expect((await as(email)).saveRefItem(kind, { name: "Central" })).rejects.toThrow(
          /Only HR/,
        );
      }
      await expect(hr.saveRefItem(kind, { name: "   " })).rejects.toThrow(/name/);
      await hr.saveRefItem(kind, { name: " Central " });
      const row = (await hr.getReferenceData())[kind].find((item) => item.name === "Central")!;
      await hr.saveRefItem(kind, { id: row.id, name: "North" });
      await hr.setRefActive(kind, row.id, false);
      await expect(hr.saveRefItem(kind, { name: "nORth" })).rejects.toThrow(/already exists/);
    }
  });

  it("accepts independent selections and preserves historical labels after deactivation", async () => {
    const reporter = await as("ethan@demo.com");
    const hr = await as("hr@demo.com");
    const filed = await reporter.submitReport(
      report({ locationId: "loc4", departmentId: "dep2" }),
      [],
    );
    await hr.setRefActive("locations", "loc4", false);
    expect((await hr.getReferenceData()).departments.some((d) => d.id === "dep2")).toBe(true);
    await reporter.submitReport(report({ locationId: "unknown", departmentId: "dep2" }), []);
    await hr.setRefActive("departments", "dep2", false);
    await expect(reporter.submitReport(report({ departmentId: "dep2" }), [])).rejects.toThrow(
      /department/,
    );
    expect(await reporter.getCase(filed.id)).toMatchObject({
      location: "Davao branch",
      department: "Finance",
    });
    expect((await hr.getStats({})).byDepartment.map((d) => d.label)).toContain("Finance");
    await reporter.submitReport(
      report({ locationId: "unknown", departmentId: "other", departmentOther: "Security" }),
      [],
    );
  });

  it("merges legacy department references without changing case locations", async () => {
    const hr = await as("hr@demo.com");
    const raw = JSON.parse(store.get("hear.db.v1")!);
    raw.ref.departments.find((d: { id: string }) => d.id === "dep1").active = false;
    raw.ref.departments.push({ id: "dep14", name: " SALES ", locationId: "loc4", active: true });
    raw.cases[0].departmentId = "dep14";
    raw.users[0].departmentId = "dep14";
    raw.invitations.push({ departmentId: "dep14" });
    store.set("hear.db.v1", JSON.stringify(raw));
    const ref = await hr.getReferenceData(true);
    expect(ref.departments.some((d) => "locationId" in d || d.id === "dep14")).toBe(false);
    expect(ref.departments.find((d) => d.id === "dep1")?.active).toBe(true);
    const migrated = JSON.parse(store.get("hear.db.v1")!);
    expect(migrated.cases[0]).toMatchObject({
      departmentId: "dep1",
      locationId: raw.cases[0].locationId,
    });
    expect(migrated.users[0].departmentId).toBe("dep1");
    expect(migrated.invitations[0].departmentId).toBe("dep1");
  });
});

describe("companies (H-028.1)", () => {
  it("puts every demo account and new invitation in the demo company", async () => {
    const hr = await as("hr@demo.com");
    expect((await hr.getSession())!.user.companyId).toBe("co_demo");
    const made = await hr.inviteUser({
      name: "Nia Ramos",
      email: "nia@demo.com",
      role: "employee",
      departmentId: null,
    });
    if (!("profile" in made)) throw new Error("expected an account");
    expect(made.profile.companyId).toBe("co_demo");
    const inv = (await hr.listInvitations()).find((i) => i.email === "nia@demo.com");
    expect(inv).toBeTruthy();
    const db = JSON.parse(store.get("hear.db.v1")!);
    expect(
      db.invitations.find((i: { email: string }) => i.email === "nia@demo.com").companyId,
    ).toBe("co_demo");
  });

  it("upgrades demo data saved before companies existed", async () => {
    await (await as("hr@demo.com")).getSession();
    const db = JSON.parse(store.get("hear.db.v1")!);
    delete db.companies;
    for (const u of db.users) delete u.companyId;
    for (const i of db.invitations) delete i.companyId;
    store.set("hear.db.v1", JSON.stringify(db));
    const api = await as("ethan@demo.com");
    expect((await api.getSession())!.user.companyId).toBe("co_demo");
    expect(JSON.parse(store.get("hear.db.v1")!).companies).toEqual([
      expect.objectContaining({ id: "co_demo", name: "Demo Corp", code: "DEMO", status: "active" }),
    ]);
  });
});

describe("two companies (H-028.2)", () => {
  it("shows each company only its own people, cases, options and activity", async () => {
    const look = async (email: string) => {
      const hr = await as(email);
      return JSON.stringify([
        await hr.listCases({}),
        await hr.listPeople(),
        await hr.listApprovers(),
        await hr.listInvitations(),
        await hr.listActivityLog("all"),
        await hr.getDashboard(),
      ]);
    };
    const demo = await look("hr@demo.com");
    const sample = await look("hr@sample.com");
    expect(demo).toContain("Ethan Cruz");
    expect(sample).toContain("Carlo Mendoza");
    for (const theirs of ["Carlo Mendoza", "Tess Navarro", "@sample.com", "s_u_", "s_c1"])
      expect(demo).not.toContain(theirs);
    for (const theirs of ["Ethan Cruz", "Paula Lim", "@demo.com", '"u_', '"c1"'])
      expect(sample).not.toContain(theirs);
  });

  it("signs in every demo account listed on the sign-in page, with the name shown there", async () => {
    const page = fs.readFileSync("src/routes/signin.tsx", "utf8");
    const listed = [...page.matchAll(/email: "([^"]+)", name: "([^"]+)"/g)];
    expect(listed).toHaveLength(16);
    for (const [, email, name] of listed)
      expect((await (await as(email!)).getSession())!.user.name).toBe(name);
  });

  it("says not found for the other company's case, and refuses its people", async () => {
    const hr = await as("hr@sample.com");
    const missing = await hr.getCase("no-such-case").catch((e: Error) => e.message);
    await expect(hr.getCase("c1")).rejects.toThrow(missing as string);
    const employee = await as("ethan@sample.com");
    await expect(employee.submitReport(report(), [])).rejects.toThrow(/Choose the person/);
  });

  it("keeps changes, settings and invitations in the company that made them", async () => {
    const sample = await as("hr@sample.com");
    await sample.updateCompanySettings({ reporterNameVisibility: "shown" });
    await sample.saveRefItem("locations", { name: "Baguio branch" });
    const demo = await as("hr@demo.com");
    expect((await demo.getCompanySettings()).reporterNameVisibility).toBe("hidden");
    expect(JSON.stringify(await demo.getReferenceData())).not.toContain("Baguio branch");
    const made = await sample.inviteUser({
      name: "Nia Ramos",
      email: "nia@sample.com",
      role: "employee",
      departmentId: null,
    });
    if (!("profile" in made)) throw new Error("expected an account");
    expect(made.profile.companyId).toBe("co_sample");
    await expect(
      demo.inviteUser({
        name: "Nia Ramos",
        email: "nia@sample.com",
        role: "employee",
        departmentId: null,
      }),
    ).rejects.toThrow("Someone already has an account with this email.");
  });

  it("tells each person which company they are in (H-028.3)", async () => {
    expect(await (await as("ethan@demo.com")).getMyCompany()).toMatchObject({
      name: "Demo Corp",
      code: "DEMO",
    });
    expect(await (await as("admin@sample.com")).getMyCompany()).toMatchObject({
      name: "Sample Inc",
      code: "SAMPLE",
    });
  });

  it("turns maintenance on for the whole site", async () => {
    await (await as("admin@sample.com")).setMaintenance({ enabled: true });
    expect((await anon().getMaintenance()).enabled).toBe(true);
    await expect((await as("hr@demo.com")).listPeople()).rejects.toThrow(/maintenance/);
  });
});

describe("Terms and Conditions", () => {
  it("is public, required at sign-up, and recorded with the version", async () => {
    const anonApi = anon();
    const inviteToken = await pendingInvite("withterms@demo.com");
    const terms = await anonApi.getTerms();
    expect(terms.version).toBe(1);
    expect(terms.sections.length).toBeGreaterThan(0);
    await expect(
      anonApi.signUp({
        name: "No Terms",
        email: "noterms@demo.com",
        password: "longpassword",
        acceptTerms: false,
        inviteToken,
      }),
    ).rejects.toThrow(/Terms and Conditions/);
    const created = await anonApi.signUp({
      name: "With Terms",
      email: "withterms@demo.com",
      password: "longpassword",
      acceptTerms: true,
      inviteToken,
    });
    expect(created.user.termsAcceptance).toMatchObject({ version: 1 });
    expect(created.user.termsAcceptance?.acceptedAt).toBeTruthy();
  });

  it("lets HR publish a new version and asks the user to accept it", async () => {
    const employee = await as("ethan@demo.com");
    await expect(employee.publishTerms([{ id: "x", title: "Too", body: "short" }])).rejects.toThrow(
      /Only HR or the System Admin/,
    );
    const hr = await as("hr@demo.com");
    const current = await hr.getTerms();
    const same = await hr.publishTerms(current.sections);
    expect(same.version).toBe(current.version);
    const published = await hr.publishTerms(
      current.sections.map((s, i) =>
        i === 0 ? { ...s, body: `${s.body} Updated wording for review.` } : s,
      ),
    );
    expect(published.version).toBe(current.version + 1);
    const ethan = await as("ethan@demo.com");
    expect((await ethan.getSession())?.user.termsAcceptance?.version).toBe(1);
    const accepted = await ethan.acceptTerms();
    expect(accepted.user.termsAcceptance?.version).toBe(published.version);
  });

  it("records the terms acknowledgement on a filed report", async () => {
    const ethan = await as("ethan@demo.com");
    await expect(ethan.submitReport(report({ termsAccepted: false }), [])).rejects.toThrow(
      /Terms and Conditions/,
    );
    const filed = await ethan.submitReport(report(), []);
    const raw = JSON.parse(store.get("hear.db.v1")!) as {
      cases: { id: string; termsVersion?: number; termsAcceptedAt?: string }[];
    };
    const saved = raw.cases.find((c) => c.id === filed.id);
    expect(saved?.termsVersion).toBe(1);
    expect(saved?.termsAcceptedAt).toBeTruthy();
  });
});

describe("case chat (call of Dec 21)", () => {
  const issueNotice = async (id: string) => {
    const hr = await as("hr@demo.com");
    const paula = await as("approver@demo.com");
    await paula.decideReport(id, true, "");
    await hr.saveDocument(
      id,
      "nte",
      {
        to: "Leo Garcia",
        subject: "NTE",
        allegations: "Late three times.",
        policy: "Section 1.1",
        instructions: "Reply in 5 days.",
      },
      { submit: true },
    );
    const nte = (await paula.getCase(id)).documents.find((d) => d.status === "pending_approval")!;
    await paula.decideDocument(nte.id, true, "", false);
  };

  it("adds a person at once, with no invitation to accept", async () => {
    const ethan = await as("ethan@demo.com");
    const filed = await ethan.submitReport(report(), []);
    const hr = await as("hr@demo.com");
    const result = await hr.inviteToCase(filed.id, { userId: "u_mia", role: "witness" });
    expect(result.sent).toBe(true);
    expect(result.invite?.status).toBe("accepted");
    const mia = await as("mia@demo.com");
    expect((await mia.getCase(filed.id)).relation).toBe("participant");
    expect(await mia.myPendingCaseInvites()).toEqual([]);
    expect((await mia.listNotifications()).some((n) => n.title === "Added to a case")).toBe(true);
    await expect(hr.inviteToCase(filed.id, { userId: "u_leo", role: "involved" })).rejects.toThrow(
      /once the Notice to Explain is issued/,
    );
  });

  it("lets a person HR adds read what happened", async () => {
    const ethan = await as("ethan@demo.com");
    const filed = await ethan.submitReport(report(), []);
    const hr = await as("hr@demo.com");
    await hr.inviteToCase(filed.id, { userId: "u_mia", role: "witness" });
    const mia = await as("mia@demo.com");
    expect((await mia.getCase(filed.id)).description).toBe(report().description);
  });

  it("signs every approved notice with the approver's eSignature", async () => {
    const ethan = await as("ethan@demo.com");
    const filed = await ethan.submitReport(report(), []);
    await issueNotice(filed.id);
    const hr = await as("hr@demo.com");
    const nte = (await hr.getCase(filed.id)).documents.find((d) => d.kind === "nte")!;
    expect(nte.status).toBe("approved");
    expect(nte.approval?.signature?.image).toBe(TEST_SIGNATURE);
  });

  it("does not approve a notice for an approver with no eSignature", async () => {
    const ethan = await as("ethan@demo.com");
    const filed = await ethan.submitReport(report(), []);
    const hr = await as("hr@demo.com");
    const paula = await as("approver@demo.com");
    await paula.decideReport(filed.id, true, "");
    await hr.saveDocument(
      filed.id,
      "nte",
      {
        to: "Leo Garcia",
        subject: "NTE",
        allegations: "Late three times.",
        policy: "Section 1.1",
        instructions: "Reply in 5 days.",
      },
      { submit: true },
    );
    await paula.saveSignature(null);
    const nte = (await paula.getCase(filed.id)).documents.find(
      (d) => d.status === "pending_approval",
    )!;
    await expect(paula.decideDocument(nte.id, true, "", false)).rejects.toThrow(
      /Save your eSignature in Settings/,
    );
    await paula.decideDocument(nte.id, false, "Please add the dates.", false);
    expect((await hr.getCase(filed.id)).documents.find((d) => d.id === nte.id)!.status).toBe(
      "rejected",
    );
  });

  it("adds no one without an account, and HR can still remove a person", async () => {
    const ethan = await as("ethan@demo.com");
    const filed = await ethan.submitReport(report(), []);
    const hr = await as("hr@demo.com");
    expect(
      await hr.inviteToCase(filed.id, { email: "nobody@example.com", role: "approver" }),
    ).toEqual({
      sent: false,
      message: "nobody@example.com doesn't have a Hear account yet, so they weren't added.",
    });
    await hr.inviteToCase(filed.id, { userId: "u_mia", role: "involved" });
    await hr.removeParticipant(filed.id, "u_mia");
    await expect((await as("mia@demo.com")).getCase(filed.id)).rejects.toThrow(
      /do not have access/,
    );
  });

  it("adds the people named in the report once the Notice to Explain is issued", async () => {
    const ethan = await as("ethan@demo.com");
    const filed = await ethan.submitReport(
      report({ people: [{ employeeId: "u_mia", name: "Mia", role: "witness", roleOther: "" }] }),
      [],
    );
    const mia = await as("mia@demo.com");
    await expect(mia.getCase(filed.id)).rejects.toThrow(/do not have access/);
    await issueNotice(filed.id);
    const seen = await mia.getCase(filed.id);
    expect(seen.relation).toBe("participant");
    expect(seen.permissions.postGroupChat).toBe(true);
  });

  it("keeps the private chat between the reporter and the reported employee", async () => {
    const ethan = await as("ethan@demo.com");
    const filed = await ethan.submitReport(report(), []);
    const leo = await as("leo@demo.com");
    const hr = await as("hr@demo.com");
    expect((await ethan.getCase(filed.id)).permissions.viewPartiesChat).toBe(false);
    await issueNotice(filed.id);

    await ethan.sendMessage(filed.id, "parties", "Can we talk?");
    await leo.sendMessage(filed.id, "parties", "Yes.");
    const msgs = await leo.listMessages(filed.id, "parties");
    expect(msgs.map((m) => m.body)).toEqual(["Can we talk?", "Yes."]);
    // The company hides reporters' names: the reported employee sees "Confidential reporter".
    expect(msgs[0]!.senderLabel).toBe("Confidential reporter");

    await expect(hr.listMessages(filed.id, "parties")).rejects.toThrow(/not part of/);
    await expect(hr.sendMessage(filed.id, "parties", "Hi")).rejects.toThrow(/cannot post/);
    await expect(hr.sendMessage(filed.id, "private", "Hi")).rejects.toThrow(/has closed/);
  });
});

describe("Auto-send reports to all approvers (H-021)", () => {
  const newReports = async (email: string) =>
    (await (await as(email)).listNotifications()).filter((n) => n.title === "New report to review");

  it("notifies every eligible approver and no one who is part of the report", async () => {
    await (await as("hr@demo.com")).setApproverPrivilege("u_mia", true);
    const ethan = await as("ethan@demo.com");
    const filed = await ethan.submitReport(
      report({ people: [{ employeeId: "u_mia", name: "Mia", role: "witness", roleOther: "" }] }),
      [],
    );
    for (const email of ["approver@demo.com", "approver2@demo.com"])
      expect((await newReports(email)).some((n) => n.caseId === filed.id)).toBe(true);
    expect((await newReports("mia@demo.com")).some((n) => n.caseId === filed.id)).toBe(false);
    await expect((await as("mia@demo.com")).getCase(filed.id)).rejects.toThrow(
      /do not have access/,
    );
  });

  it("tells HR of an automatic approval even with Approvals notifications off", async () => {
    const hr = await as("hr@demo.com");
    const prefs = (await hr.getSession())!.user.notificationPrefs;
    await hr.updateProfile({ notificationPrefs: { ...prefs, approvals: false } });
    await hr.setApproverPrivilege("u_paula", false);
    await hr.setApproverPrivilege("u_dante", false);
    const ethan = await as("ethan@demo.com");
    const filed = await ethan.submitReport(report(), []);
    const hr2 = await as("hr@demo.com");
    expect(
      (await hr2.listNotifications()).some(
        (n) => n.caseId === filed.id && n.title === "Report approved automatically",
      ),
    ).toBe(true);
    expect((await (await as("ethan@demo.com")).getDashboard()).noApprover).toBeUndefined();
  });

  it("approves a report automatically when no approver is free of conflict (Hear revisions #27)", async () => {
    const hr = await as("hr@demo.com");
    await hr.setApproverPrivilege("u_paula", false);
    await hr.setApproverPrivilege("u_dante", false);
    const filed = await (await as("ethan@demo.com")).submitReport(report(), []);
    const view = await hr.getCase(filed.id);
    expect(view.status).toBe("investigation");
    expect(view.noApproverAvailable).toBe(false);
    expect((await hr.getDashboard()).noApprover).not.toContainEqual({
      id: filed.id,
      code: filed.code,
    });
    const ethan = await as("ethan@demo.com");
    expect(
      (await ethan.listNotifications()).some(
        (n) => n.caseId === filed.id && n.title === "Your report was accepted",
      ),
    ).toBe(true);
  });

  it("routes NTE approvals the same way, leaves out case-chat participants and signs with the decider", async () => {
    const paula = await as("approver@demo.com");
    const dante = await as("approver2@demo.com");
    const hr = await as("hr@demo.com");
    await paula.decideReport("c2", true, "");
    await hr.addParticipant("c2", "u_paula");
    await hr.saveDocument(
      "c2",
      "nte",
      {
        to: "Ethan Cruz",
        subject: "NTE",
        allegations: "Shouting.",
        policy: "Section 1.1",
        instructions: "Reply.",
      },
      { submit: true },
    );
    const nte = (await dante.getCase("c2")).documents.find((d) => d.status === "pending_approval")!;
    expect((await paula.getCase("c2")).permissions.decideDocument).toBe(false);
    await expect(paula.decideDocument(nte.id, true, "", false)).rejects.toThrow(
      /not part of this case/,
    );
    await dante.decideDocument(nte.id, true, "", false);
    const approved = (await hr.getCase("c2")).documents.find((d) => d.id === nte.id)!;
    expect(approved.approval?.byName).toBe("Dante Villanueva");
    await expect(dante.decideDocument(nte.id, true, "", false)).rejects.toThrow(
      /already decided by Dante Villanueva/,
    );
  });

  it("opens reports that were waiting for a chosen approver in saved data", async () => {
    await (await as("hr@demo.com")).getCase("c2"); // seeds the store
    const db = JSON.parse(store.get("hear.db.v1")!);
    db.cases.find((c: { id: string }) => c.id === "c2").approverId = "u_paula";
    store.set("hear.db.v1", JSON.stringify(db));
    const dante = await as("approver2@demo.com");
    const view = await dante.getCase("c2");
    expect(view.approver).toBeNull();
    expect(view.permissions.decideReport).toBe(true);
  });
});

describe("report form layout (H-027)", () => {
  it("starts on One page and remembers each person's own choice on their next sign-in", async () => {
    const ethan = await as("ethan@demo.com");
    expect((await ethan.getSession())!.user.reportLayout).toBe("onepage");
    const saved = await ethan.updateProfile({ reportLayout: "scroll" });
    expect(saved.reportLayout).toBe("scroll");
    const again = (await (await as("ethan@demo.com")).getSession())!.user;
    expect(again.reportLayout).toBe("scroll");
    expect((await (await as("mia@demo.com")).getSession())!.user.reportLayout).toBe("onepage");
  });

  it("does not list a layout switch in recent activity", async () => {
    const hr = await as("hr@demo.com");
    const before = await hr.listActivityLog();
    await hr.updateProfile({ reportLayout: "scroll" });
    expect(await hr.listActivityLog()).toEqual(before);
    await hr.updateProfile({ position: "Lead" });
    expect((await hr.listActivityLog()).length).toBe(before.length + 1);
  });
});
