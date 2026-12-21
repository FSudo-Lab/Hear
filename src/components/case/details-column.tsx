import { CASE_PERSON_ROLE_LABEL, policyLabel } from "@/lib/types";
import { useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  Info as InfoIcon,
  Link2,
  Paperclip,
  ShieldCheck,
  XCircle,
  UserX,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/confirm";
import { SeverityDot } from "@/components/case-rows";
import { useRun } from "@/components/case/use-run";
import { inputClass } from "@/components/form-bits";
import { cn } from "@/lib/utils";
import { errorText, getApi, useHear } from "@/lib/hear";
import { fmtDate, fmtDateTime, timeAgo } from "@/lib/format";
import {
  EVIDENCE_TYPES,
  MAX_EVIDENCE_BYTES,
  MAX_EVIDENCE_MB,
  type CaseView,
  type PersonRef,
} from "@/lib/types";

type View = "details" | "review" | "evidence" | "timeline";

/** Case details, review actions, evidence and timeline — switched with view controls, not long scrolling. */
export function DetailsColumn({ c }: { c: CaseView }) {
  const p = c.permissions;
  const hasAction = p.decideReport || p.proceedWithoutExplanation;
  const [view, setView] = useState<View>(hasAction ? "review" : "details");
  const views: { id: View; label: string; dot?: boolean }[] = [
    { id: "details", label: "Details" },
    { id: "review", label: "Review", dot: hasAction },
    ...(p.viewEvidence ? [{ id: "evidence" as const, label: "Evidence" }] : []),
    { id: "timeline", label: "Timeline" },
  ];
  return (
    <section aria-label="Case details" className="flex h-full min-h-0 flex-col">
      <div role="tablist" aria-label="Case view" className="flex shrink-0 flex-wrap gap-1">
        {views.map((v) => (
          <Button
            key={v.id}
            role="tab"
            aria-selected={view === v.id}
            size="sm"
            variant={view === v.id ? "default" : "secondary"}
            className="relative rounded-xl"
            onClick={() => setView(v.id)}
          >
            {v.label}
            {v.dot && (
              <span
                className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-card bg-destructive"
                aria-label="action needed"
              />
            )}
          </Button>
        ))}
      </div>
      <div className="no-scrollbar mt-3 min-h-0 flex-1 overflow-y-auto">
        {view === "details" && <Details c={c} />}
        {view === "review" && <Review c={c} />}
        {view === "evidence" && <Evidence c={c} />}
        {view === "timeline" && <Timeline c={c} />}
      </div>
    </section>
  );
}

function Info({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn("min-w-0 rounded-xl bg-muted p-3", wide && "col-span-2")}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="break-words font-medium">{children}</div>
    </div>
  );
}
const person = (x: PersonRef | null) =>
  x ? (
    <>
      {x.name} <span className="text-xs font-normal text-muted-foreground">{x.userCode}</span>
    </>
  ) : (
    "—"
  );

