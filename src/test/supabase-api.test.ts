import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NOT_YET, createSupabaseApi, isValidSignatureDataUrl } from "../lib/supabase/api";

/** A small stand-in for the Supabase client: auth calls and `from(table)` reads. */
function fakeSupabase(opts: {
  signIn?: { error?: { message: string } | null; userId?: string };
  profiles?: Record<string, object>;
  signatures?: Record<string, string>;
  signUp?: { session?: boolean; identities?: number; error?: { message: string } };
  invitation?: object | null;
  terms?: object;
  signUpCalls?: unknown[];
  rpcError?: { message: string };
}) {
  let session: { user: { id: string; email: string } } | null = null;
  const calls: { rpc: [string, unknown][]; signOut: number; updateUser: unknown[] } = {
    rpc: [],
    signOut: 0,
    updateUser: [],
  };
  const rows = (table: string) =>
    table === "profiles"
      ? (opts.profiles ?? {})
      : table === "profile_signatures"
        ? Object.fromEntries(
            Object.entries(opts.signatures ?? {}).map(([k, v]) => [k, { data_url: v }]),
          )
        : {};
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
      signOut: async () => {
        calls.signOut++;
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

const profile = (over: object = {}) => ({
  id: "u1",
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

  it("tells the user to confirm their email when sign-up needs it", async () => {
    const { sb } = fakeSupabase({ signUp: { session: false } });
    await expect(
      createSupabaseApi(sb).signUp({
        name: "Leo Garcia",
        email: "leo@acme.test",
        password: "longenough",
        acceptTerms: true,
      }),
    ).rejects.toThrow(/confirmation link to leo@acme.test/);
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

  it("says clearly which features are not on Supabase yet", async () => {
    const { sb } = fakeSupabase({});
    await expect(createSupabaseApi(sb).listCases({})).rejects.toThrow(NOT_YET);
  });

  it("requires agreeing to the terms at sign-up and records it with the account", async () => {
    const signUpCalls: unknown[] = [];
    const { sb } = fakeSupabase({ signUp: { session: true }, signUpCalls });
    const api = createSupabaseApi(sb);
    const base = { name: "Leo Garcia", email: "leo@acme.test", password: "longenough" };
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
