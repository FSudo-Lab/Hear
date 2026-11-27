import { Link } from "@tanstack/react-router";
import { ArrowRight, Clock } from "lucide-react";
import { StatusBadge } from "@/components/due-process-track";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/format";
import type { CaseSummary, Relation, Severity } from "@/lib/types";

export const RELATION_LABEL: Record<Relation, string> = {
  reporter: "You reported",
  accused: "Notice to you",
  hr: "Assigned HR",
  approver: "Approver",
  participant: "Participant",
};

const SEV: Record<Severity, string> = {
  low: "bg-muted-foreground/40",
  medium: "bg-brand",
  high: "bg-warn",
  critical: "bg-destructive",
};

export function SeverityDot({ severity }: { severity: Severity }) {
  return (
    <span className="inline-flex items-center gap-1.5 capitalize">
      <span aria-hidden className={cn("size-2 rounded-full", SEV[severity])} />
      {severity}
    </span>
  );
}

/** Case rows in the original list style: code · category, details below, status pill on the right. */
export function CaseRows({
  rows,
  empty = "Nothing here yet.",
  showRelation = false,
  now = Date.now(),
}: {
  rows: CaseSummary[];
  empty?: string;
  showRelation?: boolean;
  now?: number;
}) {
  if (!rows.length) return <p className="py-6 text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="divide-y divide-border">
      {rows.map((c) => {
        const overdue = c.status === "nte_issued" && c.nteDueAt && Date.parse(c.nteDueAt) < now;
        return (
          <Link
            key={c.id}
            to="/cases/$caseId"
            params={{ caseId: c.id }}
            className="group flex w-full items-center gap-3 rounded-xl px-2 py-4 text-left hover:bg-muted/50 sm:gap-4"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium">
                  {c.code} · {c.category}
                </span>
                {c.needsMyAction && (
                  <span className="rounded-md bg-destructive/10 px-1.5 py-0.5 text-[11px] font-semibold text-destructive">
                    Your action
                  </span>
                )}
              </div>
              <div className="mt-0.5 truncate text-sm text-muted-foreground">
                {c.subcategory}
                {c.accusedName ? (
                  <>
                    {" "}
                    · Against <b className="font-semibold text-foreground">{c.accusedName}</b>
                  </>
                ) : null}{" "}
                · Filed {fmtDate(c.createdAt)}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <SeverityDot severity={c.severity} />
                <span>{c.department}</span>
                {showRelation && (
                  <span className="rounded-md bg-secondary px-1.5 py-0.5 font-medium text-secondary-foreground">
                    {RELATION_LABEL[c.relation]}
                  </span>
                )}
                {c.status === "nte_issued" && c.nteDueAt && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1",
                      overdue && "font-semibold text-destructive",
                    )}
                  >
                    <Clock className="size-3" />
                    {overdue ? "Overdue since" : "Due"} {fmtDate(c.nteDueAt)}
                  </span>
                )}
              </div>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row sm:items-center sm:gap-4">
              <StatusBadge status={c.status} className="rounded-lg px-3 py-1.5" />
              <span className="hidden items-center gap-1 text-sm font-semibold text-primary sm:inline-flex">
                View
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
