// The workspace tour waits for the "Choose a new password" and Terms screens.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { LayoutDashboard } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Onboarding } from "@/components/onboarding";
import { getApi, HearProvider, useSession } from "@/lib/hear";
import type { Profile } from "@/lib/types";

vi.hoisted(() => {
  // Node 26 has its own, incomplete localStorage (see signup-invite-only.test.tsx).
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

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
  useRouterState: () => "/dashboard",
}));

function Tour({ over }: { over: Partial<Profile> }) {
  const { session } = useSession();
  if (!session) return null;
  return (
    <>
      <p>ready</p>
      <Onboarding
        user={{ ...session.user, ...over }}
        pages={[{ to: "/dashboard", label: "Dashboard", icon: LayoutDashboard }]}
      />
    </>
  );
}

async function show(over: Partial<Profile>) {
  await getApi().signIn("hr@demo.com", "hear1234");
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <HearProvider>
        <Tour over={over} />
      </HearProvider>
    </QueryClientProvider>,
  );
  await screen.findByText("ready");
}
const settle = () => new Promise((r) => setTimeout(r, 300));

describe("workspace tour", () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it("starts for someone new who has nothing left to do", async () => {
    await show({});
    expect(await screen.findByText(/Workspace tour/)).toBeInTheDocument();
  });

  it("waits while a temporary password must be replaced", async () => {
    await show({ mustChangePassword: true });
    await settle();
    expect(screen.queryByText(/Workspace tour/)).not.toBeInTheDocument();
  });

  it("waits while the Terms are not accepted yet", async () => {
    await show({ termsAcceptance: null });
    await settle();
    expect(screen.queryByText(/Workspace tour/)).not.toBeInTheDocument();
  });
});
