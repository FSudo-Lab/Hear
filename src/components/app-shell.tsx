import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  FileText,
  LayoutGrid,
  ListChecks,
  LogOut,
  Menu,
  Plus,
  History,
  ScrollText,
  Settings,
  Users,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { CardViewProvider, useCardView } from "@/components/card-view";
import { ConfirmButton } from "@/components/confirm";
import { HearLogo } from "@/components/brand/logo";
import { NotificationBell } from "@/components/notifications";
import { Onboarding, type TourPage } from "@/components/onboarding";
import { ThemeToggle, useTheme } from "@/components/theme";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { useHear, useSession } from "@/lib/hear";
import { useMaintenanceStatus } from "@/lib/maintenance";
import { ROLE_LABEL, type Profile, type Role } from "@/lib/types";

/**
 * Signed-in frame, kept from the original Hear design: a glass header that spans the
 * full width (logo far left, controls far right), a narrow nav on the left
 * (H-025.1) and a content column that alone scrolls and fills the rest of the
 * width (H-025). Recent activity has its own page (/activity).
 * Phones get a bottom tab bar (four main items + More). Tablets open this same
 * sidebar from a floating button on the left; it slides in from the left and
 * stays open until closed. Desktop keeps the sidebar visible.
 */
type NavItem = {
  to: TourPage;
  label: string;
  icon: LucideIcon;
  dot?: boolean;
  /** Shorter label for the phone tab bar. */
  short?: string;
};

const NAV: Record<Role, NavItem[]> = {
  employee: [
    { to: "/dashboard", label: "Dashboard", icon: LayoutGrid },
    { to: "/report", label: "File a report", icon: Plus, short: "Report" },
    { to: "/cases", label: "My cases", icon: FileText, dot: true, short: "Cases" },
    { to: "/activity", label: "Recent activity", icon: History, short: "Activity" },
    { to: "/policies", label: "Code of Conduct", icon: BookOpen },
    { to: "/settings", label: "Settings", icon: Settings },
  ],
  hr: [
    { to: "/dashboard", label: "Dashboard", icon: LayoutGrid },
    { to: "/cases", label: "Review reports", icon: FileText, dot: true, short: "Reports" },
    { to: "/report", label: "File a report", icon: Plus, short: "File" },
    { to: "/accounts", label: "Accounts", icon: Users },
    { to: "/stats", label: "Statistics", icon: BarChart3 },
    { to: "/activity-log", label: "Activity log", icon: ScrollText },
    { to: "/policies", label: "Code of Conduct", icon: BookOpen },
    { to: "/settings", label: "Settings", icon: Settings },
  ],
  admin: [
    { to: "/dashboard", label: "Overview", icon: LayoutGrid },
    { to: "/accounts", label: "Accounts", icon: Users },
    { to: "/options", label: "Report options", icon: ListChecks, short: "Options" },
    { to: "/audit", label: "Audit log", icon: ScrollText, short: "Audit" },
    { to: "/stats", label: "Statistics", icon: BarChart3 },
    { to: "/activity", label: "Recent activity", icon: History },
    { to: "/system", label: "System", icon: Wrench },
    { to: "/policies", label: "Code of Conduct", icon: BookOpen },
    { to: "/settings", label: "Settings", icon: Settings },
  ],
};

/** The nav for an account. The Approver privilege adds Statistics for Employee accounts. */
export function navFor(u: Pick<Profile, "role" | "isApprover">): NavItem[] {
  const items = NAV[u.role];
  if (u.role !== "employee" || !u.isApprover) return items;
  const at = items.findIndex((n) => n.to === "/activity");
  return [
    ...items.slice(0, at),
    { to: "/stats", label: "Statistics", icon: BarChart3 },
    ...items.slice(at),
  ];
}

export const roleTitle = (u: Pick<Profile, "role" | "isApprover" | "approverNumber">) =>
  `${ROLE_LABEL[u.role]}${u.isApprover ? ` · Approver${u.approverNumber ? ` ${u.approverNumber}` : ""}` : ""}`;

function useActionCount() {
  const dash = useHear(["dashboard"], (api) => api.getDashboard());
  return dash.data?.needsAction ?? 0;
}

