import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, CircleAlert, Printer, Save, Send, Sparkles } from "lucide-react";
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
import { cn } from "@/lib/utils";
import { errorText, getApi, useHear, useSession } from "@/lib/hear";
import {
  DEFAULT_PAPER_SIZE,
  PAPER_SIZES,
  isSuspensionDecision,
  isValidEffectivity,
  parseNodViolations,
  type PaperSize,
  defaultFields,
} from "@/lib/documents";
import { DOC_LABEL, type CaseView, type DocKind, type PolicySuggestion } from "@/lib/types";

/** The NTE fields an AI draft may fill (H-030). To, From, positions, date, case number and the
 *  instructions paragraph are never changed. */
const AI_NTE_FIELDS = ["allegations", "timeOfIncident", "supportingEvidence", "policy"] as const;

const policyLine = (picked: Pick<PolicySuggestion, "number" | "title">[]) =>
  picked.map((s) => `Code of Conduct, Section ${s.number} — ${s.title}`).join("\n");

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

/** Where an editor should start: my open draft, else the last returned version, else a fresh template. */
export function startingFields(c: CaseView, kind: DocKind, me: { name: string; position: string }) {
  const mine = [...c.documents]
    .reverse()
    .find((d) => d.kind === kind && (d.status === "draft" || d.status === "rejected"));
  const fields = mine
    ? { ...defaultFields(kind, c, me), ...mine.fields }
    : defaultFields(kind, c, me);
  if (kind === "nte" && mine && !("specificFacts" in mine.fields))
    fields["specificFacts"] = mine.fields["allegations"] ?? "";
  return fields;
}

