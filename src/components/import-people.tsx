import { useState } from "react";
import { Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { errorText, getApi, useHear } from "@/lib/hear";
import { IMPORT_TEMPLATE, readImport, type ImportRow } from "@/lib/csv-import";
import { ROLE_LABEL, type Role } from "@/lib/types";

type Outcome = { row: ImportRow; status: "sent" | "no-email" | "failed"; note: string };

/**
 * Invites many people at once from a CSV file (Hear revisions #18). Each person gets the same
 * account and temporary-password email as a single invitation.
 */
export function ImportPeopleDialog({
  roles,
  onClose,
  onDone,
}: {
  roles: Role[];
  onClose: () => void;
  onDone: () => void;
}) {
  const ref = useHear(["ref", "all"], (api) => api.getReferenceData(true));
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Outcome[] | null>(null);
  const ready = (rows ?? []).filter((r) => !r.problem);

  async function choose(file: File | undefined) {
    setError(null);
    setRows(null);
    if (!file) return;
    if (file.size > 1024 * 1024) return setError("Choose a CSV file under 1 MB.");
    const read = readImport(await file.text(), ref.data?.departments ?? [], roles);
    if (read.error) return setError(read.error);
    setRows(read.rows);
  }

  async function invite() {
    setBusy(true);
    const out: Outcome[] = [];
    for (const row of ready) {
      try {
        const made = await getApi().inviteUser({
          name: "",
          email: row.email,
          role: row.role,
          departmentId: row.departmentId,
        });
        if (!("tempPassword" in made)) {
          out.push({ row, status: "sent", note: "Invitation sent." });
          continue;
        }
        try {
          await getApi().sendEmail({
            kind: "account",
            email: made.profile.email,
            temporaryPassword: made.tempPassword,
          });
          out.push({ row, status: "sent", note: "Temporary password emailed." });
        } catch (err) {
          out.push({
            row,
            status: "no-email",
            note: `${errorText(err)} Temporary password: ${made.tempPassword}`,
          });
        }
      } catch (err) {
        out.push({ row, status: "failed", note: errorText(err) });
      }
    }
    setBusy(false);
    setDone(out);
    onDone();
  }

  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(IMPORT_TEMPLATE)}`;
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="app-ui max-h-[90vh] max-w-2xl overflow-y-auto rounded-2xl">
        <DialogTitle>Import people from a CSV file</DialogTitle>
        <DialogDescription>
          One person per row, with the columns <b>Email</b>, <b>Account type</b> (Employee or HR)
          and <b>Department</b>. Each person gets a temporary password by email and enters their own
          name when they first sign in.
        </DialogDescription>

        {done ? (
          <div className="space-y-3">
            <p className="text-sm">
              {done.filter((d) => d.status !== "failed").length} of {done.length} accounts created.
            </p>
            <ResultTable
              items={done.map((d) => ({ row: d.row, note: d.note, bad: d.status !== "sent" }))}
            />
            <Button className="w-full rounded-xl" onClick={onClose}>
              Done
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-input bg-card px-3 text-sm font-semibold hover:bg-muted">
                <Upload className="h-4 w-4" />
                Choose CSV file
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="sr-only"
                  onChange={(e) => {
                    void choose(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
              <a
                href={template}
                download="hear-people.csv"
                className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-primary hover:underline"
              >
                <Download className="h-4 w-4" />
                Download a template
              </a>
            </div>
            {error && <p className="text-sm font-medium text-destructive">{error}</p>}
            {rows && (
              <>
                <ResultTable
                  items={rows.map((r) => ({
                    row: r,
                    note: r.problem ?? "Ready to invite.",
                    bad: !!r.problem,
                  }))}
                />
                <Button
                  className="w-full rounded-xl"
                  disabled={busy || ready.length === 0}
                  onClick={() => void invite()}
                >
                  {busy
                    ? "Inviting…"
                    : `Invite ${ready.length} ${ready.length === 1 ? "person" : "people"}`}
                </Button>
                {rows.length > ready.length && (
                  <p className="text-xs text-muted-foreground">
                    Rows with a problem are skipped. Fix them in the file and import it again.
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ResultTable({ items }: { items: { row: ImportRow; note: string; bad: boolean }[] }) {
  return (
    <div className="max-h-72 overflow-auto rounded-xl border border-border">
      <table className="w-full text-left text-xs">
        <thead className="sticky top-0 bg-muted">
          <tr>
            <th className="px-2 py-1.5">Row</th>
            <th className="px-2 py-1.5">Email</th>
            <th className="px-2 py-1.5">Type</th>
            <th className="px-2 py-1.5">Result</th>
          </tr>
        </thead>
        <tbody>
          {items.map(({ row, note, bad }) => (
            <tr key={row.line} className="border-t border-border">
              <td className="px-2 py-1.5 text-muted-foreground">{row.line}</td>
              <td className="px-2 py-1.5 break-all">{row.email}</td>
              <td className="px-2 py-1.5">{ROLE_LABEL[row.role]}</td>
              <td className={bad ? "px-2 py-1.5 text-destructive" : "px-2 py-1.5"}>{note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
