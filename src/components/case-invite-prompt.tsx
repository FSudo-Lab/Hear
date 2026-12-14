import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { errorText, getApi, useHear } from "@/lib/hear";
import { clearPendingCaseInvite } from "@/lib/safe-redirect";
import { CASE_INVITE_ROLE_LABEL } from "@/lib/types";

/** Shows a case invitation to someone who is already signed in. */
export function CaseInvitePrompt() {
  const invites = useHear(["my-pending-case-invites"], (api) => api.myPendingCaseInvites());
  const invite = invites.data?.[0];
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!invite) return null;

  async function join() {
    if (!invite) return;
    setBusy(true);
    setError(null);
    try {
      const result = await getApi().acceptCaseInvite(invite.token);
      clearPendingCaseInvite();
      await navigate({
        to: "/cases/$caseId",
        params: { caseId: result.caseId },
        search: {},
      });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-foreground/30 p-4 backdrop-blur-[2px]">
      <div className="card-soft w-full max-w-md space-y-3 rounded-2xl p-6">
        <h1 className="text-lg font-semibold">You've been invited to a case</h1>
        <p className="text-sm text-muted-foreground">
          {invite.invitedBy} invited you to {invite.code} as {CASE_INVITE_ROLE_LABEL[invite.role]}.
        </p>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button className="rounded-xl" disabled={busy} onClick={() => void join()}>
          {busy ? "Joining…" : "Join case"}
        </Button>
      </div>
    </div>
  );
}
