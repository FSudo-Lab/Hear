import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClass, PasswordInput } from "@/components/form-bits";
import { errorText, getApi, useSession } from "@/lib/hear";

/**
 * Blocks the app until an invited account replaces its temporary password. The person also
 * confirms their name here, since an invitation may be sent without one (Hear revisions #15).
 */
export function PasswordGate() {
  const { session, refresh, signOut } = useSession();
  const [name, setName] = useState<string | null>(null);
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!session?.user.mustChangePassword) return null;
  const fullName = name ?? session.user.name;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (fullName.trim().length < 2) {
      setError("Enter your full name.");
      return;
    }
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
      if (fullName.trim() !== session!.user.name)
        await getApi().updateProfile({ name: fullName.trim() });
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
          <h2 className="text-lg font-bold">Welcome to Hear</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            You signed in with a temporary password. Enter your name and choose a new password
            before using Hear.
          </p>
        </div>
        {error && <p className="text-sm font-medium text-destructive">{error}</p>}
        <Field label="Your full name" htmlFor="gate-name">
          <input
            id="gate-name"
            className={inputClass}
            autoComplete="name"
            maxLength={120}
            value={fullName}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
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
