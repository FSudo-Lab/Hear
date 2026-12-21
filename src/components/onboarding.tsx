import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import * as Dialog from "@radix-ui/react-dialog";
import { Compass, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useHear } from "@/lib/hear";
import { tourShouldWait } from "@/lib/safe-redirect";
import type { Profile } from "@/lib/types";

const descriptions = {
  "/dashboard": "Open this summary card to see the cases that need your attention.",
  "/report":
    "This privacy notice explains who can see your name when you file a report. Read it before entering the incident details below.",
  "/cases":
    "Search for a case by code or category. Use the filters to narrow the list, then open a result to review the case.",
  "/accounts": "Use Invite to send an invitation to an employee or approver.",
  "/options": "Choose a tab to manage the categories and other options people see on report forms.",
  "/audit": "Enter an action or a person's name here to find matching changes in the audit log.",
  "/system":
    "Add companies and see them all (Hear's own System Admin), and switch maintenance mode.",
  "/stats": "Choose a date range here to update the case counts and charts below.",
  "/activity-log":
    "Filter by actor, search, or pick a date range, then open any entry to inspect its details.",
  "/activity": "Use this field to find a recent update by action or case code.",
  "/policies":
    "Switch between the Code of Conduct and the Sanction Table to look up a rule or its penalty.",
  "/settings": "Select Take a tour to replay this walkthrough at any time.",
};

export type TourPage = keyof typeof descriptions;

function describePage(page: TourPage, user: Pick<Profile, "role" | "isApprover">) {
  const role = user.role;
  if (page === "/dashboard" && role === "admin")
    return "Open Active users to review the accounts in your workspace.";
  if (page === "/dashboard" && user.isApprover)
    return "Open Reports to approve to review the reports waiting for your decision.";
  if (page === "/accounts" && role === "admin")
    return "Use Invite HR to invite an HR officer to your workspace.";
  if (page === "/activity" && role === "admin")
    return "Search by action or person to find a recent administrative change.";
  return descriptions[page];
}

type Spotlight = { page: TourPage; left: number; top: number; width: number; height: number };

function useSpotlight(page: TourPage | undefined) {
  const [spot, setSpot] = useState<Spotlight | null>(null);
  useLayoutEffect(() => {
    if (!page) {
      setSpot(null);
      return;
    }
    const main = document.getElementById("app-main");
    if (!main) return;

    let target: HTMLElement | null = null;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const element = main.querySelector<HTMLElement>(`[data-tour-feature="${page.slice(1)}"]`);
      if (element !== target) {
        if (target) sizes.unobserve(target);
        target = element;
        if (target) {
          sizes.observe(target);
          target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
        }
      }
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const left = Math.max(3, Math.floor(rect.left) - 4);
      const top = Math.max(3, Math.floor(rect.top) - 4);
      const width = Math.min(window.innerWidth - 3, Math.ceil(rect.right) + 4) - left;
      const height = Math.min(window.innerHeight - 3, Math.ceil(rect.bottom) + 4) - top;
      if (width <= 0 || height <= 0) return;
      setSpot((old) =>
        old?.page === page &&
        old.left === left &&
        old.top === top &&
        old.width === width &&
        old.height === height
          ? old
          : { page, left, top, width, height },
      );
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const sizes = new ResizeObserver(schedule);
    sizes.observe(main);
    if (main.firstElementChild) sizes.observe(main.firstElementChild);
    const changes = new MutationObserver(schedule);
    changes.observe(main, { childList: true, subtree: true });
    main.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    measure();
    return () => {
      sizes.disconnect();
      changes.disconnect();
      main.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(frame);
    };
  }, [page]);
  return spot;
}

export function TakeTourButton() {
  return (
    <Button
      data-tour-feature="settings"
      variant="outline"
      onClick={() => window.dispatchEvent(new Event("hear:start-tour"))}
    >
      <Compass aria-hidden /> Take a tour
    </Button>
  );
}

