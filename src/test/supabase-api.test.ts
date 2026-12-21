import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseApi, isValidSignatureDataUrl } from "../lib/supabase/api";

/** A small stand-in for the Supabase client: auth calls and `from(table)` reads. */
function fakeSupabase(opts: {
  signIn?: { error?: { message: string } | null; userId?: string };
  profiles?: Record<string, object>;
  signatures?: Record<string, string>;
  signUp?: { session?: boolean; identities?: number; error?: { message: string } };
  invitation?: object | null;
  terms?: object;
  maintenance?: object;
  signUpCalls?: unknown[];
  rpcError?: { message: string };
  profileBlockedDuringMaintenance?: boolean;
}) {
  let session: { user: { id: string; email: string } } | null = null;
  const calls: {
    rpc: [string, unknown][];
    signOut: number;
    signOutOptions: unknown[];
    updateUser: unknown[];
  } = {
    rpc: [],
    signOut: 0,
    signOutOptions: [],
    updateUser: [],
  };
  const rows = (table: string) => {
    if (table === "profiles") {
      const maintenanceEnabled = (opts.maintenance as { enabled?: boolean } | undefined)?.enabled;
      return opts.profileBlockedDuringMaintenance && maintenanceEnabled
        ? {}
        : (opts.profiles ?? {});
    }
    if (table === "profile_signatures")
      return Object.fromEntries(
        Object.entries(opts.signatures ?? {}).map(([k, v]) => [k, { data_url: v }]),
      );
    if (table === "site_maintenance") return { true: opts.maintenance ?? { enabled: false } };
    return {};
  };
  const sb = {
    auth: {
      getSession: async () => ({ data: { session } }),
      signInWithPassword: async ({ email }: { email: string }) => {
        if (opts.signIn?.error) return { data: { session: null }, error: opts.signIn.error };
        session = { user: { id: opts.signIn?.userId ?? "u1", email } };
        return { data: { session }, error: null };
      },
      signUp: async (args: unknown) => {
        opts.signUpCalls?.push(args);
        if (opts.signUp?.error) return { data: {}, error: opts.signUp.error };
        if (opts.signUp?.session) session = { user: { id: "new", email: "x" } };
        return {
          data: {
            session,
            user: { identities: Array.from({ length: opts.signUp?.identities ?? 1 }) },
          },
          error: null,
        };
      },
      signOut: async (options?: unknown) => {
        calls.signOut++;
        calls.signOutOptions.push(options);
        session = null;
        return { error: null };
      },
      updateUser: async (u: unknown) => {
        calls.updateUser.push(u);
        return { error: null };
      },
      resetPasswordForEmail: async () => ({ error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
    from: (table: string) => {
      let id = "";
      const q = {
        select: () => q,
        eq: (_col: string, v: string) => {
          id = v;
          return q;
        },
        maybeSingle: async () => ({
          data: (rows(table) as Record<string, object>)[id] ?? null,
          error: null,
        }),
        single: async () => ({
          data: (rows(table) as Record<string, object>)[id] ?? null,
          error: null,
        }),
      };
      return q;
    },
    rpc: async (fn: string, args: unknown) => {
      calls.rpc.push([fn, args]);
      if (fn === "get_invitation")
        return { data: opts.invitation ? [opts.invitation] : [], error: null };
      if (opts.rpcError) return { data: null, error: opts.rpcError };
      if (fn === "get_terms" || fn === "publish_terms")
        return { data: opts.terms ? [opts.terms] : [], error: null };
      return { data: null, error: null };
    },
  };
  return { sb: sb as unknown as SupabaseClient, calls };
}

const leoInvite = {
  id: "i2",
  email: "leo@acme.test",
  name: "Leo Garcia",
  role: "employee",
  token: "t",
  invited_by_label: "Hannah",
  created_at: "",
  accepted_at: null,
};

const profile = (over: object = {}) => ({
  id: "u1",
  company_id: "co1",
  user_code: "EMP-0001",
  name: "Mia Santos",
  email: "mia@acme.test",
  role: "employee",
  department_id: null,
  position: "Associate",
  approver_number: null,
  active: true,
  created_at: "2026-12-14T00:00:00Z",
  notification_prefs: {
    newReports: true,
    statusChanges: true,
    approvals: true,
    messages: true,
    email: false,
  },
  ...over,
});

describe("Supabase backend (H-019)", () => {
  it("reads maintenance status without requiring a signed-in user", async () => {
    const { sb } = fakeSupabase({
      maintenance: {
        enabled: true,
        message: "Deploying",
        expected_end_at: "2026-12-18T10:00:00.000Z",
        changed_at: "2026-12-18T09:00:00.000Z",
        changed_by_label: "Alex Admin",
      },
    });
    await expect(createSupabaseApi(sb).getMaintenance()).resolves.toMatchObject({
      enabled: true,
      message: "Deploying",
      expectedEndAt: "2026-12-18T10:00:00.000Z",
      changedByLabel: "Alex Admin",
    });
  });

  it("keeps a non-admin auth session while maintenance blocks the profile", async () => {
    const { sb, calls } = fakeSupabase({
      signIn: { userId: "u1" },
      maintenance: { enabled: true },
    });
    const api = createSupabaseApi(sb);

    await expect(api.signIn("mia@acme.test", "secret123")).rejects.toThrow(/under maintenance/i);
    await expect(api.getSession()).resolves.toBeNull();
    expect(calls.signOut).toBe(0);
  });

  it("keeps an existing app session when maintenance temporarily blocks profile reads", async () => {
    const maintenance = { enabled: false };
    const { sb, calls } = fakeSupabase({
      signIn: { userId: "u1" },
      profiles: { u1: profile() },
      maintenance,
      profileBlockedDuringMaintenance: true,
    });
    const api = createSupabaseApi(sb);
    const session = await api.signIn("mia@acme.test", "secret123");

    maintenance.enabled = true;
    await expect(api.getSession()).resolves.toEqual(session);
    expect(calls.signOut).toBe(0);

    maintenance.enabled = false;
    await expect(api.getSession()).resolves.toEqual(session);
    expect(calls.signOut).toBe(0);

    maintenance.enabled = true;
    await expect(api.getSession()).resolves.toEqual(session);
    expect(calls.signOut).toBe(0);

    maintenance.enabled = false;
    await expect(api.getSession()).resolves.toEqual(session);
    expect(calls.signOut).toBe(0);
  });

  it("signs in and returns the profile and saved signature", async () => {
    const { sb } = fakeSupabase({
      profiles: { u1: profile() },
      signatures: { u1: "data:image/png;base64,AAAA" },
    });
    const s = await createSupabaseApi(sb, "http://app").signIn(" Mia@Acme.test ", "secret123");
    expect(s.user).toMatchObject({ id: "u1", userCode: "EMP-0001", role: "employee" });
    expect(s.user.hasSignature).toBe(true);
    expect(s.signature).toBe("data:image/png;base64,AAAA");
  });

  it("says plainly when the email and password do not match", async () => {
    const { sb } = fakeSupabase({ signIn: { error: { message: "Invalid login credentials" } } });
    await expect(createSupabaseApi(sb).signIn("a@b.co", "nope")).rejects.toThrow(
      "That email and password do not match an account.",
    );
  });

  it("signs a deactivated account straight back out", async () => {
    const { sb, calls } = fakeSupabase({ profiles: { u1: profile({ active: false }) } });
    await expect(createSupabaseApi(sb).signIn("mia@acme.test", "secret123")).rejects.toThrow(
      /deactivated/,
    );
    expect(calls.signOut).toBe(1);
  });

  it("clears the local Supabase session when signing out", async () => {
    const { sb, calls } = fakeSupabase({
      signIn: { userId: "u1" },
      profiles: { u1: profile() },
    });
    const api = createSupabaseApi(sb);
    await api.signIn("mia@acme.test", "secret123");
    await api.signOut();

    expect(calls.signOutOptions).toEqual([{ scope: "local" }]);
    await expect(api.getSession()).resolves.toBeNull();
  });

  it("refuses sign-up without an invitation before calling Supabase (H-028.1)", async () => {
    const signUpCalls: unknown[] = [];
    const { sb } = fakeSupabase({ signUpCalls });
    await expect(
      createSupabaseApi(sb).signUp({
        name: "A B",
        email: "a@b.co",
        password: "longpassword",
        acceptTerms: true,
      }),
    ).rejects.toThrow("Ask your HR team for an invitation.");
    expect(signUpCalls).toEqual([]);
  });

  it("reads the company on the profile (H-028.1)", async () => {
    const { sb } = fakeSupabase({ profiles: { u1: profile({ company_id: "co1" }) } });
    expect((await createSupabaseApi(sb).signIn("mia@acme.test", "secret123")).user.companyId).toBe(
      "co1",
    );
  });

  it("checks the invitation email before creating an account", async () => {
    const { sb } = fakeSupabase({
      invitation: {
        id: "i1",
        email: "invitee@acme.test",
        name: "",
        role: "hr",
        token: "t",
        invited_by_label: "Alex",
        created_at: "",
        accepted_at: null,
      },
    });
    await expect(
      createSupabaseApi(sb).signUp({
        name: "Someone Else",
        email: "other@acme.test",
        password: "longenough",
        inviteToken: "t",
        acceptTerms: true,
      }),
    ).rejects.toThrow("Use the email address the invitation was sent to.");
  });

  it.each([
    ["Database error saving new user", "Hear could not save your account"],
    ["Error sending confirmation email", "Hear could not send the confirmation email"],
    ["Unexpected failure", "Reopen your HR invitation"],
  ])("explains signup failure with a valid invitation: %s", async (message, expected) => {
    const { sb } = fakeSupabase({ signUp: { error: { message } }, invitation: leoInvite });
    await expect(
      createSupabaseApi(sb).signUp({
        name: leoInvite.name,
        email: leoInvite.email,
        password: "longenough",
        acceptTerms: true,
        inviteToken: leoInvite.token,
      }),
    ).rejects.toThrow(expected);
  });

  it("tells the user to confirm their email when sign-up needs it", async () => {
    const { sb } = fakeSupabase({ signUp: { session: false }, invitation: leoInvite });
    await expect(
      createSupabaseApi(sb).signUp({
        name: "Leo Garcia",
        email: "leo@acme.test",
        password: "longenough",
        acceptTerms: true,
        inviteToken: "t",
      }),
    ).rejects.toThrow(/confirmation link to leo@acme.test.*Spam or Junk/);
  });

  it("does not reveal whether an email has an account when sending a reset", async () => {
    const { sb } = fakeSupabase({});
    expect(await createSupabaseApi(sb).requestPasswordReset("nobody@acme.test")).toEqual({
      resetToken: null,
    });
  });

  it("checks the current password before changing it", async () => {
    const { sb, calls } = fakeSupabase({ profiles: { u1: profile() } });
    const api = createSupabaseApi(sb);
    await api.signIn("mia@acme.test", "secret123");
    await api.changePassword("secret123", "new-password");
    expect(calls.updateUser).toEqual([{ password: "new-password" }]);
    expect(calls.rpc).toContainEqual(["record_activity", { p_action: "Changed account password" }]);
  });

  it("passes database rule messages through as written", async () => {
    const { sb } = fakeSupabase({
      rpcError: { message: "HR can invite employees and approvers only." },
    });
    await expect(
      createSupabaseApi(sb).inviteUser({
        name: "X",
        email: "x@acme.test",
        role: "admin",
        departmentId: null,
      }),
    ).rejects.toThrow("HR can invite employees and approvers only.");
  });

  it("reads the case chat through the database function", async () => {
    const { sb, calls } = fakeSupabase({});
    await createSupabaseApi(sb).listMessages("c1", "group");
    expect(calls.rpc).toContainEqual(["list_messages", { p_case: "c1", p_channel: "group" }]);
  });

  it("requires agreeing to the terms at sign-up and records it with the account", async () => {
    const signUpCalls: unknown[] = [];
    const { sb } = fakeSupabase({ signUp: { session: true }, signUpCalls, invitation: leoInvite });
    const api = createSupabaseApi(sb);
    const base = {
      name: "Leo Garcia",
      email: "leo@acme.test",
      password: "longenough",
      inviteToken: "t",
    };
    await expect(api.signUp({ ...base, acceptTerms: false })).rejects.toThrow(
      "Read and agree to the Terms and Conditions before creating an account.",
    );
    expect(signUpCalls).toHaveLength(0);
    await api.signUp({ ...base, acceptTerms: true }).catch(() => undefined);
    expect(signUpCalls[0]).toMatchObject({ options: { data: { accept_terms: true } } });
  });

  it("maps the published terms and the account's acceptance", async () => {
    const terms = {
      version: 2,
      sections: [{ id: "purpose", title: "Purpose", body: "Why Hear exists, in full." }],
      published_at: "2026-12-14T00:00:00Z",
      published_by_label: "Hannah Reyes",
    };
    const { sb, calls } = fakeSupabase({
      terms,
      profiles: {
        u1: {
          id: "u1",
          user_code: "EMP-0001",
          name: "Ethan Cruz",
          email: "ethan@demo.com",
          role: "employee",
          department_id: null,
          position: "Associate",
          approver_number: null,
          active: true,
          created_at: "",
          notification_prefs: {},
          terms_accepted_version: 2,
          terms_accepted_at: "2026-12-14T01:00:00Z",
        },
      },
    });
    const api = createSupabaseApi(sb);
    expect(await api.getTerms()).toEqual({
      version: 2,
      sections: terms.sections,
      publishedAt: "2026-12-14T00:00:00Z",
      publishedByLabel: "Hannah Reyes",
    });
    await api.signIn("ethan@demo.com", "hear1234");
    const session = await api.acceptTerms();
    expect(calls.rpc).toContainEqual(["accept_terms", undefined]);
    expect(session.user.termsAcceptance).toEqual({
      version: 2,
      acceptedAt: "2026-12-14T01:00:00Z",
    });
  });

  it("accepts only PNG or JPG signatures under 2 MB", () => {
    expect(isValidSignatureDataUrl("data:image/png;base64,AAAA")).toBe(true);
    expect(isValidSignatureDataUrl("data:image/gif;base64,AAAA")).toBe(false);
    expect(isValidSignatureDataUrl(`data:image/png;base64,${"A".repeat(3_000_000)}`)).toBe(false);
  });
});

/** Records every query-builder call; awaiting the chain resolves to `result`. */
function recordingSupabase(result: { data?: unknown; count?: number; error?: unknown }, me = "hr") {
  const log: { table: string; calls: [string, unknown[]][] }[] = [];
  const rpcs: [string, unknown][] = [];
  const meRow = { ...profile({ id: "u1", role: me }) };
  const sb = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) },
    from(table: string) {
      const entry = { table, calls: [] as [string, unknown[]][] };
      log.push(entry);
      let single = false;
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq", "or", "order", "range", "limit", "update"])
        q[m] = (...args: unknown[]) => {
          entry.calls.push([m, args]);
          return q;
        };
      q["maybeSingle"] = async () => {
        single = true;
        return { data: meRow, error: null };
      };
      q["single"] = async () => ({ error: null, ...result });
      q["then"] = (resolve: (v: unknown) => void) =>
        resolve(single ? { data: meRow, error: null } : { error: null, ...result });
      return q;
    },
    rpc: async (fn: string, args: unknown) => {
      rpcs.push([fn, args]);
      return { error: null, ...result };
    },
  };
  return { sb: sb as unknown as SupabaseClient, log, rpcs };
}

