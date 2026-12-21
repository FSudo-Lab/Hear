import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { describe, expect, it, beforeEach } from "vitest";
import { createLocalApi, type KV } from "../lib/mock/server";
import type { ReportInput } from "../lib/types";
import { routeTree } from "@/routeTree.gen";

const kv = (): KV => {
  const m = new Map<string, string>();
  return {
    get: (k) => m.get(k) ?? null,
    set: (k, v) => void m.set(k, v),
    remove: (k) => void m.delete(k),
  };
};

let store: KV;
const TEST_SIGNATURE = "data:image/png;base64,iVBORw0KGgo=";
const as = async (email: string) => {
  const api = createLocalApi({ store, sessionStore: kv() });
  const session = await api.signIn(email, "hear1234");
  // Filing a report needs an eSignature (Hear revisions #28); demo accounts start without one.
  if (!session.signature && session.user.role !== "admin")
    await api.saveSignature(TEST_SIGNATURE).catch(() => undefined); // e.g. during maintenance
  return api;
};

const report = (over: Partial<ReportInput> = {}): ReportInput => ({
  accusedId: "u_leo",
  involvedIds: [],
  categoryId: "cat5",
  subcategory: "Attendance",
  severity: "low",
  sourceId: "src1",
  incidentDateFrom: new Date(Date.now() - 86400_000).toISOString().slice(0, 10),
  locationId: "loc1",
  departmentId: "dep3",
  description: "x".repeat(60),
  termsAccepted: true,
  ...over,
});

beforeEach(() => {
  store = kv();
});

describe("HR activity log", () => {
  it("restricts access to HR only", async () => {
    const emp = await as("ethan@demo.com");
    const app = await as("approver@demo.com");
    const admin = await as("admin@demo.com");
    await expect(emp.listActivityLog()).rejects.toThrow(/Only HR/);
    await expect(app.listActivityLog()).rejects.toThrow(/Only HR/);
    await expect(admin.listActivityLog()).rejects.toThrow(/Only HR/);
  });

  it("filters by all actions, HR own actions, employee actions, and approver actions", async () => {
    const hr = await as("hr@demo.com");
    const ethan = await as("ethan@demo.com");

    await ethan.updateProfile({ position: "Lead Associate" });
    await ethan.submitReport(report(), []);
    await hr.inviteUser({
      name: "Sam Employee",
      email: "sam@demo.com",
      role: "employee",
      departmentId: "dep1",
    });
    await hr.proceedWithoutExplanation("c1");
    await hr.saveDocument(
      "c1",
      "nod",
      { to: "Leo", subject: "Draft", findings: "Draft findings" },
      { submit: false },
    );
    await hr.sendMessage("c1", "group", "Follow-up message");

    const all = await hr.listActivityLog("all");
    const mine = await hr.listActivityLog("mine");
    const employee = await hr.listActivityLog("employee");
    const approver = await hr.listActivityLog("approver");

    expect(all.length).toBeGreaterThanOrEqual(mine.length);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((e) => e.isMine)).toBe(true);
    expect(mine.some((e) => e.action.includes("Invited sam@demo.com"))).toBe(true);
    expect(mine.some((e) => e.action.includes("Notice of Decision v1 draft"))).toBe(true);
    expect(mine.some((e) => e.action === "Sent a message in case chat")).toBe(true);

    expect(employee.length).toBeGreaterThan(0);
    expect(employee.every((e) => e.actorRole === "employee")).toBe(true);
    expect(employee.some((e) => e.action === "Updated profile details")).toBe(true);
    expect(employee.some((e) => e.action === "Report filed")).toBe(true);

    // Approver is a privilege (H-020): approvers' actions carry their account type plus the flag.
    expect(all.some((e) => e.actorIsApprover)).toBe(true);
    expect(approver.length).toBeGreaterThan(0);
    expect(approver.every((e) => e.actorIsApprover)).toBe(true);
    expect(approver.every((e) => e.actorRole !== "admin")).toBe(true);
    expect(mine.some((e) => e.actorIsApprover)).toBe(false);
  });

  it("respects conflict of interest when an HR officer is reported", async () => {
    const ethan = await as("ethan@demo.com");
    const { id } = await ethan.submitReport(report({ accusedId: "u_hr" }), []);

    const hannah = await as("hr@demo.com");
    const hannahAll = await hannah.listActivityLog("all");
    expect(hannahAll.some((e) => e.caseId === id)).toBe(false);

    const ramon = await as("hr2@demo.com");
    const ramonAll = await ramon.listActivityLog("all");
    expect(ramonAll.some((e) => e.caseId === id)).toBe(true);
  });

  it("matches /activity-log in the router", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    const matches = router.matchRoutes("/activity-log");
    expect(matches.at(-1)?.routeId).toBe("/_app/activity-log");
  });
});
