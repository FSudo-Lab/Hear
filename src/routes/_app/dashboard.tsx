import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlarmClock,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  FilePlus2,
  FileSignature,
  FolderOpen,
  Hourglass,
  ListChecks,
  MailPlus,
  ScrollText,
  ShieldAlert,
  UserCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Panel, WorkspaceCards, greeting } from "@/components/app-shell";
import { useCardView } from "@/components/card-view";
import { NoApproverAlert } from "@/components/no-approver-alert";
import { CaseRows } from "@/components/case-rows";
import { RowSkeleton, StatSkeleton } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { useHear, useSession } from "@/lib/hear";
import { repeatReported } from "@/lib/repeat-reports";
import { cn } from "@/lib/utils";
import type { CaseSearch } from "@/lib/search";
import type { CaseSummary, DashboardCounts, Profile } from "@/lib/types";

/** Card view opens the real dashboard only from its card. The launcher stays at /dashboard. */
export type DashboardSearch = { view?: "overview" };

function validateDashboardSearch(s: Record<string, unknown>): DashboardSearch {
  return s["view"] === "overview" ? { view: "overview" } : {};
}

export const Route = createFileRoute("/_app/dashboard")({
  validateSearch: validateDashboardSearch,
  head: () => ({ meta: [{ title: "Dashboard — Hear" }] }),
  component: Dashboard,
});

type Card = { label: string; value: number; icon: LucideIcon; bg: string; alert?: boolean } & (
  | { to: "/cases"; search: CaseSearch }
  | { to: "/accounts"; search: { role?: "hr"; tab?: "invitations" } }
  | { to: "/stats" | "/audit" | "/options"; search?: undefined }
);

/** Soft icon squares from the original design, cycling blue / green / violet. */
const BG = ["bg-info-soft", "bg-success-soft", "bg-violet-soft", "bg-warn-soft"];

function cardsFor(u: Profile, d: DashboardCounts): Card[] {
  const x = (label: string) => d.extra.find((e) => e.label === label)?.value ?? 0;
  const needs = {
    label: "Needs your action",
    value: d.needsAction,
    icon: ShieldAlert,
    to: "/cases",
    search: { action: true },
    alert: true,
  } as const;
  // The Approver privilege adds the approval queue to Employee and HR dashboards.
  const approvals: Omit<Card, "bg">[] = u.isApprover
    ? [
        {
          label: "Reports to approve",
          value: x("Reports to approve"),
          icon: ClipboardList,
          to: "/cases",
          search: { status: "pending_approval" },
          alert: true,
        },
        {
          label: "NTE / NOD to approve",
          value: x("NTE / NOD to approve"),
          icon: FileSignature,
          to: "/cases",
          search: { action: true },
          alert: true,
        },
      ]
    : [];
  const list: Omit<Card, "bg">[] = (() => {
    switch (u.role) {
      case "employee":
        return [
          needs,
          {
            label: "My reports",
            value: x("My reports"),
            icon: FilePlus2,
            to: "/cases",
            search: { relation: "reporter" },
          },
          {
            label: "Notices to me",
            value: x("Notices to me"),
            icon: FileSignature,
            to: "/cases",
            search: { relation: "accused" },
          },
          ...approvals,
        ] as Omit<Card, "bg">[];
      case "hr":
        return [
          needs,
          {
            label: "Open cases",
            value: d.open,
            icon: FolderOpen,
            to: "/cases",
            search: { status: "open" },
          },
          {
            label: "Awaiting explanation",
            value: d.awaitingExplanation,
            icon: Hourglass,
            to: "/cases",
            search: { status: "nte_issued" },
          },
          {
            label: "Assigned to me",
            value: x("Assigned to me"),
            icon: UserCheck,
            to: "/cases",
            search: { relation: "hr", status: "open" },
          },
          {
            label: "Overdue explanations",
            value: x("Overdue explanations"),
            icon: AlarmClock,
            to: "/cases",
            search: { status: "nte_issued" },
            alert: true,
          },
          ...approvals,
          {
            label: "Closed",
            value: d.closed,
            icon: CheckCircle2,
            to: "/cases",
            search: { status: "closed" },
          },
        ] as Omit<Card, "bg">[];
      case "admin":
        return [
          {
            label: "Active users",
            value: x("Active users"),
            icon: Users,
            to: "/accounts",
            search: {},
          },
          {
            label: "HR accounts",
            value: x("HR accounts"),
            icon: UserCheck,
            to: "/accounts",
            search: { role: "hr" },
          },
          {
            label: "Pending invitations",
            value: x("Pending invitations"),
            icon: MailPlus,
            to: "/accounts",
            search: { tab: "invitations" },
          },
          { label: "Open cases", value: d.open, icon: FolderOpen, to: "/stats" },
          {
            label: "Cases without HR",
            value: d.needsAction,
            icon: AlarmClock,
            to: "/stats",
            alert: true,
          },
          { label: "Closed", value: d.closed, icon: CheckCircle2, to: "/stats" },
        ] as Omit<Card, "bg">[];
    }
  })();
  return list.map((c, i) => ({ ...c, bg: BG[i % 3]! }) as Card);
}

