import { createFileRoute, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { AppShell } from "@/components/app-shell";
import { CaseInvitePrompt } from "@/components/case-invite-prompt";
import { PasswordGate } from "@/components/password-gate";
import { TermsGate } from "@/components/terms-gate";
import { HearMark } from "@/components/brand/logo";
import { useSession } from "@/lib/hear";
import { caseSignInSearch, rememberCaseInvite, storedCaseReturn } from "@/lib/safe-redirect";

/** Signed-in area: guards every child route and wraps it in the app shell. */
export const Route = createFileRoute("/_app")({ component: AppLayout });

function AppLayout() {
  const { session, ready } = useSession();
  const navigate = useNavigate();
  const href = useRouterState({ select: (s) => s.location.href });
  useEffect(() => {
    if (!ready) return;
    if (!session) {
      rememberCaseInvite(href);
      const target = caseSignInSearch(href);
      void navigate(target ? { to: "/signin", search: target } : { to: "/signin" });
      return;
    }
    const pending = storedCaseReturn();
    if (!pending) return;
    const path = typeof window !== "undefined" ? window.location.pathname : "";
    if (path !== "/dashboard" && path !== "/signin") return;
    const caseId = pending.redirect.split("/").filter(Boolean)[1] ?? "";
    void navigate({
      to: "/cases/$caseId",
      params: { caseId },
      search: { invite: pending.invite },
      replace: true,
    });
  }, [ready, session, navigate, href]);
  if (!session)
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background px-4">
        <HearMark className="size-10 animate-pulse" title="Loading" />
      </div>
    );
  return (
    <AppShell>
      <Outlet />
      <CaseInvitePrompt />
      <PasswordGate />
      <TermsGate />
    </AppShell>
  );
}