function Details({ c }: { c: CaseView }) {
  const dates = c.incidentDateUnknown
    ? `Not remembered (reported ${fmtDate(`${c.incidentDate}T12:00:00`)})`
    : c.incidentDateTo
      ? `${fmtDate(`${c.incidentDate}T12:00:00`)} – ${fmtDate(`${c.incidentDateTo}T12:00:00`)}`
      : fmtDate(`${c.incidentDate}T12:00:00`);
  return (
    <div className="space-y-3">
      <NoApproverNotice c={c} />
      <div className="grid grid-cols-2 gap-2 text-sm">
        <Info label="Reported by">
          {c.reporter ? (
            c.reporter.name
          ) : (
            <span
              className="inline-flex items-center gap-1"
              title="The reporter's identity is kept confidential from the reported employee."
            >
              <ShieldCheck className="h-3.5 w-3.5 text-primary" />
              Confidential reporter
            </span>
          )}
        </Info>
        <Info label="Person reported">{person(c.accused)}</Info>
        {c.people.length > 0 && (
          <Info label="People in this case" wide>
            <ul className="space-y-2">
              {c.people.map((p, i) => (
                <li key={i} className="break-words">
                  <span className="font-medium">{p.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {p.role === "other" ? `Other: ${p.roleOther}` : CASE_PERSON_ROLE_LABEL[p.role]}
                  </span>
                </li>
              ))}
            </ul>
          </Info>
        )}
        <Info label="Category">{c.category}</Info>
        <Info label="Subcategory">{c.subcategory}</Info>
        <Info label="Severity">
          <SeverityDot severity={c.severity} />
        </Info>
        <Info label="Incident date">{dates}</Info>
        <Info label="Location">{c.location}</Info>
        <Info label="Department">{c.department}</Info>
        {c.policy && (
          <Info label="Policy concerned" wide>
            {policyLabel(c.policy)}
            <span className="ml-1 text-xs text-muted-foreground">
              (Code of Conduct v{c.policy.version})
            </span>
          </Info>
        )}
        <Info label="How it is known" wide>
          {c.source}
        </Info>
        <Info label={c.approver ? "Decided by" : "Approver"}>
          {c.approver
            ? `${c.approver.approverNumber ? `Approver ${c.approver.approverNumber} — ` : ""}${c.approver.name}`
            : c.noApproverAvailable
              ? "Waiting for an approver"
              : "Any eligible approver"}
        </Info>
        <Info label="Assigned HR">{c.assignedHr?.name ?? "Not assigned"}</Info>
      </div>
      {c.description != null ? (
        <div className="rounded-xl bg-muted p-4">
          <div className="mb-1 text-xs text-muted-foreground">What happened</div>
          <p className="whitespace-pre-wrap text-sm leading-6">{c.description}</p>
        </div>
      ) : (
        <p className="rounded-xl bg-accent/50 p-4 text-sm text-muted-foreground">
          The allegations are stated in the Notice to Explain in the Documents column.
        </p>
      )}
      {c.resolutionSummary && (
        <div className="rounded-xl bg-success-soft p-4 text-sm">
          <div className="mb-1 text-xs font-semibold text-success">Resolution</div>
          {c.resolutionSummary}
        </div>
      )}
    </div>
  );
}

/** What the viewer can do now, plus a plain-language "what happens next". */
function Review({ c }: { c: CaseView }) {
  const p = c.permissions;
  const { run, busy } = useRun();
  const [remarks, setRemarks] = useState("");
  const due = c.nteDueAt ? Date.parse(c.nteDueAt) : null;
  const overdue = due !== null && Date.now() > due;

  return (
    <div className="space-y-3 text-sm">
      {p.decideReport && (
        <ActionBox title="Approve this report for investigation?">
          <p className="text-muted-foreground">
            Check that the report is complete and in scope. If you reject it, say why so the
            reporter knows what to do next.
          </p>
          <textarea
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            rows={3}
            maxLength={1000}
            placeholder="Remarks (required when rejecting)"
            className={cn(inputClass, "h-auto py-2")}
          />
          <div className="flex flex-wrap gap-2">
            <ConfirmButton
              disabled={busy}
              className="rounded-xl"
              title="Approve this report?"
              summary="HR will be able to start the investigation. The reporter is told the report was accepted."
              details={[
                { label: "Case", value: `${c.code} · ${c.category}` },
                { label: "Against", value: c.accused.name },
                ...(remarks.trim() ? [{ label: "Remarks", value: remarks.trim() }] : []),
              ]}
              confirmLabel="Yes, approve"
              onConfirm={() =>
                run(
                  () => getApi().decideReport(c.id, true, remarks),
                  "Report approved. HR can start the investigation.",
                )
              }
            >
              <CheckCircle2 className="h-4 w-4" />
              Approve report
            </ConfirmButton>
            <ConfirmButton
              disabled={busy}
              variant="secondary"
              className="rounded-xl"
              tone="danger"
              title="Reject this report?"
              summary="The case stops here and the reporter sees your remarks."
              details={[
                { label: "Case", value: `${c.code} · ${c.category}` },
                { label: "Remarks", value: remarks.trim() || "None written yet" },
              ]}
              confirmLabel="Yes, reject"
              onConfirm={() =>
                run(() => getApi().decideReport(c.id, false, remarks), "Report rejected.")
              }
            >
              <XCircle className="h-4 w-4" />
              Reject report
            </ConfirmButton>
          </div>
        </ActionBox>
      )}

      <NoApproverNotice c={c} />

      {c.status === "nte_issued" && due !== null && (
        <div
          className={cn(
            "flex items-start gap-3 rounded-xl p-4",
            overdue ? "bg-destructive/10" : "bg-warn-soft",
          )}
        >
          <Clock
            className={cn("mt-0.5 h-4 w-4 shrink-0", overdue ? "text-destructive" : "text-warn")}
          />
          <div>
            <p className="font-semibold">
              {overdue ? "Explanation deadline has passed" : "Explanation due"}
            </p>
            <p className="text-muted-foreground">{fmtDateTime(c.nteDueAt!)}</p>
          </div>
        </div>
      )}

      {p.proceedWithoutExplanation && (
        <ActionBox title="Proceed without an explanation">
          <p className="text-muted-foreground">
            The employee did not reply within the period given. You can move to the decision based
            on the records you have.
          </p>
          <ConfirmButton
            disabled={busy}
            className="rounded-xl w-fit"
            title="Proceed to the decision?"
            summary={`You are about to draft the Notice of Decision for ${c.accused.name} without a written explanation. This is recorded in the case timeline.`}
            details={[
              { label: "Case", value: c.code },
              { label: "Deadline", value: c.nteDueAt ? fmtDateTime(c.nteDueAt) : "—" },
            ]}
            confirmLabel="Yes, proceed"
            onConfirm={() =>
              run(() => getApi().proceedWithoutExplanation(c.id), "Moved to decision.")
            }
          >
            Proceed to decision
          </ConfirmButton>
        </ActionBox>
      )}

      <div className="flex items-start gap-3 rounded-xl bg-muted p-4">
        <InfoIcon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <p>{nextStep(c)}</p>
      </div>
    </div>
  );
}

/** HR only: nobody may decide this report or notice yet (H-021.1). */
function NoApproverNotice({ c }: { c: CaseView }) {
  if (c.relation !== "hr" || !c.noApproverAvailable) return null;
  return (
    <div role="alert" className="flex items-start gap-3 rounded-xl bg-destructive/10 p-4">
      <UserX aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
      <div>
        <p className="font-semibold">No approver available</p>
        <p className="text-muted-foreground">
          Give the Approver privilege to someone who is not part of this case.{" "}
          <Link
            to="/settings"
            hash="approvers"
            className="font-semibold text-primary hover:underline"
          >
            Choose approvers
          </Link>
        </p>
      </div>
    </div>
  );
}

function nextStep(c: CaseView): string {
  const r = c.relation;
  switch (c.status) {
    case "pending_approval":
      if (c.permissions.decideReport)
        return "Approve or reject this report. The first approver to decide makes the decision.";
      if (c.noApproverAvailable)
        return "Waiting for an approver. HR has been asked to give someone the Approver privilege.";
      return r === "reporter"
        ? "Your report was sent to the company's approvers for review."
        : "Waiting for an approver to review the report.";
    case "rejected":
      return "The approver did not accept this report. The reason is in the timeline.";
    case "investigation":
      return r === "hr"
        ? "Investigate, then draft the Notice to Explain in the Documents column."
        : "HR is investigating. A Notice to Explain may be issued.";
    case "nte_review":
      return r === "approver"
        ? "Review the Notice to Explain in the Documents column and approve or return it."
        : "The Notice to Explain is waiting for the approver.";
    case "nte_issued":
      return r === "accused"
        ? "Read the Notice to Explain and submit your written explanation before the deadline."
        : "Waiting for the employee's written explanation.";
    case "explanation_received":
      return r === "hr"
        ? "Review the explanation, then draft the Notice of Decision."
        : "HR is reviewing the explanation.";
    case "nod_review":
      return r === "approver"
        ? "Review the Notice of Decision and approve or return it."
        : "The decision is waiting for the approver.";
    case "closed":
      return "This case is closed. All documents and messages are kept for the record.";
  }
}

function ActionBox({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-3 rounded-xl bg-accent/50 p-4">
      <div className="font-semibold">{title}</div>
      {children}
    </div>
  );
}

const fileIcon = (t: string) =>
  t.startsWith("image/")
    ? FileImage
    : t.startsWith("video/")
      ? FileVideo
      : t.startsWith("audio/")
        ? FileAudio
        : FileText;
const size = (n: number) =>
  n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`;

function Evidence({ c }: { c: CaseView }) {
  const ev = useHear(["evidence", c.id], (api) => api.listEvidence(c.id));
  const { run, busy } = useRun();
  const input = useRef<HTMLInputElement>(null);
  const list = ev.data ?? [];

  async function open(id: string) {
    const w = window.open("", "_blank");
    if (w) w.opener = null;
    try {
      const url = await getApi().openEvidence(id);
      if (w) w.location.href = url;
      else window.location.href = url;
    } catch (e) {
      w?.close();
      toast.error(errorText(e));
    }
  }
  function upload(files: FileList | null) {
    const arr = Array.from(files ?? []);
    const bad = arr.find(
      (f) => !EVIDENCE_TYPES.some((t) => f.type.startsWith(t)) || f.size > MAX_EVIDENCE_BYTES,
    );
    if (bad)
      return void toast.error(
        `"${bad.name}" is not supported or is larger than ${MAX_EVIDENCE_MB} MB.`,
      );
    if (arr.length)
      void run(
        () => getApi().uploadEvidence(c.id, arr),
        `${arr.length} file${arr.length > 1 ? "s" : ""} attached.`,
      );
  }

  return (
    <div className="space-y-3">
      {c.relation === "reporter" && (
        <p className="text-xs text-muted-foreground">
          You can see the files and links you attached. HR and the approver see all evidence.
        </p>
      )}
      {ev.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : list.length === 0 ? (
        <p className="rounded-xl bg-muted p-4 text-sm text-muted-foreground">
          No evidence attached.
        </p>
      ) : (
        <ul className="space-y-2">
          {list.map((e) => {
            const isLink = e.mime === "text/uri-list";
            const Icon = isLink ? Link2 : fileIcon(e.mime);
            return (
              <li key={e.id}>
                <button
                  type="button"
                  onClick={() => void open(e.id)}
                  className="flex w-full items-center gap-3 rounded-xl bg-muted p-3 text-left hover:bg-accent"
                >
                  <Icon className="h-5 w-5 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{e.fileName}</span>
                    <span className="text-xs text-muted-foreground">
                      {isLink ? "Link" : size(e.size)} · {e.uploaderLabel} ·{" "}
                      <time dateTime={e.uploadedAt} title={fmtDateTime(e.uploadedAt)}>
                        {timeAgo(e.uploadedAt)}
                      </time>
                    </span>
                  </span>
                  <span className="text-xs font-semibold text-primary">Open</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {c.permissions.uploadEvidence && (
        <>
          <Button
            variant="secondary"
            className="w-full rounded-xl"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <Paperclip className="h-4 w-4" />
            Attach more files
          </Button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept="image/*,video/*,audio/*,application/pdf"
            onChange={(e) => {
              upload(e.target.files);
              e.target.value = "";
            }}
          />
        </>
      )}
    </div>
  );
}

const PAGE = 5;
function Timeline({ c }: { c: CaseView }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(c.log.length / PAGE));
  const rows = c.log.slice(page * PAGE, page * PAGE + PAGE);
  return (
    <div>
      <ol className="relative space-y-4 border-l-2 border-border pl-5">
        {rows.map((l) => (
          <li key={l.id} className="relative text-sm">
            <span
              aria-hidden
              className="absolute -left-[27px] top-1.5 size-3 rounded-full border-2 border-card bg-brand"
            />
            <p className="font-medium leading-snug">{l.action}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {l.actorLabel} ·{" "}
              <time dateTime={l.at} title={fmtDateTime(l.at)}>
                {timeAgo(l.at)}
              </time>
            </p>
          </li>
        ))}
      </ol>
      {pages > 1 && (
        <div className="mt-4 flex items-center gap-2">
          <Button
            size="icon"
            variant="secondary"
            className="h-8 w-8 rounded-lg"
            disabled={page === 0}
            onClick={() => setPage((x) => x - 1)}
            aria-label="Newer entries"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-xs text-muted-foreground">
            {page + 1} / {pages}
          </span>
          <Button
            size="icon"
            variant="secondary"
            className="h-8 w-8 rounded-lg"
            disabled={page >= pages - 1}
            onClick={() => setPage((x) => x + 1)}
            aria-label="Older entries"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      )}
    </div>
  );
}