describe("Supabase backend (H-020 Approver privilege)", () => {
  it("shows the privilege on the profile, never for the System Admin", async () => {
    const { sb } = fakeSupabase({
      profiles: { u1: profile({ approver_tagged: true, approver_number: 2 }) },
    });
    const s = await createSupabaseApi(sb).signIn("mia@acme.test", "longpassword");
    expect(s.user.isApprover).toBe(true);
    expect(s.user.approverNumber).toBe(2);
    const admin = fakeSupabase({
      profiles: { u1: profile({ role: "admin", approver_tagged: true }) },
    });
    const a = await createSupabaseApi(admin.sb).signIn("a@acme.test", "longpassword");
    expect(a.user.isApprover).toBe(false);
  });

  it("switches the privilege through the database function and passes its rules through", async () => {
    const { sb, calls } = fakeSupabase({});
    await createSupabaseApi(sb).setApproverPrivilege("u9", true);
    expect(calls.rpc).toContainEqual(["set_approver_privilege", { p_user: "u9", p_on: true }]);
    const refused = fakeSupabase({
      rpcError: { message: "System Admin accounts cannot be approvers." },
    });
    await expect(createSupabaseApi(refused.sb).setApproverPrivilege("u0", true)).rejects.toThrow(
      "System Admin accounts cannot be approvers.",
    );
  });

  it("creates the account with a temporary password and the Give approver privilege choice", async () => {
    const { sb, rpcs } = recordingSupabase({
      data: {
        profile: profile({
          email: "n@acme.test",
          approver_tagged: true,
          must_change_password: true,
        }),
        tempPassword: "Hear-ABC234",
      },
    });
    const inv = await createSupabaseApi(sb).inviteUser({
      name: "N",
      email: "n@acme.test",
      role: "employee",
      departmentId: null,
      giveApprover: true,
    });
    expect(rpcs[0]).toEqual([
      "create_account",
      {
        p_name: "N",
        p_email: "n@acme.test",
        p_role: "employee",
        p_department_id: null,
        p_give_approver: true,
      },
    ]);
    expect("tempPassword" in inv && inv.tempPassword).toBe("Hear-ABC234");
    expect("profile" in inv && inv.profile.isApprover && inv.profile.mustChangePassword).toBe(true);
  });

  it("filters approvers only, pages, and keeps search text from changing the filter", async () => {
    const { sb, log } = recordingSupabase({
      data: [profile({ approver_tagged: true, approver_number: 1 })],
      count: 9,
    });
    const res = await createSupabaseApi(sb).listAccounts({
      q: "pau),role.eq.admin",
      approversOnly: true,
      page: 2,
      pageSize: 8,
    });
    const calls = log.find(
      (l) => l.table === "profiles" && l.calls.some(([m]) => m === "range"),
    )!.calls;
    expect(calls).toContainEqual(["eq", ["approver_tagged", true]]);
    expect(calls).toContainEqual(["neq", ["role", "admin"]]);
    expect(calls).toContainEqual(["range", [8, 15]]);
    const or = calls.find(([m]) => m === "or")![1][0] as string;
    expect(or).not.toMatch(/[()]/);
    expect(or.split(",")).toHaveLength(3);
    expect(res.total).toBe(9);
    expect(res.rows[0]!.isApprover).toBe(true);
  });

  it("lets only HR and the System Admin list accounts", async () => {
    const { sb } = recordingSupabase({ data: [] }, "employee");
    await expect(createSupabaseApi(sb).listAccounts({})).rejects.toThrow(
      /Only System Admin and HR/,
    );
  });

  it("lists approvers as person cards in number order from the database", async () => {
    const { sb, rpcs } = recordingSupabase({
      data: [{ ...profile({ id: "a1", name: "Paula", approver_number: 1 }), department: "Legal" }],
    });
    const list = await createSupabaseApi(sb).listApprovers();
    expect(rpcs[0]![0]).toBe("list_approvers");
    expect(list[0]).toMatchObject({
      id: "a1",
      name: "Paula",
      department: "Legal",
      isApprover: true,
      approverNumber: 1,
    });
  });

  it("counts waiting approvals before removal", async () => {
    const { sb, rpcs } = recordingSupabase({ data: 2 });
    expect(await createSupabaseApi(sb).countPendingApprovals("u2")).toBe(2);
    expect(rpcs[0]).toEqual(["count_pending_approvals", { p_user: "u2" }]);
  });
});

