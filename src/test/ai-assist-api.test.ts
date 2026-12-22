// H-029: the app side of Hear Assist. On Supabase, assist() asks the hear-assist Edge
// Function and answers from the rules when the function says to (or is not deployed yet).
// Demo mode keeps the rule-based assistant and reports AI as unavailable.
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseApi } from "../lib/supabase/api";
import { createLocalApi, type KV } from "../lib/mock/server";

const caseView = {
  id: "c1",
  code: "HR-2026-0001",
  status: "investigation",
  category: "Conduct",
  subcategory: "Harassment",
  severity: "high",
  department: "Warehouse",
  accusedName: "Andy",
  relation: "hr",
  incidentDate: "2026-03-03T00:00:00Z",
  incidentDateTo: null,
  createdAt: "2026-03-04T00:00:00Z",
  updatedAt: "2026-03-04T00:00:00Z",
  nteDueAt: null,
  needsMyAction: false,
  reporter: { id: "r", name: "Rosa" },
  reporterNameVisibility: "hidden",
  accused: {
    id: "a",
    userCode: "E1",
    name: "Andy",
    role: "employee",
    department: "Warehouse",
    position: "Picker",
  },
  involved: [],
  people: [],
  approver: null,
  noApproverAvailable: false,
  assignedHr: null,
  description: "Shouting near gate 2.",
  source: "It happened to me",
  location: "Makati",
  explanationLapsed: false,
  resolutionSummary: null,
  policy: null,
  participants: [],
  invites: [],
  permissions: {
    viewReporter: true,
    viewEvidence: true,
    uploadEvidence: true,
    viewPrivateChat: false,
    viewGroupChat: false,
    postGroupChat: false,
    manageParticipants: true,
    decideReport: false,
    draftNte: true,
    decideDocument: false,
    submitExplanation: false,
    proceedWithoutExplanation: false,
    draftNod: false,
    useAssistant: true,
  },
  documents: [],
  log: [],
  version: 1,
};

type Invoke = { data?: unknown; error?: { context?: Response; message?: string } | null };

function fakeSupabase(invoke: Invoke) {
  const calls: { invoke: [string, unknown][]; rpc: [string, unknown][] } = { invoke: [], rpc: [] };
  const sb = {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "u1", email: "h@x" } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({
          data: { id: "u1", name: "Hana", position: "HR Officer" },
          error: null,
        }),
        single: async () => ({
          data: { id: "u1", name: "Hana", position: "HR Officer" },
          error: null,
        }),
      };
      return q;
    },
    rpc: async (fn: string, args: unknown) => {
      calls.rpc.push([fn, args]);
      if (fn === "get_case") return { data: caseView, error: null };
      if (fn === "list_case_invites") return { data: [], error: null };
      if (fn === "update_ai_settings")
        return { data: { enabled: false, limit: 5000 }, error: null };
      return { data: null, error: null };
    },
    functions: {
      invoke: async (name: string, opts: { body: unknown }) => {
        calls.invoke.push([name, opts.body]);
        return { data: invoke.data ?? null, error: invoke.error ?? null };
      },
    },
  };
  return { api: createSupabaseApi(sb as unknown as SupabaseClient), calls };
}

const httpError = (status: number, body: unknown) => ({
  message: "Edge Function returned a non-2xx status code",
  context: new Response(JSON.stringify(body), { status }),
});

