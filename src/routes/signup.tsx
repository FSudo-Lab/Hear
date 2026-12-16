import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, MailCheck } from "lucide-react";
import { PublicShell } from "@/components/public-header";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FormError, PasswordInput, TextInput } from "@/components/form-bits";
import { EmailConfirmationNeeded } from "@/lib/errors";
import { errorText, getApi, useSession } from "@/lib/hear";
import { ROLE_LABEL, type Invitation } from "@/lib/types";

export const Route = createFileRoute("/signup")({
  validateSearch: (s: Record<string, unknown>): { invite?: string } =>
    typeof s["invite"] === "string" && s["invite"] ? { invite: s["invite"] } : {},
  head: () => ({
    meta: [
      { title: "Create account — Hear" },
      {
        name: "description",
        content: "Create your Hear account, or accept an invitation from your System Admin.",
      },
    ],
  }),
  component: SignUp,
});

function SignUp() {
  const { invite } = Route.useSearch();
  const { refresh } = useSession();
  const navigate = useNavigate();
  const [inv, setInv] = useState<Invitation | null | undefined>(invite ? undefined : null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState<string | null>(null);

  useEffect(() => {
    if (!invite) return;
    void getApi()
      .getInvitation(invite)
      .then((i) => {
        setInv(i);
        if (i) {
          setName(i.name);
          setEmail(i.email);
        } else
          setError(
            "This invitation link is invalid or was already used. You can still create an employee account.",
          );
      });
  }, [invite]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!agreed) {
      setError("Read and agree to the Terms and Conditions before creating an account.");
      return;
    }
    setBusy(true);
    try {
      await getApi().signUp({
        name,
        email,
        password,
        acceptTerms: true,
        ...(inv ? { inviteToken: inv.token } : {}),
      });
      await refresh();
      await navigate({ to: "/dashboard" });
    } catch (err) {
      if (err instanceof EmailConfirmationNeeded) setConfirmEmail(err.email);
      else setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (confirmEmail) return <CheckYourEmail email={confirmEmail} />;

  return (
    <PublicShell>
      <h1 className="text-4xl font-extrabold">Create your account</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {inv
          ? "You were invited to join Hear."
          : "Accounts start as Employee. HR accounts are created by invitation from the System Admin or HR."}
      </p>

      {inv && (
        <div className="mt-6 flex items-start gap-3 rounded-xl border border-brand/40 bg-secondary px-4 py-3">
          <MailCheck className="mt-0.5 size-5 shrink-0 text-primary" />
          <p className="text-sm">
            <span className="font-semibold">{inv.invitedByLabel}</span> invited you as{" "}
            <span className="font-semibold">{ROLE_LABEL[inv.role]}</span>. Use{" "}
            <span className="font-semibold">{inv.email}</span> to accept.
          </p>
        </div>
      )}

      <form
        onSubmit={submit}
        noValidate
        className="mt-6 space-y-5 rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-card)] sm:p-6"
      >
        <FormError>{error}</FormError>
        <TextInput
          label="Full name"
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <TextInput
          label="Work email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={!!inv}
          hint={inv ? "Set by your invitation." : undefined}
        />
        <PasswordInput
          label="Password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          hint="At least 8 characters."
        />
        <label className="flex items-start gap-3 text-sm">
          <Checkbox
            id="agree-terms"
            checked={agreed}
            onCheckedChange={(v) => setAgreed(v === true)}
            className="mt-0.5"
          />
          <span>
            I have read and agree to the{" "}
            <Link
              to="/terms"
              className="font-semibold text-primary hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              Terms and Conditions
            </Link>
          </span>
        </label>
        <Button
          type="submit"
          disabled={busy || inv === undefined || !agreed}
          className="h-11 w-full text-base"
        >
          {busy ? "Creating account…" : inv ? "Accept invitation" : "Create account"}
          <ArrowRight />
        </Button>
        <p className="text-center text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link to="/signin" className="font-semibold text-primary hover:underline">
            Sign in
          </Link>
        </p>
      </form>
    </PublicShell>
  );
}

/** Replaces the form once the account exists and only the email confirmation is left. */
function CheckYourEmail({ email }: { email: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The form that had focus is gone, so move focus here for keyboard and screen reader users.
  useEffect(() => heading.current?.focus(), []);

  return (
    <PublicShell>
      <h1 ref={heading} tabIndex={-1} className="text-4xl font-extrabold outline-none">
        Check your email
      </h1>
      <div className="mt-6 space-y-5 rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-card)] sm:p-6">
        <div className="flex items-start gap-3">
          <MailCheck className="mt-0.5 size-5 shrink-0 text-primary" />
          <p className="min-w-0 text-sm">
            We sent a confirmation link to{" "}
            <span className="font-semibold break-words">{email}</span>. Open it, then sign in with
            your new password.
          </p>
        </div>
        <p className="rounded-xl border border-brand/40 bg-secondary px-4 py-3 text-sm">
          <span className="font-semibold">Can't find it?</span> Check your Spam or Junk folder.
        </p>
        <Button asChild className="h-11 w-full text-base">
          <Link to="/signin">
            Go to sign in
            <ArrowRight />
          </Link>
        </Button>
      </div>
    </PublicShell>
  );
}
