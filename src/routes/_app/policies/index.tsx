import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { BookOpen, ListTree, PencilLine, Printer, Search } from "lucide-react";
import { PageHeader, Panel } from "@/components/app-shell";
import { EmptyState, RowSkeleton } from "@/components/empty-state";
import { inputClass } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/format";
import { errorText, useHear, useSession } from "@/lib/hear";
import { SANCTION_TABLE, type SanctionRow } from "@/lib/documents";
import { cocDepth, type CocSection } from "@/lib/types";

export const Route = createFileRoute("/_app/policies/")({
  head: () => ({ meta: [{ title: "Code of Conduct — Hear" }] }),
  component: PoliciesPage,
});

const GRAVITY: Record<SanctionRow["gravity"], string> = {
  Light: "bg-info-soft text-accent-foreground",
  "Less grave": "bg-warn-soft text-warn",
  Grave: "bg-destructive/10 text-destructive",
};

const anchorId = (number: string) => `coc-${number.replace(/\./g, "-")}`;

/** Each top-level section with everything numbered under it. */
function groupSections(sections: CocSection[]) {
  const groups: { head: CocSection; children: CocSection[] }[] = [];
  for (const s of sections) {
    const last = groups[groups.length - 1];
    if (cocDepth(s.number) > 0 && last && s.number.startsWith(`${last.head.number}.`))
      last.children.push(s);
    else groups.push({ head: s, children: [] });
  }
  return groups;
}

function jumpTo(number: string) {
  const el = document.getElementById(anchorId(number));
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  el.focus({ preventScroll: true });
}

