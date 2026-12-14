import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Download, FolderOpen, Search, SearchX, SlidersHorizontal, X } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, Panel } from "@/components/app-shell";
import { CaseRows, RELATION_LABEL } from "@/components/case-rows";
import { RowSkeleton } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/form-bits";
import { cn } from "@/lib/utils";
import { errorText, getApi, useHear, useSession } from "@/lib/hear";
import { validateCaseSearch, type CaseSearch } from "@/lib/search";
import {
  STATUS_LABEL,
  type CaseFilters,
  type CaseStatus,
  type Relation,
  type Role,
} from "@/lib/types";
import { deptLabel, groupDepartments } from "@/lib/departments";

export const Route = createFileRoute("/_app/cases/")({
  validateSearch: validateCaseSearch,
  head: () => ({ meta: [{ title: "Cases — Hear" }] }),
  component: CasesPage,
});

const RELATIONS_BY_ROLE: Record<Role, Relation[]> = {
  employee: ["reporter", "accused", "participant"],
  hr: ["hr", "reporter", "accused", "participant"],
  admin: [],
};
const TITLE: Record<Role, string> = {
  employee: "My cases",
  hr: "Review reports",
  admin: "Cases",
};
const SORTS = [
  { value: "updated", label: "Last updated" },
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "severity", label: "Most serious first" },
] as const;

function CasesPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/cases/" });
  const { session } = useSession();
  const me = session!.user;
  const [q, setQ] = useState(search.q ?? "");
  const [showFilters, setShowFilters] = useState(false);
  const refData = useHear(["ref"], (api) => api.getReferenceData());
  const allRef = useHear(["ref", "all"], (api) => api.getReferenceData(true));

  type Patch = { [K in keyof CaseSearch]?: CaseSearch[K] | undefined };
  const setSearch = (patch: Patch) =>
    void navigate({
      search: (prev: CaseSearch) => {
        const next = { ...prev, ...patch } as Patch;
        (Object.keys(next) as (keyof CaseSearch)[]).forEach((k) => {
          if (next[k] === undefined || next[k] === "" || next[k] === "all" || next[k] === false)
            delete next[k];
        });
        return next as CaseSearch;
      },
      replace: true,
    });

  // Debounced search box → URL
  useEffect(() => {
    const t = setTimeout(() => {
      if ((search.q ?? "") !== q.trim()) setSearch({ q: q.trim() || undefined });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  useEffect(() => {
    setQ(search.q ?? "");
  }, [search.q]);

  const filters: CaseFilters = {
    ...(search.q ? { q: search.q } : {}),
    status: search.status ?? "all",
    relation: search.relation ?? "all",
    ...(search.categoryId ? { categoryId: search.categoryId } : {}),
    ...(search.departmentId ? { departmentId: search.departmentId } : {}),
    sort: search.sort ?? "updated",
  };
  const list = useHear(["cases", filters], (api) => api.listCases(filters));
  const rows = (list.data ?? []).filter((c) => !search.action || c.needsMyAction);

  const active = [
    search.status,
    search.relation,
    search.categoryId,
    search.departmentId,
    search.action ? "1" : undefined,
  ].filter(Boolean).length;
  // The Approver privilege adds the "Approver" relation filter.
  const relations: Relation[] =
    me.isApprover && me.role === "employee"
      ? ["approver", ...RELATIONS_BY_ROLE.employee]
      : RELATIONS_BY_ROLE[me.role];
  const staff = me.role === "hr" || me.isApprover;

  async function exportCsv() {
    try {
      const csv = await getApi().exportCsv(filters);
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const a = Object.assign(document.createElement("a"), {
        href: url,
        download: `hear-cases-${new Date().toISOString().slice(0, 10)}.csv`,
      });
      a.click();
      URL.revokeObjectURL(url);
      toast.success("CSV downloaded. Reporter names are never included.");
    } catch (e) {
      toast.error(errorText(e));
    }
  }

  const sel = cn(inputClass, "hear-select");

  return (
    <>
      <PageHeader
        title={TITLE[me.role]}
        description={
          me.role === "employee"
            ? "Reports you filed, notices addressed to you, and cases you were added to."
            : "Search, filter and open cases you are part of."
        }
        actions={
          me.role === "hr" ? (
            <Button
              variant="secondary"
              className="h-10 rounded-xl"
              onClick={() => void exportCsv()}
            >
              <Download className="h-4 w-4" />
              Export CSV
            </Button>
          ) : undefined
        }
      />

      <Panel>
        {/* Search + filters */}
        <div className="space-y-3">
          <div data-tour-feature="cases" className="flex gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label="Search cases"
                placeholder={
                  staff ? "Case code, category, department or person" : "Case code or category"
                }
                className={cn(inputClass, "pl-9")}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              className="h-11 rounded-xl md:hidden"
              onClick={() => setShowFilters((s) => !s)}
              aria-expanded={showFilters}
            >
              <SlidersHorizontal className="h-4 w-4" />
              Filters{active ? ` (${active})` : ""}
            </Button>
          </div>

          <div
            className={cn(
              "grid gap-2 sm:grid-cols-2 md:grid xl:grid-cols-3",
              showFilters ? "grid" : "hidden",
            )}
          >
            <select
              aria-label="Status"
              className={sel}
              value={search.status ?? "all"}
              onChange={(e) => setSearch({ status: e.target.value as CaseSearch["status"] })}
            >
              <option value="all">All statuses</option>
              <option value="open">Open cases</option>
              {(Object.keys(STATUS_LABEL) as CaseStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
            {relations.length > 0 && (
              <select
                aria-label="My part in the case"
                className={sel}
                value={search.relation ?? "all"}
                onChange={(e) => setSearch({ relation: e.target.value as Relation | "all" })}
              >
                <option value="all">Any role in case</option>
                {relations.map((r) => (
                  <option key={r} value={r}>
                    {RELATION_LABEL[r]}
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label="Category"
              className={sel}
              value={search.categoryId ?? ""}
              onChange={(e) => setSearch({ categoryId: e.target.value || undefined })}
            >
              <option value="">All categories</option>
              {refData.data?.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <option value="other">Other</option>
            </select>
            {staff && (
              <select
                aria-label="Department"
                className={sel}
                value={search.departmentId ?? ""}
                onChange={(e) => setSearch({ departmentId: e.target.value || undefined })}
              >
                <option value="">All departments</option>
                {/* Turned-off departments stay here: old cases still use them. */}
                {allRef.data &&
                  groupDepartments(allRef.data).map(({ location, departments }) => (
                    <optgroup key={location.id} label={location.name}>
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {deptLabel(allRef.data!, d)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
              </select>
            )}
            <select
              aria-label="Sort"
              className={sel}
              value={search.sort ?? "updated"}
              onChange={(e) => setSearch({ sort: e.target.value as CaseSearch["sort"] })}
            >
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <button
              type="button"
              onClick={() => setSearch({ action: !search.action })}
              aria-pressed={!!search.action}
              className={cn(
                "rounded-full px-3 py-1.5 font-semibold transition",
                search.action
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-secondary-foreground hover:bg-accent",
              )}
            >
              Needs my action
            </button>
            <span className="text-muted-foreground" aria-live="polite">
              {list.isLoading ? "Loading…" : `${rows.length} case${rows.length === 1 ? "" : "s"}`}
            </span>
            {(active > 0 || search.q) && (
              <button
                type="button"
                onClick={() => {
                  setQ("");
                  void navigate({ search: {}, replace: true });
                }}
                className="ml-auto inline-flex items-center gap-1 font-semibold text-primary hover:underline"
              >
                <X className="h-3.5 w-3.5" />
                Clear filters
              </button>
            )}
          </div>
        </div>

        <div className="mt-2 border-t border-border">
          {list.isLoading ? (
            <RowSkeleton rows={3} />
          ) : list.error ? (
            <p className="py-6 text-sm text-destructive">{errorText(list.error)}</p>
          ) : (
            <CaseRows
              rows={rows}
              showRelation={me.role !== "hr"}
              showProgress={me.role === "employee"}
              emptyIcon={active || search.q ? SearchX : FolderOpen}
              empty={active || search.q ? "No cases match these filters" : "No cases yet"}
              emptyBody={
                active || search.q
                  ? "Try a different search or clear the filters."
                  : me.role === "employee"
                    ? "Reports you file will show up here, with every step of their progress."
                    : "Cases you are part of will show up here."
              }
              emptyAction={
                !(active || search.q) && me.role !== "admin" ? (
                  <Button asChild size="sm" className="rounded-xl">
                    <Link to="/report">File a report</Link>
                  </Button>
                ) : undefined
              }
            />
          )}
        </div>
      </Panel>
    </>
  );
}
