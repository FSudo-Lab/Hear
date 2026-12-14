import { useState } from "react";
import { BadgeCheck } from "lucide-react";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button, type ButtonProps } from "@/components/ui/button";
import { ConfirmationContent } from "@/components/confirm";
import { useRun } from "@/components/case/use-run";
import { getApi } from "@/lib/hear";
import type { PersonRef } from "@/lib/types";
import { cn } from "@/lib/utils";

type Person = Pick<PersonRef, "id" | "name"> & { approverNumber?: number | null };

/** "Approver" badge (with its number) shown next to the account type. */
export function ApproverBadge({
  number,
  className,
}: {
  number?: number | null;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full bg-info-soft px-2 py-0.5 text-xs font-semibold text-primary",
        className,
      )}
    >
      <BadgeCheck className="h-3.5 w-3.5" aria-hidden />
      Approver{number ? ` ${number}` : ""}
    </span>
  );
}

/**
 * HR's switch for the Approver privilege (H-020). Turning it on is immediate; turning it off
 * first checks for items waiting on this person and warns about them.
 */
export function ApproverPrivilegeButton({
  person,
  isApprover,
  onChanged,
  ...button
}: {
  person: Person;
  isApprover: boolean;
  /** Called after the privilege changed. */
  onChanged?: () => void;
} & Omit<ButtonProps, "onClick" | "children">) {
  const { run, busy } = useRun();
  const [pending, setPending] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);

  if (!isApprover)
    return (
      <Button
        type="button"
        variant="outline"
        {...button}
        disabled={busy || button.disabled}
        onClick={async () => {
          if (
            await run(
              () => getApi().setApproverPrivilege(person.id, true),
              `${person.name} now has the Approver privilege.`,
            )
          )
            onChanged?.();
        }}
      >
        Give Approver privilege
      </Button>
    );

  async function openWarning() {
    setChecking(true);
    try {
      setPending(await getApi().countPendingApprovals(person.id));
    } catch {
      setPending(0);
    } finally {
      setChecking(false);
    }
  }

  const n = pending ?? 0;
  return (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
      <Button
        type="button"
        variant="outline"
        {...button}
        disabled={busy || checking || button.disabled}
        onClick={() => void openWarning()}
      >
        Remove Approver privilege
      </Button>
      {pending !== null && (
        <ConfirmationContent
          title={`Remove the Approver privilege from ${person.name}?`}
          summary={
            n > 0
              ? `${person.name} has ${n} ${n === 1 ? "report or notice" : "reports or notices"} waiting for their approval. They will no longer be able to approve those, and the items stay pending until another approver is assigned.`
              : `${person.name} will no longer be offered as an approver on new reports. Their approver number${person.approverNumber ? ` (${person.approverNumber})` : ""} is kept if the privilege is turned on again.`
          }
          tone={n > 0 ? "danger" : "default"}
          confirmLabel="Remove privilege"
          onConfirm={async () => {
            if (
              await run(
                () => getApi().setApproverPrivilege(person.id, false),
                `${person.name} no longer has the Approver privilege.`,
              )
            )
              onChanged?.();
          }}
        />
      )}
    </AlertDialog>
  );
}
