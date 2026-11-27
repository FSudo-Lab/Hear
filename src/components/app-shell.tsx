import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import {
  BarChart3,
  BookOpen,
  FileText,
  LayoutGrid,
  ListChecks,
  LogOut,
  Plus,
  ScrollText,
  Settings,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { HearLogo } from "@/components/brand/logo";
import { NotificationBell } from "@/components/notifications";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useHear, useSession } from "@/lib/hear";
import { fmtDate } from "@/lib/format";
import { ROLE_LABEL, type Profile, type Role } from "@/lib/types";

/**
 * Signed-in frame, kept from the original Hear design: glass header, narrow left
 * nav, a middle column that alone scrolls, and a right rail with the main action
 * and recent activity. Phones get the nav as a row of pills.
 */
type NavItem = { to: string; label: string; icon: LucideIcon; dot?: boolean };

const NAV: Record<Role, NavItem[]> = {
  employee: [
    { to: "/dashboard", label: "Dashboard", icon: LayoutGrid },
    { to: "/report", label: "File a report", icon: Plus },
    { to: "/cases", label: "My cases", icon: FileText, dot: true },
    { to: "/policies", label: "Code of Conduct", icon: BookOpen },
    { to: "/settings", label: "Settings", icon: Settings },
  ],
  hr: [
    { to: "/dashboard", label: "Dashboard", icon: LayoutGrid },
    { to: "/cases", label: "Review reports", icon: FileText, dot: true },
    { to: "/report", label: "File a report", icon: Plus },
    { to: "/accounts", label: "Accounts", icon: Users },
    { to: "/stats", label: "Statistics", icon: BarChart3 },
    { to: "/policies", label: "Code of Conduct", icon: BookOpen },
    { to: "/settings", label: "Settings", icon: Settings },
  ],
  approver: [
    { to: "/dashboard", label: "Approval queue", icon: LayoutGrid },
    { to: "/cases", label: "Cases", icon: FileText, dot: true },
    { to: "/report", label: "File a report", icon: Plus },
    { to: "/stats", label: "Statistics", icon: BarChart3 },
    { to: "/policies", label: "Code of Conduct", icon: BookOpen },
    { to: "/settings", label: "Settings", icon: Settings },
  ],
  admin: [
    { to: "/dashboard", label: "Overview", icon: LayoutGrid },
    { to: "/accounts", label: "Accounts", icon: Users },
    { to: "/options", label: "Report options", icon: ListChecks },
    { to: "/audit", label: "Audit log", icon: ScrollText },
    { to: "/stats", label: "Statistics", icon: BarChart3 },
    { to: "/policies", label: "Code of Conduct", icon: BookOpen },
    { to: "/settings", label: "Settings", icon: Settings },
  ],
};

export const roleTitle = (u: Pick<Profile, "role" | "approverNumber">) =>
  `${ROLE_LABEL[u.role]}${u.role === "approver" && u.approverNumber ? ` ${u.approverNumber}` : ""}`;

function useActionCount() {
  const dash = useHear(["dashboard"], (api) => api.getDashboard());
  return dash.data?.needsAction ?? 0;
}