describe("Supabase backend (H-019.2 reports)", () => {
  const row = (over: object) => ({
    id: "c1",
    code: "HEAR-26-AAAA",
    status: "investigation",
    category: "Misconduct",
    subcategory: "Attendance",
    severity: "low",
    department: "Sales",
    accusedName: "Leo Garcia",
    relation: "hr",
    incidentDate: "2026-12-01",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-02T00:00:00.000Z",
    nteDueAt: null,
    needsMyAction: false,
    categoryId: "cat1",
    departmentId: "dep1",
    ...over,
  });

  it("filters and sorts cases from the database and drops the filter ids", async () => {
    const { sb, rpcs } = recordingSupabase({
      data: [
        row({ id: "a", severity: "low" }),
        row({ id: "b", severity: "critical", status: "closed" }),
        row({ id: "c", severity: "high", categoryId: "cat2" }),
      ],
    });
    const api = createSupabaseApi(sb);
    const open = await api.listCases({ status: "open", sort: "severity" });
    expect(rpcs[0]![0]).toBe("list_cases");
    expect(open.map((c) => c.id)).toEqual(["c", "a"]);
    expect(open[0]).not.toHaveProperty("categoryId");
    expect(open[0]).not.toHaveProperty("departmentId");
    const byCat = await api.listCases({ categoryId: "cat2" });
    expect(byCat.map((c) => c.id)).toEqual(["c"]);
    const search = await api.listCases({ q: "hear-26" });
    expect(search).toHaveLength(3);
  });

  it("files a report with cleaned links and checks files before filing", async () => {
    const { sb, rpcs } = recordingSupabase({
      data: { id: "c9", code: "HEAR-26-BBBB" },
    });
    const api = createSupabaseApi(sb);
    const input = {
      accusedId: "u2",
      involvedIds: [],
      categoryId: "cat1",
      subcategory: "Attendance",
      severity: "low" as const,
      sourceId: "src1",
      incidentDateFrom: "2026-12-01",
      locationId: "unknown",
      departmentId: "dep1",
      description: "x".repeat(60),
      evidenceLinks: [" https://Drive.example.com/a "],
      termsAccepted: true,
    };
    await expect(
      api.submitReport(input, [new File(["x"], "a.html", { type: "text/html" })]),
    ).rejects.toThrow(/is not supported/);
    expect(rpcs).toHaveLength(0);
    const r = await api.submitReport(input, []);
    expect(r.code).toBe("HEAR-26-BBBB");
    expect(rpcs[0]![0]).toBe("submit_report");
    expect((rpcs[0]![1] as { p: { evidenceLinks: string[] } }).p.evidenceLinks).toEqual([
      "https://drive.example.com/a",
    ]);
    await expect(api.submitReport({ ...input, evidenceLinks: ["ftp://x"] }, [])).rejects.toThrow(
      /valid evidence link/,
    );
  });

  it("decides through the database and passes its first-decision message through", async () => {
    const { sb, calls } = fakeSupabase({
      rpcError: {
        message: "This report was already decided by Paula Lim. Refresh to see the latest status.",
      },
    });
    await expect(
      createSupabaseApi(sb).decideReport("c1", false, "Not enough proof."),
    ).rejects.toThrow("already decided by Paula Lim");
    expect(calls.rpc).toContainEqual([
      "decide_report",
      { p_case: "c1", p_approve: false, p_remarks: "Not enough proof." },
    ]);
  });

  it("reads departments without a location (H-012.3)", async () => {
    const { sb } = recordingSupabase({
      data: [{ id: "d1", name: "Sales", active: true, location_id: null, subcategories: [] }],
    });
    const ref = await createSupabaseApi(sb).getReferenceData();
    expect(ref.departments).toEqual([{ id: "d1", name: "Sales", active: true }]);
  });

  it("saves report options through the database function", async () => {
    const { sb, rpcs } = recordingSupabase({ data: null });
    await createSupabaseApi(sb).saveRefItem("categories", {
      name: "Theft",
      subcategories: ["Cash"],
    });
    expect(rpcs[0]).toEqual([
      "save_ref_item",
      { p_kind: "categories", p_id: null, p_name: "Theft", p_subcategories: ["Cash"] },
    ]);
  });
});

