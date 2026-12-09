import {
  createFileRoute,
  Link,
  useCanGoBack,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  FileText,
  Info,
  Maximize2,
  Minimize2,
  MessageSquare,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { DueProcessTrack, StatusBadge } from "@/components/due-process-track";
import { DetailsColumn } from "@/components/case/details-column";
import { DocumentsColumn } from "@/components/case/documents-column";
import { ChatColumn } from "@/components/case/chat-column";
import { AssistPanel } from "@/components/case/assist-panel";
import { cn } from "@/lib/utils";
import { errorText, useHear } from "@/lib/hear";
import { fmtDate } from "@/lib/format";

export const Route = createFileRoute("/_app/cases/$caseId")({
  head: () => ({ meta: [{ title: "Case — Hear" }] }),
  component: CaseWorkspace,
});

type Tab = "details" | "documents" | "chat";

/**
 * Case workspace, kept as the original large modal with three fixed-height columns
 * (details · documents · chat). Documents get the widest column. Below 1024px the
 * columns become tabs and the modal fills the screen.
 */
function CaseWorkspace() {
  const { caseId } = Route.useParams();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const navigate = useNavigate();
  const q = useHear(["case", caseId], (api) => api.getCase(caseId));
  const c = q.data;
  const [tab, setTab] = useState<Tab>("details");
  const [assist, setAssist] = useState(false);

  const [fullScreen, setFullScreen] = useState(false);
  const ownsFullscreen = useRef(false);

  useEffect(() => {
    const sync = () => {
      if (ownsFullscreen.current && !document.fullscreenElement) {
        ownsFullscreen.current = false;
        setFullScreen(false);
      }
    };
    document.addEventListener("fullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      if (ownsFullscreen.current && document.fullscreenElement)
        void document.exitFullscreen().catch(() => {});
      ownsFullscreen.current = false;
    };
  }, []);

  const toggleFullscreen = () => {
    setFullScreen(!fullScreen);
    if (fullScreen) {
      if (ownsFullscreen.current && document.fullscreenElement)
        void document.exitFullscreen().catch(() => {});
    } else if (document.fullscreenEnabled && !document.fullscreenElement) {
      // Keep portaled editors and confirmations visible above the workspace.
      ownsFullscreen.current = true;
      void document.documentElement.requestFullscreen().catch(() => {
        ownsFullscreen.current = false;
      });
    }
  };

  const close = () => (canGoBack ? router.history.back() : void navigate({ to: "/cases" }));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !assist &&
        !document.querySelector(
          '[data-state="open"]:is([role="dialog"],[role="alertdialog"]):not(#case-workspace)',
        )
      ) {
        if (fullScreen) toggleFullscreen();
        else close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => {
    if (c) document.title = `${c.code} — Hear`;
  }, [c]);

  const tabs: { id: Tab; label: string; icon: typeof Info; dot?: boolean }[] = [
    {
      id: "details",
      label: "Details",
      icon: Info,
      dot: !!c && (c.permissions.decideReport || c.permissions.proceedWithoutExplanation),
    },
    {
      id: "documents",
      label: "Documents",
      icon: FileText,
      dot: !!c && c.permissions.decideDocument,
    },
    { id: "chat", label: "Chat", icon: MessageSquare },
  ];

  return (
    <div
      className={cn(
        "fixed inset-0 z-50 flex items-stretch justify-center bg-foreground/30 backdrop-blur-[2px]",
        !fullScreen && "lg:items-center lg:p-4",
      )}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        id="case-workspace"
        role="dialog"
        aria-modal="true"
        aria-label={c ? `Case ${c.code}` : "Case"}
        className={cn(
          "card-soft flex h-dvh w-full min-w-0 flex-col overflow-hidden rounded-none",
          !fullScreen && "lg:h-[94dvh] lg:max-w-[1500px] lg:rounded-[calc(var(--radius)+4px)]",
        )}
      >
        {/* Header + due-process track */}
        <div className="shrink-0 border-b border-border px-4 pb-3 pt-3 sm:px-5">
          <div className="flex items-start gap-3">
            {/* Phones: a clear way back to the list instead of a small close button. */}
            <button
              type="button"
              onClick={close}
              aria-label="Back to cases"
              className="-ml-2 mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-full text-primary hover:bg-secondary lg:hidden"
            >
              <ChevronLeft className="size-5" />
            </button>
            <div className="min-w-0 flex-1">
              <nav
                aria-label="Breadcrumb"
                className="mb-0.5 hidden text-xs text-muted-foreground lg:block"
              >
                <button
                  type="button"
                  onClick={close}
                  className="font-medium text-primary hover:underline"
                >
                  Cases
                </button>
                <span aria-hidden> / </span>
                <span>{c?.code ?? "…"}</span>
              </nav>
              <p className="truncate text-xs text-muted-foreground sm:text-sm">
                {c
                  ? `${c.category} · ${c.subcategory} · filed ${fmtDate(c.createdAt)}`
                  : "Case workspace"}
              </p>
              <div className="mt-0.5 flex flex-wrap items-center gap-2">
                <h2 className="font-mono text-lg font-semibold sm:text-xl">{c?.code ?? "…"}</h2>
                {c && <StatusBadge status={c.status} className="rounded-lg px-3 py-1" />}
              </div>
            </div>
            {c?.permissions.useAssistant && (
              <Button
                variant="secondary"
                onClick={() => setAssist(true)}
                className="h-9 shrink-0 rounded-xl px-3"
              >
                <Sparkles className="h-4 w-4 text-primary" />
                <span className="hidden sm:inline">Hear Assist</span>
                <span className="sr-only sm:hidden">Hear Assist</span>
              </Button>
            )}
            <Button
              variant="secondary"
              size="icon"
              onClick={toggleFullscreen}
              title={fullScreen ? "Exit full screen" : "Full screen"}
              aria-label={fullScreen ? "Exit full screen" : "Full screen"}
              className="shrink-0 rounded-xl"
            >
              {fullScreen ? <Minimize2 /> : <Maximize2 />}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={close}
              aria-label="Close case"
              className="hidden shrink-0 rounded-full lg:inline-flex"
            >
              <X />
            </Button>
          </div>
          {c && <DueProcessTrack status={c.status} className="mt-3" />}
        </div>

        {c && c.permissions.useAssistant && (
          <AssistPanel c={c} open={assist} onOpenChange={setAssist} />
        )}
        {q.isLoading ? (
          <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
            Loading case…
          </div>
        ) : q.error || !c ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="max-w-sm text-sm">{errorText(q.error)}</p>
            <Button asChild variant="secondary" className="rounded-xl">
              <Link to="/cases">Back to cases</Link>
            </Button>
          </div>
        ) : (
          <>
            {/* Phone / tablet tabs */}
            <div
              role="tablist"
              aria-label="Workspace"
              className="grid shrink-0 grid-cols-3 gap-1 border-b border-border bg-muted/60 p-1.5 lg:hidden"
            >
              {tabs.map((t) => (
                <button
                  key={t.id}
                  role="tab"
                  type="button"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "relative flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-lg px-1 py-2 text-xs font-semibold transition sm:gap-1.5 sm:text-sm",
                    tab === t.id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
                  )}
                >
                  <t.icon className="h-4 w-4" />
                  {t.label}
                  {t.dot && (
                    <span
                      className="absolute right-2 top-1.5 size-2 rounded-full bg-destructive"
                      aria-label="action needed"
                    />
                  )}
                </button>
              ))}
            </div>

            <div className="grid min-h-0 flex-1 gap-4 p-3 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1fr)] lg:gap-3 xl:gap-5">
              <div
                className={cn(
                  "min-h-0 min-w-0",
                  tab === "details" ? "block" : "hidden",
                  "lg:block",
                )}
              >
                <DetailsColumn c={c} />
              </div>
              <div
                className={cn(
                  "min-h-0 min-w-0",
                  tab === "documents" ? "block" : "hidden",
                  "lg:block lg:border-x lg:border-border lg:px-5",
                )}
              >
                <DocumentsColumn c={c} />
              </div>
              <div
                className={cn("min-h-0 min-w-0", tab === "chat" ? "block" : "hidden", "lg:block")}
              >
                <ChatColumn c={c} />
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
