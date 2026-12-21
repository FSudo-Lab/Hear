import { useState } from "react";
import { HearLogo, HearMark } from "@/components/brand/logo";
import { errorText } from "@/lib/hear";
import type { MaintenanceStatus } from "@/lib/types";

export function MaintenanceNotice({
  status,
  onSignOut,
}: {
  status: MaintenanceStatus;
  onSignOut?: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signOut() {
    if (!onSignOut) return;
    setBusy(true);
    setError(null);
    try {
      await onSignOut();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-5 py-10">
      <section className="w-full max-w-xl rounded-3xl border border-border bg-card p-6 text-center shadow-[var(--shadow-card)] sm:p-10">
        <HearLogo className="mx-auto h-9 sm:h-10" />
        <div className="mx-auto mt-10 flex size-16 items-center justify-center rounded-2xl bg-brand/10">
          <HearMark className="size-10" />
        </div>
        <h1 className="mt-6 text-2xl font-semibold tracking-tight sm:text-3xl">
          Hear is under maintenance
        </h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-muted-foreground sm:text-base">
          {status.message || "We're working on Hear right now. Please check back soon."}
        </p>
        {status.expectedEndAt && (
          <p className="mt-6 rounded-xl bg-secondary/70 px-4 py-3 text-sm">
            <span className="font-medium">Expected end:</span>{" "}
            {new Date(status.expectedEndAt).toLocaleString()}
          </p>
        )}
        {onSignOut && (
          <button
            type="button"
            className="mt-6 text-sm font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-60"
            disabled={busy}
            onClick={() => void signOut()}
          >
            {busy ? "Signing out..." : "Sign out and go to Sign in"}
          </button>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        )}
      </section>
    </main>
  );
}
