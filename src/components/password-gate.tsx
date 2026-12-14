import { useState } from "react";
import { Button } from "@/components/ui/button";
import { PasswordInput } from "@/components/form-bits";
import { errorText, getApi, useSession } from "@/lib/hear";

/** Blocks the app until an invited account replaces its temporary password. */
export function PasswordGate() {
  const { session, refresh, signOut } = useSession();
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!session?.user.mustChangePassword) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (next.length < 8) {
      setError("Use at least 8 characters for your new password.");
      return;
    }
    if (next !== again) {
      setError("The new passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      await getApi().completeTemporaryPassword(next);
      await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-foreground/40 p-4 sm:items-center">
      <form
        onSubmit={(e) => void save(e)}
        className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-card)]"
      >
        <div>
          <h2 className="text-lg font-bold">Choose a new password</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            You signed in with a temporary password. Choose a new one before using Hear.
          </p>
        </div>
        {error && <p className="text-sm font-medium text-destructive">{error}</p>}
        <PasswordInput
          label="New password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          hint="At least 8 characters."
        />
        <PasswordInput
          label="Confirm new password"
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
        <Button type="submit" className="h-11 w-full" disabled={busy}>
          {busy ? "Saving…" : "Save new password"}
        </Button>
        <button
          type="button"
          className="w-full text-sm font-semibold text-muted-foreground hover:text-foreground"
          onClick={() => void signOut()}
        >
          Sign out
        </button>
      </form>
    </div>
  );
}
