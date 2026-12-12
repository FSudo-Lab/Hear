import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  CheckCircle2,
  CircleAlert,
  Eye,
  PenLine,
  Plus,
  Printer,
  Save,
  Send,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DocumentSheet } from "@/components/case/document-sheet";
import { PillSelect } from "@/components/case/pill-select";
import { useRun } from "@/components/case/use-run";
import { inputClass } from "@/components/form-bits";
import { cn } from "@/lib/utils";
import { getApi, useHear, useSession } from "@/lib/hear";
import {
  DEFAULT_PAPER_SIZE,
  DOC_FIELDS,
  PAPER_SIZES,
  parseNodViolations,
  type PaperSize,
  type NodViolation,
  defaultFields,
} from "@/lib/documents";
import { DOC_LABEL, type CaseView, type DocKind } from "@/lib/types";

/** Same required fields the server checks on submit. */
const REQUIRED: Record<DocKind, string[]> = {
  nte: ["to", "date", "subject", "allegations", "policy", "instructions"],
  explanation: ["date", "body"],
  nod: [
    "to",
    "date",
    "employmentStatus",
    "subject",
    "findings",
    "penalty",
    "effectivity",
    "resolutionSummary",
  ],
};

function parseEffectivity(raw: string | undefined): {
  mode: "" | "immediately" | "specific_date";
  date: string;
} {
  const v = (raw ?? "").trim();
  if (!v) return { mode: "", date: "" };
  if (v === "Effective immediately") return { mode: "immediately", date: "" };
  if (v.startsWith("Effective on")) {
    return { mode: "specific_date", date: v.slice("Effective on".length).trim() };
  }
  return { mode: "", date: "" };
}

/** Where an editor should start: my open draft, else the last returned version, else a fresh template. */
export function startingFields(c: CaseView, kind: DocKind, me: { name: string; position: string }) {
  const mine = [...c.documents]
    .reverse()
    .find((d) => d.kind === kind && (d.status === "draft" || d.status === "rejected"));
  return mine ? { ...defaultFields(kind, c, me), ...mine.fields } : defaultFields(kind, c, me);
}

/**
 * WYSIWYG editor: fields on the left, the printed page on the right updating as you type.
 * Phones switch between Edit and Preview.
 */