describe("Supabase backend (H-019.2 notices)", () => {
  it("saves and sends notices through the database", async () => {
    const doc = { id: "d1", kind: "nte", version: 1, status: "pending_approval", fields: {} };
    const { sb, rpcs } = recordingSupabase({ data: doc });
    const api = createSupabaseApi(sb);
    const saved = await api.saveDocument(
      "c1",
      "nte",
      { to: "Leo" },
      { submit: true, signature: false, aiAssisted: true },
    );
    expect(saved.id).toBe("d1");
    expect(rpcs[0]).toEqual([
      "save_document",
      {
        p_case: "c1",
        p_kind: "nte",
        p_fields: { to: "Leo" },
        p_submit: true,
        p_signature: false,
        p_ai_assisted: true,
      },
    ]);
    await api.proceedWithoutExplanation("c1");
    expect(rpcs[1]).toEqual(["proceed_without_explanation", { p_case: "c1" }]);
  });

  it("passes the first-decision message through when a notice was already decided", async () => {
    const { sb, calls } = fakeSupabase({
      rpcError: {
        message:
          "This Notice to Explain was already decided by Dante Villanueva. Refresh to see the latest version.",
      },
    });
    await expect(createSupabaseApi(sb).decideDocument("d1", true, "", true)).rejects.toThrow(
      "already decided by Dante Villanueva",
    );
    expect(calls.rpc).toContainEqual([
      "decide_document",
      { p_doc: "d1", p_approve: true, p_remarks: "", p_sign: true },
    ]);
  });
});

