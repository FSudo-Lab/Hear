import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  FileText,
  Search,
  UserCheck,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader, Panel } from "@/components/app-shell";
import { StatusBadge } from "@/components/due-process-track";
import { inputClass } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { errorText, getApi, useHear, useSession } from "@/lib/hear";
import { dayLabel, fmtDate, fmtDateTime, initials } from "@/lib/format";
import {
  DOC_LABEL,
  type ActivityFilter,
  type ActivityLogEntry,
  type CaseDocument,
} from "@/lib/types";

export const Route = createFileRoute("/_app/activity-log")({
  head: () => ({ meta: [{ title: "Activity log — Hear" }] }),
  component: ActivityLogPage,
});

const PAGE = 15;
const todayIso = () => new Date().toLocaleDateString("en-CA");
const localDayIso = (iso: string) => new Date(iso).toLocaleDateString("en-CA");

const FILTERS: { value: ActivityFilter; label: string }[] = [
  { value: "all", label: "All actions" },
  { value: "mine", label: "My actions" },
  { value: "employee", label: "Employee actions" },
  { value: "approver", label: "Approver actions" },
];

const ROLE_BADGE: Record<ActivityLogEntry["actorRole"], string> = {
  hr: "HR",
  employee: "Employee",
  admin: "System Admin",
  system: "System",
};

function fmtSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ActivityLogPage() {
  const { session } = useSession();
  const isHr = session!.user.role === "hr";
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<ActivityLogEntry | null>(null);

  const activity = useHear(["activity-log", filter], (api) => api.listActivityLog(filter), isHr);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = (activity.data ?? []).filter((a) => {
      if (t && !`${a.action} ${a.actorLabel} ${a.caseCode ?? ""}`.toLowerCase().includes(t)) {
        return false;
      }
      if (from || to) {
        const day = localDayIso(a.at);
        if (from && day < from) return false;
        if (to && day > to) return false;
      }
      return true;
    });
    return [...list].sort((a, b) =>
      sort === "oldest" ? a.at.localeCompare(b.at) : b.at.localeCompare(a.at),
    );
  }, [activity.data, q, from, to, sort]);

  if (!isHr)
    return (
      <>
        <PageHeader title="Activity log" />
        <Panel>
          <p className="text-sm text-muted-foreground">Only HR can view the activity log.</p>
        </Panel>
      </>
    );

  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const safePage = Math.min(page, pages - 1);
  const shown = rows.slice(safePage * PAGE, safePage * PAGE + PAGE);
  const hasFilters = Boolean(q.trim() || from || to || sort !== "newest");
  let lastDay = "";

  return (
    <>
      <PageHeader
        title="Activity log"
        description="Audit and action log across cases, accounts, and workspace activity."
      />
      <Panel>
        <div className="space-y-3">
          <div
            role="tablist"
            aria-label="Filter activity by actor"
            className="flex flex-wrap gap-1.5"
          >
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
                  aria-label="Search the activity log"
                  placeholder="Search by action, person or case code"
                  className={cn(inputClass, "pl-9")}
                />
              </div>

              <SortSelect
                value={sort}
                onChange={(v) => {
                  setSort(v);
                  setPage(0);
                }}
              />
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex items-center gap-2">
                <span className="w-10 shrink-0 text-xs font-medium text-muted-foreground">
                  From
                </span>
                <DatePickerField
                  value={from}
                  max={to || todayIso()}
                  ariaLabel="From date"
                  onChange={(v) => {
                    setFrom(v);
                    setPage(0);
                  }}
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="w-10 shrink-0 text-xs font-medium text-muted-foreground sm:w-auto">
                  To
                </span>
                <DatePickerField
                  value={to}
                  min={from || undefined}
                  max={todayIso()}
                  ariaLabel="To date"
                  onChange={(v) => {
                    setTo(v);
                    setPage(0);
                  }}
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
                  setFrom("");
                  setTo("");
                  setSort("newest");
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

        {activity.isLoading ? (
          <div className="mt-3 h-32 animate-pulse rounded-xl bg-muted" />
        ) : shown.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">No entries.</p>
        ) : (
          <ol className="mt-3">
            {shown.map((a) => {
              const day = dayLabel(a.at);
              const header = day !== lastDay ? day : null;
              lastDay = day;
              return (
                <li key={a.id}>
                  {header && (
                    <p className="mb-1 mt-5 flex items-center gap-3 text-xs font-bold uppercase tracking-wide text-primary first:mt-1">
                      <span className="shrink-0">{header}</span>
                      <span aria-hidden className="h-px flex-1 bg-border" />
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelected(a)}
                    className="group flex w-full flex-col gap-1.5 rounded-xl px-2 py-2.5 text-left transition hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-start sm:gap-3"
                  >
                    <div className="flex w-full items-center justify-between gap-2 sm:w-16 sm:shrink-0 sm:pt-0.5">
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {new Date(a.at).toLocaleTimeString(undefined, {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </span>
                      {a.caseId && a.caseCode && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-info-soft px-2 py-0.5 text-[11px] font-semibold text-primary sm:hidden">
                          {a.caseCode}
                          <ArrowUpRight className="h-3 w-3" />
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 text-sm">
                      <span className="block break-words font-medium text-foreground group-hover:text-primary">
                        {a.action}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                        <span>
                          by <span className="font-medium text-primary">{a.actorLabel}</span>
                        </span>
                        <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                          {ROLE_BADGE[a.actorRole]}
                        </span>
                      </span>
                    </div>
                    {a.caseId && a.caseCode && (
                      <span className="hidden shrink-0 items-center gap-1 rounded-md bg-info-soft px-2.5 py-1 text-xs font-semibold text-primary sm:inline-flex">
                        {a.caseCode}
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </button>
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
              disabled={safePage === 0}
              onClick={() => setPage((x) => Math.max(0, x - 1))}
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
              onClick={() => setPage((x) => Math.min(pages - 1, x + 1))}
              aria-label="Older entries"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </Panel>

      <ActivityDetailDialog entry={selected} onClose={() => setSelected(null)} />
    </>
  );
}

const SORT_OPTIONS: { value: "newest" | "oldest"; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
];

function SortSelect({
  value,
  onChange,
}: {
  value: "newest" | "oldest";
  onChange: (value: "newest" | "oldest") => void;
}) {
  const [open, setOpen] = useState(false);
  const current = SORT_OPTIONS.find((o) => o.value === value) ?? SORT_OPTIONS[0]!;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Sort activity log"
          aria-expanded={open}
          className={cn(
            "flex min-h-11 w-full shrink-0 items-center justify-between gap-2 rounded-xl border border-input bg-card px-3.5 py-2 text-left text-sm outline-none transition-shadow focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/25 data-[state=open]:border-brand sm:w-44",
          )}
        >
          <span className="truncate font-medium">{current.label}</span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[var(--radix-popover-trigger-width)] rounded-2xl border-border bg-card p-1.5 shadow-lg"
      >
        <div role="listbox" aria-label="Sort options" className="space-y-0.5">
          {SORT_OPTIONS.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm transition",
                  selected
                    ? "bg-info-soft font-semibold text-primary"
                    : "text-foreground hover:bg-secondary/60",
                )}
              >
                <Check
                  className={cn(
                    "h-4 w-4 shrink-0 text-primary",
                    selected ? "opacity-100" : "opacity-0",
                  )}
                />
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function DatePickerField({
  value,
  min,
  max,
  ariaLabel,
  onChange,
}: {
  value: string;
  min?: string | undefined;
  max?: string | undefined;
  ariaLabel: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = value ? new Date(`${value}T12:00:00`) : undefined;
  const today = todayIso();
  const todayDisabled = Boolean((min && today < min) || (max && today > max));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className={cn(
            inputClass,
            "flex items-center justify-between gap-2 text-left font-normal",
            !value && "text-muted-foreground",
          )}
        >
          <span className="truncate">{value ? fmtDate(`${value}T12:00:00`) : "dd/mm/yyyy"}</span>
          <CalendarIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-auto rounded-2xl border-border bg-card p-0 shadow-lg"
      >
        <Calendar
          mode="single"
          selected={selected}
          {...(selected ? { defaultMonth: selected } : {})}
          onSelect={(d) => {
            onChange(d ? d.toLocaleDateString("en-CA") : "");
            setOpen(false);
          }}
          disabled={(d) => {
            const iso = d.toLocaleDateString("en-CA");
            return Boolean((min && iso < min) || (max && iso > max));
          }}
        />
        <div className="flex items-center justify-between border-t border-border px-3 py-2 text-xs">
          <button
            type="button"
            onClick={() => {
              onChange("");
              setOpen(false);
            }}
            className="font-semibold text-muted-foreground hover:text-foreground"
          >
            Clear
          </button>
          <button
            type="button"
            disabled={todayDisabled}
            onClick={() => {
              onChange(today);
              setOpen(false);
            }}
            className="font-semibold text-primary hover:underline disabled:pointer-events-none disabled:opacity-40"
          >
            Today
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function MetaField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div className="mt-1 text-sm font-medium">{children}</div>
    </div>
  );
}

function PersonChip({
  name,
  badge,
  tone = "bg-info-soft text-primary",
}: {
  name: string;
  badge?: string;
  tone?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span
        className={cn(
          "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold",
          tone,
        )}
      >
        {initials(name)}
      </span>
      <span className="font-medium text-foreground">{name}</span>
      {badge && (
        <span className="rounded-md bg-secondary px-2 py-0.5 text-[11px] font-semibold text-secondary-foreground">
          {badge}
        </span>
      )}
    </div>
  );
}

function ActivityDetailDialog({
  entry,
  onClose,
}: {
  entry: ActivityLogEntry | null;
  onClose: () => void;
}) {
  const caseId = entry?.caseId ?? null;
  const caseData = useHear(["case", caseId], (api) => api.getCase(caseId!), !!caseId);
  const evidenceData = useHear(["evidence", caseId], (api) => api.listEvidence(caseId!), !!caseId);

  if (!entry) return null;

  const c = caseData.data;
  const ev = evidenceData.data ?? [];
  const lower = entry.action.toLowerCase();
  const isAssignment = lower.startsWith("assigned to ") || lower.includes("no hr officer");
  const isReport = lower.startsWith("report filed");
  const isPositive =
    lower.includes("approved") || lower.includes("submitted") || lower.includes("closed");

  const Icon = isAssignment ? UserCheck : isPositive ? CheckCircle2 : FileText;
  const iconTone = isAssignment
    ? "bg-violet-soft text-foreground"
    : isPositive
      ? "bg-success-soft text-success"
      : "bg-info-soft text-primary";

  const matchedDoc: CaseDocument | undefined = c?.documents
    ? lower.includes("nod")
      ? [...c.documents].reverse().find((d) => d.kind === "nod")
      : lower.includes("nte")
        ? [...c.documents].reverse().find((d) => d.kind === "nte")
        : lower.includes("explanation")
          ? [...c.documents].reverse().find((d) => d.kind === "explanation")
          : undefined
    : undefined;

  const timeline = c ? [...c.log].sort((a, b) => a.at.localeCompare(b.at)) : [];
  const showAccountsLink =
    !entry.caseId &&
    (lower.startsWith("invited ") ||
      lower.startsWith("created approver") ||
      lower.startsWith("edited ") ||
      lower.startsWith("deactivated ") ||
      lower.startsWith("reactivated "));

  async function openFile(id: string) {
    try {
      const url = await getApi().openEvidence(id);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (e) {
      toast.error(errorText(e));
    }
  }

  return (
    <Dialog open={!!entry} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-[calc(100vw-2rem)] gap-0 overflow-y-auto rounded-2xl bg-card p-5 sm:max-w-2xl sm:p-6">
        <div className="flex items-start gap-3 pr-8">
          <div
            className={cn(
              "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
              iconTone,
            )}
          >
            <Icon className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-base font-semibold leading-snug sm:text-lg">
              {entry.action}
            </DialogTitle>
            <DialogDescription className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
              {entry.caseCode && (
                <span className="rounded-md bg-secondary px-2 py-0.5 font-semibold text-secondary-foreground">
                  {entry.caseCode}
                </span>
              )}
              <span>{fmtDateTime(entry.at)}</span>
              {isReport && (
                <span className="rounded-md bg-destructive/10 px-2 py-0.5 font-semibold text-destructive">
                  Confidential
                </span>
              )}
            </DialogDescription>
          </div>
        </div>

        <div className="mt-5 space-y-5 border-t border-border pt-5">
          {entry.caseId ? (
            caseData.isLoading ? (
              <div className="space-y-3">
                <div className="h-16 animate-pulse rounded-xl bg-muted" />
                <div className="h-24 animate-pulse rounded-xl bg-muted" />
              </div>
            ) : c ? (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <MetaField label={isReport ? "Filed by" : "Performed by"}>
                    <PersonChip
                      name={isReport && c.reporter ? c.reporter.name : entry.actorLabel}
                      badge={ROLE_BADGE[entry.actorRole]}
                    />
                  </MetaField>

                  {isAssignment ? (
                    <MetaField label="Assigned to">
                      {c.assignedHr ? (
                        <PersonChip
                          name={c.assignedHr.name}
                          badge={c.assignedHr.position || "HR"}
                        />
                      ) : (
                        <span className="text-muted-foreground">Unassigned</span>
                      )}
                    </MetaField>
                  ) : (
                    <MetaField label={isReport ? "Employee reported" : "Employee concerned"}>
                      <PersonChip name={c.accused.name} tone="bg-warn-soft text-warn" />
                    </MetaField>
                  )}

                  {isAssignment ? (
                    <>
                      <MetaField label="Department">{c.department}</MetaField>
                      <MetaField label="Case status">
                        <StatusBadge status={c.status} />
                      </MetaField>
                    </>
                  ) : isReport ? (
                    <>
                      <MetaField label="Category">
                        {c.category} · {c.subcategory}
                      </MetaField>
                      <MetaField label="Incident date & location">
                        {c.incidentDateUnknown
                          ? "Date not remembered"
                          : fmtDate(`${c.incidentDate}T12:00:00`)}{" "}
                        · {c.location}
                      </MetaField>
                      <MetaField label="Case status">
                        <StatusBadge status={c.status} />
                      </MetaField>
                      <MetaField label="Witnesses / others involved">
                        {c.involved.length > 0
                          ? `${c.involved.length} named (${c.involved.map((p) => p.name).join(", ")})`
                          : "None"}
                      </MetaField>
                    </>
                  ) : (
                    <>
                      <MetaField label="Case type">
                        {c.category} · {c.subcategory}
                      </MetaField>
                      <MetaField label="Case status">
                        <StatusBadge status={c.status} />
                      </MetaField>
                    </>
                  )}
                </div>

                {isReport && c.description && (
                  <div>
                    <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Report summary
                    </div>
                    <p className="whitespace-pre-wrap rounded-xl border border-border bg-muted/60 p-3.5 text-sm leading-relaxed text-foreground">
                      {c.description}
                    </p>
                  </div>
                )}

                {isAssignment && (
                  <div>
                    <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Details
                    </div>
                    <p className="rounded-xl border border-border bg-muted/60 p-3.5 text-sm leading-relaxed text-foreground">
                      {c.assignedHr
                        ? `Assigned to ${c.assignedHr.name} (${c.assignedHr.position || "HR Officer"}) for ${c.department} — ${c.category} (${c.subcategory}).`
                        : `No HR officer without a conflict of interest was available for ${c.department}.`}
                    </p>
                  </div>
                )}

                {!isReport &&
                  !isAssignment &&
                  (matchedDoc?.approval?.remarks || c.resolutionSummary) && (
                    <div>
                      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Remarks
                      </div>
                      <p className="whitespace-pre-wrap rounded-xl border border-border bg-muted/60 p-3.5 text-sm leading-relaxed text-foreground">
                        {matchedDoc?.approval?.remarks || c.resolutionSummary}
                      </p>
                    </div>
                  )}

                {(isReport || lower.includes("evidence")) && ev.length > 0 && (
                  <div>
                    <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Attachments ({ev.length})
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {ev.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => void openFile(f.id)}
                          className="flex items-center gap-3 rounded-xl border border-border bg-card p-2.5 text-left transition hover:bg-muted/50"
                        >
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-info-soft text-xs font-bold text-primary">
                            {f.mime.includes("pdf") ? "PDF" : "FILE"}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{f.fileName}</span>
                            <span className="block text-xs text-muted-foreground">
                              {fmtSize(f.size)}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {matchedDoc && (
                  <div>
                    <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Document
                    </div>
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-xs font-bold text-destructive">
                          DOC
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium">
                            {DOC_LABEL[matchedDoc.kind]} v{matchedDoc.version}
                          </div>
                          <div className="truncate text-xs text-muted-foreground">
                            {matchedDoc.approval
                              ? `Signed by ${matchedDoc.approval.byLabel}`
                              : `Drafted by ${matchedDoc.authorLabel}`}
                          </div>
                        </div>
                      </div>
                      <Link
                        to="/cases/$caseId"
                        params={{ caseId: c.id }}
                        onClick={onClose}
                        className="shrink-0 text-sm font-semibold text-primary hover:underline"
                      >
                        View
                      </Link>
                    </div>
                  </div>
                )}

                {timeline.length > 0 && (
                  <div>
                    <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Case timeline
                    </div>
                    <ol className="space-y-2.5 border-l-2 border-border pl-4">
                      {timeline.map((t) => {
                        const isCurrent = t.id === entry.id;
                        return (
                          <li
                            key={t.id}
                            className="relative flex items-start justify-between gap-3 text-sm"
                          >
                            <span
                              className={cn(
                                "absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-card",
                                isCurrent
                                  ? "bg-primary ring-2 ring-primary/20"
                                  : "bg-muted-foreground/40",
                              )}
                            />
                            <span
                              className={cn(
                                "min-w-0",
                                isCurrent
                                  ? "font-semibold text-foreground"
                                  : "text-muted-foreground",
                              )}
                            >
                              {t.action}
                            </span>
                            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                              {fmtDate(t.at)}
                            </span>
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                )}
              </>
            ) : null
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <MetaField label="Performed by">
                  <PersonChip name={entry.actorLabel} badge={ROLE_BADGE[entry.actorRole]} />
                </MetaField>
                <MetaField label="Category">Account &amp; workspace</MetaField>
              </div>
              <div>
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Details
                </div>
                <p className="rounded-xl border border-border bg-muted/60 p-3.5 text-sm leading-relaxed text-foreground">
                  {entry.action}
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="mt-5 flex flex-col-reverse gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-xs text-muted-foreground">
            Activity ID: <span className="font-mono">{entry.id}</span>
          </span>
          <div className="flex items-center justify-end gap-2">
            <Button variant="secondary" className="rounded-xl" onClick={onClose}>
              Close
            </Button>
            {entry.caseId && (
              <Button asChild className="rounded-xl">
                <Link to="/cases/$caseId" params={{ caseId: entry.caseId }} onClick={onClose}>
                  Open case
                  <ArrowUpRight className="h-4 w-4" />
                </Link>
              </Button>
            )}
            {showAccountsLink && (
              <Button asChild className="rounded-xl">
                <Link to="/accounts" onClick={onClose}>
                  Open accounts
                  <ArrowUpRight className="h-4 w-4" />
                </Link>
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
