// H-030: "Draft with AI" in the NTE editor. The AI call is stubbed; the backend side is
// covered in src/lib/hear-assist.test.ts and src/test/ai-assist-api.test.ts.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentEditor } from "@/components/case/document-editor";
import { getApi, HearProvider, useSession } from "@/lib/hear";
import { resetLocalData } from "@/lib/mock/server";
import type { AssistReply, CaseView } from "@/lib/types";

vi.hoisted(() => {
  // Node 26 has its own, incomplete localStorage; the demo backend needs a working one.
  const m = new Map<string, string>();
  const ls = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
  Object.defineProperty(window, "localStorage", { configurable: true, value: ls });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: ls });
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ children, ...props }: { children?: React.ReactNode; to?: string }) => (
      <a href={props.to ?? "#"}>{children}</a>
    ),
  };
});

const DRAFT: AssistReply = {
  text: "Drafted.",
  source: "ai",
  draft: {
    kind: "nte",
    fields: {
      allegations: "1. It was reported that on March 3, 2026, you shouted at a co-worker.",
      timeOfIncident: "March 3, 2026, [time]",
      supportingEvidence: "- cctv-gate2.mp4",
      policy:
        "Code of Conduct, Section 4.2 — Respect at work\nCode of Conduct, Section 5.1 — Threats and violence",
    },
  },
  policySuggestions: [
    { sectionId: "s1", number: "4.2", title: "Respect at work", reason: "Chosen by the reporter." },
    { sectionId: "s2", number: "5.1", title: "Threats and violence", reason: "Threats were made." },
  ],
};

function Ready({ children }: { children: React.ReactNode }) {
  const { ready, session } = useSession();
  return ready && session ? <>{children}</> : null;
}

function renderEditor(c: CaseView, initialFields?: Record<string, string>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <HearProvider>
        <Ready>
          <DocumentEditor
            c={c}
            kind="nte"
            open
            onOpenChange={() => {}}
            {...(initialFields ? { initialFields } : {})}
          />
        </Ready>
      </HearProvider>
    </QueryClientProvider>,
  );
}

/** A demo case as HR sees it once it is under investigation, when the NTE can be drafted. */
async function draftableCase(): Promise<CaseView> {
  await getApi().signIn("hr@demo.com", "hear1234");
  const [first] = await getApi().listCases({});
  const c = await getApi().getCase(first!.id);
  return { ...c, status: "investigation", permissions: { ...c.permissions, draftNte: true } };
}

async function savedFields() {
  const save = vi.spyOn(getApi(), "saveDocument").mockResolvedValue(undefined as never);
  fireEvent.click(screen.getByRole("button", { name: /Save draft/ }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  const [, , fields, opts] = save.mock.calls.at(-1)!;
  return { fields, opts };
}

describe("Draft with AI (H-030)", () => {
  beforeEach(() => resetLocalData());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("is not offered when AI is unavailable", async () => {
    const c = await draftableCase();
    renderEditor(c);
    await screen.findByText(/edits appear directly on the document/);
    await waitFor(() => expect(screen.queryByRole("button", { name: /Draft with AI/ })).toBeNull());
  });

  it("fills only the four AI fields, shows the review note and marks the NTE AI-assisted", async () => {
    const c = await draftableCase();
    vi.spyOn(getApi(), "getAiStatus").mockResolvedValue({
      enabled: true,
      available: true,
      usedPercent: null,
    });
    const assist = vi.spyOn(getApi(), "assist").mockResolvedValue(DRAFT);
    renderEditor(c);
    fireEvent.click(await screen.findByRole("button", { name: /Draft with AI/ }));
    await screen.findByText("AI draft. Check every line before submitting.");
    expect(assist).toHaveBeenCalledWith(c.id, "", "draft_nte");
    expect(screen.queryByText("Replace the current draft with an AI draft?")).toBeNull();

    const { fields, opts } = await savedFields();
    expect(fields).toMatchObject(DRAFT.draft!.fields);
    expect(fields["to"]).toBe(c.accused.name);
    expect(fields["instructions"]).toMatch(/calendar days/);
    expect(opts.aiAssisted).toBe(true);
  });

  it("lets HR untick a suggested section, which updates the policy line", async () => {
    const c = await draftableCase();
    vi.spyOn(getApi(), "getAiStatus").mockResolvedValue({
      enabled: true,
      available: true,
      usedPercent: null,
    });
    vi.spyOn(getApi(), "assist").mockResolvedValue(DRAFT);
    renderEditor(c);
    fireEvent.click(await screen.findByRole("button", { name: /Draft with AI/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /5\.1 Threats and violence/ }));
    const { fields } = await savedFields();
    expect(fields["policy"]).toBe("Code of Conduct, Section 4.2 — Respect at work");
  });

  it("asks before replacing text HR already wrote, and keeps it on Cancel", async () => {
    const c = await draftableCase();
    vi.spyOn(getApi(), "getAiStatus").mockResolvedValue({
      enabled: true,
      available: true,
      usedPercent: null,
    });
    const assist = vi.spyOn(getApi(), "assist").mockResolvedValue(DRAFT);
    renderEditor(c, { allegations: "My own wording." });
    fireEvent.click(await screen.findByRole("button", { name: /Draft with AI/ }));
    await screen.findByText("Replace the current draft with an AI draft?");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(assist).not.toHaveBeenCalled();
    expect((await savedFields()).fields["allegations"]).toBe("My own wording.");

    fireEvent.click(screen.getByRole("button", { name: /Draft with AI/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
    await screen.findByText("AI draft. Check every line before submitting.");
    expect((await savedFields()).fields["allegations"]).toBe(DRAFT.draft!.fields["allegations"]);
  });

  it("shows the reason when the AI cannot draft, and leaves the draft as it was", async () => {
    const c = await draftableCase();
    vi.spyOn(getApi(), "getAiStatus").mockResolvedValue({
      enabled: true,
      available: true,
      usedPercent: null,
    });
    vi.spyOn(getApi(), "assist").mockRejectedValue(
      new Error("Hear Assist couldn't process this case content. Please draft it manually."),
    );
    renderEditor(c, { allegations: "" });
    fireEvent.click(await screen.findByRole("button", { name: /Draft with AI/ }));
    await screen.findByText(
      "Hear Assist couldn't process this case content. Please draft it manually.",
    );
    expect(screen.queryByText("AI draft. Check every line before submitting.")).toBeNull();
  });
});
