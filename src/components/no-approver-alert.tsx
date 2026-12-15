import { Link } from "@tanstack/react-router";
import { UserX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ALERT_REFRESH_MS, useHear } from "@/lib/hear";

/**
 * Tells HR that reports or notices are waiting and nobody may decide them (H-021.1).
 * It reads the current state, so it goes away once an eligible approver exists.
 */
export function NoApproverAlert() {
  const { data } = useHear(["dashboard"], (api) => api.getDashboard(), true, ALERT_REFRESH_MS);
  const waiting = data?.noApprover ?? [];
  if (!waiting.length) return null;
  const one = waiting.length === 1;
  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-xl border border-destructive/40 bg-card p-4 shadow-sm sm:flex-row sm:items-center"
    >
      <UserX aria-hidden className="size-5 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">
          {one
            ? "A case has no available approver"
            : `${waiting.length} cases have no available approver`}
        </p>
        <p className="mt-0.5 text-muted-foreground">
          {one ? "It cannot" : "They cannot"} move forward until you give the Approver privilege to
          someone who is not part of the case.
        </p>
        <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
          {waiting.slice(0, 5).map((c) => (
            <Link
              key={c.id}
              to="/cases/$caseId"
              params={{ caseId: c.id }}
              className="font-semibold text-primary hover:underline"
            >
              {c.code}
            </Link>
          ))}
          {waiting.length > 5 && (
            <span className="text-muted-foreground">and {waiting.length - 5} more</span>
          )}
        </p>
      </div>
      <Button asChild size="sm" className="shrink-0 rounded-xl">
        <Link to="/settings" hash="approvers">
          Choose approvers
        </Link>
      </Button>
    </div>
  );
}