/** Original stat card, now clickable: lifts on hover and shows "View". */
function StatCard({ card, first }: { card: Card; first: boolean }) {
  const Icon = card.icon;
  const hot = card.alert && card.value > 0;
  return (
    <Link
      data-tour-feature={first ? "dashboard" : undefined}
      to={card.to}
      search={card.search as never}
      className={cn(
        "card-soft group block p-4 transition-all sm:p-5 duration-150 hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        hot && "ring-1 ring-destructive/30",
      )}
    >
      <div className="flex min-h-10 items-start justify-between gap-2 text-sm leading-5 text-muted-foreground sm:min-h-0">
        <span className="min-w-0">{card.label}</span>
        {hot && (
          <span
            className="mt-1.5 size-2 shrink-0 rounded-full bg-destructive"
            aria-label="needs attention"
          />
        )}
      </div>
      <div className="mt-3 flex items-end justify-between gap-2 sm:mt-4">
        <span className="text-3xl font-medium sm:text-4xl">{card.value}</span>
        <div
          className={cn(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl sm:h-11 sm:w-11",
            card.bg,
          )}
        >
          <Icon className="h-5 w-5" />
        </div>
      </div>
      <div className="mt-3 flex items-center gap-1 text-xs font-semibold text-primary opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-visible:opacity-100">
        View
        <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
      </div>
    </Link>
  );
}

function Dashboard() {
  const { session } = useSession();
  const { cardView } = useCardView();
  const { view } = Route.useSearch();
  const u = session!.user;
  const dash = useHear(["dashboard"], (api) => api.getDashboard());
  const cases = useHear(
    ["cases", "all"],
    (api) => api.listCases({ status: "all" }),
    u.role !== "admin",
  );
  const all = cases.data ?? [];
  const cards = dash.data ? cardsFor(u, dash.data) : [];

  if (cardView && view !== "overview")
    return (
      <>
        {u.role === "hr" && <NoApproverAlert />}
        <WorkspaceCards user={u} />
      </>
    );

  return (
    <>
      <h1 className="text-2xl font-semibold">
        {greeting()} {u.name.split(" ")[0]}!
      </h1>

      {u.role === "hr" && <NoApproverAlert />}

      <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 sm:gap-5 xl:grid-cols-3">
        {dash.isLoading
          ? Array.from({ length: 3 }, (_, i) => <StatSkeleton key={i} />)
          : cards.map((c, i) => <StatCard key={c.label} card={c} first={i === 0} />)}
      </div>

      {u.role === "admin" ? (
        <Panel title="Quick actions">
          <div className="divide-y divide-border">
            {(
              [
                {
                  to: "/accounts",
                  search: { tab: "invitations" },
                  icon: MailPlus,
                  title: "Invite HR",
                  copy: "Send an invitation link to a new HR officer",
                },
                {
                  to: "/options",
                  icon: ListChecks,
                  title: "Report options",
                  copy: "Categories, sources and positions",
                },
                {
                  to: "/audit",
                  icon: ScrollText,
                  title: "Audit log",
                  copy: "Who changed what, and when",
                },
              ] as const
            ).map((a) => (
              <Link
                key={a.title}
                to={a.to}
                search={"search" in a ? a.search : (undefined as never)}
                className="group flex items-center gap-4 rounded-xl px-2 py-4 hover:bg-muted/50"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-info-soft">
                  <a.icon className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{a.title}</span>
                  <span className="block text-sm text-muted-foreground">{a.copy}</span>
                </span>
                <span className="inline-flex items-center gap-1 text-sm font-semibold text-primary">
                  Open
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </span>
              </Link>
            ))}
          </div>
        </Panel>
      ) : (
        <>
          <Panel
            title="Needs your action"
            actions={
              <Link
                to="/cases"
                search={{ action: true }}
                className="text-sm font-semibold text-primary hover:underline"
              >
                See all
              </Link>
            }
          >
            {cases.isLoading ? (
              <RowSkeleton rows={2} />
            ) : (
              <CaseRows
                rows={all.filter((c) => c.needsMyAction).slice(0, 6)}
                showProgress={u.role === "employee"}
                empty="You're all caught up"
                emptyIcon={CheckCircle2}
                emptyBody="Nothing needs your action right now. We'll notify you when something does."
                emptyAction={
                  <Button asChild variant="secondary" size="sm" className="rounded-xl">
                    <Link to="/cases">View all cases</Link>
                  </Button>
                }
              />
            )}
          </Panel>
          {u.role === "hr" && <RepeatReported cases={all} />}
          <Panel
            title={u.role === "employee" ? "My cases" : "Latest cases"}
            actions={
              <Link to="/cases" className="text-sm font-semibold text-primary hover:underline">
                All cases
              </Link>
            }
          >
            {cases.isLoading ? (
              <RowSkeleton rows={2} />
            ) : (
              <CaseRows
                rows={all.filter((c) => !c.needsMyAction).slice(0, 5)}
                showProgress={u.role === "employee"}
                empty={u.role === "employee" ? "No cases yet" : "No other cases right now"}
                emptyIcon={FolderOpen}
                emptyBody={
                  u.role === "employee"
                    ? "When you file a report, you can follow every step of it here."
                    : "New and updated cases will show up here."
                }
                emptyAction={
                  <Button asChild size="sm" className="rounded-xl">
                    <Link to="/report">File a report</Link>
                  </Button>
                }
              />
            )}
          </Panel>
        </>
      )}
    </>
  );
}

/** HR: who keeps being reported, so patterns are not missed (Hear revisions #20). */
function RepeatReported({ cases }: { cases: CaseSummary[] }) {
  const rows = repeatReported(cases).slice(0, 8);
  if (rows.length === 0) return null;
  return (
    <Panel title="Reported more than once">
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li key={r.name}>
            <Link
              to="/cases"
              search={{ q: r.name }}
              className="flex items-center gap-3 rounded-xl px-2 py-3 hover:bg-muted/50"
            >
              <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
              <span className="text-sm text-muted-foreground">
                {r.reports} reports{r.open ? ` · ${r.open} open` : ""}
              </span>
              <ArrowRight className="h-4 w-4 text-primary" />
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