function SideNav({ user }: { user: Profile }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const count = useActionCount();
  return (
    <nav aria-label="Main" className="space-y-1">
      {NAV[user.role].map(({ to, label, icon: Icon, dot }) => {
        const active = path === to || (to !== "/dashboard" && path.startsWith(to + "/"));
        return (
          <Link
            key={to}
            to={to}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition",
              active
                ? "bg-card text-foreground shadow-sm"
                : "text-muted-foreground hover:bg-card/60",
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="flex-1 truncate">{label}</span>
            {dot && count > 0 && (
              <span
                className="min-w-5 rounded-full bg-destructive px-1.5 text-center text-[11px] font-bold leading-5 text-destructive-foreground"
                aria-label={`${count} need your action`}
              >
                {count}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

/** Phone / tablet navigation: a scrolling row of pills, as in the original design. */
function PillNav({ user }: { user: Profile }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const count = useActionCount();
  return (
    <nav
      aria-label="Main"
      className="no-scrollbar -mx-4 mb-5 flex gap-2 overflow-x-auto px-4 md:hidden"
    >
      {NAV[user.role].map(({ to, label, dot }) => {
        const active = path === to || (to !== "/dashboard" && path.startsWith(to + "/"));
        return (
          <Link
            key={to}
            to={to}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold transition",
              active
                ? "bg-primary text-primary-foreground"
                : "bg-card/80 text-secondary-foreground hover:bg-card",
            )}
          >
            {label}
            {dot && count > 0 && (
              <span
                className={cn(
                  "min-w-5 rounded-full px-1.5 text-center text-[11px] font-bold leading-5",
                  active ? "bg-card text-primary" : "bg-destructive text-destructive-foreground",
                )}
              >
                {count}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

function RecentActivity({ user }: { user: Profile }) {
  const isAdmin = user.role === "admin";
  const activity = useHear(["activity"], (api) => api.getRecentActivity(), !isAdmin);
  const audit = useHear(["audit"], (api) => api.listAudit(), isAdmin);
  const rows = isAdmin
    ? (audit.data ?? []).slice(0, 7).map((a) => ({
        id: a.id,
        text: a.action,
        meta: `${a.actorLabel} · ${fmtDate(a.at)}`,
        caseId: null as string | null,
      }))
    : (activity.data ?? []).slice(0, 7).map((l) => ({
        id: l.id,
        text: l.action,
        meta: `${l.caseCode} · ${fmtDate(l.at)}`,
        caseId: l.caseId as string | null,
      }));
  // No white box around the list (video note): it sits directly on the page background.
  return (
    <section aria-label="Recent activity" className="px-1">
      <div className="mb-3 font-semibold">Recent activity</div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing yet.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id} className="text-sm">
              {r.caseId ? (
                <Link to="/cases/$caseId" params={{ caseId: r.caseId }} className="group block">
                  <div className="font-medium group-hover:text-primary">{r.text}</div>
                  <div className="text-xs text-muted-foreground">{r.meta}</div>
                </Link>
              ) : (
                <>
                  <div className="font-medium">{r.text}</div>
                  <div className="text-xs text-muted-foreground">{r.meta}</div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RightRail({ user }: { user: Profile }) {
  return (
    <>
      {user.role === "admin" ? (
        <Button asChild className="h-12 w-full">
          <Link to="/accounts" search={{ tab: "invitations" }}>
            <UserPlus className="h-4 w-4" />
            Invite HR
          </Link>
        </Button>
      ) : (
        <Button asChild className="h-12 w-full">
          <Link to="/report">
            <Plus className="h-4 w-4" />
            File a report
          </Link>
        </Button>
      )}
      <RecentActivity user={user} />
    </>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { session, signOut } = useSession();
  const navigate = useNavigate();
  if (!session) return null;
  const me = session.user;
  const out = async () => {
    await signOut();
    await navigate({ to: "/" });
  };

  return (
    <div className="app-ui flex h-dvh flex-col overflow-hidden text-foreground">
      <header className="glass shrink-0 border-b border-border">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <Link to="/dashboard" aria-label="Hear dashboard">
            <HearLogo className="h-7" />
          </Link>
          <div className="flex items-center gap-2 sm:gap-3">
            <span className="hidden rounded-full bg-card px-2.5 py-1 text-xs font-medium sm:inline">
              {roleTitle(me)}
            </span>
            <NotificationBell />
            <button
              type="button"
              onClick={out}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-card hover:bg-secondary"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
            <Link
              to="/settings"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-brand text-sm font-bold text-brand-foreground"
              aria-label={`${me.name}, settings`}
              title={me.name}
            >
              {me.name[0]}
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 gap-8 overflow-hidden px-4 sm:px-6">
        <aside className="no-scrollbar hidden w-48 shrink-0 flex-col overflow-y-auto overscroll-contain py-8 md:flex">
          <SideNav user={me} />
        </aside>

        <main
          id="app-main"
          className="no-scrollbar relative min-w-0 flex-1 overflow-y-auto overscroll-contain py-6 md:py-8"
        >
          <PillNav user={me} />
          <div className="min-w-0 space-y-5">{children}</div>
          <div className="mt-8 space-y-5 lg:hidden">
            <RightRail user={me} />
          </div>
        </main>

        <aside className="no-scrollbar hidden w-[280px] shrink-0 flex-col space-y-5 overflow-y-auto overscroll-contain py-8 lg:flex">
          <RightRail user={me} />
        </aside>
      </div>
    </div>
  );
}

export function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

/** Page title in the original style, with optional actions on the right. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** The white rounded panel that holds each page's main content. */
export function Panel({
  children,
  className,
  title,
  actions,
}: {
  children: ReactNode;
  className?: string;
  title?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className={cn("card-soft min-w-0 p-5 sm:p-6", className)}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="font-semibold">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