export function DocumentEditor({
  c,
  kind,
  open,
  onOpenChange,
  initialFields,
  aiAssisted = false,
}: {
  c: CaseView;
  kind: DocKind;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initialFields?: Record<string, string>;
  aiAssisted?: boolean;
}) {
  const { session } = useSession();
  const me = session!.user;
  const signatureImage = session!.signature;
  const coc = useHear(["coc"], (api) => api.getCodeOfConduct(), kind === "nod");
  const initial = useMemo(
    () =>
      initialFields
        ? { ...startingFields(c, kind, me), ...initialFields }
        : startingFields(c, kind, me),
    [c, kind, me, initialFields],
  );
  const [fields, setFields] = useState<Record<string, string>>(initial);
  // What was last saved, to tell whether closing would lose changes.
  const [baseline, setBaseline] = useState(() => JSON.stringify(initial));
  const dirty = JSON.stringify(fields) !== baseline;
  const [askClose, setAskClose] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const requestOpenChange = (o: boolean) => {
    if (!o && dirty) setAskClose(true);
    else onOpenChange(o);
  };
  const [sign, setSign] = useState(me.hasSignature);
  const [pane, setPane] = useState<"edit" | "preview">("edit");
  const [paperSize, setPaperSize] = useState<PaperSize>(DEFAULT_PAPER_SIZE);
  const [tried, setTried] = useState(false);
  const { run, busy } = useRun();
  const defs = DOC_FIELDS[kind];
  const eff = parseEffectivity(fields["effectivity"]);
  const effDateMissing = kind === "nod" && eff.mode === "specific_date" && !eff.date;
  const missing = [
    ...REQUIRED[kind].filter((k) => !(fields[k] ?? "").trim()),
    ...(effDateMissing ? ["effectivity"] : []),
  ];
  const label = DOC_LABEL[kind];
  const isExplanation = kind === "explanation";
  const set = (k: string, v: string) => setFields((f) => ({ ...f, [k]: v }));
  const violations = kind === "nod" ? parseNodViolations(fields["violations"]) : [];
  const violationOptions = (coc.data?.sections ?? []).map((section) => ({
    value: section.number,
    label: `${section.number} — ${section.title}`,
    description: section.title,
  }));
  if (
    kind === "nod" &&
    c.policy &&
    !violationOptions.some((option) => option.value === c.policy!.number)
  )
    violationOptions.unshift({
      value: c.policy.number,
      label: `${c.policy.number} — ${c.policy.title}`,
      description: c.policy.title,
    });
  for (const violation of violations) {
    if (
      violation.article &&
      !violationOptions.some((option) => option.value === violation.article)
    ) {
      violationOptions.push({
        value: violation.article,
        label: `${violation.article} — ${violation.description || "Existing violation"}`,
        description: violation.description,
      });
    }
  }
  const updateViolation = (index: number, update: Partial<NodViolation>) => {
    setFields((current) => {
      const updated = parseNodViolations(current["violations"]);
      if (!updated[index]) return current;
      updated[index] = { ...updated[index]!, ...update };
      return { ...current, violations: JSON.stringify(updated) };
    });
  };
  const signature =
    sign && signatureImage
      ? { name: me.name, image: signatureImage, signedAt: new Date().toISOString() }
      : null;

  async function save(submit: boolean) {
    if (submit) {
      setTried(true);
      if (missing.length) {
        setPane("edit");
        return;
      }
    }
    const ok = await run(
      () =>
        getApi().saveDocument(c.id, kind, fields, {
          submit,
          signature: sign && me.hasSignature,
          aiAssisted,
        }),
      submit
        ? isExplanation
          ? "Explanation submitted to HR."
          : `${label} sent to the approver.`
        : "Draft saved.",
    );
    if (ok) {
      setBaseline(JSON.stringify(fields));
      setSavedAt(new Date());
    }
    if (ok && submit) onOpenChange(false);
    return ok;
  }

  return (
    <Dialog open={open} onOpenChange={requestOpenChange}>
      <DialogContent className="app-ui flex h-dvh max-h-none w-full max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:h-[96dvh] sm:w-[calc(100%-2rem)] sm:max-w-[min(97vw,1400px)] sm:rounded-2xl">
        <div className="no-print flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card px-4 py-3 pr-12">
          <div className="mr-auto min-w-0">
            <DialogTitle className="truncate text-base font-semibold">
              {isExplanation ? "Write your explanation" : `Draft ${label}`}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {c.code} · the preview is exactly what prints
              {aiAssisted ? " · drafted with Hear Assist — review every line" : ""}
            </DialogDescription>
          </div>
          <div
            role="tablist"
            aria-label="Editor view"
            className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 lg:hidden"
          >
            {(["edit", "preview"] as const).map((p) => (
              <button
                key={p}
                role="tab"
                aria-selected={pane === p}
                type="button"
                onClick={() => setPane(p)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold",
                  pane === p ? "bg-card shadow-sm" : "text-muted-foreground",
                )}
              >
                {p === "edit" ? (
                  <PenLine className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
                {p === "edit" ? "Edit" : "Preview"}
              </button>
            ))}
          </div>
        </div>

        <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(340px,0.85fr)_1.15fr]">
          {/* Fields */}
          <div
            className={cn(
              "no-scrollbar min-h-0 overflow-y-auto bg-card p-4 sm:p-5",
              pane === "edit" ? "block" : "hidden",
              "lg:block",
            )}
          >
            <div className="space-y-4">
              {defs.map((d) => {
                const req = REQUIRED[kind].includes(d.key);
                const err = tried && req && !(fields[d.key] ?? "").trim();
                const id = `f-${d.key}`;
                return (
                  <div key={d.key} className="space-y-1.5">
                    <label htmlFor={id} className="flex items-center gap-2 text-sm font-semibold">
                      {d.label}
                      {req && <span className="text-destructive">*</span>}
                      {d.internal && (
                        <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                          not printed
                        </span>
                      )}
                    </label>
                    {d.readonly ? (
                      <input
                        id={id}
                        value={fields[d.key] ?? ""}
                        readOnly
                        className={cn(inputClass, "bg-muted font-mono text-muted-foreground")}
                      />
                    ) : kind === "nod" && d.key === "effectivity" ? (
                      <div className="space-y-2">
                        <PillSelect
                          id={id}
                          ariaLabel="Effectivity"
                          value={eff.mode}
                          onChange={(next) => {
                            if (next === "immediately") set("effectivity", "Effective immediately");
                            else if (next === "specific_date")
                              set(
                                "effectivity",
                                eff.date ? `Effective on ${eff.date}` : "Effective on ",
                              );
                          }}
                          options={[
                            { value: "immediately", label: "Immediately" },
                            { value: "specific_date", label: "On a specific date" },
                          ]}
                          invalid={err && !eff.mode}
                          className="h-11 w-full px-3 text-sm"
                        />
                        {eff.mode === "specific_date" && (
                          <input
                            type="date"
                            aria-label="Effectivity date"
                            required
                            value={eff.date}
                            onChange={(e) =>
                              set(
                                "effectivity",
                                e.target.value ? `Effective on ${e.target.value}` : "Effective on ",
                              )
                            }
                            aria-invalid={err || undefined}
                            className={cn(inputClass, err && "border-destructive")}
                          />
                        )}
                      </div>
                    ) : kind === "nod" && d.key === "violations" ? (
                      <div className="space-y-2">
                        {violations.length > 0 && (
                          <div className="overflow-x-auto rounded-lg border border-border">
                            <table className="w-full min-w-[360px] border-collapse text-sm">
                              <thead className="bg-muted/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
                                <tr>
                                  <th className="p-2 font-semibold">Code / Section</th>
                                  <th className="p-2 font-semibold">Description</th>
                                  <th className="w-10 p-2" />
                                </tr>
                              </thead>
                              <tbody>
                                {violations.map((violation, index) => (
                                  <tr key={index} className="border-t border-border">
                                    <td className="p-2">
                                      <PillSelect
                                        {...(index === 0 ? { id } : {})}
                                        ariaLabel={`Violation ${index + 1} code or section`}
                                        value={violation.article}
                                        onChange={(article) => {
                                          const selected = violationOptions.find(
                                            (option) => option.value === article,
                                          );
                                          if (selected)
                                            updateViolation(index, {
                                              article,
                                              description: selected.description,
                                            });
                                        }}
                                        options={violationOptions}
                                        placeholder={
                                          coc.isPending
                                            ? "Loading Code of Conduct…"
                                            : "Choose a section"
                                        }
                                        disabled={violationOptions.length === 0}
                                        className="h-9 w-full"
                                      />
                                    </td>
                                    <td className="p-2">
                                      <input
                                        aria-label={`Violation ${index + 1} description`}
                                        value={violation.description}
                                        onChange={(e) =>
                                          updateViolation(index, {
                                            description: e.target.value,
                                          })
                                        }
                                        maxLength={500}
                                        className={cn(inputClass, "h-9")}
                                      />
                                    </td>
                                    <td className="p-2">
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        aria-label={`Remove violation ${index + 1}`}
                                        onClick={() =>
                                          set(
                                            "violations",
                                            JSON.stringify(
                                              violations.filter(
                                                (_, rowIndex) => rowIndex !== index,
                                              ),
                                            ),
                                          )
                                        }
                                      >
                                        <Trash2 className="size-4" />
                                      </Button>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                        <Button
                          id={violations.length === 0 ? id : undefined}
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            set(
                              "violations",
                              JSON.stringify([...violations, { article: "", description: "" }]),
                            )
                          }
                        >
                          <Plus className="size-4" />
                          Add violation
                        </Button>
                        {coc.isError && (
                          <p role="alert" className="text-xs text-destructive">
                            Could not load Code of Conduct sections. Try again before submitting.
                          </p>
                        )}
                        {coc.isSuccess && !coc.data && (
                          <p className="text-xs text-muted-foreground">
                            No Code of Conduct is published. Only sections already recorded on this
                            case are available.
                          </p>
                        )}
                      </div>
                    ) : d.options ? (
                      <PillSelect
                        id={id}
                        value={fields[d.key] ?? ""}
                        onChange={(value) => set(d.key, value)}
                        ariaLabel={d.label}
                        invalid={err}
                        options={[
                          ...d.options.map((option) => ({ value: option, label: option })),
                          ...(fields[d.key] && !d.options.includes(fields[d.key]!)
                            ? [{ value: fields[d.key]!, label: fields[d.key]! }]
                            : []),
                        ]}
                        className="h-11 w-full px-3 text-sm"
                      />
                    ) : d.multiline ? (
                      <textarea
                        id={id}
                        value={fields[d.key] ?? ""}
                        onChange={(e) => set(d.key, e.target.value)}
                        rows={
                          d.key === "body" || d.key === "findings" || d.key === "allegations"
                            ? 9
                            : 4
                        }
                        maxLength={6000}
                        aria-invalid={err || undefined}
                        className={cn(
                          inputClass,
                          "h-auto resize-y py-2.5 leading-6",
                          err && "border-destructive",
                        )}
                      />
                    ) : (
                      <input
                        id={id}
                        type={d.key === "date" ? "date" : "text"}
                        value={fields[d.key] ?? ""}
                        onChange={(e) => set(d.key, e.target.value)}
                        maxLength={200}
                        aria-invalid={err || undefined}
                        className={cn(inputClass, err && "border-destructive")}
                      />
                    )}
                    {err && (
                      <p className="text-xs font-medium text-destructive">
                        {d.key === "effectivity"
                          ? eff.mode === "specific_date"
                            ? "Choose an effectivity date before submitting."
                            : "Choose an effectivity option before submitting."
                          : "Fill this in before submitting."}
                      </p>
                    )}
                  </div>
                );
              })}

              <div className="rounded-xl bg-accent/50 p-4 text-sm">
                <label
                  className={cn(
                    "flex items-start gap-2",
                    !me.hasSignature && "text-muted-foreground",
                  )}
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-[var(--primary)]"
                    checked={sign && me.hasSignature}
                    disabled={!me.hasSignature}
                    onChange={(e) => setSign(e.target.checked)}
                  />
                  <span>
                    {me.hasSignature ? (
                      "Sign with my saved eSignature"
                    ) : (
                      <>
                        No eSignature yet.{" "}
                        <Link
                          to="/settings"
                          hash="signature"
                          className="font-semibold text-primary underline"
                        >
                          Add one in Settings
                        </Link>{" "}
                        to sign.
                      </>
                    )}
                  </span>
                </label>
              </div>
            </div>
          </div>

          {/* Live preview */}
          <div
            className={cn(
              "print-area no-scrollbar min-h-0 overflow-y-auto bg-muted p-3 sm:p-6",
              pane === "preview" ? "block" : "hidden",
              "lg:block",
            )}
          >
            <DocumentSheet
              kind={kind}
              fields={fields}
              signature={signature}
              approval={null}
              caseView={c}
              paperSize={paperSize}
            />
          </div>
        </div>

        <div className="no-print flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-card px-4 py-3">
          {tried && missing.length > 0 ? (
            <p className="mr-auto flex items-center gap-1.5 text-xs font-medium text-destructive">
              <CircleAlert className="h-3.5 w-3.5" />
              {missing.length} required field{missing.length > 1 ? "s" : ""} left
            </p>
          ) : (
            <p
              className="mr-auto flex items-center gap-1.5 text-xs text-muted-foreground"
              aria-live="polite"
            >
              {dirty ? (
                <>
                  <span className="size-2 rounded-full bg-warn" aria-hidden />
                  Unsaved changes
                </>
              ) : savedAt ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                  Draft saved{" "}
                  {savedAt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                </>
              ) : null}
            </p>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            <PillSelect
              ariaLabel="Paper size"
              value={paperSize}
              onChange={setPaperSize}
              options={(Object.keys(PAPER_SIZES) as PaperSize[]).map((k) => ({
                value: k,
                label: PAPER_SIZES[k].label,
              }))}
              className="h-10 w-24"
            />
            <Button
              variant="ghost"
              className="rounded-xl"
              onClick={() => {
                setPane("preview");
                setTimeout(() => window.print(), 50);
              }}
            >
              <Printer className="h-4 w-4" />
              Print
            </Button>
            <Button
              variant="secondary"
              className="rounded-xl"
              disabled={busy}
              onClick={() => void save(false)}
            >
              <Save className="h-4 w-4" />
              Save draft
            </Button>
            <Button className="rounded-xl" disabled={busy} onClick={() => void save(true)}>
              <Send className="h-4 w-4" />
              {isExplanation ? "Submit explanation" : "Send for approval"}
            </Button>
          </div>
        </div>
      </DialogContent>
      <AlertDialog open={askClose} onOpenChange={setAskClose}>
        <AlertDialogContent className="app-ui max-w-md rounded-2xl">
          <AlertDialogHeader className="text-left">
            <AlertDialogTitle className="text-base">Close without saving?</AlertDialogTitle>
            <AlertDialogDescription>
              You have changes to this {isExplanation ? "explanation" : label} that are not saved
              yet.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-0">
            <AlertDialogCancel className="rounded-xl">Keep editing</AlertDialogCancel>
            <Button
              variant="secondary"
              className="rounded-xl text-destructive hover:text-destructive"
              onClick={() => {
                setAskClose(false);
                onOpenChange(false);
              }}
            >
              Discard changes
            </Button>
            <AlertDialogAction
              className="rounded-xl"
              onClick={async () => {
                if (await save(false)) onOpenChange(false);
              }}
            >
              Save draft and close
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="print-only hidden print:block">
            <style>{`@media print { @page { size: ${PAPER_SIZES[paperSize].cssSize}; margin: 12mm; } }`}</style>
            <DocumentSheet
              kind={kind}
              fields={fields}
              signature={signature}
              approval={null}
              caseView={c}
              paperSize={paperSize}
            />
          </div>,
          document.body,
        )}
    </Dialog>
  );
}