function SideNav({ user }: { user: Profile }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const count = useActionCount();
  return (
    <nav aria-label="Main" className="space-y-1">
      {navFor(user).map(({ to, label, icon: Icon, dot }) => {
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

const isActive = (path: string, to: string) =>
  path === to || (to !== "/dashboard" && path.startsWith(to + "/"));

function isOverview(search: unknown) {
  return (
    !!search &&
    typeof search === "object" &&
    "view" in search &&
    (search as { view?: unknown }).view === "overview"
  );
}

const cardClass =
  "relative flex min-h-36 flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card px-3 py-6 text-center text-sm font-medium shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Role links as cards. This page is only the launcher; the dashboard content is a separate view. */
export function WorkspaceCards({ user }: { user: Profile }) {
  const count = useActionCount();
  return (
    <section>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
        What would you like to do?
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">Choose an area to continue.</p>
      <nav
        aria-label="Main"
        className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
      >
        {navFor(user).map(({ to, label, icon: Icon, dot }) => {
          const badge =
            dot && count > 0 ? (
              <span
                className="absolute right-3 top-3 min-w-5 rounded-full bg-destructive px-1.5 text-center text-[11px] font-bold leading-5 text-destructive-foreground"
                aria-label={`${count} need your action`}
              >
                {count}
              </span>
            ) : null;
          if (to === "/dashboard") {
            return (
              <Link
                key={to}
                to="/dashboard"
                search={{ view: "overview" }}
                data-tour-feature="dashboard"
                className={cardClass}
              >
                <Icon className="size-7 text-primary" strokeWidth={1.5} />
                <span>{label}</span>
                {badge}
              </Link>
            );
          }
          return (
            <Link key={to} to={to} className={cardClass}>
              <Icon className="size-7 text-primary" strokeWidth={1.5} />
              <span>{label}</span>
              {badge}
            </Link>
          );
        })}
      </nav>
    </section>
  );
}

/**
 * Phone navigation: a bottom tab bar with the four main items for the role,
 * and More for everything else (plus theme and sign out).
 */
function BottomTabs({
  user,
  theme,
  onToggleTheme,
  onSignOut,
}: {
  user: Profile;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onSignOut: () => void;
}) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const count = useActionCount();
  const [more, setMore] = useState(false);
  const items = navFor(user);
  const main = items.slice(0, 4);
  const rest = items.slice(4);
  const moreActive = rest.some((n) => isActive(path, n.to));
  const tab =
    "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl py-1.5 text-[11px] font-semibold transition";
  return (
    <>
      <nav
        aria-label="Main"
        className="bottom-tabs glass fixed inset-x-0 bottom-0 z-40 border-t border-border md:hidden"
      >
        <div className="flex gap-1 px-2 py-1.5">
          {main.map(({ to, label, short, icon: Icon, dot }) => {
            const active = isActive(path, to);
            return (
              <Link
                key={to}
                to={to}
                aria-current={active ? "page" : undefined}
                className={cn(tab, active ? "text-primary" : "text-muted-foreground")}
              >
                <span
                  className={cn(
                    "flex h-7 w-12 items-center justify-center rounded-full transition",
                    active && "bg-info-soft",
                  )}
                >
                  <Icon className="h-[18px] w-[18px]" />
                </span>
                <span className="max-w-full truncate">{short ?? label}</span>
                {dot && count > 0 && (
                  <span
                    className="absolute right-[calc(50%-22px)] top-0.5 min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] font-bold leading-4 text-destructive-foreground"
                    aria-label={`${count} need your action`}
                  >
                    {count}
                  </span>
                )}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMore(true)}
            aria-haspopup="dialog"
            className={cn(tab, moreActive ? "text-primary" : "text-muted-foreground")}
          >
            <span
              className={cn(
                "flex h-7 w-12 items-center justify-center rounded-full",
                moreActive && "bg-info-soft",
              )}
            >
              <Menu className="h-[18px] w-[18px]" />
            </span>
            More
          </button>
        </div>
      </nav>

      <Sheet open={more} onOpenChange={setMore}>
        <SheetContent
          side="bottom"
          className="app-ui rounded-t-3xl border-t bg-card px-4 pb-8 pt-3"
        >
          <span aria-hidden className="mx-auto mb-3 block h-1.5 w-10 rounded-full bg-border" />
          <SheetTitle className="px-2 text-base">More</SheetTitle>
          <SheetDescription className="sr-only">Other pages and options</SheetDescription>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {rest.map(({ to, label, icon: Icon }) => {
              const active = isActive(path, to);
              return (
                <Link
                  key={to}
                  to={to}
                  onClick={() => setMore(false)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex flex-col items-center gap-2 rounded-2xl p-3 text-center text-xs font-semibold transition",
                    active ? "bg-info-soft text-primary" : "bg-secondary/60 hover:bg-secondary",
                  )}
                >
                  <Icon className="h-5 w-5" />
                  {label}
                </Link>
              );
            })}
          </div>
          <div className="mt-4 divide-y divide-border overflow-hidden rounded-2xl bg-secondary/40">
            <button
              type="button"
              onClick={onToggleTheme}
              className="flex w-full items-center justify-between px-4 py-3 text-sm font-medium"
            >
              Dark mode
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-semibold",
                  theme === "dark"
                    ? "bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground",
                )}
              >
                {theme === "dark" ? "On" : "Off"}
              </span>
            </button>
            <SignOutButton mobile onConfirm={onSignOut} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function SignOutButton({
  mobile = false,
  always = false,
  onConfirm,
}: {
  mobile?: boolean;
  always?: boolean;
  onConfirm: () => void;
}) {
  return (
    <ConfirmButton
      title="Sign out of Hear?"
      summary="You'll need to sign in again to access your workspace."
      confirmLabel="Sign out"
      onConfirm={onConfirm}
      variant="ghost"
      aria-label="Sign out"
      className={
        mobile
          ? "h-auto w-full justify-start px-4 py-3 text-destructive"
          : cn("size-9 rounded-full bg-card p-0", always ? "flex" : "hidden md:flex")
      }
    >
      <LogOut className="size-4" />
      {mobile && "Sign out"}
    </ConfirmButton>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { session, signOut } = useSession();
  if (!session) return null;
  return (
    <CardViewProvider userId={session.user.id}>
      <AppFrame signOut={signOut}>{children}</AppFrame>
    </CardViewProvider>
  );
}

function AppFrame({ children, signOut }: { children: ReactNode; signOut: () => Promise<void> }) {
  const { session } = useSession();
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const { theme, toggle } = useTheme();
  const { cardView } = useCardView();
  const maintenance = useMaintenanceStatus();
  const [menuOpen, setMenuOpen] = useState(false);
  if (!session) return null;
  const me = session.user;
  const out = async () => {
    await signOut();
    await navigate({ to: "/" });
  };
  const search = useRouterState({ select: (s) => s.location.search });
  const onLauncher = path === "/dashboard" && !isOverview(search);

  return (
    <div className="app-ui app-shell flex h-dvh flex-col overflow-hidden text-foreground">
      <a
        href="#app-main"
        className="sr-only z-[60] rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-3"
      >
        Skip to content
      </a>
      <header className="glass shrink-0 border-b border-border">
        <div className="flex h-16 w-full items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <Link to="/dashboard" search={{}} aria-label="Hear dashboard">
            <HearLogo className="h-8 md:h-9" />
          </Link>
          <div className="flex items-center gap-2 sm:gap-3">
            {/* The signed-in person's name, not their role (role stays in the tooltip). */}
            <span
              className="hidden max-w-48 truncate rounded-full bg-card px-3 py-1 text-sm font-medium sm:inline"
              title={roleTitle(me)}
            >
              {me.name}
            </span>
            <NotificationBell />
            <span className={cardView ? "inline-flex" : "hidden md:inline-flex"}>
              <ThemeToggle theme={theme} onToggle={toggle} />
            </span>
            <SignOutButton always={cardView} onConfirm={out} />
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

      {me.role === "admin" && maintenance.data?.enabled && (
        <div
          role="status"
          className="shrink-0 border-b border-brand/30 bg-brand/10 px-4 py-2 text-center text-sm text-foreground sm:px-6 lg:px-8"
        >
          <span className="font-semibold">Maintenance mode is on.</span>
          {maintenance.data.message && ` ${maintenance.data.message}`}
          {maintenance.data.expectedEndAt &&
            ` Expected end: ${new Date(maintenance.data.expectedEndAt).toLocaleString()}.`}
        </div>
      )}

      {/* Nav on the left, content filling the rest, lined up with the header's logo and controls. */}
      <div
        className={cn(
          "flex min-h-0 w-full flex-1 overflow-hidden px-4 sm:px-6 lg:px-8",
          !cardView && "lg:gap-8",
          !cardView && (menuOpen ? "md:gap-8" : "md:gap-0"),
        )}
      >
        {!cardView && (
          <aside
            id="app-sidebar"
            className={cn(
              "no-scrollbar flex shrink-0 overflow-hidden max-md:hidden",
              "md:transition-[width] md:duration-700 md:ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:md:transition-none",
              menuOpen ? "md:w-48" : "md:w-0",
              "lg:w-48 lg:overflow-visible",
            )}
          >
            <div
              className={cn(
                "flex h-full w-48 flex-col overflow-y-auto overscroll-contain py-6 lg:py-8",
                "transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                menuOpen ? "translate-x-0" : "-translate-x-full",
                "lg:translate-x-0",
                !menuOpen && "max-lg:pointer-events-none",
              )}
            >
              <div className="mb-3 flex justify-end lg:hidden">
                <button
                  type="button"
                  className="flex size-11 items-center justify-center rounded-lg text-foreground hover:bg-card/60"
                  aria-label="Close menu"
                  onClick={() => setMenuOpen(false)}
                >
                  <X className="size-5" />
                </button>
              </div>
              <SideNav user={me} />
            </div>
          </aside>
        )}

        <main
          id="app-main"
          tabIndex={-1}
          className={cn(
            "no-scrollbar relative min-w-0 flex-1 overflow-y-auto overscroll-contain pt-5 md:pt-8",
            cardView ? "pb-10" : "pb-28 md:pb-10",
            !cardView && !menuOpen && "md:pl-16 lg:pl-0",
          )}
        >
          {cardView && !onLauncher && (
            <Link
              to="/dashboard"
              search={{}}
              className="mb-5 inline-flex items-center gap-2 text-sm font-medium text-muted-foreground transition hover:text-foreground"
            >
              <ArrowLeft className="size-4" />
              Back to dashboard
            </Link>
          )}
          {/* Re-keyed per page so each page fades in. The case workspace is skipped: it is a
              fixed modal, and an animating parent would shift it while the animation runs. */}
          <div
            key={path}
            className={cn("min-w-0 space-y-5", !path.startsWith("/cases/") && "page-enter")}
          >
            {children}
          </div>
        </main>
      </div>
      {!cardView && (
        <button
          type="button"
          className={cn(
            "fixed z-40 hidden size-[3.25rem] items-center justify-center rounded-lg border border-border bg-background/80 text-foreground shadow-[0_10px_28px_rgba(15,35,64,0.12)] backdrop-blur-sm md:flex lg:hidden",
            "left-[max(1rem,env(safe-area-inset-left))] top-[max(4.75rem,env(safe-area-inset-top))]",
            "transition duration-300 motion-reduce:transition-none",
            menuOpen && "pointer-events-none scale-90 opacity-0",
          )}
          aria-label="Open menu"
          aria-expanded={menuOpen}
          aria-controls="app-sidebar"
          onClick={() => setMenuOpen(true)}
        >
          <Menu className="size-6" strokeWidth={2.25} />
        </button>
      )}
      {!cardView && <BottomTabs user={me} theme={theme} onToggleTheme={toggle} onSignOut={out} />}
      <Onboarding key={me.id} user={me} pages={navFor(me)} />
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
  actionsClassName,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  actionsClassName?: string;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && (
        <div className={cn("flex shrink-0 flex-wrap gap-2", actionsClassName)}>{actions}</div>
      )}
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
