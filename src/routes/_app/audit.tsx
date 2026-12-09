import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { PageHeader, Panel } from "@/components/app-shell";
import { inputClass } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useHear, useSession } from "@/lib/hear";
import { fmtDate } from "@/lib/format";

export const Route = createFileRoute("/_app/audit")({
  head: () => ({ meta: [{ title: "Audit log — Hear" }] }),
  component: AuditPage,
});

const PAGE = 15;

function AuditPage() {
  const { session } = useSession();
  const isAdmin = session!.user.role === "admin";
  const audit = useHear(["audit"], (api) => api.listAudit(), isAdmin);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (audit.data ?? []).filter(
      (a) => !t || `${a.action} ${a.actorLabel}`.toLowerCase().includes(t),
    );
  }, [audit.data, q]);
  if (!isAdmin)
    return (
      <>
        <PageHeader title="Audit log" />
        <Panel>
          <p className="text-sm text-muted-foreground">
            Only the System Admin can view the audit log.
          </p>
        </Panel>
      </>
    );
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = rows.slice(page * PAGE, page * PAGE + PAGE);
  let lastDay = "";

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Account, invitation, option and export changes, newest first. Case actions are in each case's timeline."
      />
      <Panel>
        <div data-tour-feature="audit" className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
            aria-label="Search the audit log"
            placeholder="Search by action or person"
            className={cn(inputClass, "pl-9")}
          />
        </div>
        {audit.isLoading ? (
          <div className="mt-3 h-32 animate-pulse rounded-xl bg-muted" />
        ) : shown.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">No entries.</p>
        ) : (
          <ol className="mt-3">
            {shown.map((a) => {
              const day = fmtDate(a.at);
              const header = day !== lastDay ? day : null;
              lastDay = day;
              return (
                <li key={a.id}>
                  {header && (
                    <p className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground first:mt-0">
                      {header}
                    </p>
                  )}
                  <div className="flex items-start gap-3 rounded-xl px-2 py-2.5 hover:bg-muted/50">
                    <span className="mt-0.5 w-12 shrink-0 text-xs tabular-nums text-muted-foreground">
                      {new Date(a.at).toLocaleTimeString(undefined, {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </span>
                    <span className="min-w-0 flex-1 text-sm">
                      <span className="font-medium">{a.action}</span>
                      <span className="block text-xs text-muted-foreground">by {a.actorLabel}</span>
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-sm">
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
