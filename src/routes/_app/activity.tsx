import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { PageHeader, Panel } from "@/components/app-shell";
import { inputClass } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useHear, useSession } from "@/lib/hear";
import { dayLabel, fmtDateTime, timeAgo } from "@/lib/format";

export const Route = createFileRoute("/_app/activity")({
  head: () => ({ meta: [{ title: "Recent activity — Hear" }] }),
  component: ActivityPage,
});

const PAGE = 20;

type Row = {
  id: string;
  at: string;
  text: string;
  code: string | null;
  actor: string;
  caseId: string | null;
};

/**
 * Recent activity, moved off the right rail into its own page. Case users see the
 * case events they are allowed to see; the System Admin sees workspace changes.
 */
function ActivityPage() {
  const { session } = useSession();
  const isAdmin = session!.user.role === "admin";
  const activity = useHear(["activity"], (api) => api.getRecentActivity(), !isAdmin);
  const audit = useHear(["audit"], (api) => api.listAudit(), isAdmin);
  const loading = isAdmin ? audit.isLoading : activity.isLoading;
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);

  const rows = useMemo<Row[]>(() => {
    const all: Row[] = isAdmin
      ? (audit.data ?? []).map((a) => ({
          id: a.id,
          at: a.at,
          text: a.action,
          code: null,
          actor: a.actorLabel,
          caseId: null,
        }))
      : (activity.data ?? []).map((l) => ({
          id: l.id,
          at: l.at,
          text: l.action,
          code: l.caseCode,
          actor: l.actorLabel,
          caseId: l.caseId,
        }));
    const t = q.trim().toLowerCase();
    return t
      ? all.filter((r) => `${r.text} ${r.code ?? ""} ${r.actor}`.toLowerCase().includes(t))
      : all;
  }, [isAdmin, audit.data, activity.data, q]);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = rows.slice(page * PAGE, page * PAGE + PAGE);
  let lastDay = "";

  return (
    <>
      <PageHeader
        title="Recent activity"
        description={
          isAdmin
            ? "Workspace changes, newest first."
            : "Updates on the cases you are part of, newest first."
        }
      />
      <Panel>
        <div data-tour-feature="activity" className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
            aria-label="Search activity"
            placeholder={isAdmin ? "Search by action or person" : "Search by action or case code"}
            className={cn(inputClass, "pl-9")}
          />
        </div>

        {loading ? (
          <div className="mt-3 h-32 animate-pulse rounded-xl bg-muted" />
        ) : shown.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">No activity yet.</p>
        ) : (
          <ol className="mt-3">
            {shown.map((r) => {
              const day = dayLabel(r.at);
              const header = day !== lastDay ? day : null;
              lastDay = day;
              // Recent entries read as "3 hours ago"; older ones show the clock time.
              const recent = Date.now() - Date.parse(r.at) < 86_400_000;
              const time = recent
                ? timeAgo(r.at)
                : new Date(r.at).toLocaleTimeString(undefined, {
                    hour: "numeric",
                    minute: "2-digit",
                  });
              const full = fmtDateTime(r.at);
              const body = (
                <>
                  {/* Time column on wider screens; on phones the time joins the meta line. */}
                  <time
                    dateTime={r.at}
                    title={full}
                    className="mt-0.5 hidden w-20 shrink-0 text-xs font-medium tabular-nums text-muted-foreground sm:block"
                  >
                    {time}
                  </time>
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block font-semibold break-words text-foreground group-hover:text-primary">
                      {r.text}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      {r.code && (
                        <span className="rounded-md bg-info-soft px-1.5 py-0.5 font-semibold tracking-wide text-primary">
                          {r.code}
                        </span>
                      )}
                      <span className="min-w-0 text-muted-foreground">
                        by <span className="font-medium text-primary">{r.actor}</span>
                      </span>
                      <time
                        dateTime={r.at}
                        title={full}
                        className="tabular-nums text-muted-foreground sm:hidden"
                      >
                        · {time}
                      </time>
                    </span>
                  </span>
                  {r.caseId && (
                    <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-primary opacity-60 transition group-hover:translate-x-0.5 group-hover:opacity-100" />
                  )}
                </>
              );
              return (
                <li key={r.id}>
                  {header && (
                    <p className="mb-1 mt-5 flex items-center gap-3 text-xs font-bold uppercase tracking-wide text-primary first:mt-1">
                      <span className="shrink-0">{header}</span>
                      <span aria-hidden className="h-px flex-1 bg-border" />
                    </p>
                  )}
                  {r.caseId ? (
                    <Link
                      to="/cases/$caseId"
                      params={{ caseId: r.caseId }}
                      className="group flex items-start gap-3 rounded-xl px-2 py-3 hover:bg-secondary/60"
                    >
                      {body}
                    </Link>
                  ) : (
                    <div className="flex items-start gap-3 rounded-xl px-2 py-3">{body}</div>
                  )}
                </li>
              );
            })}
          </ol>
        )}

        <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3 text-sm">
          <span className="text-muted-foreground">
            {rows.length} entr{rows.length === 1 ? "y" : "ies"}
          </span>
          <div className="flex items-center gap-2">
            <Button
              size="icon"
              variant="secondary"
              className="h-8 w-8 rounded-lg"
              disabled={page === 0}
              onClick={() => setPage((x) => x - 1)}
              aria-label="Newer entries"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-xs text-muted-foreground">
              Page {page + 1} of {pages}
            </span>
            <Button
              size="icon"
              variant="secondary"
              className="h-8 w-8 rounded-lg"
              disabled={page >= pages - 1}
              onClick={() => setPage((x) => x + 1)}
              aria-label="Older entries"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </Panel>
    </>
  );
}
