import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { PageHeader, Panel } from "@/components/app-shell";
import { DatePicker } from "@/components/date-picker";
import { inputClass } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useHear, useSession } from "@/lib/hear";
import { fmtDate } from "@/lib/format";

export const Route = createFileRoute("/_app/audit")({
  head: () => ({ meta: [{ title: "Audit log — Hear" }] }),
  component: AuditPage,
});

const PAGE = 15;
type AuditFilter = "all" | "mine" | "others";
type AuditSort = "newest" | "oldest";
const todayIso = () => new Date().toLocaleDateString("en-CA");
const localDayIso = (iso: string) => new Date(iso).toLocaleDateString("en-CA");

const FILTERS: { value: AuditFilter; label: string }[] = [
  { value: "all", label: "All actions" },
  { value: "mine", label: "My actions" },
  { value: "others", label: "Other actions" },
];

function AuditPage() {
  const { session } = useSession();
  const isAdmin = session!.user.role === "admin";
  const audit = useHear(["audit"], (api) => api.listAudit(), isAdmin);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<AuditFilter>("all");
  const [sort, setSort] = useState<AuditSort>("newest");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const filtered = (audit.data ?? []).filter((a) => {
      if (t && !`${a.action} ${a.actorLabel}`.toLowerCase().includes(t)) return false;
      if (filter === "mine" && a.actorId !== session!.user.id) return false;
      if (filter === "others" && a.actorId === session!.user.id) return false;
      if (from || to) {
        const day = localDayIso(a.at);
        if (from && day < from) return false;
        if (to && day > to) return false;
      }
      return true;
    });
    return [...filtered].sort((a, b) =>
      sort === "oldest" ? a.at.localeCompare(b.at) : b.at.localeCompare(a.at),
    );
  }, [audit.data, filter, from, q, session, sort, to]);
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
  const safePage = Math.min(page, pages - 1);
  const shown = rows.slice(safePage * PAGE, safePage * PAGE + PAGE);
  const hasFilters = Boolean(q.trim() || from || to || filter !== "all" || sort !== "newest");
  let lastDay = "";

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Account, invitation, option and export changes, newest first. Case actions are in each case's timeline."
      />
      <Panel>
        <div data-tour-feature="audit" className="space-y-3">
          <div role="tablist" aria-label="Filter audit entries" className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <Button
                key={f.value}
                role="tab"
                aria-selected={filter === f.value}
                size="sm"
                variant={filter === f.value ? "default" : "secondary"}
                className="rounded-xl"
                onClick={() => {
                  setFilter(f.value);
                  setPage(0);
                }}
              >
                {f.label}
              </Button>
            ))}
          </div>

          <div className="space-y-2">
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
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
              <Select
                value={sort}
                onValueChange={(value) => {
                  setSort(value as AuditSort);
                  setPage(0);
                }}
              >
                <SelectTrigger
                  aria-label="Sort audit entries"
                  className="h-11 rounded-xl border-input bg-card px-3 text-sm shadow-none sm:w-44"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-2xl border-border bg-card p-1.5 shadow-lg">
                  <SelectItem value="newest" className="rounded-xl">
                    Newest first
                  </SelectItem>
                  <SelectItem value="oldest" className="rounded-xl">
                    Oldest first
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex items-center gap-2">
                <span className="w-10 shrink-0 text-xs font-medium text-muted-foreground">
                  From
                </span>
                <DatePicker
                  id="audit-from-date"
                  ariaLabel="From date"
                  value={from}
                  max={to || todayIso()}
                  onChange={(value) => {
                    setFrom(value);
                    setPage(0);
                  }}
                  className="font-normal"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="w-10 shrink-0 text-xs font-medium text-muted-foreground sm:w-auto">
                  To
                </span>
                <DatePicker
                  id="audit-to-date"
                  ariaLabel="To date"
                  value={to}
                  min={from || undefined}
                  max={todayIso()}
                  onChange={(value) => {
                    setTo(value);
                    setPage(0);
                  }}
                  className="font-normal"
                />
              </div>
            </div>
          </div>

          {hasFilters && (
            <div className="flex items-center justify-end text-sm">
              <button
                type="button"
                onClick={() => {
                  setQ("");
                  setFilter("all");
                  setSort("newest");
                  setFrom("");
                  setTo("");
                  setPage(0);
                }}
                className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
              >
                <X className="h-3.5 w-3.5" />
                Clear filters
              </button>
            </div>
          )}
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
              disabled={safePage === 0}
              onClick={() => setPage((x) => x - 1)}
              aria-label="Newer entries"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-xs text-muted-foreground">
              Page {safePage + 1} of {pages}
            </span>
            <Button
              size="icon"
              variant="secondary"
              className="h-8 w-8 rounded-lg"
              disabled={safePage >= pages - 1}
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