function PoliciesPage() {
  const { session } = useSession();
  const isHr = session?.user.role === "hr";
  const coc = useHear(["coc"], (api) => api.getCodeOfConduct());
  const [tab, setTab] = useState<"code" | "sanctions">("code");
  const [q, setQ] = useState("");
  const [tocOpen, setTocOpen] = useState(false);
  const t = q.trim().toLowerCase();

  const sections = useMemo(() => coc.data?.sections ?? [], [coc.data]);
  const groups = useMemo(() => {
    const all = groupSections(sections);
    if (!t) return all;
    const hit = (s: CocSection) => `${s.number} ${s.title} ${s.content}`.toLowerCase().includes(t);
    return all
      .map((g) => ({
        head: g.head,
        children: hit(g.head) ? g.children : g.children.filter(hit),
      }))
      .filter((g) => hit(g.head) || g.children.length > 0);
  }, [sections, t]);
  const rows = useMemo(
    () =>
      SANCTION_TABLE.filter(
        (r) =>
          !t ||
          `${r.offense} ${r.gravity} ${r.first} ${r.second} ${r.third}`.toLowerCase().includes(t),
      ),
    [t],
  );
  const toc = groupSections(sections);

  return (
    <>
      <PageHeader
        title="Code of Conduct"
        description="The rules every case is measured against, and the sanctions HR may apply in a Notice of Decision."
        actions={
          <>
            {isHr && (
              <Button asChild className="h-10 rounded-xl">
                <Link to="/policies/edit">
                  <PencilLine className="h-4 w-4" />
                  Edit Code of Conduct
                </Link>
              </Button>
            )}
            <Button variant="secondary" className="h-10 rounded-xl" onClick={() => window.print()}>
              <Printer className="h-4 w-4" />
              Print
            </Button>
          </>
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
          coc.isPending ? (
            <Panel>
              <RowSkeleton rows={4} />
            </Panel>
          ) : coc.isError ? (
            <Panel>
              <p className="py-6 text-sm text-destructive">{errorText(coc.error)}</p>
            </Panel>
          ) : !coc.data || sections.length === 0 ? (
            <Panel>
              <EmptyState
                icon={BookOpen}
                title="No Code of Conduct published yet."
                body={
                  isHr
                    ? "Write the sections or upload your existing document, then publish it for everyone."
                    : "HR has not published the Code of Conduct. Check back later."
                }
                action={
                  isHr && (
                    <Button asChild className="rounded-xl">
                      <Link to="/policies/edit">Open the editor</Link>
                    </Button>
                  )
                }
              />
            </Panel>
          ) : (
            <div className="grid min-w-0 gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
              <nav
                aria-label="Code of Conduct contents"
                className="card-soft min-w-0 self-start p-4 print:hidden lg:sticky lg:top-0"
              >
                <button
                  type="button"
                  aria-expanded={tocOpen}
                  aria-controls="coc-toc"
                  onClick={() => setTocOpen((o) => !o)}
                  className="flex w-full items-center gap-2 text-left text-sm font-semibold lg:pointer-events-none"
                >
                  <ListTree className="h-4 w-4 text-primary" />
                  Contents
                  <span className="ml-auto text-xs font-normal text-muted-foreground lg:hidden">
                    {tocOpen ? "Hide" : `Show ${toc.length} sections`}
                  </span>
                </button>
                <div id="coc-toc" className={cn(!tocOpen && "hidden lg:block")}>
                  <ol className="mt-3 max-h-[60vh] space-y-0.5 overflow-y-auto text-sm">
                    {toc.map((g) => (
                      <li key={g.head.id}>
                        <button
                          type="button"
                          onClick={() => jumpTo(g.head.number)}
                          className="flex w-full gap-2 rounded-lg px-2 py-1.5 text-left font-medium hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                        >
                          <span className="w-8 shrink-0 tabular-nums text-primary">
                            {g.head.number}
                          </span>
                          <span className="min-w-0">{g.head.title}</span>
                        </button>
                        {g.children.length > 0 && (
                          <ol className="ml-4 border-l border-border pl-1">
                            {g.children.map((s) => (
                              <li key={s.id}>
                                <button
                                  type="button"
                                  onClick={() => jumpTo(s.number)}
                                  className="flex w-full gap-2 rounded-lg px-2 py-1 text-left text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:outline-none"
                                >
                                  <span className="w-8 shrink-0 tabular-nums">{s.number}</span>
                                  <span className="min-w-0">{s.title}</span>
                                </button>
                              </li>
                            ))}
                          </ol>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>
              </nav>

              <Panel>
                <p className="mb-2 text-xs text-muted-foreground">
                  Version {coc.data.version} · published {fmtDate(coc.data.publishedAt)} by{" "}
                  {coc.data.publishedByLabel}
                </p>
                {groups.length === 0 ? (
                  <p className="py-6 text-sm text-muted-foreground">No section matches.</p>
                ) : (
                  <ol className="divide-y divide-border">
                    {groups.map((g) => (
                      <li key={g.head.id} className="py-4">
                        <SectionBlock s={g.head} top />
                        {g.children.length > 0 && (
                          <ol className="mt-3 space-y-3 border-l-2 border-info-soft pl-4 sm:ml-6">
                            {g.children.map((s) => (
                              <li
                                key={s.id}
                                style={{ marginLeft: `${(cocDepth(s.number) - 1) * 1}rem` }}
                              >
                                <SectionBlock s={s} />
                              </li>
                            ))}
                          </ol>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
                <p className="mt-2 border-t border-border pt-3 text-xs text-muted-foreground">
                  Raising a concern in good faith is protected. Retaliation against a reporter or
                  witness is not allowed.
                </p>
              </Panel>
            </div>
          )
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

function SectionBlock({ s, top }: { s: CocSection; top?: boolean }) {
  const Heading = top ? "h2" : "h3";
  return (
    <div
      id={anchorId(s.number)}
      tabIndex={-1}
      className="flex scroll-mt-4 gap-3 outline-none sm:gap-4"
    >
      <span
        className={cn(
          "flex shrink-0 items-center justify-center rounded-xl text-sm font-bold tabular-nums",
          top ? "h-10 w-12 bg-info-soft text-primary" : "h-8 w-12 bg-muted text-foreground",
        )}
      >
        {s.number}
      </span>
      <div className="min-w-0 pt-1.5">
        <Heading className={cn("font-semibold", top ? "text-base" : "text-sm")}>{s.title}</Heading>
        {s.content && (
          <p className="mt-1 whitespace-pre-line text-sm leading-6 text-muted-foreground">
            {s.content}
          </p>
        )}
      </div>
    </div>
  );
}
