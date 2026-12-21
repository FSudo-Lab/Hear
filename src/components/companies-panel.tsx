import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Building2, Plus } from "lucide-react";
import { Panel } from "@/components/app-shell";
import { TextInput } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { errorText, getApi, useHear } from "@/lib/hear";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CompanyListing } from "@/lib/types";

const STATUS: Record<CompanyListing["status"], { label: string; className: string }> = {
  active: {
    label: "Active",
    className: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  },
  inactive: {
    label: "Inactive",
    className: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100",
  },
  suspended: { label: "Suspended", className: "bg-muted text-muted-foreground" },
};

/**
 * Hear's own System Admin (FSudo Lab) adds companies by inviting each one's HR officer, and
 * sees every company (Hear revisions #22–26). Hidden from every other System Admin.
 */
export function CompaniesPanel() {
  const list = useHear(["companies"], (api) => api.listCompanies());
  const [adding, setAdding] = useState(false);
  if (list.error || (!list.data && !list.isLoading)) return null;
  const rows = list.data ?? [];
  return (
    <Panel>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">Companies</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
            Add a company by inviting its HR officer. The company becomes active when they sign in
            and choose a password; they then invite their own people.
          </p>
        </div>
        <Button className="h-10 shrink-0 rounded-xl" onClick={() => setAdding(true)}>
          <Plus className="h-4 w-4" />
          Add company
        </Button>
      </div>
      {list.isLoading ? (
        <div className="mt-5 h-24 animate-pulse rounded-xl bg-muted" />
      ) : (
        <div className="mt-5 overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-semibold">Company</th>
                <th className="px-3 py-2 font-semibold">HR officer</th>
                <th className="px-3 py-2 font-semibold">People</th>
                <th className="px-3 py-2 font-semibold">Status</th>
                <th className="px-3 py-2 font-semibold">Added</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="border-t border-border">
                  <td className="px-3 py-2">
                    <span className="flex items-center gap-2 font-semibold">
                      <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                      {c.name}
                    </span>
                    <span className="text-xs text-muted-foreground">{c.code}</span>
                  </td>
                  <td className="px-3 py-2">
                    {c.hrName ?? "—"}
                    {c.hrEmail && (
                      <span className="block text-xs text-muted-foreground">{c.hrEmail}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{c.people}</td>
                  <td className="px-3 py-2">
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-xs font-semibold",
                        STATUS[c.status].className,
                      )}
                    >
                      {STATUS[c.status].label}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{fmtDate(c.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && <AddCompanyDialog onClose={() => setAdding(false)} />}
    </Panel>
  );
}

function AddCompanyDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [hrName, setHrName] = useState("");
  const [hrEmail, setHrEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{
    email: string;
    tempPassword: string;
    emailError: string | null;
  } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const made = await getApi().createCompany({ name, hrEmail, hrName });
      let emailError: string | null = null;
      try {
        await getApi().sendEmail({
          kind: "account",
          email: made.email,
          temporaryPassword: made.tempPassword,
        });
      } catch (err) {
        emailError = errorText(err);
      }
      setDone({ email: made.email, tempPassword: made.tempPassword, emailError });
      void qc.invalidateQueries();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="app-ui max-w-md rounded-2xl">
        <DialogTitle>{done ? "Company added" : "Add a company"}</DialogTitle>
        <DialogDescription>
          {done
            ? done.emailError
              ? `${done.emailError} Copy the temporary password below and give it to the HR officer.`
              : `We emailed ${done.email} a temporary password. The company becomes active when they sign in.`
            : "The HR officer gets an email with a temporary password. They sign in, enter their name and choose a new password."}
        </DialogDescription>
        {done ? (
          <div className="space-y-4">
            <p className="rounded-xl bg-muted px-3 py-2 font-mono text-sm">{done.tempPassword}</p>
            <Button className="w-full rounded-xl" onClick={onClose}>
              Done
            </Button>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={(e) => void save(e)}>
            {error && <p className="text-sm font-medium text-destructive">{error}</p>}
            <TextInput
              label="Company name"
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
            <TextInput
              label="HR officer's name (optional)"
              value={hrName}
              maxLength={120}
              onChange={(e) => setHrName(e.target.value)}
            />
            <TextInput
              label="HR officer's email"
              type="email"
              value={hrEmail}
              onChange={(e) => setHrEmail(e.target.value)}
            />
            <Button
              type="submit"
              className="w-full rounded-xl"
              disabled={busy || name.trim().length < 2 || !hrEmail.trim()}
            >
              {busy ? "Adding…" : "Add company and invite HR"}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
