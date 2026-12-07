import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Search, ShieldCheck } from "lucide-react";
import { PublicShell } from "@/components/public-header";
import { Button } from "@/components/ui/button";
import { FormError, TextInput } from "@/components/form-bits";
import { DueProcessTrack, StatusBadge } from "@/components/due-process-track";
import { errorText, getApi } from "@/lib/hear";
import type { PublicTrack } from "@/lib/types";

export const Route = createFileRoute("/track")({
  head: () => ({
    meta: [
      { title: "Track a case — Hear" },
      {
        name: "description",
        content: "Check the status of a report with its case code and tracking key.",
      },
    ],
  }),
  component: Track,
});

const fmt = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function Track() {
  const [code, setCode] = useState("");
  const [key, setKey] = useState("");
  const [result, setResult] = useState<PublicTrack | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    if (!code.trim() || !key.trim())
      return setError("Enter both the case code and the tracking key.");
    setBusy(true);
    try {
      setResult(await getApi().trackPublic(code, key));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicShell wide>
      <h1 className="text-4xl font-extrabold">Track a case</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Use the case code and tracking key you got when the report was filed. This page shows the
        status only, never names or details.
      </p>

      <form
        onSubmit={submit}
        noValidate
        className="mt-8 rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-card)] sm:p-6"
      >
        <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <TextInput
            label="Case code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="HEAR-26-XXXX"
            autoCapitalize="characters"
            spellCheck={false}
            className="font-mono uppercase"
          />
          <TextInput
            label="Tracking key"
            value={key}
            onChange={(e) => setKey(e.target.value.toUpperCase())}
            placeholder="6 characters"
            autoCapitalize="characters"
            spellCheck={false}
            className="font-mono uppercase"
          />
          <Button type="submit" disabled={busy} className="h-11 px-5">
            <Search />
            {busy ? "Checking…" : "Check status"}
          </Button>
        </div>
        <div className="mt-4">
          <FormError>{error}</FormError>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Demo: try <code className="font-semibold">HEAR-26-7KQ4</code> with key{" "}
          <code className="font-semibold">K9P2XM</code>.
        </p>
      </form>

      {result && (
        <section
          aria-live="polite"
          className="mt-6 rounded-2xl border border-border bg-card p-5 shadow-[var(--shadow-card)] sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-muted-foreground">Case</p>
              <p className="font-mono text-lg font-bold">{result.code}</p>
            </div>
            <StatusBadge status={result.status} />
          </div>
          <DueProcessTrack status={result.status} className="mt-6" />
          <div className="mt-6 grid gap-2 text-sm sm:grid-cols-2">
            <p>
              <span className="text-muted-foreground">Filed:</span>{" "}
              <span className="font-semibold">{fmt(result.filedAt)}</span>
            </p>
            <p>
              <span className="text-muted-foreground">Last update:</span>{" "}
              <span className="font-semibold">{fmt(result.updatedAt)}</span>
            </p>
          </div>
          <h2 className="mt-6 text-base font-bold">Timeline</h2>
          <ol className="mt-3 space-y-3 border-l-2 border-border pl-4">
            {result.timeline.map((t, i) => (
              <li key={i} className="relative">
                <span className="absolute -left-[23px] top-1 size-3 rounded-full border-2 border-card bg-primary" />
                <p className="text-sm font-semibold">{t.label}</p>
                <p className="text-xs text-muted-foreground">{fmt(t.at)}</p>
              </li>
            ))}
          </ol>
          <p className="mt-6 flex items-center gap-2 rounded-lg bg-secondary px-3 py-2 text-xs text-secondary-foreground">
            <ShieldCheck className="size-4 shrink-0" />
            For details or messages, sign in. Reporter names are visible only to users with access to the case.
          </p>
        </section>
      )}
    </PublicShell>
  );
}
