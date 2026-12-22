import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import {
  CheckCircle2,
  FileText,
  Maximize2,
  PenLine,
  Printer,
  Sparkles,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/confirm";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DocumentSheet } from "@/components/case/document-sheet";
import { DocumentEditor } from "@/components/case/document-editor";
import { PillSelect } from "@/components/case/pill-select";
import { useRun } from "@/components/case/use-run";
import { inputClass } from "@/components/form-bits";
import { cn } from "@/lib/utils";
import { getApi, useSession } from "@/lib/hear";
import { fmtDateTime } from "@/lib/format";
import { DEFAULT_PAPER_SIZE, PAPER_SIZES, type PaperSize } from "@/lib/documents";
import {
  DOC_LABEL,
  type CaseDocument,
  type CaseView,
  type DocKind,
  type DocStatus,
} from "@/lib/types";

function PrintFrame({
  paperSize = DEFAULT_PAPER_SIZE,
  children,
}: {
  paperSize?: PaperSize;
  children: ReactNode;
}) {
  const paperWidth = PAPER_SIZES[paperSize].widthPx;
  const frame = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ scale: 1, height: 0 });

  useLayoutEffect(() => {
    const frameEl = frame.current;
    const pageEl = page.current;
    if (!frameEl || !pageEl) return;
    const measure = () => {
      const width = frameEl.clientWidth;
      const scale = width > 0 ? Math.min(1, width / paperWidth) : 1;
      const height = pageEl.offsetHeight * scale;
      setBox((prev) => (prev.scale === scale && prev.height === height ? prev : { scale, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frameEl);
    observer.observe(pageEl);
    return () => observer.disconnect();
  }, [paperWidth]);

  const fitted = Math.min(paperWidth, paperWidth * box.scale);
  return (
    <div ref={frame} className="print-frame w-full">
      <div
        className="print-frame-clip relative mx-auto overflow-hidden"
        style={{ width: fitted || undefined, height: box.height || undefined }}
      >
        <div
          ref={page}
          className="print-page absolute left-0 top-0"
          style={{
            width: paperWidth,
            transform: `scale(${box.scale})`,
            transformOrigin: "top left",
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

const DOC_STATUS: Record<DocStatus, { label: string; tone: string }> = {
  draft: { label: "Draft", tone: "bg-muted text-muted-foreground" },
  pending_approval: { label: "Awaiting approval", tone: "bg-warn-soft text-warn" },
  approved: { label: "Approved", tone: "bg-success-soft text-success" },
  rejected: { label: "Returned", tone: "bg-destructive/10 text-destructive" },
  submitted: { label: "Submitted", tone: "bg-info-soft text-accent-foreground" },
};

/**
 * One-document selector + large viewer. Selection and display stay here, apart from
 * case workflow actions (approve/return is the only action, and only for the approver).
 */
export function DocumentsColumn({ c }: { c: CaseView }) {
  const docs = [...c.documents].reverse(); // newest first
  const [selectedId, setSelectedId] = useState<string | null>(docs[0]?.id ?? null);
  const [expanded, setExpanded] = useState(false);
  const [paperSize, setPaperSize] = useState<PaperSize>(DEFAULT_PAPER_SIZE);
  useEffect(() => {
    if (!docs.some((d) => d.id === selectedId)) setSelectedId(docs[0]?.id ?? null);
  }, [docs, selectedId]);
  const doc = docs.find((d) => d.id === selectedId) ?? null;
  const p = c.permissions;
  const draftKind: DocKind | null = p.draftNte
    ? "nte"
    : p.draftNod
      ? "nod"
      : p.submitExplanation
        ? "explanation"
        : null;
  const drafting = draftKind ? DOC_LABEL[draftKind] : null;
  const hasDraft =
    !!draftKind && c.documents.some((d) => d.kind === draftKind && d.status === "draft");
  const returned =
    !!draftKind &&
    !hasDraft &&
    c.documents.at(-1)?.kind === draftKind &&
    c.documents.at(-1)?.status === "rejected";
  const [editing, setEditing] = useState(false);

  return (
    <section aria-label="Documents" className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <h3 className="mr-auto font-semibold">Documents</h3>
        {docs.length > 0 && (
          <>
            <label className="sr-only" htmlFor="doc-select">
              Choose a document
            </label>
            <select
              id="doc-select"
              value={selectedId ?? ""}
              onChange={(e) => setSelectedId(e.target.value)}
              className={cn(
                inputClass,
                "hear-select h-11 w-full min-w-0 max-w-full py-0 text-xs font-medium sm:h-9 sm:w-auto sm:max-w-[240px]",
              )}
            >
              {docs.map((d) => (
                <option key={d.id} value={d.id}>
                  {DOC_LABEL[d.kind]} v{d.version} · {DOC_STATUS[d.status].label}
                </option>
              ))}
            </select>
            {doc && (
              <>
                <PillSelect
                  ariaLabel="Paper size"
                  value={paperSize}
                  onChange={setPaperSize}
                  options={(Object.keys(PAPER_SIZES) as PaperSize[]).map((k) => ({
                    value: k,
                    label: PAPER_SIZES[k].label,
                  }))}
                  className="w-24"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-9 rounded-xl"
                  onClick={() => setExpanded(true)}
                >
                  <Maximize2 className="h-4 w-4" />
                  Expand
                </Button>
              </>
            )}
          </>
        )}
      </div>

      {draftKind && (
        <div className="mt-3 flex shrink-0 flex-wrap items-center gap-3 rounded-xl bg-accent/50 p-3 text-sm">
          <PenLine className="h-4 w-4 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <b className="font-semibold">
              {hasDraft
                ? "You have a draft."
                : returned
                  ? "Returned for revision."
                  : `Next: ${drafting}.`}
            </b>{" "}
            <span className="text-muted-foreground">
              {draftKind === "explanation"
                ? "Reply before the deadline."
                : "Write it with a live preview, then send it to the approver."}
            </span>
          </span>
          <Button size="sm" className="rounded-xl" onClick={() => setEditing(true)}>
            {hasDraft || returned
              ? "Continue"
              : draftKind === "explanation"
                ? "Write explanation"
                : `Draft ${draftKind.toUpperCase()}`}
          </Button>
        </div>
      )}
      {!draftKind && c.status === "nte_issued" && c.relation === "hr" && (
        // HR sees why there is no Notice of Decision button yet (revision: audio 14:48).
        <div className="mt-3 flex shrink-0 items-start gap-3 rounded-xl bg-accent/50 p-3 text-sm">
          <PenLine className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <b className="font-semibold">
              Waiting for {c.accused?.name ?? "the employee"}&apos;s explanation.
            </b>{" "}
            <span className="text-muted-foreground">
              {p.proceedWithoutExplanation
                ? "The deadline has passed. You can proceed without an explanation."
                : `The Notice of Decision opens once they submit it${
                    c.nteDueAt ? ` or after ${fmtDateTime(c.nteDueAt)}` : ""
                  }.`}
            </span>
          </span>
        </div>
      )}
      {editing && draftKind && (
        <DocumentEditor c={c} kind={draftKind} open={editing} onOpenChange={setEditing} />
      )}

      {!doc ? (
        <div className="mt-3 flex flex-1 flex-col items-center justify-center rounded-xl bg-muted/70 p-6 text-center">
          <FileText className="h-8 w-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">No documents yet</p>
          <p className="mt-1 max-w-xs text-xs text-muted-foreground">
            The Notice to Explain, written explanation and Notice of Decision will appear here once
            they are drafted.
          </p>
        </div>
      ) : (
        <>
          <DocMeta doc={doc} />
          <div className="no-scrollbar mt-3 min-h-0 flex-1 overflow-y-auto rounded-xl bg-muted/70 p-3 sm:p-4">
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Open the document full size"
            >
              <PrintFrame paperSize={paperSize}>
                <DocumentSheet
                  kind={doc.kind}
                  fields={doc.fields}
                  signature={doc.signature}
                  approval={doc.approval}
                  caseView={c}
                  paperSize={paperSize}
                />
              </PrintFrame>
            </button>
          </div>
          {p.decideDocument && doc.status === "pending_approval" && <DecidePanel doc={doc} />}
        </>
      )}

      <Dialog open={expanded && !!doc} onOpenChange={setExpanded}>
        <DialogContent className="flex h-[96dvh] w-[min(96vw,960px)] max-w-[min(96vw,960px)] flex-col gap-0 overflow-hidden p-0">
          <div className="no-print flex shrink-0 items-center gap-2 border-b border-border px-4 py-3 pr-12">
            <DialogTitle className="mr-auto text-base font-semibold">
              {doc ? `${DOC_LABEL[doc.kind]} v${doc.version}` : "Document"}
            </DialogTitle>
            <PillSelect
              ariaLabel="Paper size"
              value={paperSize}
              onChange={setPaperSize}
              options={(Object.keys(PAPER_SIZES) as PaperSize[]).map((k) => ({
                value: k,
                label: PAPER_SIZES[k].label,
              }))}
              className="w-24"
            />
            <Button
              size="sm"
              variant="secondary"
              className="rounded-xl"
              onClick={() => window.print()}
            >
              <Printer className="h-4 w-4" />
              Print
            </Button>
          </div>
          <div className="print-area flex-1 overflow-y-auto bg-muted p-3 sm:p-8">
            {doc && (
              <PrintFrame paperSize={paperSize}>
                <DocumentSheet
                  kind={doc.kind}
                  fields={doc.fields}
                  signature={doc.signature}
                  approval={doc.approval}
                  caseView={c}
                  paperSize={paperSize}
                />
              </PrintFrame>
            )}
          </div>
        </DialogContent>
      </Dialog>
      {expanded &&
        doc &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="print-only hidden print:block">
            <style>{`@media print { @page { size: ${PAPER_SIZES[paperSize].cssSize}; margin: 12mm; } }`}</style>
            <DocumentSheet
              kind={doc.kind}
              fields={doc.fields}
              signature={doc.signature}
              approval={doc.approval}
              caseView={c}
              paperSize={paperSize}
            />
          </div>,
          document.body,
        )}
    </section>
  );
}

function DocMeta({ doc }: { doc: CaseDocument }) {
  const s = DOC_STATUS[doc.status];
  return (
    <div className="mt-3 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span className={cn("rounded-lg px-2 py-1 font-semibold", s.tone)}>{s.label}</span>
      <span>
        By {doc.authorLabel} · {fmtDateTime(doc.createdAt)}
      </span>
      {doc.aiAssisted && (
        <span className="inline-flex items-center gap-1">
          <Sparkles className="h-3 w-3" />
          Drafted with Hear Assist
        </span>
      )}
      {doc.approval?.remarks && (
        <span className="w-full rounded-lg bg-muted px-2 py-1.5 text-foreground">
          <b className="font-semibold">
            {doc.approval.decision === "approved" ? "Approver remarks" : "Returned"}:
          </b>{" "}
          {doc.approval.remarks}
        </span>
      )}
    </div>
  );
}

function DecidePanel({ doc }: { doc: CaseDocument }) {
  const { session } = useSession();
  const { run, busy } = useRun();
  const [remarks, setRemarks] = useState("");
  // An approved notice always carries the approver's eSignature (call of Dec 21).
  const hasSig = !!session?.user.hasSignature;
  const label = DOC_LABEL[doc.kind];
  return (
    <div className="mt-3 shrink-0 space-y-3 rounded-xl bg-accent/50 p-4">
      <div className="text-sm font-semibold">Your decision on this {label}</div>
      <textarea
        value={remarks}
        onChange={(e) => setRemarks(e.target.value)}
        rows={2}
        maxLength={1000}
        placeholder="Remarks (required if you return it for revision)"
        className={cn(inputClass, "h-auto py-2")}
      />
      <p className={cn("text-sm", hasSig ? "text-muted-foreground" : "text-destructive")}>
        {hasSig ? (
          "Approving signs the notice with your saved eSignature."
        ) : (
          <>
            Save your eSignature in{" "}
            <Link to="/settings" className="font-medium underline">
              Settings
            </Link>{" "}
            before you approve. An approved notice carries your signature.
          </>
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <ConfirmButton
          disabled={busy || !hasSig}
          className="rounded-xl"
          title={`Approve and issue this ${label}?`}
          summary={
            doc.kind === "nod"
              ? "The decision is issued to the employee and the case is closed."
              : "The notice is issued to the employee and their explanation period starts."
          }
          details={[
            { label: "Document", value: `${label} v${doc.version}` },
            {
              label: "Signature",
              value: "Signed with your eSignature",
            },
            ...(remarks.trim() ? [{ label: "Remarks", value: remarks.trim() }] : []),
          ]}
          confirmLabel="Yes, approve and issue"
          onConfirm={() =>
            run(
              () => getApi().decideDocument(doc.id, true, remarks, true),
              `${label} approved and issued.`,
            )
          }
        >
          <CheckCircle2 className="h-4 w-4" />
          Approve and issue
        </ConfirmButton>
        <ConfirmButton
          disabled={busy}
          variant="secondary"
          className="rounded-xl"
          tone="danger"
          title={`Return this ${label} to HR?`}
          summary="HR will revise it and send it back for your approval."
          details={[{ label: "Remarks", value: remarks.trim() || "None written yet" }]}
          confirmLabel="Yes, return it"
          onConfirm={() =>
            run(
              () => getApi().decideDocument(doc.id, false, remarks, false),
              `${label} returned to HR.`,
            )
          }
        >
          <XCircle className="h-4 w-4" />
          Return for revision
        </ConfirmButton>
      </div>
    </div>
  );
}
