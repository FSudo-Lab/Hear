import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Newer Node versions define an empty global localStorage that hides jsdom's.
vi.hoisted(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // jsdom cannot scroll; the dropdown list scrolls its selected option into view.
  Element.prototype.scrollIntoView ??= () => {};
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
import { useDraft } from "@/components/unsaved";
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

describe("report draft (H-027 revision)", () => {
  beforeEach(async () => {
    resetLocalData();
    await getApi().signIn("ethan@demo.com", "hear1234");
  });
  afterEach(cleanup);

  const pick = async (field: string, label: RegExp) => {
    fireEvent.click(await waitFor(() => document.getElementById(field)!));
    fireEvent.click(await screen.findByRole("option", { name: label }));
  };
  const draft = () => JSON.parse(localStorage.getItem("hear:draft:report:u_ethan") ?? "{}").value;

  it('keeps "Other" and its description after leaving the form and coming back', async () => {
    const first = openForm();
    await option("One page");
    await pick("category", /^Other/);
    fireEvent.change(await screen.findByLabelText("Describe the category *"), {
      target: { value: "Misuse of company vehicle" },
    });
    await waitFor(() => expect(draft()?.categoryOther).toBe("Misuse of company vehicle"), {
      timeout: 3000,
    });
    first.unmount();

    openForm();
    expect(await screen.findByLabelText("Describe the category *")).toHaveValue(
      "Misuse of company vehicle",
    );
    expect(document.getElementById("category")).toHaveTextContent("Other");
  });

  it("saves what was typed just before leaving", async () => {
    const first = openForm();
    fireEvent.change(await screen.findByLabelText("Describe what happened *"), {
      target: { value: "Typed a moment before leaving." },
    });
    first.unmount();
    expect(draft()?.description).toBe("Typed a moment before leaving.");
  });

  it("keeps the draft when the form is closed right after opening", async () => {
    const saved = { at: new Date().toISOString(), value: { description: "Earlier words." } };
    localStorage.setItem("hear:draft:report:u_ethan", JSON.stringify(saved));
    const first = openForm();
    await screen.findByLabelText("Describe what happened *");
    first.unmount();
    expect(draft()?.description).toBe("Earlier words.");
  });

  it("leaves no draft behind once the report is sent", () => {
    const options = { isEmpty: (v: string) => !v, onRestore: () => {} };
    const form = renderHook(({ v }) => useDraft("sent", v, options), { initialProps: { v: "" } });
    form.rerender({ v: "Sent report" });
    form.result.current.clear();
    form.unmount();
    expect(localStorage.getItem("hear:draft:sent")).toBeNull();
  });

  it("still asks for a fresh choice when a listed category was picked", async () => {
    const first = openForm();
    await option("One page");
    await pick("category", /^Fraud/);
    await waitFor(() => expect(draft()?.categoryId).toBeTruthy(), { timeout: 3000 });
    first.unmount();

    openForm();
    await option("One page");
    expect(document.getElementById("category")).toHaveTextContent("Choose a Category");
  });
});
