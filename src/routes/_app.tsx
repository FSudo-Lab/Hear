import { createFileRoute, Outlet, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { AppShell } from "@/components/app-shell";
import { TermsGate } from "@/components/terms-gate";
import { HearMark } from "@/components/brand/logo";
import { useSession } from "@/lib/hear";

/** Signed-in area: guards every child route and wraps it in the app shell. */
export const Route = createFileRoute("/_app")({ component: AppLayout });

function AppLayout() {
  const { session, ready } = useSession();
  const navigate = useNavigate();
  useEffect(() => {
    if (ready && !session) void navigate({ to: "/signin" });
  }, [ready, session, navigate]);
  if (!session)
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background px-4">
        <HearMark className="size-10 animate-pulse" title="Loading" />
      </div>
    );
  return (
    <AppShell>
      <Outlet />
      <TermsGate />
    </AppShell>
  );
}