export function Onboarding({
  user,
  pages,
}: {
  user: Profile;
  pages: { to: TourPage; label: string; icon: LucideIcon }[];
}) {
  const navigate = useNavigate();
  const path = useRouterState({ select: (state) => state.location.pathname });
  const [open, setOpen] = useState(false);
  const index = pages.findIndex((page) => page.to === path.replace(/\/$/, ""));
  const step = pages[index];
  const spot = useSpotlight(open ? step?.to : undefined);
  const storageKey = `hear:tour:${user.id}`;
  const firstPage = pages[0]!.to;
  // The password and Terms screens come first: the tour would cover them and block typing.
  const terms = useHear(["terms"], (api) => api.getTerms());
  const mustWait =
    !!user.mustChangePassword ||
    terms.isPending ||
    (!!terms.data && user.termsAcceptance?.version !== terms.data.version);
  const start = useCallback(() => {
    if (mustWait) return;
    if (
      typeof window !== "undefined" &&
      tourShouldWait(window.location.pathname + window.location.search)
    ) {
      return;
    }
    setOpen(true);
    void navigate({ to: firstPage, replace: true });
  }, [firstPage, mustWait, navigate]);

  useEffect(() => {
    window.addEventListener("hear:start-tour", start);
    try {
      if (!localStorage.getItem(storageKey)) start();
    } catch {
      // Manual replay is still available when storage is disabled.
    }
    return () => window.removeEventListener("hear:start-tour", start);
  }, [storageKey, start]);

  const close = () => {
    setOpen(false);
    try {
      localStorage.setItem(storageKey, "done");
    } catch {
      // Closing the current tour does not depend on storage.
    }
  };
  if (!open || !step || mustWait) return null;
  const Icon = step.icon;
  const next = pages[index + 1];
  const previous = pages[index - 1];
  return (
    <Dialog.Root
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          data-workspace-tour=""
          className={spot ? "fixed inset-0 z-50 overflow-hidden" : "fixed inset-0 z-50 bg-black/50"}
        >
          {spot && (
            <div
              aria-hidden="true"
              data-tour-spotlight
              className="tour-spotlight absolute rounded-xl"
              style={{
                transform: `translate3d(${spot.left}px, ${spot.top}px, 0)`,
                width: spot.width,
                height: spot.height,
                boxShadow: "0 0 0 2px #38bdf8, 0 0 0 200vmax rgb(11 26 46 / 65%)",
              }}
            />
          )}
        </Dialog.Overlay>
        <Dialog.Content
          className="app-ui tour-guide fixed inset-x-3 z-50 rounded-2xl border bg-card p-5 text-card-foreground shadow-xl sm:inset-x-auto sm:right-6 sm:w-96"
          data-above={Boolean(spot && spot.top > window.innerHeight - spot.top - spot.height)}
          onPointerDownOutside={(event) => event.preventDefault()}
        >
          <div aria-live="polite" aria-atomic="true">
            <p className="text-xs font-semibold text-primary">
              Workspace tour · {index + 1} of {pages.length}
            </p>
            <Dialog.Title className="mt-2 flex items-center gap-2 text-lg font-semibold">
              <Icon className="size-5 text-primary" aria-hidden />
              {step.label}
            </Dialog.Title>
            <Dialog.Description className="mt-2 text-sm leading-6 text-muted-foreground">
              {describePage(step.to, user)}
            </Dialog.Description>
          </div>
          <div className="mt-4 flex items-center gap-2">
            <Button variant="ghost" className="mr-auto" onClick={close}>
              Skip tour
            </Button>
            {previous && (
              <Button
                variant="outline"
                onClick={() => void navigate({ to: previous.to, replace: true })}
              >
                Back
              </Button>
            )}
            <Button
              onClick={() => (next ? void navigate({ to: next.to, replace: true }) : close())}
            >
              {next ? "Next" : "Finish"}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