describe("Supabase backend (H-027 report form layout)", () => {
  it("reads the saved layout, and One page when none is stored", async () => {
    const saved = fakeSupabase({ profiles: { u1: profile({ report_layout: "scroll" }) } });
    const s = await createSupabaseApi(saved.sb).signIn("mia@acme.test", "longpassword");
    expect(s.user.reportLayout).toBe("scroll");
    const none = fakeSupabase({ profiles: { u1: profile() } });
    const n = await createSupabaseApi(none.sb).signIn("mia@acme.test", "longpassword");
    expect(n.user.reportLayout).toBe("onepage");
  });

  it("saves only the layout on the signed-in person's profile, with no activity entry", async () => {
    const { sb, log, rpcs } = recordingSupabase({
      data: profile({ report_layout: "scroll" }),
    });
    const user = await createSupabaseApi(sb).updateProfile({ reportLayout: "scroll" });
    expect(user.reportLayout).toBe("scroll");
    const update = log.find((l) => l.calls.some(([m]) => m === "update"))!;
    expect(update.table).toBe("profiles");
    expect(update.calls).toContainEqual(["update", [{ report_layout: "scroll" }]]);
    expect(update.calls).toContainEqual(["eq", ["id", "u1"]]);
    expect(rpcs).toEqual([]);
  });
});

