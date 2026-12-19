import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowRight, ChevronDown, UserRound } from "lucide-react";
import { PublicShell } from "@/components/public-header";
import { Button } from "@/components/ui/button";
import { FormError, PasswordInput, TextInput } from "@/components/form-bits";
import { errorText, useSession } from "@/lib/hear";
import { DEMO_PASSWORD } from "@/lib/mock/db";
import {
  caseSignInSearch,
  rememberCaseInvite,
  storedCaseInvite,
  storedCaseReturn,
} from "@/lib/safe-redirect";
import { isSupabaseConfigured } from "@/lib/supabase/client";

export const Route = createFileRoute("/signin")({
  validateSearch: (search: Record<string, unknown>): { redirect?: string; invite?: string } => {
    const redirect = typeof search["redirect"] === "string" ? search["redirect"] : "";
    const invite = typeof search["invite"] === "string" ? search["invite"] : "";
    const href = invite ? `${redirect}?invite=${invite}` : redirect;
    return caseSignInSearch(href.startsWith("/") ? href : undefined) ?? {};
  },
  head: () => ({
    meta: [
      { title: "Sign in — Hear" },
      { name: "description", content: "Sign in to your Hear workspace." },
    ],
  }),
  component: SignIn,
});

/** Demo mode has two companies, so their separation can be tried out (H-028.2). */
const DEMO_COMPANIES = [
  {
    name: "Demo Corp",
    accounts: [
      { email: "admin@demo.com", name: "Alex Admin", role: "System Admin" },
      { email: "hr@demo.com", name: "Hannah Reyes", role: "HR" },
      { email: "hr2@demo.com", name: "Ramon Dela Cruz", role: "HR" },
      { email: "ethan@demo.com", name: "Ethan Cruz", role: "Employee" },
      { email: "mia@demo.com", name: "Mia Santos", role: "Employee" },
      { email: "leo@demo.com", name: "Leo Garcia", role: "Employee" },
      { email: "approver@demo.com", name: "Paula Lim", role: "Employee · Approver 1" },
      { email: "approver2@demo.com", name: "Dante Villanueva", role: "Employee · Approver 2" },
    ],
  },
  {
    name: "Sample Inc",
    accounts: [
      { email: "admin@sample.com", name: "Sam Admin", role: "System Admin" },
      { email: "hr@sample.com", name: "Grace Tan", role: "HR" },
      { email: "hr2@sample.com", name: "Noel Bautista", role: "HR" },
      { email: "ethan@sample.com", name: "Carlo Mendoza", role: "Employee" },
      { email: "mia@sample.com", name: "Bea Aquino", role: "Employee" },
      { email: "leo@sample.com", name: "Jun Ramos", role: "Employee" },
      { email: "approver@sample.com", name: "Tess Navarro", role: "Employee · Approver 1" },
      { email: "approver2@sample.com", name: "Victor Salazar", role: "Employee · Approver 2" },
    ],
  },
];

function SignIn() {
  const { signIn, session, ready } = useSession();
  const navigate = useNavigate();
  const { redirect, invite } = Route.useSearch();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [demoOpen, setDemoOpen] = useState(true);

  function goNext() {
    const pending = storedCaseReturn();
    const redirectTo = redirect || pending?.redirect;
    if (!redirectTo) return navigate({ to: "/dashboard" });
    const caseId = redirectTo.split("/").filter(Boolean)[1] ?? "";
    const token = invite || pending?.invite || storedCaseInvite(caseId);
    if (token) rememberCaseInvite(`${redirectTo}?invite=${token}`);
    return navigate({
      to: "/cases/$caseId",
      params: { caseId },
      search: token ? { invite: token } : {},
    });
  }

  useEffect(() => {
    if (ready && session) void goNext();
  }, [ready, session, navigate, redirect, invite]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) return setError("Enter your email and password.");
    setBusy(true);
    try {
      await signIn(email, password);
      await goNext();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicShell>
      <h1 className="text-4xl font-extrabold">Welcome back</h1>
      <p className="mt-2 text-sm text-muted-foreground">Sign in with your work email.</p>

      <form
        onSubmit={submit}
        className="mt-8 space-y-5 rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-card)] sm:p-6"
        noValidate
      >
        <FormError>{error}</FormError>
        <TextInput
          label="Work email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@company.com"
        />
        <div className="space-y-2">
          <PasswordInput
            label="Password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <div className="text-right">
            <Link
              to="/forgot-password"
              className="text-xs font-semibold text-primary hover:underline"
            >
              Forgot password?
            </Link>
          </div>
        </div>
        <Button type="submit" disabled={busy || !ready} className="h-11 w-full text-base">
          {busy ? "Signing in…" : "Sign in"}
          <ArrowRight />
        </Button>
        <p className="text-center text-sm text-muted-foreground">
          New here? Ask your HR team for an invitation.
        </p>
      </form>

      {!isSupabaseConfigured() && (
        <section className="mt-6 rounded-2xl border border-dashed border-brand/50 bg-secondary/60">
          <button
            type="button"
            onClick={() => setDemoOpen((o) => !o)}
            aria-expanded={demoOpen}
            className="flex w-full items-center justify-between gap-2 px-5 py-3.5 text-left"
          >
            <span>
              <span className="block text-sm font-bold">Demo accounts</span>
              <span className="block text-xs text-muted-foreground">
                Tap one to fill the form. Password for all:{" "}
                <code className="rounded bg-card px-1 font-semibold text-foreground">
                  {DEMO_PASSWORD}
                </code>
              </span>
            </span>
            <ChevronDown
              className={`size-4 shrink-0 transition-transform ${demoOpen ? "rotate-180" : ""}`}
            />
          </button>
          {demoOpen && (
            <div className="space-y-4 px-3 pb-3">
              {DEMO_COMPANIES.map((company) => (
                <div key={company.name}>
                  <h2 className="px-2 pb-1.5 text-xs font-bold text-foreground">{company.name}</h2>
                  <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {company.accounts.map((a) => (
                      <li key={a.email}>
                        <button
                          type="button"
                          onClick={() => {
                            setEmail(a.email);
                            setPassword(DEMO_PASSWORD);
                            setError(null);
                          }}
                          className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors hover:border-brand hover:bg-card ${email === a.email ? "border-brand bg-card" : "border-transparent bg-card/60"}`}
                        >
                          <UserRound className="size-4 shrink-0 text-primary" />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold">{a.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {a.role} · {a.email}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </PublicShell>
  );
}
