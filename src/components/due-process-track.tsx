import { Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { STATUS_LABEL, STATUS_STAGE, TRACK_STEPS, type CaseStatus } from "@/lib/types";

/**
 * Report → Approver review → Investigation → NTE → Explanation → NOD → Closed.
 * Used as the header of every case and on the public tracking page.
 * Phones show dots plus the current step in words; wider screens label every step.
 */
export function DueProcessTrack({ status, className }: { status: CaseStatus; className?: string }) {
  const stage = STATUS_STAGE[status];
  const rejected = status === "rejected";
  const closed = status === "closed";
  const state = (i: number) =>
    rejected && i === stage
      ? "rejected"
      : closed || i < stage
        ? "done"
        : i === stage
          ? "current"
          : "todo";

  return (
    <div className={cn("w-full", className)}>
      <ol className="flex items-start" aria-label="Due-process track">
        {TRACK_STEPS.map((label, i) => {
          const s = state(i);
          return (
            <li
              key={label}
              className="relative flex min-w-0 flex-1 flex-col items-center"
              aria-current={s === "current" ? "step" : undefined}
            >
              {i > 0 && (
                <span
                  aria-hidden
                  className={cn(
                    "absolute right-1/2 top-3.5 h-0.5 w-full -translate-y-1/2",
                    i <= stage && !(rejected && i === stage) ? "bg-primary" : "bg-border",
                  )}
                />
              )}
              <span
                className={cn(
                  "relative z-10 flex size-7 items-center justify-center rounded-full border-2 text-xs font-bold",
                  s === "done" && "border-primary bg-primary text-primary-foreground",
                  s === "current" && "border-primary bg-card text-primary ring-4 ring-brand/20",
                  s === "todo" && "border-border bg-card text-muted-foreground",
                  s === "rejected" &&
                    "border-destructive bg-destructive text-destructive-foreground",
                )}
              >
                {s === "done" ? (
                  <Check className="size-3.5" strokeWidth={3} />
                ) : s === "rejected" ? (
                  <X className="size-3.5" strokeWidth={3} />
                ) : (
                  i + 1
                )}
              </span>
              <span
                className={cn(
                  "mt-2 hidden px-0.5 text-center text-[11px] leading-tight [overflow-wrap:anywhere] md:block xl:text-xs",
                  s === "current" || s === "rejected"
                    ? "font-bold text-foreground"
                    : s === "done"
                      ? "font-medium text-foreground"
                      : "text-muted-foreground",
                )}
              >
                {label}
              </span>
              <span className="sr-only">
                {s === "done"
                  ? "completed"
                  : s === "current"
                    ? "current step"
                    : s === "rejected"
                      ? "rejected"
                      : "not started"}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="mt-3 text-center text-sm md:hidden">
        <span className="font-bold">
          {closed ? "Closed" : `Step ${stage + 1} of ${TRACK_STEPS.length}: ${TRACK_STEPS[stage]}`}
        </span>
        <span className="text-muted-foreground"> · {STATUS_LABEL[status]}</span>
      </p>
    </div>
  );
}

const TONE: Record<CaseStatus, string> = {
  pending_approval: "bg-warn-soft text-warn",
  rejected: "bg-destructive/10 text-destructive",
  investigation: "bg-info-soft text-accent-foreground",
  nte_review: "bg-warn-soft text-warn",
  nte_issued: "bg-info-soft text-accent-foreground",
  explanation_received: "bg-info-soft text-accent-foreground",
  nod_review: "bg-warn-soft text-warn",
  closed: "bg-success-soft text-success",
};

export function StatusBadge({ status, className }: { status: CaseStatus; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold",
        TONE[status],
        className,
      )}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}
