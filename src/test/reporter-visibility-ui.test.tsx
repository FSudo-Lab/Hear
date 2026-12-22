import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CardViewProvider } from "@/components/card-view";
import { DetailsColumn } from "@/components/case/details-column";
import { getApi, HearProvider, useSession } from "@/lib/hear";
import { resetLocalData } from "@/lib/mock/server";
import type { CaseView } from "@/lib/types";
import { Route as ReportRoute } from "@/routes/_app/report";
import { Route as SettingsRoute } from "@/routes/_app/settings";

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

beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => ({
    save: vi.fn(),
    setTransform: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    lineCap: "round",
    lineJoin: "round",
    strokeStyle: "#000",
    lineWidth: 2,
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    useBlocker: () => ({ status: "idle", reset: vi.fn(), proceed: vi.fn() }),
    Link: ({ children, ...props }: { children?: React.ReactNode; to?: string }) => (
      <a href={props.to ?? "#"}>{children}</a>
    ),
  };
});

function ReadyGate({ children }: { children: React.ReactNode }) {
  const { ready, session } = useSession();
  if (!ready || !session) return null;
  return <CardViewProvider userId={session.user.id}>{children}</CardViewProvider>;
}

function renderWithApp(ui: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <HearProvider>
        <ReadyGate>{ui}</ReadyGate>
      </HearProvider>
    </QueryClientProvider>,
  );
}

const SettingsPage = SettingsRoute.options.component!;
const ReportPage = ReportRoute.options.component!;

async function signInAs(email: string) {
  await getApi().signIn(email, "hear1234");
}

describe("H-018 UI", () => {
  beforeEach(() => {
    resetLocalData();
  });

  afterEach(() => {
    cleanup();
  });

  it("shows the reporter name setting only to HR and Owner (Admin) and lets them switch Hidden / Shown", async () => {
    await signInAs("hr@demo.com");
    const first = renderWithApp(<SettingsPage />);

    await waitFor(() => expect(screen.getByText("Reporters Confidentiality")).toBeInTheDocument());
    expect(screen.getByText("Reporter name visible to reported employee")).toBeInTheDocument();

    const visibility = await screen.findByRole("switch", {
      name: /Reporter name visible to reported employee/i,
    });
    expect(visibility).not.toBeChecked();

    fireEvent.click(visibility);
    await waitFor(() => expect(visibility).toBeChecked());
    expect(await getApi().getCompanySettings()).toMatchObject({ reporterNameVisibility: "shown" });
    first.unmount();

    await signInAs("admin@demo.com");
    const adminView = renderWithApp(<SettingsPage />);
    await waitFor(() => expect(screen.getByText("Reporters Confidentiality")).toBeInTheDocument());
    const adminVisibility = await screen.findByRole("switch", {
      name: /Reporter name visible to reported employee/i,
    });
    expect(adminVisibility).toBeChecked();
    adminView.unmount();

    await signInAs("ethan@demo.com");
    const empView = renderWithApp(<SettingsPage />);
    await waitFor(() => expect(screen.getByText("Profile")).toBeInTheDocument());
    expect(screen.queryByText("Reporters Confidentiality")).not.toBeInTheDocument();
    empView.unmount();

    await signInAs("approver@demo.com");
    const appView = renderWithApp(<SettingsPage />);
    await waitFor(() => expect(screen.getByText("Profile")).toBeInTheDocument());
    expect(screen.queryByText("Reporters Confidentiality")).not.toBeInTheDocument();
    appView.unmount();
  });

  it("shows the correct confidentiality notice on the report form before submitting", async () => {
    await signInAs("ethan@demo.com");
    const hiddenRender = renderWithApp(<ReportPage />);

    await waitFor(() =>
      expect(
        screen.getAllByText(/Your name will be kept confidential from the employee you report\./)
          .length,
      ).toBeGreaterThan(0),
    );
    hiddenRender.unmount();

    await signInAs("hr@demo.com");
    await getApi().updateCompanySettings({ reporterNameVisibility: "shown" });
    await signInAs("ethan@demo.com");

    const shownRender = renderWithApp(<ReportPage />);
    await waitFor(() =>
      expect(
        screen.getAllByText(/Your name will be visible to the employee you report\./).length,
      ).toBeGreaterThan(0),
    );
    shownRender.unmount();
  });

  it('shows "Confidential reporter" when reporter is null and full name when visible', async () => {
    await signInAs("leo@demo.com");
    const hiddenCase: CaseView = await getApi().getCase("c1");
    expect(hiddenCase.reporter).toBeNull();

    const hiddenView = renderWithApp(<DetailsColumn c={hiddenCase} />);
    await waitFor(() => expect(screen.getByText("Confidential reporter")).toBeInTheDocument());
    hiddenView.unmount();

    await signInAs("hr@demo.com");
    const hrCase: CaseView = await getApi().getCase("c1");
    const hrView = renderWithApp(<DetailsColumn c={hrCase} />);
    await waitFor(() => expect(screen.getByRole("tab", { name: "Details" })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("tab", { name: "Details" }));
    expect(screen.getByText("Ethan Cruz")).toBeInTheDocument();
    hrView.unmount();
  });
});
