import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ArrowRight, Clock, Inbox, type LucideIcon } from "lucide-react";
import { StatusBadge } from "@/components/due-process-track";
import { EmptyState } from "@/components/empty-state";
import { cn } from "@/lib/utils";
import { fmtDate, fmtDateTime } from "@/lib/format";
import {
  STATUS_STAGE,
  TRACK_STEPS,
  type CaseStatus,
  type CaseSummary,
  type Relation,
  type Severity,
} from "@/lib/types";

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

const DAY = 86_400_000;

/**
 * Explanation deadline as a countdown chip: blue while there is time, amber in the
 * last two days, red once it has passed. The exact date and time is in the tooltip.
 */
export function DeadlineChip({ dueAt, now = Date.now() }: { dueAt: string; now?: number }) {
  const left = Date.parse(dueAt) - now;
  const overdue = left < 0;
  const days = Math.ceil(Math.abs(left) / DAY);
  const hours = Math.max(1, Math.round(Math.abs(left) / 3_600_000));
  const text = overdue
    ? `Overdue by ${days} day${days === 1 ? "" : "s"}`
    : left < DAY
      ? `${hours}h left`
      : `${days} day${days === 1 ? "" : "s"} left`;
  const tone = overdue
    ? "bg-destructive/10 text-destructive"
    : left < 2 * DAY
      ? "bg-warn-soft text-warn"
      : "bg-info-soft text-primary";
  return (
    <span
      title={`Explanation due ${fmtDateTime(dueAt)}`}
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold",
        tone,
      )}
    >
      <Clock className="size-3" />
      {text}
    </span>
  );
}

/** Seven small segments showing how far a case has moved through due process. */
export function MiniTrack({ status }: { status: CaseStatus }) {
  const stage = STATUS_STAGE[status];
  const closed = status === "closed";
  const rejected = status === "rejected";
  return (
    <div className="mt-2.5 max-w-xs" aria-label={`Step ${stage + 1} of ${TRACK_STEPS.length}`}>
      <div className="flex gap-1">
        {TRACK_STEPS.map((label, i) => (
          <span
            key={label}
            title={label}
            className={cn(
              "h-1.5 flex-1 rounded-full",
              rejected && i === stage
                ? "bg-destructive"
                : closed || i < stage
                  ? "bg-primary"
                  : i === stage
                    ? "bg-brand/60"
                    : "bg-border",
            )}
          />
        ))}
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">
        {closed
          ? "Completed"
          : `Step ${stage + 1} of ${TRACK_STEPS.length} · ${TRACK_STEPS[stage]}`}
      </p>
    </div>
  );
}

/** Case rows in the original list style: code · category, details below, status pill on the right. */
export function CaseRows({
  rows,
  empty = "Nothing here yet.",
  emptyBody,
  emptyIcon = Inbox,
  emptyAction,
  showRelation = false,
  showProgress = false,
  now = Date.now(),
}: {
  rows: CaseSummary[];
  empty?: string;
  emptyBody?: ReactNode;
  emptyIcon?: LucideIcon;
  emptyAction?: ReactNode;
  showRelation?: boolean;
  /** Show the seven-step progress bar under each case (used for reporters). */
  showProgress?: boolean;
  now?: number;
}) {
  if (!rows.length)
    return <EmptyState icon={emptyIcon} title={empty} body={emptyBody} action={emptyAction} />;
  return (
    <div className="divide-y divide-border">
      {rows.map((c) => (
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
            <div className="mt-0.5 line-clamp-2 text-sm text-muted-foreground sm:line-clamp-1">
              {c.subcategory}
              {c.accusedName ? (
                <>
                  {" "}
                  · Against <b className="font-semibold text-foreground">{c.accusedName}</b>
                </>
              ) : null}{" "}
              · Filed <span title={fmtDateTime(c.createdAt)}>{fmtDate(c.createdAt)}</span>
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
                <DeadlineChip dueAt={c.nteDueAt} now={now} />
              )}
            </div>
            {showProgress && <MiniTrack status={c.status} />}
            {/* Phones: the status sits under the details instead of squeezing the title. */}
            <StatusBadge status={c.status} className="mt-2.5 rounded-lg px-2.5 py-1 sm:hidden" />
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 self-center text-primary sm:hidden" />
          <div className="hidden shrink-0 items-center gap-4 sm:flex">
            <StatusBadge status={c.status} className="rounded-lg px-3 py-1.5" />
            <span className="inline-flex items-center gap-1 text-sm font-semibold text-primary">
              View
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </span>
          </div>
        </Link>
      ))}
    </div>
  );
}