/**
 * WYSIWYG editor: fields edit directly on the printed page as you type.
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
  const initial = useMemo(() => {
    if (!initialFields) return startingFields(c, kind, me);
    const fields = { ...startingFields(c, kind, me), ...initialFields };
    if (kind === "nte" && !("specificFacts" in initialFields))
      fields["specificFacts"] = initialFields["allegations"] ?? "";
    return fields;
  }, [c, kind, me, initialFields]);
  const [fields, setFields] = useState<Record<string, string>>(initial);
  // H-030: Draft with AI, for HR while the NTE can be drafted and AI is available.
  const canAiDraft = kind === "nte" && c.permissions.draftNte;
  const aiStatus = useHear(["ai-status"], (api) => api.getAiStatus(), canAiDraft);
  const [ai, setAi] = useState(aiAssisted);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNote, setAiNote] = useState<
    | { kind: "draft"; fromRules: boolean; suggestions: PolicySuggestion[]; picked: string[] }
    | { kind: "error"; text: string }
    | null
  >(null);
  const [askReplace, setAskReplace] = useState(false);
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
  const [zoom, setZoom] = useState(100);
  const [paperSize, setPaperSize] = useState<PaperSize>(DEFAULT_PAPER_SIZE);
  const [popoverBoundary, setPopoverBoundary] = useState<HTMLDivElement | null>(null);
  const [tried, setTried] = useState(false);
  const { run, busy } = useRun();
  const effectivityInvalid =
    kind === "nod" && !isValidEffectivity(fields["effectivity"], fields["penalty"]);
  const missing = REQUIRED[kind].filter((key) =>
    key === "effectivity" ? effectivityInvalid : !(fields[key] ?? "").trim(),
  );
  const label = DOC_LABEL[kind];
  const isExplanation = kind === "explanation";
  const set = (k: string, v: string) =>
    setFields((f) => ({
      ...f,
      [k]: v,
      ...(k === "penalty" &&
      !isSuspensionDecision(v) &&
      f["effectivity"]?.startsWith("Effective from ")
        ? { effectivity: "" }
        : {}),
    }));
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
  const signature =
    sign && signatureImage
      ? { name: me.name, image: signatureImage, signedAt: new Date().toISOString() }
      : null;

  function startAiDraft() {
    if (aiBusy) return;
    const written = ["allegations", "timeOfIncident", "supportingEvidence"].some(
      (k) => (fields[k] ?? "").trim() !== "",
    );
    if (written) setAskReplace(true);
    else void aiDraft();
  }

  async function aiDraft() {
    setAskReplace(false);
    setAiBusy(true);
    try {
      const r = await getApi().assist(c.id, "", "draft_nte");
      const drafted = r.draft?.kind === "nte" ? r.draft.fields : null;
      if (!drafted)
        throw new Error("Hear Assist couldn't draft this. Try again or write it manually.");
      const suggestions = r.policySuggestions ?? [];
      setFields((f) => {
        const next = { ...f };
        for (const k of AI_NTE_FIELDS) if (drafted[k] !== undefined) next[k] = drafted[k];
        // The page shows allegations as the specific facts until HR writes them separately.
        if (!(f["specificFacts"] ?? "").trim() && drafted["allegations"])
          next["specificFacts"] = drafted["allegations"];
        return next;
      });
      setAi(true);
      setAiNote({
        kind: "draft",
        fromRules: r.source !== "ai",
        suggestions,
        picked: suggestions.map((s) => s.sectionId),
      });
    } catch (e) {
      setAiNote({ kind: "error", text: errorText(e) });
    } finally {
      setAiBusy(false);
    }
  }

  function togglePolicy(sectionId: string, on: boolean) {
    if (aiNote?.kind !== "draft") return;
    const picked = on
      ? [...aiNote.picked, sectionId]
      : aiNote.picked.filter((id) => id !== sectionId);
    setAiNote({ ...aiNote, picked });
    set("policy", policyLine(aiNote.suggestions.filter((s) => picked.includes(s.sectionId))));
  }

  async function save(submit: boolean) {
    if (submit) {
      setTried(true);
      if (missing.length) {
        return;
      }
    }
    const ok = await run(
      () =>
        getApi().saveDocument(c.id, kind, fields, {
          submit,
          signature: sign && me.hasSignature,
          aiAssisted: ai,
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
              {c.code} · edits appear directly on the document
              {ai ? " · drafted with Hear Assist — review every line" : ""}
            </DialogDescription>
          </div>
          {canAiDraft && aiStatus.data?.enabled && aiStatus.data.available && (
            <Button
              variant="secondary"
              className="h-10 rounded-xl"
              disabled={aiBusy || busy}
              onClick={startAiDraft}
            >
              <Sparkles className={cn("h-4 w-4 text-primary", aiBusy && "animate-pulse")} />
              {aiBusy ? "Drafting…" : "Draft with AI"}
            </Button>
          )}
        </div>
        {aiNote && (
          <div
            className={cn(
              "no-print shrink-0 border-b border-border px-4 py-2.5 text-xs",
              aiNote.kind === "error" ? "bg-destructive/10 text-destructive" : "bg-info-soft",
            )}
            role={aiNote.kind === "error" ? "alert" : "status"}
          >
            {aiNote.kind === "error" ? (
              aiNote.text
            ) : (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <p className="font-semibold">
                  {aiNote.fromRules
                    ? "Hear Assist couldn't reach the AI, so this draft comes from its built-in rules. Check every line before submitting."
                    : "AI draft. Check every line before submitting."}
                </p>
                {aiNote.suggestions.length > 0 && (
                  <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <legend className="sr-only">Code of Conduct sections in the NTE</legend>
                    {aiNote.suggestions.map((s) => (
                      <label
                        key={s.sectionId}
                        className="flex min-h-8 items-center gap-1.5"
                        title={s.reason}
                      >
                        <input
                          type="checkbox"
                          className="size-4 accent-[var(--primary)]"
                          checked={aiNote.picked.includes(s.sectionId)}
                          onChange={(e) => togglePolicy(s.sectionId, e.target.checked)}
                        />
                        {s.number} {s.title}
                      </label>
                    ))}
                  </fieldset>
                )}
              </div>
            )}
          </div>
        )}

        <div className="h-0 min-h-0 flex-1">
          <div
            ref={setPopoverBoundary}
            className={cn(
              "print-area no-scrollbar h-full min-h-0 overflow-y-auto overflow-x-hidden bg-muted p-3 sm:p-6",
              "lg:col-span-2",
            )}
          >
            <div
              className="mx-auto flex max-w-full flex-col items-center gap-4"
              style={{ zoom: zoom / 100 }}
            >
              <DocumentSheet
                kind={kind}
                fields={fields}
                signature={signature}
                approval={null}
                caseView={c}
                paperSize={paperSize}
                editable
                onFieldChange={set}
                requiredKeys={REQUIRED[kind]}
                tried={tried}
                violationOptions={violationOptions}
                onViolationsChange={(next) => set("violations", JSON.stringify(next))}
                popoverBoundary={kind === "nod" ? popoverBoundary : null}
              />
              {kind === "nod" && (
                <div className="w-full max-w-[794px] rounded-xl border border-border bg-card p-4 text-sm no-print">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <label htmlFor="resolutionSummary" className="font-semibold">
                      Resolution summary
                    </label>
                    <span className="rounded-md bg-muted px-2 py-1 text-[10px] font-bold uppercase text-muted-foreground">
                      Internal, not printed
                    </span>
                  </div>
                  <textarea
                    id="resolutionSummary"
                    value={fields["resolutionSummary"] ?? ""}
                    onChange={(event) => set("resolutionSummary", event.target.value)}
                    placeholder="Add the internal resolution summary"
                    rows={4}
                    aria-invalid={
                      (tried && !(fields["resolutionSummary"] ?? "").trim()) || undefined
                    }
                    className={cn(
                      "w-full resize-y rounded-lg border border-border bg-background p-3 leading-6",
                      tried && !(fields["resolutionSummary"] ?? "").trim() && "border-destructive",
                    )}
                  />
                </div>
              )}
            </div>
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
            {me.hasSignature ? (
              <label className="flex h-10 items-center gap-2 rounded-xl border border-border bg-background px-3 text-xs font-semibold">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--primary)]"
                  checked={sign}
                  onChange={(event) => setSign(event.target.checked)}
                />
                Sign
              </label>
            ) : (
              <Link
                to="/settings"
                hash="signature"
                className="flex h-10 items-center rounded-xl border border-border bg-background px-3 text-xs font-semibold text-primary"
              >
                Add eSignature
              </Link>
            )}
            <div className="no-print flex h-10 items-center overflow-hidden rounded-xl border border-border bg-background">
              <button
                type="button"
                aria-label="Zoom out"
                className="h-full px-2 text-lg"
                onClick={() => setZoom((current) => Math.max(60, current - 10))}
              >
                -
              </button>
              <button
                type="button"
                aria-label="Reset zoom"
                className="h-full px-2 text-xs font-semibold"
                onClick={() => setZoom(100)}
              >
                {zoom}%
              </button>
              <button
                type="button"
                aria-label="Zoom in"
                className="h-full px-2 text-lg"
                onClick={() => setZoom((current) => Math.min(150, current + 10))}
              >
                +
              </button>
            </div>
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
      <AlertDialog open={askReplace} onOpenChange={setAskReplace}>
        <AlertDialogContent className="app-ui max-w-md overflow-x-hidden rounded-2xl">
          <AlertDialogHeader className="min-w-0 text-left">
            <AlertDialogTitle className="text-base">
              Replace the current draft with an AI draft?
            </AlertDialogTitle>
            <AlertDialogDescription>
              The allegations, time of incident, policy and supporting evidence will be replaced.
              The rest of the notice stays as it is.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col-reverse gap-2 sm:flex-col sm:gap-2 sm:space-x-0">
            <AlertDialogCancel className="mt-0 w-full rounded-xl">Cancel</AlertDialogCancel>
            <AlertDialogAction className="w-full rounded-xl" onClick={() => void aiDraft()}>
              Replace
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={askClose} onOpenChange={setAskClose}>
        <AlertDialogContent className="app-ui max-w-md overflow-x-hidden rounded-2xl">
          <AlertDialogHeader className="min-w-0 text-left">
            <AlertDialogTitle className="text-base">Close without saving?</AlertDialogTitle>
            <AlertDialogDescription>
              You have changes to this {isExplanation ? "explanation" : label} that are not saved
              yet.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col-reverse gap-2 sm:flex-col sm:gap-2 sm:space-x-0">
            <AlertDialogCancel className="mt-0 w-full rounded-xl">Keep editing</AlertDialogCancel>
            <Button
              variant="secondary"
              className="w-full rounded-xl text-destructive hover:text-destructive"
              onClick={() => {
                setAskClose(false);
                onOpenChange(false);
              }}
            >
              Discard changes
            </Button>
            <AlertDialogAction
              className="w-full rounded-xl"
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
