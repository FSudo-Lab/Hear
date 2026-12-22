import { createFileRoute, useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { PublicShell } from "@/components/public-header";
import { TermsDocument } from "@/components/terms-view";
import { useHear, useSession } from "@/lib/hear";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [
      { title: "Terms and Conditions — Hear" },
      {
        name: "description",
        content: "The Terms and Conditions for using Hear.",
      },
    ],
  }),
  component: TermsPage,
});

const backClass =
  "inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline";

function TermsBack() {
  const { session, ready } = useSession();
  const canGoBack = useCanGoBack();
  const router = useRouter();
  const navigate = useNavigate();
  if (!ready) return <span className="inline-block h-5" />;
  return (
    <button
      type="button"
      className={backClass}
      onClick={() => {
        if (canGoBack) router.history.back();
        else if (session) void navigate({ to: "/dashboard", search: {} });
        else void navigate({ to: "/" });
      }}
    >
      <ArrowLeft className="size-4" />
      Back
    </button>
  );
}

function TermsPage() {
  const { session, ready } = useSession();
  const terms = useHear(["terms"], (api) => api.getTerms());
  return (
    <PublicShell wide signedIn={!ready || !!session}>
      <TermsBack />
      <h1 className="mt-6 text-4xl font-extrabold">Terms and Conditions</h1>
      <div className="mt-8">
        {terms.isLoading && <p className="text-sm text-muted-foreground">Loading the terms…</p>}
        {terms.isError && (
          <p className="text-sm text-destructive">
            The terms could not be loaded. Refresh the page.
          </p>
        )}
        {terms.data && <TermsDocument terms={terms.data} />}
      </div>
    </PublicShell>
  );
}
