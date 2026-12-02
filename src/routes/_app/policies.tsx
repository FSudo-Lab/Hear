import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Printer, Search } from "lucide-react";
import { PageHeader, Panel } from "@/components/app-shell";
import { inputClass } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CODE_OF_CONDUCT, SANCTION_TABLE, type SanctionRow } from "@/lib/documents";

export const Route = createFileRoute("/_app/policies")({
  head: () => ({ meta: [{ title: "Code of Conduct — Hear" }] }),
  component: PoliciesPage,
});

const GRAVITY: Record<SanctionRow["gravity"], string> = {
  Light: "bg-info-soft text-accent-foreground",
  "Less grave": "bg-warn-soft text-warn",
  Grave: "bg-destructive/10 text-destructive",
};

function PoliciesPage() {
  const [tab, setTab] = useState<"code" | "sanctions">("code");
  const [q, setQ] = useState("");
  const t = q.trim().toLowerCase();
  const code = useMemo(
    () =>
      CODE_OF_CONDUCT.filter(
        (s) => !t || `${s.section} ${s.title} ${s.text}`.toLowerCase().includes(t),
      ),
    [t],
  );
  const rows = useMemo(
    () =>
      SANCTION_TABLE.filter(
        (r) =>
          !t ||
          `${r.offense} ${r.gravity} ${r.first} ${r.second} ${r.third}`.toLowerCase().includes(t),
      ),
    [t],
  );

  return (
    <>
      <PageHeader
        title="Code of Conduct"
        description="The rules every case is measured against, and the sanctions HR may apply in a Notice of Decision."
        actions={
          <Button variant="secondary" className="h-10 rounded-xl" onClick={() => window.print()}>
            <Printer className="h-4 w-4" />
            Print
          </Button>
        }
      />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div data-tour-feature="policies" role="tablist" className="flex gap-1">
          <Button
            role="tab"
            aria-selected={tab === "code"}
            size="sm"
            variant={tab === "code" ? "default" : "secondary"}
            className="rounded-xl"
            onClick={() => setTab("code")}
          >
            Code of Conduct
          </Button>
          <Button
            role="tab"
            aria-selected={tab === "sanctions"}
            size="sm"
            variant={tab === "sanctions" ? "default" : "secondary"}
            className="rounded-xl"
            onClick={() => setTab("sanctions")}
          >
            Sanction Table
          </Button>
        </div>
        <div className="relative sm:ml-auto sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search the policies"
            placeholder="Search, e.g. harassment"
            className={cn(inputClass, "h-10 pl-9")}
          />
        </div>
      </div>

      <div className="print-area">
        {tab === "code" ? (
          <Panel>
            {code.length === 0 ? (
              <p className="py-6 text-sm text-muted-foreground">No section matches.</p>
            ) : (
              <ol className="divide-y divide-border">
                {code.map((s) => (
                  <li key={s.section} className="flex gap-4 py-4">
                    <span className="flex h-10 w-12 shrink-0 items-center justify-center rounded-xl bg-info-soft text-sm font-bold tabular-nums text-primary">
                      {s.section}
                    </span>
                    <div className="min-w-0">
                      <h2 className="font-semibold">{s.title}</h2>
                      <p className="mt-1 text-sm leading-6 text-muted-foreground">{s.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            <p className="mt-2 border-t border-border pt-3 text-xs text-muted-foreground">
              Raising a concern in good faith is protected. Retaliation against a reporter or
              witness is a grave offense (Section 7.1).
            </p>
          </Panel>
        ) : (
          <Panel>
            {rows.length === 0 ? (
              <p className="py-6 text-sm text-muted-foreground">No offense matches.</p>
            ) : (
              <>
                {/* Phones: one card per offense */}
                <ul className="space-y-3 md:hidden">
                  {rows.map((r) => (
                    <li key={r.offense} className="rounded-xl bg-muted p-4">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-semibold">{r.offense}</p>
                        <span
                          className={cn(
                            "shrink-0 rounded-lg px-2 py-0.5 text-xs font-semibold",
                            GRAVITY[r.gravity],
                          )}
                        >
                          {r.gravity}
                        </span>
                      </div>
                      <dl className="mt-2 grid grid-cols-1 gap-2 text-xs min-[420px]:grid-cols-3">
                        {[
                          ["1st", r.first],
                          ["2nd", r.second],
                          ["3rd", r.third],
                        ].map(([k, v]) => (
                          <div key={k}>
                            <dt className="text-muted-foreground">{k} offense</dt>
                            <dd className="font-medium">{v}</dd>
                          </div>
                        ))}
                      </dl>
                    </li>
                  ))}
                </ul>
                {/* Wider screens: the table */}
                <table className="hidden w-full text-sm md:table">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted-foreground">
                      <th className="py-2 pr-3 font-semibold">Offense</th>
                      <th className="py-2 pr-3 font-semibold">Gravity</th>
                      <th className="py-2 pr-3 font-semibold">1st offense</th>
                      <th className="py-2 pr-3 font-semibold">2nd offense</th>
                      <th className="py-2 font-semibold">3rd offense</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.offense} className="border-b border-border last:border-0">
                        <td className="py-3 pr-3 font-medium">{r.offense}</td>
                        <td className="py-3 pr-3">
                          <span
                            className={cn(
                              "rounded-lg px-2 py-0.5 text-xs font-semibold",
                              GRAVITY[r.gravity],
                            )}
                          >
                            {r.gravity}
                          </span>
                        </td>
                        <td className="py-3 pr-3">{r.first}</td>
                        <td className="py-3 pr-3">{r.second}</td>
                        <td className="py-3">{r.third}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">
              HR picks the sanction in the Notice of Decision; the approver confirms it.
            </p>
          </Panel>
        )}
      </div>
    </>
  );
}
