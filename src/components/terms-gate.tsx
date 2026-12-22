import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TermsDocument } from "@/components/terms-view";
import { errorText, getApi, useHear, useSession } from "@/lib/hear";

/** Blocks the signed-in app until the user accepts the published terms version. */
export function TermsGate() {
  const { session, refresh } = useSession();
  const terms = useHear(["terms"], (api) => api.getTerms(), !!session);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const current = terms.data?.version;
  const accepted = session?.user.termsAcceptance?.version ?? null;
  if (!session || session.user.mustChangePassword || current == null || accepted === current)
    return null;

  const firstTime = accepted == null;

  async function accept() {
    setError(null);
    if (!agreed) {
      setError("Tick the box to accept the Terms and Conditions.");
      return;
    }
    setBusy(true);
    try {
      await getApi().acceptTerms();
      await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-foreground/40 p-4 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="terms-gate-title"
        className="flex max-h-[min(40rem,calc(100dvh-2rem))] w-full max-w-2xl flex-col rounded-2xl border border-border bg-card shadow-[var(--shadow-card)]"
      >
        <div className="border-b border-border px-5 py-4">
          <h2 id="terms-gate-title" className="text-lg font-bold">
            {firstTime ? "Accept the Terms and Conditions" : "Updated Terms and Conditions"}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {firstTime
              ? "Read the terms and accept them to continue using Hear."
              : "A new version was published. Read it and accept it to continue."}{" "}
            <Link to="/terms" className="font-semibold text-primary hover:underline">
              Open the full page
            </Link>
          </p>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {terms.data && <TermsDocument terms={terms.data} />}
        </div>
        <div className="space-y-3 border-t border-border px-5 py-4">
          {error && <p className="text-sm font-medium text-destructive">{error}</p>}
          <label className="flex items-start gap-3 text-sm">
            <Checkbox
              id="accept-terms"
              checked={agreed}
              onCheckedChange={(v) => setAgreed(v === true)}
              className="mt-0.5"
            />
            <span>
              I have read and agree to the{" "}
              <Link to="/terms" className="font-semibold text-primary hover:underline">
                Terms and Conditions
              </Link>
            </span>
          </label>
          <Button
            type="button"
            className="h-11 w-full"
            disabled={busy}
            onClick={() => void accept()}
          >
            {busy ? "Saving…" : "Accept and continue"}
          </Button>
        </div>
      </div>
    </div>
  );
}