describe("Hear Assist on Supabase (H-029)", () => {
  it("answers with the model through the hear-assist function", async () => {
    const { api, calls } = fakeSupabase({
      data: { kind: "answer", text: "AI summary.", provider: "gemini" },
    });
    expect(await api.assist("c1", "Summarize")).toEqual({ text: "AI summary.", source: "ai" });
    expect(calls.invoke).toEqual([
      ["hear-assist", { task: "chat", caseId: "c1", prompt: "Summarize" }],
    ]);
  });

  it("returns the NTE draft and the suggested sections", async () => {
    const { api, calls } = fakeSupabase({
      data: {
        kind: "answer",
        text: "Drafted.",
        draft: { kind: "nte", fields: { allegations: "1. It was reported…" } },
        policySuggestions: [{ sectionId: "s1", number: "4.2", title: "Respect", reason: "Fits." }],
        provider: "gemini",
      },
    });
    const r = await api.assist("c1", "", "draft_nte");
    expect(calls.invoke[0]![1]).toEqual({ task: "draft_nte", caseId: "c1", prompt: "" });
    expect(r).toMatchObject({
      source: "ai",
      draft: { kind: "nte", fields: { allegations: "1. It was reported…" } },
      policySuggestions: [{ sectionId: "s1", number: "4.2" }],
    });
  });

  it("answers from the rules when the function says to, with the limit notice first", async () => {
    const { api } = fakeSupabase({
      data: {
        kind: "fallback",
        reason: "limit",
        notice: "Your company's monthly AI limit has been reached",
      },
    });
    const r = await api.assist("c1", "Summarize");
    expect(r.source).toBe("rules");
    expect(r.notice).toBe(
      "Your company's monthly AI limit has been reached, so this answer comes from Hear's built-in rules.",
    );
    expect(r.text).toContain("HR-2026-0001");
  });

  it("answers from the rules when the function is not deployed or cannot be reached", async () => {
    const { api } = fakeSupabase({ error: httpError(404, { message: "Not found" }) });
    const r = await api.assist("c1", "Summarize");
    expect(r).toMatchObject({ source: "rules" });
    expect(r.notice).toBeUndefined();
    const offline = fakeSupabase({
      error: { message: "Failed to send a request to the Edge Function" },
    });
    expect((await offline.api.assist("c1", "Summarize")).source).toBe("rules");
  });

  it("shows the function's message when it refuses the request", async () => {
    const { api } = fakeSupabase({
      error: httpError(400, {
        error: "Hear Assist couldn't process this case content. Please draft it manually.",
      }),
    });
    await expect(api.assist("c1", "Summarize")).rejects.toThrow(
      "Hear Assist couldn't process this case content. Please draft it manually.",
    );
  });

  it("asks the function whether AI is available, and says unavailable when it cannot be reached", async () => {
    const ok = fakeSupabase({
      data: { kind: "status", enabled: true, available: true, usedPercent: 82 },
    });
    expect(await ok.api.getAiStatus()).toEqual({ enabled: true, available: true, usedPercent: 82 });
    expect(ok.calls.invoke).toEqual([["hear-assist", { task: "status" }]]);
    const down = fakeSupabase({ error: httpError(404, {}) });
    expect(await down.api.getAiStatus()).toEqual({
      enabled: true,
      available: false,
      usedPercent: null,
    });
  });

  it("saves the AI switch and limit through the database function", async () => {
    const { api, calls } = fakeSupabase({});
    expect(await api.updateAiSettings(false, 5000)).toMatchObject({
      aiEnabled: false,
      aiMonthlyTokenLimit: 5000,
    });
    expect(calls.rpc).toContainEqual(["update_ai_settings", { p_enabled: false, p_limit: 5000 }]);
  });
});

const kv = (): KV => {
  const m = new Map<string, string>();
  return {
    get: (k) => m.get(k) ?? null,
    set: (k, v) => void m.set(k, v),
    remove: (k) => void m.delete(k),
  };
};

describe("Hear Assist in demo mode (H-029)", () => {
  const store = kv();
  const as = async (email: string) => {
    const api = createLocalApi({ store, sessionStore: kv() });
    await api.signIn(email, "hear1234");
    return api;
  };

  it("reports AI as unavailable and keeps the rule-based answers", async () => {
    const hr = await as("hr@demo.com");
    expect(await hr.getAiStatus()).toEqual({ enabled: true, available: false, usedPercent: null });
    const [c] = await hr.listCases({});
    expect((await hr.assist(c!.id, "Summarize")).source).toBe("rules");
  });

  it("lets only the System Admin switch AI off or set a limit, and keeps it", async () => {
    const hr = await as("hr@demo.com");
    await expect(hr.updateAiSettings(false, null)).rejects.toThrow(/System Admin/);
    const admin = await as("admin@demo.com");
    await expect(admin.updateAiSettings(true, 0)).rejects.toThrow(/at least 1/);
    expect(await admin.updateAiSettings(false, 20000)).toMatchObject({
      aiEnabled: false,
      aiMonthlyTokenLimit: 20000,
    });
    expect(await hr.getAiStatus()).toMatchObject({ enabled: false });
    expect(await hr.getCompanySettings()).toMatchObject({
      aiEnabled: false,
      aiMonthlyTokenLimit: 20000,
    });
    expect((await admin.listAudit()).map((a) => a.action)).toContain(
      "Turned the AI assistant off and set its monthly limit to 20000 tokens",
    );
    await admin.updateAiSettings(true, null);
  });
});
