// @vitest-environment jsdom
// H-028.1: sign-up is invite-only. Without a valid invitation the page shows no form.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getApi, HearProvider } from "@/lib/hear";

vi.hoisted(() => {
  // Node 26 has its own, incomplete localStorage; the demo backend needs a working one, in
  // place before it loads (it keeps the storage it finds at start).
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
  // jsdom has no ResizeObserver; the checkbox measures itself with one.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const route = vi.hoisted(() => ({ search: {} as { invite?: string } }));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    createFileRoute: () => (options: object) => ({ options, useSearch: () => route.search }),
    useNavigate: () => vi.fn(),
    Link: ({ children, ...props }: { children?: React.ReactNode; to?: string }) => (
      <a href={props.to ?? "#"}>{children}</a>
    ),
  };
});

const { Route } = await import("@/routes/signup");
const SignUp = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;

beforeEach(() => {
  route.search = {};
});
afterEach(cleanup);

function renderSignUp(search: { invite?: string }) {
  route.search = search;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <HearProvider>
        <SignUp />
      </HearProvider>
    </QueryClientProvider>,
  );
}

/** Demo "invite" creates the account at once, so write a pending invitation link into the demo data. */
async function pendingInvitationToken() {
  await getApi().getTerms(); // stores the demo data
  const db = JSON.parse(localStorage.getItem("hear.db.v1")!);
  db.invitations.unshift({
    id: "inv_t",
    companyId: "co_demo",
    email: "invited@demo.com",
    name: "Invited Person",
    role: "employee",
    departmentId: null,
    token: "tok_invited",
    invitedById: "u_hr",
    createdAt: new Date().toISOString(),
    acceptedAt: null,
  });
  localStorage.setItem("hear.db.v1", JSON.stringify(db));
  return "tok_invited";
}

describe("sign-up page (H-028.1)", () => {
  it("shows no form without an invitation", async () => {
    renderSignUp({});
    expect(await screen.findByText("Ask your HR team for an invitation.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  });

  it("shows no form for a used or invalid invitation", async () => {
    renderSignUp({ invite: "not-a-real-token" });
    expect(await screen.findByText("Ask your HR team for an invitation.")).toBeInTheDocument();
    expect(screen.queryByText(/You can still create an employee account/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  });

  it("keeps the form hidden until a failed lookup succeeds on retry", async () => {
    const token = await pendingInvitationToken();
    const lookup = vi.spyOn(getApi(), "getInvitation").mockRejectedValueOnce(new Error("Offline"));
    try {
      renderSignUp({ invite: token });
      expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
      const retry = await screen.findByRole("button", { name: "Try again" });
      expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
      fireEvent.click(retry);
      expect(await screen.findByLabelText("Work email")).toHaveValue("invited@demo.com");
      expect(screen.getByLabelText("Work email")).toBeDisabled();
    } finally {
      lookup.mockRestore();
    }
  });

  it("shows the form for a valid invitation", async () => {
    const token = await pendingInvitationToken();
    renderSignUp({ invite: token });
    expect(await screen.findByLabelText("Password")).toBeInTheDocument();
    expect(screen.getByText(/invited you as/)).toBeInTheDocument();
  });
});
