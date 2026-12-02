import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowLeft, MailCheck } from "lucide-react";
import { PublicShell } from "@/components/public-header";
import { Button } from "@/components/ui/button";
import { FormError, TextInput } from "@/components/form-bits";
import { errorText, getApi } from "@/lib/hear";

export const Route = createFileRoute("/forgot-password")({
  head: () => ({ meta: [{ title: "Reset your password — Hear" }] }),
  component: ForgotPassword,
});

function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<{ token: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter the email you sign in with.");
    setBusy(true);
    try {
      const r = await getApi().requestPasswordReset(email);
      setSent({ token: r.resetToken });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicShell>
      <Link
        to="/signin"
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
      >
        <ArrowLeft className="size-4" />
        Back to sign in
      </Link>
      <h1 className="mt-6 text-4xl font-extrabold">Forgot your password?</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Enter your work email and we will send you a link to set a new one.
      </p>

      {sent ? (
        <div className="mt-8 space-y-4 rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-card)] sm:p-6">
          <MailCheck className="size-7 text-primary" />
          <p className="text-sm">
            If an account uses <span className="font-semibold">{email.trim()}</span>, a reset link
            is on its way.
          </p>
          {sent.token && (
            <div className="rounded-xl border border-dashed border-brand/50 bg-secondary/60 p-4 text-sm">
              <p className="font-semibold">Demo mode: no email is sent.</p>
              <p className="mt-1 text-muted-foreground">Open the reset link directly:</p>
              <Button asChild className="mt-3 w-full">
                <Link to="/reset-password" search={{ token: sent.token }}>
                  Open reset link
                </Link>
              </Button>
            </div>
          )}
        </div>
      ) : (
        <form
          onSubmit={submit}
          noValidate
          className="mt-8 space-y-5 rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-card)] sm:p-6"
        >
          <FormError>{error}</FormError>
          <TextInput
            label="Work email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Button type="submit" disabled={busy} className="h-11 w-full text-base">
            {busy ? "Sending…" : "Send reset link"}
          </Button>
        </form>
      )}
    </PublicShell>
  );
}
