import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Panel } from "@/components/app-shell";
import { useRun } from "@/components/case/use-run";
import { Field, inputClass } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { getApi, useHear, useSession } from "@/lib/hear";
import { fmtDateTime } from "@/lib/format";
import type { TermsSection } from "@/lib/types";

export function TermsSettings() {
  const { session } = useSession();
  const canEdit = session!.user.role === "hr" || session!.user.role === "admin";
  const terms = useHear(["terms"], (api) => api.getTerms());
  const [open, setOpen] = useState(false);
  const [sections, setSections] = useState<TermsSection[]>([]);

  function openEditor() {
    setSections(terms.data?.sections.map((s) => ({ ...s })) ?? []);
    setOpen(true);
  }

  return (
    <Panel title="Terms and Conditions">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">
          {terms.data
            ? `Version ${terms.data.version}, published ${fmtDateTime(terms.data.publishedAt)} by ${terms.data.publishedByLabel}.`
            : "Loading the current terms…"}{" "}
          <Link to="/terms" className="font-semibold text-primary hover:underline">
            Read the Terms and Conditions
          </Link>
        </p>
        {canEdit && (
          <Button type="button" variant="outline" disabled={!terms.data} onClick={openEditor}>
            Edit
          </Button>
        )}
      </div>
      {open && (
        <TermsEditor
          sections={sections}
          setSections={setSections}
          onClose={() => setOpen(false)}
        />
      )}
    </Panel>
  );
}

function TermsEditor({
  sections,
  setSections,
  onClose,
}: {
  sections: TermsSection[];
  setSections: (next: TermsSection[]) => void;
  onClose: () => void;
}) {
  const { run, busy } = useRun();

  function update(index: number, patch: Partial<TermsSection>) {
    setSections(sections.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="app-ui flex max-h-[min(40rem,calc(100dvh-2rem))] max-w-2xl flex-col gap-0 overflow-hidden p-0">
        <div className="border-b border-border px-6 py-5 pr-14">
          <DialogTitle>Edit Terms and Conditions</DialogTitle>
          <DialogDescription className="mt-1.5">
            Publishing a change creates a new version. People are asked to accept it the next time
            they use Hear.
          </DialogDescription>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
          {sections.map((section, index) => (
            <div key={section.id} className="space-y-3 rounded-xl border border-border p-3">
              <Field label={`Section ${index + 1} title`} htmlFor={`terms-title-${section.id}`}>
                <input
                  id={`terms-title-${section.id}`}
                  className={inputClass}
                  value={section.title}
                  maxLength={150}
                  onChange={(e) => update(index, { title: e.target.value })}
                />
              </Field>
              <Field label="Text" htmlFor={`terms-body-${section.id}`}>
                <textarea
                  id={`terms-body-${section.id}`}
                  className={`${inputClass} min-h-28`}
                  value={section.body}
                  maxLength={8000}
                  onChange={(e) => update(index, { body: e.target.value })}
                />
              </Field>
            </div>
          ))}
        </div>
        <div className="flex justify-end gap-2 border-t border-border px-6 py-4">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={busy || sections.length === 0}
            onClick={() =>
              void run(
                () => getApi().publishTerms(sections),
                "Published a new Terms and Conditions version.",
              ).then((ok) => {
                if (ok) onClose();
              })
            }
          >
            {busy ? "Publishing…" : "Publish new version"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
