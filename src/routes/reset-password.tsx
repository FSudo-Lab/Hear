import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { CircleCheck } from "lucide-react";
import { PublicShell } from "@/components/public-header";
import { Button } from "@/components/ui/button";
import { FormError, PasswordInput } from "@/components/form-bits";
import { errorText, getApi } from "@/lib/hear";

export const Route = createFileRoute("/reset-password")({
  validateSearch: (s: Record<string, unknown>): { token?: string } =>
    typeof s["token"] === "string" && s["token"] ? { token: s["token"] } : {},
  head: () => ({ meta: [{ title: "Set a new password — Hear" }] }),
  component: ResetPassword,
});

function ResetPassword() {
  const { token } = Route.useSearch();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(
    token ? null : "This reset link is incomplete. Request a new one.",
  );
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (pw !== pw2) return setError("The two passwords do not match.");
    setBusy(true);
    try {
      await getApi().resetPassword(token ?? "", pw);
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicShell>
      <h1 className="text-4xl font-extrabold">Set a new password</h1>
      {done ? (
        <div className="mt-8 space-y-4 rounded-2xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
          <CircleCheck className="size-7 text-success" />
          <p className="text-sm">Your password was changed. Sign in with the new one.</p>
          <Button asChild className="w-full">
            <Link to="/signin">Go to sign in</Link>
          </Button>
        </div>
      ) : (
        <form
          onSubmit={submit}
          noValidate
          className="mt-8 space-y-5 rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-card)] sm:p-6"
        >
          <FormError>{error}</FormError>
          <PasswordInput
            label="New password"
            autoComplete="new-password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            hint="At least 8 characters."
          />
          <PasswordInput
            label="Confirm new password"
            autoComplete="new-password"
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
          />
          <Button type="submit" disabled={busy || !token} className="h-11 w-full text-base">
            {busy ? "Saving…" : "Save new password"}
          </Button>
          {!token && (
            <p className="text-center text-sm">
              <Link to="/forgot-password" className="font-semibold text-primary hover:underline">
                Request a new link
              </Link>
            </p>
          )}
        </form>
      )}
    </PublicShell>
  );
}
