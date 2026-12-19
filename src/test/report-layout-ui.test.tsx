import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Newer Node versions define an empty global localStorage that hides jsdom's.
vi.hoisted(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  if (globalThis.localStorage) return;
  const m = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
      clear: () => m.clear(),
    },
  });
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

import { CardViewProvider } from "@/components/card-view";
import { getApi, HearProvider, useSession } from "@/lib/hear";
import { resetLocalData } from "@/lib/mock/server";
import { Route as ReportRoute } from "@/routes/_app/report";

const ReportPage = ReportRoute.options.component!;

function ReadyGate({ children }: { children: React.ReactNode }) {
  const { ready, session } = useSession();
  if (!ready || !session) return null;
  return <CardViewProvider userId={session.user.id}>{children}</CardViewProvider>;
}

const openForm = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <HearProvider>
        <ReadyGate>
          <ReportPage />
        </ReadyGate>
      </HearProvider>
    </QueryClientProvider>,
  );

const option = (name: string) => screen.findByRole("radio", { name });
const formLayout = () =>
  screen
    .getByLabelText("Describe what happened *")
    .closest("[data-report-layout]")
    ?.getAttribute("data-report-layout");

describe("report form layout toggle (H-027)", () => {
  beforeEach(async () => {
    resetLocalData();
    await getApi().signIn("ethan@demo.com", "hear1234");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("opens on One page and switches both ways without losing what was entered", async () => {
    const { container } = openForm();
    expect(await option("One page")).toBeChecked();
    expect(formLayout()).toBe("onepage");

    const typed = "I saw the incident near the loading dock.";
    fireEvent.change(screen.getByLabelText("Describe what happened *"), {
      target: { value: typed },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add person/i }));
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(["x"], "photo.png", { type: "image/png" })] },
    });

    for (const [name, value] of [
      ["Scroll", "scroll"],
      ["One page", "onepage"],
    ] as const) {
      fireEvent.click(await option(name));
      expect(formLayout()).toBe(value);
      expect(screen.getByLabelText("Describe what happened *")).toHaveValue(typed);
      expect(screen.getByText("Person 1")).toBeInTheDocument();
      expect(screen.getByText("photo.png")).toBeInTheDocument();
    }
  });

  it("opens in the last chosen layout next time", async () => {
    const first = openForm();
    fireEvent.click(await option("Scroll"));
    await waitFor(async () =>
      expect((await getApi().getSession())!.user.reportLayout).toBe("scroll"),
    );
    first.unmount();
    openForm();
    expect(await option("Scroll")).toBeChecked();
    expect(formLayout()).toBe("scroll");
  });

  it("keeps a layout selected when the current one is clicked again", async () => {
    openForm();
    fireEvent.click(await option("One page"));
    expect(await option("One page")).toBeChecked();
    expect(formLayout()).toBe("onepage");
  });

  it("still switches the form when the choice cannot be saved", async () => {
    vi.spyOn(getApi(), "updateProfile").mockRejectedValue(new Error("offline"));
    openForm();
    fireEvent.click(await option("Scroll"));
    await waitFor(() => expect(getApi().updateProfile).toHaveBeenCalled());
    expect(formLayout()).toBe("scroll");
  });
});
