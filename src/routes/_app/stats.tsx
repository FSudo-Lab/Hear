import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { BarChart3, CheckCircle2, Download, FolderOpen, Hourglass, Table2, X } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, Panel } from "@/components/app-shell";
import { ColumnChart, DataTable, HBarChart } from "@/components/charts";
import { inputClass } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { errorText, getApi, useHear, useSession } from "@/lib/hear";
import { STATUS_LABEL } from "@/lib/types";

export const Route = createFileRoute("/_app/stats")({
  head: () => ({ meta: [{ title: "Statistics — Hear" }] }),
  component: StatsPage,
});

const todayIso = () => new Date().toISOString().slice(0, 10);
const daysAgoIso = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
};
const PRESETS = [
  { label: "30 days", from: () => daysAgoIso(30) },
  { label: "90 days", from: () => daysAgoIso(90) },
  { label: "This year", from: () => `${new Date().getFullYear()}-01-01` },
  { label: "All time", from: () => "" },
];

function StatsPage() {
  const { session } = useSession();
  const me = session!.user;
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const ref = useHear(["ref"], (api) => api.getReferenceData());
  const filters = {
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(categoryId ? { categoryId } : {}),
  };
  const allowed = me.role !== "employee" || me.isApprover;
  const stats = useHear(["stats", filters], (api) => api.getStats(filters), allowed);

  if (!allowed)
    return (
      <>
        <PageHeader title="Statistics" />
        <Panel>
          <p className="text-sm text-muted-foreground">
            Statistics are available to HR, approvers and the System Admin.
          </p>
        </Panel>
      </>
    );

  const s = stats.data;
  const closedLabel = STATUS_LABEL.closed;
  const rejectedLabel = STATUS_LABEL.rejected;
  const closed = s?.byStatus.find((r) => r.label === closedLabel)?.value ?? 0;
  const rejected = s?.byStatus.find((r) => r.label === rejectedLabel)?.value ?? 0;
  const open = (s?.total ?? 0) - closed - rejected;
  const canExport = me.role === "hr" || me.role === "admin";
  const activePreset = PRESETS.find((p) => p.from() === from && !to)?.label;

  async function exportCsv() {
    try {
      const csv = await getApi().exportCsv({
        status: "all",
        ...(categoryId ? { categoryId } : {}),
      });
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      Object.assign(document.createElement("a"), {
        href: url,
        download: `hear-cases-${todayIso()}.csv`,
      }).click();
      URL.revokeObjectURL(url);
      toast.success("CSV downloaded. Reporter names are never included.");
    } catch (e) {
      toast.error(errorText(e));
    }
  }

  const sel = cn(inputClass, "hear-select h-10");
  const tiles = [
    { label: "Reports filed", value: s?.total ?? 0, icon: BarChart3, bg: "bg-info-soft" },
    { label: "Open", value: open, icon: FolderOpen, bg: "bg-success-soft" },
    { label: "Closed", value: closed, icon: CheckCircle2, bg: "bg-violet-soft" },
    {
      label: "Avg. days to close",
      value: s?.avgDaysToClose ?? "—",
      icon: Hourglass,
      bg: "bg-info-soft",
    },
  ];

  return (
    <>
      <PageHeader
        title="Statistics"
        description="Counts across all cases in the workplace. No names are shown here."
        actions={
          canExport ? (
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

      {/* Filters: one row above the charts */}
      <div className="card-soft flex flex-col gap-2 p-3 lg:flex-row lg:flex-wrap lg:items-center">
        <div
          className="flex flex-wrap gap-1"
          role="group"
          data-tour-feature="stats"
          aria-label="Date range"
        >
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setFrom(p.from());
                setTo("");
              }}
              aria-pressed={activePreset === p.label}
              className={cn(
                "min-h-11 rounded-lg px-3 py-2 text-xs font-semibold transition",
                activePreset === p.label
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-secondary-foreground hover:bg-accent",
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 lg:flex lg:items-center">
          <label className="sr-only" htmlFor="st-from">
            From
          </label>
          <input
            id="st-from"
            type="date"
            value={from}
            max={to || todayIso()}
            onChange={(e) => setFrom(e.target.value)}
            className={cn(inputClass, "h-10 lg:w-40")}
          />
          <label className="sr-only" htmlFor="st-to">
            To
          </label>
          <input
            id="st-to"
            type="date"
            value={to}
            min={from || undefined}
            max={todayIso()}
            onChange={(e) => setTo(e.target.value)}
            className={cn(inputClass, "h-10 lg:w-40")}
          />
        </div>
        <select
          aria-label="Category"
          className={cn(sel, "lg:w-48")}
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
        >
          <option value="">All categories</option>
          {ref.data?.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {(from || to || categoryId) && (
          <button
            type="button"
            onClick={() => {
              setFrom("");
              setTo("");
              setCategoryId("");
            }}
            className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline lg:ml-auto"
          >
            <X className="h-3.5 w-3.5" />
            Clear
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 sm:gap-5 xl:grid-cols-4">
        {tiles.map((t) => (
          <div key={t.label} className="card-soft p-5">
            <div className="min-h-10 text-sm leading-tight text-muted-foreground sm:min-h-0">
              {t.label}
            </div>
            <div className="mt-4 flex items-end justify-between">
              <span className="text-4xl font-medium tabular-nums">
                {stats.isLoading ? "…" : t.value}
              </span>
              <div className={cn("flex h-11 w-11 items-center justify-center rounded-xl", t.bg)}>
                <t.icon className="h-5 w-5" />
              </div>
            </div>
          </div>
        ))}
      </div>

      {stats.error ? (
        <Panel>
          <p className="text-sm text-destructive">{errorText(stats.error)}</p>
        </Panel>
      ) : (
        <>
          <ChartPanel
            title="Reports filed per month"
            subtitle="Last 6 months, by filing date"
            rows={s?.byMonth ?? []}
            total={s?.total ?? 0}
            label="Month"
            kind="column"
          />
          <div className="grid gap-5 xl:grid-cols-2">
            <ChartPanel
              title="By status"
              rows={s?.byStatus ?? []}
              total={s?.total ?? 0}
              label="Status"
            />
            <ChartPanel
              title="By category"
              rows={s?.byCategory ?? []}
              total={s?.total ?? 0}
              label="Category"
            />
          </div>
          <ChartPanel
            title="By department"
            subtitle="Where the incident happened"
            rows={s?.byDepartment ?? []}
            total={s?.total ?? 0}
            label="Department"
          />
        </>
      )}
      {canExport && (
        <p className="text-xs text-muted-foreground">
          CSV export follows the category filter and includes every date. It never contains the
          reporter's name.
        </p>
      )}
    </>
  );
}

function ChartPanel({
  title,
  subtitle,
  rows,
  total,
  label,
  kind = "bar",
}: {
  title: string;
  subtitle?: string;
  rows: { label: string; value: number }[];
  total: number;
  label: string;
  kind?: "bar" | "column";
}) {
  const [table, setTable] = useState(false);
  return (
    <Panel
      title={
        <span>
          {title}
          {subtitle && (
            <span className="block text-xs font-normal text-muted-foreground">{subtitle}</span>
          )}
        </span>
      }
      actions={
        <Button
          size="sm"
          variant="ghost"
          className="h-8 rounded-lg text-xs"
          aria-pressed={table}
          onClick={() => setTable((t) => !t)}
        >
          {table ? (
            <>
              <BarChart3 className="h-3.5 w-3.5" />
              Chart
            </>
          ) : (
            <>
              <Table2 className="h-3.5 w-3.5" />
              Table
            </>
          )}
        </Button>
      }
    >
      {table ? (
        <DataTable rows={rows} total={total} label={label} />
      ) : kind === "column" ? (
        <ColumnChart rows={rows} />
      ) : (
        <HBarChart rows={rows} total={total} />
      )}
    </Panel>
  );
}
