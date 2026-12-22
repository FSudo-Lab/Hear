import {
  createFileRoute,
  Link,
  useCanGoBack,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
import { errorText, getApi, useHear, useSession } from "@/lib/hear";
import { fmtDate } from "@/lib/format";
import {
  clearPendingCaseInvite,
  rememberCaseInvite,
  storedCaseInvite,
  storedCaseReturn,
} from "@/lib/safe-redirect";
import { CASE_INVITE_ROLE_LABEL, type CaseInvitePreview } from "@/lib/types";

export const Route = createFileRoute("/_app/cases/$caseId")({
  validateSearch: (search: Record<string, unknown>): { invite?: string } => {
    const raw = search["invite"];
    const invite = typeof raw === "string" ? raw.trim() : "";
    return /^[A-HJ-NP-Z2-9]{10,40}$/.test(invite) ? { invite } : {};
  },
  head: () => ({ meta: [{ title: "Case — Hear" }] }),
  component: CaseWorkspace,
});

type Tab = "details" | "documents" | "chat";

function inviteToken(raw?: string | null): string | undefined {
  const token = raw?.trim() ?? "";
  return /^[A-HJ-NP-Z2-9]{10,40}$/.test(token) ? token : undefined;
}

function inviteForCase(caseId: string, routeInvite?: string): string | undefined {
  const fromUrl =
    typeof window !== "undefined"
      ? inviteToken(new URLSearchParams(window.location.search).get("invite"))
      : undefined;
  const token = inviteToken(routeInvite) || fromUrl || storedCaseInvite(caseId);
  if (token) rememberCaseInvite(`/cases/${caseId}?invite=${token}`);
  return token;
}

/**
 * Case workspace, kept as the original large modal with three fixed-height columns
 * (details · documents · chat). Documents get the widest column. Below 1024px the
 * columns become tabs and the modal fills the screen.
 */
function CaseWorkspace() {
  const { caseId } = Route.useParams();
  const { invite: routeInvite } = Route.useSearch();
  const [heldInvite, setHeldInvite] = useState<string | undefined>();
  const invite = routeInvite || heldInvite;
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const navigate = useNavigate();
  const preview = useHear(
    ["case-invite", invite ?? ""],
    (api) => api.getCaseInvite(invite!),
    !!invite,
  );
  const loadCase = !invite || preview.data?.state === "accepted";
  // While a decision is open to several approvers, check every 15 seconds so a decision made
  // by someone else shows up without a manual refresh (revision #2).
  const [deciding, setDeciding] = useState(false);
  const q = useHear(
    ["case", caseId],
    (api) => api.getCase(caseId),
    loadCase,
    deciding ? 15_000 : undefined,
  );
  const c = q.data;
  const openDecision = !!c && (c.permissions.decideReport || c.permissions.decideDocument);
  useEffect(() => setDeciding(openDecision), [openDecision]);
  const [tab, setTab] = useState<Tab>("details");
  const [assist, setAssist] = useState(false);
  // H-029: the company's AI switch hides Hear Assist; status also says whether AI answers.
  const aiStatus = useHear(
    ["ai-status"],
    (api) => api.getAiStatus(),
    !!c?.permissions.useAssistant,
  );
  const showAssist = !!c?.permissions.useAssistant && aiStatus.data?.enabled !== false;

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

  useLayoutEffect(() => {
    const token = inviteForCase(caseId, routeInvite);
    if (token) setHeldInvite(token);
  }, [caseId, routeInvite]);

  useEffect(() => {
    if (preview.data?.state === "accepted") clearPendingCaseInvite();
  }, [preview.data?.state]);

  if (invite && preview.isLoading) return <InviteGate>Loading invitation…</InviteGate>;
  if (invite && preview.isError) return <InviteGate>{errorText(preview.error)}</InviteGate>;
  if (invite && preview.data?.state === "wrong-user") return <WrongAccount />;
  if (invite && preview.data?.state === "inactive")
    return <InviteGate>This invitation is no longer active.</InviteGate>;
  if (invite && preview.data?.state === "pending")
    return <InviteJoin preview={preview.data} token={invite} />;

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
            {showAssist && (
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

        {c && showAssist && (
          <AssistPanel c={c} open={assist} onOpenChange={setAssist} ai={aiStatus.data} />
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

function InviteGate({ children }: { children: string }) {
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-foreground/30 p-4 backdrop-blur-[2px]">
      <div className="card-soft w-full max-w-md rounded-2xl p-6 text-sm">{children}</div>
    </div>
  );
}

function WrongAccount() {
  const { signOut } = useSession();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  async function switchAccount() {
    setBusy(true);
    try {
      const pending = storedCaseReturn();
      await signOut();
      await navigate({
        to: "/signin",
        search: pending ? { redirect: pending.redirect, invite: pending.invite } : {},
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-foreground/30 p-4 backdrop-blur-[2px]">
      <div className="card-soft w-full max-w-md space-y-4 rounded-2xl p-6">
        <h1 className="text-lg font-semibold">You don't have access to this case.</h1>
        <p className="text-sm text-muted-foreground">
          This invitation was sent to a different Hear account. Sign in with the email address that
          received the invitation.
        </p>
        <Button className="rounded-xl" disabled={busy} onClick={() => void switchAccount()}>
          {busy ? "Signing out…" : "Sign in with a different account"}
        </Button>
      </div>
    </div>
  );
}

function InviteJoin({
  preview,
  token,
}: {
  preview: Extract<CaseInvitePreview, { state: "pending" }>;
  token: string;
}) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join() {
    setBusy(true);
    setError(null);
    try {
      const result = await getApi().acceptCaseInvite(token);
      await navigate({
        to: "/cases/$caseId",
        params: { caseId: result.caseId },
        search: {},
      });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-foreground/30 p-4 backdrop-blur-[2px]">
      <div className="card-soft w-full max-w-md space-y-3 rounded-2xl p-6">
        <h1 className="text-lg font-semibold">You've been invited to a case</h1>
        <p className="text-sm text-muted-foreground">
          {preview.invitedBy} invited you to {preview.code} as{" "}
          {CASE_INVITE_ROLE_LABEL[preview.role]}.
        </p>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button className="rounded-xl" disabled={busy} onClick={() => void join()}>
          {busy ? "Joining…" : "Join case"}
        </Button>
      </div>
    </div>
  );
}