describe("Supabase backend (H-028.2 file folders)", () => {
  it("stores evidence under the signed-in person's company and case", async () => {
    const { sb, calls } = fakeSupabase({ profiles: { u1: profile() } });
    const stored: string[] = [];
    Object.assign(sb, {
      storage: {
        from: (bucket: string) => ({
          upload: async (path: string) => {
            stored.push(`${bucket}/${path}`);
            return { error: null };
          },
        }),
      },
    });
    const api = createSupabaseApi(sb);
    await api.signIn("mia@acme.test", "longpassword");
    await api.uploadEvidence("case1", [new File(["x"], "photo.png", { type: "image/png" })]);
    expect(stored).toEqual([expect.stringMatching(/^evidence\/co1\/case1\/[\w-]+-photo\.png$/)]);
    const call = calls.rpc.find(([fn]) => fn === "add_evidence_files")!;
    expect(call[1]).toMatchObject({
      p_case: "case1",
      p_files: [{ path: stored[0]!.replace("evidence/", "") }],
    });
  });
});

describe("Supabase backend (H-028.3 company name)", () => {
  it("reads the signed-in person's company", async () => {
    const row = {
      id: "co1",
      name: "FSudoLab-JuanT",
      code: "JUANT",
      logo_url: null,
      status: "active",
      created_at: "2026-12-19T00:00:00Z",
    };
    const sb = {
      from: (table: string) => ({
        select: () => ({
          maybeSingle: async () => ({ data: table === "companies" ? row : null, error: null }),
        }),
      }),
    } as unknown as SupabaseClient;
    expect(await createSupabaseApi(sb).getMyCompany()).toEqual({
      id: "co1",
      name: "FSudoLab-JuanT",
      code: "JUANT",
      logoUrl: null,
      status: "active",
      createdAt: "2026-12-19T00:00:00Z",
    });
  });
});
