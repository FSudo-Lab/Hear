import type { ReactNode } from "react";
import { Inbox, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** Friendly empty state: an icon, a short line and (optionally) the next thing to do. */
export function EmptyState({
  icon: Icon = Inbox,
  title,
  body,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  body?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center px-4 py-8 text-center", className)}>
      <span className="relative flex size-14 items-center justify-center rounded-2xl bg-info-soft text-primary">
        <span aria-hidden className="absolute inset-0 rounded-2xl bg-brand/10 blur-md" />
        <Icon className="relative size-6" />
      </span>
      <p className="mt-3 font-semibold">{title}</p>
      {body && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{body}</p>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

/** Skeleton rows shaped like case rows, shown while a list loads. */
export function RowSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="divide-y divide-border" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-2 py-4">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="skeleton h-4 w-2/5 rounded-md" />
            <div className="skeleton h-3 w-3/5 rounded-md" />
            <div className="skeleton h-3 w-1/4 rounded-md" />
          </div>
          <div className="skeleton hidden h-7 w-28 rounded-lg sm:block" />
        </div>
      ))}
    </div>
  );
}

/** Skeleton shaped like a dashboard stat card. */
export function StatSkeleton() {
  return (
    <div className="card-soft space-y-4 p-4 sm:p-5" aria-hidden>
      <div className="skeleton h-3.5 w-2/3 rounded-md" />
      <div className="flex items-end justify-between">
        <div className="skeleton h-9 w-10 rounded-md" />
        <div className="skeleton size-10 rounded-xl sm:size-11" />
      </div>
    </div>
  );
}
