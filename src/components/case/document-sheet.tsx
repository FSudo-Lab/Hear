import { useLayoutEffect, useRef } from "react";
import { format } from "date-fns";
import { Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { HearMark } from "@/components/brand/logo";
import { PillSelect } from "@/components/case/pill-select";
import { DatePicker } from "@/components/date-picker";
import {
  DEFAULT_PAPER_SIZE,
  DOC_FIELDS,
  EFFECTIVE_UPON_RECEIPT,
  ORG_ADDRESS,
  ORG_NAME,
  PENALTIES,
  PAPER_SIZES,
  isSuspensionDecision,
  isValidEffectivity,
  parseNodViolations,
  type NodViolation,
  type PaperSize,
  formatDocDate,
  formatEffectivity,
} from "@/lib/documents";
import {
  CASE_PERSON_ROLE_LABEL,
  DOC_LABEL,
  type CaseView,
  type DocKind,
  type DocSignature,
} from "@/lib/types";

export interface NteSignatory {
  key: string;
  label: string;
  name: string;
  role: string;
  sig: DocSignature | null;
  dateSigned: string | null;
  muted?: boolean;
}

type DocApproval = {
  byLabel: string;
  /** Real name and position of the approver who decided; byLabel may read "You". */
  byName?: string;
  byPosition?: string;
  at: string;
  decision: "approved" | "rejected";
  remarks: string;
  signature: DocSignature | null;
};

/** The approver who decided a notice signs it (H-021); before a decision the line stays blank. */
function approverNameOf(approval: DocApproval | null | undefined): string {
  if (!approval) return "";
  return (
    approval.byName ||
    (approval.byLabel !== "You" ? approval.byLabel : approval.signature?.name) ||
    approval.byLabel
  );
}

/**
 * Builds the ordered list of NTE signatories from the case and document state.
 * Only roles with people present in the case are included, one entry per person.
 */
export function buildNteSignatories({
  caseView,
  fields,
  signature,
  approval,
}: {
  caseView?: CaseView | null;
  fields: Record<string, string>;
  signature?: DocSignature | null;
  approval?: DocApproval | null;
}): NteSignatory[] {
  const f = (k: string) => fields[k]?.trim() ?? "";
  const list: NteSignatory[] = [];

  if (caseView?.reporter) {
    list.push({
      key: `reporter-${caseView.reporter.id}`,
      label: "Reporter",
      name: caseView.reporter.name,
      role: "Reporter",
      sig: null,
      dateSigned: null,
    });
  }

  const seenReportedIds = new Set<string>();
  if (caseView?.accused) {
    seenReportedIds.add(caseView.accused.id);
    list.push({
      key: `accused-${caseView.accused.id}`,
      label: "Reported employee",
      name: caseView.accused.name,
      role: "Reported employee",
      sig: null,
      dateSigned: null,
    });
  }
  for (const [i, person] of (caseView?.people ?? []).entries()) {
    if (person.role !== "co_respondent") continue;
    if (person.employeeId && seenReportedIds.has(person.employeeId)) continue;
    if (person.employeeId) seenReportedIds.add(person.employeeId);
    list.push({
      key: `co-respondent-${person.employeeId ?? i}`,
      label: "Reported employee",
      name: person.name,
      role: "Reported employee (Co-respondent)",
      sig: null,
      dateSigned: null,
    });
  }

  const otherPeople = (caseView?.people ?? []).filter(
    (p) => p.role === "affected" || p.role === "other",
  );
  if (otherPeople.length > 0) {
    for (const [i, person] of otherPeople.entries()) {
      const role =
        person.role === "other"
          ? person.roleOther.trim() || "Other person involved"
          : CASE_PERSON_ROLE_LABEL[person.role];
      list.push({
        key: `other-${person.employeeId ?? i}`,
        label: "Other person involved",
        name: person.name,
        role,
        sig: null,
        dateSigned: null,
      });
    }
  } else if ((caseView?.people?.length ?? 0) === 0 && (caseView?.involved?.length ?? 0) > 0) {
    for (const person of caseView!.involved) {
      if (seenReportedIds.has(person.id)) continue;
      list.push({
        key: `involved-${person.id}`,
        label: "Other person involved",
        name: person.name,
        role: person.position || "Person involved",
        sig: null,
        dateSigned: null,
      });
    }
  }

  for (const [i, person] of (caseView?.people ?? []).entries()) {
    if (person.role !== "witness") continue;
    list.push({
      key: `witness-${person.employeeId ?? i}`,
      label: "Witness",
      name: person.name,
      role: "Witness",
      sig: null,
      dateSigned: null,
    });
  }

  const hrName = f("from") || caseView?.assignedHr?.name || "";
  if (hrName || signature) {
    list.push({
      key: `hr-${caseView?.assignedHr?.id ?? "author"}`,
      label: "Issued by (HR)",
      name: hrName,
      role: f("fromPosition") || caseView?.assignedHr?.position || "HR",
      sig: signature ?? null,
      dateSigned: signature?.signedAt ? formatDocDate(signature.signedAt) : null,
    });
  }

  if (approval || caseView) {
    // The approver who decided this notice signs it (H-021); before that the line stays blank.
    const approverName = approverNameOf(approval);
    const approverDate = approval?.signature?.signedAt
      ? formatDocDate(approval.signature.signedAt)
      : approval
        ? formatDocDate(approval.at)
        : null;
    list.push({
      key: "approver",
      label:
        approval?.decision === "rejected" ? "Returned by (Approver)" : "Approved by (Approver)",
      name: approverName,
      role: approval?.byPosition || "Approver",
      sig: approval?.signature ?? null,
      dateSigned: approverDate,
      muted: !approval,
    });
  }

  return list;
}

/**
 * A notice rendered as a printed page (letterhead, memo block, body, signatures).
 * Used read-only in the case workspace and, in Module 6, as the live preview
 * beside the editor, so what you see is what prints.
 */
export function DocumentSheet({
  kind,
  fields,
  signature,
  approval,
  caseView,
  paperSize = DEFAULT_PAPER_SIZE,
  className,
  editable = false,
  onFieldChange,
  requiredKeys = [],
  tried = false,
  violationOptions = [],
  onViolationsChange,
  popoverBoundary,
}: {
  kind: DocKind;
  fields: Record<string, string>;
  signature?: DocSignature | null;
  approval?: DocApproval | null;
  caseView?: CaseView | null;
  paperSize?: PaperSize;
  className?: string;
  editable?: boolean;
  onFieldChange?: (key: string, value: string) => void;
  requiredKeys?: string[];
  tried?: boolean;
  violationOptions?: Array<{ value: string; label: string; description: string }>;
  onViolationsChange?: (violations: NodViolation[]) => void;
  popoverBoundary?: Element | null;
}) {
  const f = (k: string) => fields[k]?.trim() ?? "";
  const specificFacts =
    fields["specificFacts"] === undefined ? f("allegations") : f("specificFacts");
  const defs = DOC_FIELDS[kind];
  const meta = defs.filter((d) => ["to", "from", "date", "caseCode", "subject"].includes(d.key));
  const body = defs.filter(
    (d) =>
      !["to", "toPosition", "from", "fromPosition", "date", "caseCode", "subject"].includes(
        d.key,
      ) && !d.internal,
  );
  const withPos = (k: string) => [f(k), f(`${k}Position`)].filter(Boolean).join(", ");
  const nteSignatories =
    kind === "nte"
      ? buildNteSignatories({
          fields,
          ...(caseView === undefined ? {} : { caseView }),
          ...(signature === undefined ? {} : { signature }),
          ...(approval === undefined ? {} : { approval }),
        })
      : null;
  const paper = PAPER_SIZES[paperSize];
  const approverDisplayName = approverNameOf(approval);

  if (kind === "nte" || kind === "nod") {
    const isNte = kind === "nte";
    const dateIssued = formatDocDate(f("date")) || "—";
    const positionDisplay = caseView?.accused?.position || f("toPosition") || "—";
    const deptDisplay = caseView?.department || "—";
    const empIdDisplay = caseView?.accused?.userCode || "—";
    const parsedViolations = parseNodViolations(f("violations"));
    const nodViolations = editable
      ? parsedViolations
      : parsedViolations.filter(
          (violation) => violation.article.trim() || violation.description.trim(),
        );
    const incidentDates = caseView
      ? caseView.incidentDateUnknown
        ? "a date the reporter does not remember"
        : caseView.incidentDateTo
          ? `${formatDocDate(caseView.incidentDate)} – ${formatDocDate(caseView.incidentDateTo)}`
          : formatDocDate(caseView.incidentDate)
      : "";
    const involvedNames = caseView
      ? [
          ...(caseView.people ?? []).map((p) => p.name),
          ...((caseView.people?.length ?? 0) === 0
            ? (caseView.involved ?? []).map((p) => p.name)
            : []),
        ].filter(Boolean)
      : [];

    return (
      <article
        className={cn(
          "doc-sheet mx-auto w-full overflow-hidden rounded-lg bg-white text-[#0F2340] shadow-[0_2px_14px_rgb(15_35_64/0.12)] print:min-h-0! print:rounded-none",
          className,
        )}
        style={{
          fontFamily: "'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif",
          maxWidth: `${paper.widthPx}px`,
          minHeight: `${paper.minHeightPx}px`,
        }}
      >
        <header className="flex flex-wrap items-center justify-between gap-4 bg-[#6BA9F3] px-[6%] py-5 text-[#0F2340]">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#0F2340]/85">
              Corporate Human Resources
            </p>
            <h2 className="mt-0.5 text-[22px] font-bold leading-tight">{DOC_LABEL[kind]}</h2>
            <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.08em] text-[#0F2340]/85">
              {isNte
                ? "Administrative Due Process — Written Explanation Required"
                : "Administrative Action"}
            </p>
          </div>
          <div className="text-right">
            <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#0F2340]/85">
              {isNte ? "Reference No." : "Reference Number"}
            </p>
            <p className="mt-1 inline-block rounded-md bg-white/90 px-3 py-1 font-mono text-xs font-semibold text-[#0F2340]">
              {f("caseCode") || "—"}
            </p>
            <p className="mt-1 text-[11px] font-medium text-[#0F2340]">
              {isNte ? "Date Issued:" : "Issued:"}{" "}
              {editable ? (
                <input
                  type="date"
                  value={f("date")}
                  onChange={(event) => onFieldChange?.("date", event.target.value)}
                  aria-invalid={(tried && requiredKeys.includes("date") && !f("date")) || undefined}
                  className={cn(
                    "doc-date-input rounded bg-white/80 px-1 py-0.5",
                    tried && requiredKeys.includes("date") && !f("date") && "doc-required-empty",
                  )}
                />
              ) : (
                dateIssued
              )}
            </p>
          </div>
        </header>

        <div className="space-y-4 px-[6%] py-5">
          <div className="overflow-hidden rounded-lg border border-[#D6E4F0]">
            <table className="w-full border-collapse text-[12px] leading-5">
              <tbody>
                <tr className="border-b border-[#D6E4F0]">
                  <td className="w-[18%] bg-[#F7FAFD] px-3 py-2 font-semibold text-[#334763]">
                    {isNte ? "Full Name" : "To:"}
                  </td>
                  <td colSpan={3} className="px-3 py-2 font-bold">
                    <InlineEdit
                      editable={editable}
                      value={f("to")}
                      placeholder="Click to add recipient"
                      invalid={tried && requiredKeys.includes("to") && !f("to")}
                      onChange={(value) => onFieldChange?.("to", value)}
                    />
                  </td>
                </tr>
                <tr className="border-b border-[#D6E4F0]">
                  <td className="bg-[#F7FAFD] px-3 py-2 font-semibold text-[#334763]">
                    Date of Notice:
                  </td>
                  <td colSpan={3} className="px-3 py-2">
                    {dateIssued}
                  </td>
                </tr>
                <tr className="border-b border-[#D6E4F0]">
                  <td className="bg-[#F7FAFD] px-3 py-2 font-semibold text-[#334763]">Position</td>
                  <td className="w-[32%] px-3 py-2">{positionDisplay || "—"}</td>
                  <td className="w-[20%] border-l border-[#D6E4F0] bg-[#F7FAFD] px-3 py-2 font-semibold text-[#334763]">
                    Department / Branch
                  </td>
                  <td className="w-[30%] px-3 py-2">{deptDisplay}</td>
                </tr>
                <tr className={f("subject") ? "border-b border-[#D6E4F0]" : undefined}>
                  <td className="bg-[#F7FAFD] px-3 py-2 font-semibold text-[#334763]">
                    Employee ID
                  </td>
                  <td className="px-3 py-2">{empIdDisplay}</td>
                  <td className="border-l border-[#D6E4F0] bg-[#F7FAFD] px-3 py-2 font-semibold text-[#334763]">
                    {isNte ? "Case no." : "Employment Status"}
                  </td>
                  <td className="px-3 py-2">
                    {isNte ? (
                      f("caseCode") || "—"
                    ) : editable ? (
                      <InlineEdit
                        editable
                        value={f("employmentStatus")}
                        placeholder="Click to add employment status"
                        invalid={
                          tried &&
                          requiredKeys.includes("employmentStatus") &&
                          !f("employmentStatus")
                        }
                        onChange={(value) => onFieldChange?.("employmentStatus", value)}
                      />
                    ) : (
                      f("employmentStatus") || "—"
                    )}
                  </td>
                </tr>
                {f("subject") && (
                  <tr>
                    <td className="bg-[#F7FAFD] px-3 py-2 font-semibold text-[#334763]">Subject</td>
                    <td colSpan={3} className="px-3 py-2">
                      <InlineEdit
                        editable={editable}
                        value={f("subject")}
                        placeholder="Click to add subject"
                        invalid={tried && requiredKeys.includes("subject") && !f("subject")}
                        onChange={(value) => onFieldChange?.("subject", value)}
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {isNte ? (
            <>
              <DocSectionCard title="Statement of Purpose">
                <p className="whitespace-pre-wrap text-[#22354F]">
                  This notice informs you of the reported allegations and gives you an opportunity
                  to explain your side before any decision is made. It is not a finding of
                  wrongdoing or a disciplinary decision.
                </p>
              </DocSectionCard>

              <DocSectionCard title="Detailed Description of the Incident">
                {caseView && (
                  <div className="mb-3 overflow-hidden rounded-lg border border-[#D6E4F0]">
                    <table className="w-full border-collapse text-[12px] leading-5">
                      <tbody>
                        <tr className="border-b border-[#D6E4F0]">
                          <td className="w-[28%] bg-[#F7FAFD] px-3 py-1.5 font-semibold text-[#334763]">
                            Date(s) of Incident
                          </td>
                          <td className="px-3 py-1.5">{incidentDates || "—"}</td>
                        </tr>
                        <tr className="border-b border-[#D6E4F0]">
                          <td className="bg-[#F7FAFD] px-3 py-1.5 font-semibold text-[#334763]">
                            Time of Incident
                          </td>
                          <td className="px-3 py-1.5">
                            {editable ? (
                              <InlineEdit
                                editable
                                value={f("timeOfIncident")}
                                placeholder="Enter the time or note if it is unknown"
                                onChange={(value) => onFieldChange?.("timeOfIncident", value)}
                              />
                            ) : (
                              f("timeOfIncident") || "Not specified"
                            )}
                          </td>
                        </tr>
                        <tr className="border-b border-[#D6E4F0]">
                          <td className="bg-[#F7FAFD] px-3 py-1.5 font-semibold text-[#334763]">
                            Place of Incident
                          </td>
                          <td className="px-3 py-1.5">{caseView.location || "—"}</td>
                        </tr>
                        <tr>
                          <td className="bg-[#F7FAFD] px-3 py-1.5 font-semibold text-[#334763]">
                            Persons Involved
                          </td>
                          <td className="px-3 py-1.5">
                            {involvedNames.length > 0 ? involvedNames.join(", ") : f("to") || "—"}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}
                <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#334763]">
                  Incident Narrative — Background, Sequence, and Context
                </p>
                <div className="rounded-lg bg-[#F5F9FE] p-3 whitespace-pre-wrap">
                  <InlineEdit
                    editable={editable}
                    value={f("allegations")}
                    placeholder="Click to add allegations"
                    emptyText="Not specified"
                    invalid={tried && requiredKeys.includes("allegations") && !f("allegations")}
                    multiline
                    onChange={(value) => onFieldChange?.("allegations", value)}
                  />
                </div>
              </DocSectionCard>

              <DocSectionCard title="Alleged Violations — Code of Conduct & Discipline">
                <div className="overflow-hidden rounded-lg border border-[#D6E4F0]">
                  <table className="w-full border-collapse text-[12px] leading-5">
                    <thead className="bg-[#F7FAFD] text-left text-[10px] font-bold uppercase tracking-[0.06em] text-[#334763]">
                      <tr>
                        <th className="border-r border-[#D6E4F0] px-3 py-2">Alleged violation</th>
                        <th className="border-r border-[#D6E4F0] px-3 py-2">
                          Specific facts and details
                        </th>
                        <th className="px-3 py-2">Applicable rule or provision</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-t border-[#D6E4F0] align-top">
                        <td className="border-r border-[#D6E4F0] px-3 py-2">
                          {[caseView?.category, caseView?.subcategory]
                            .filter(Boolean)
                            .join(" — ") || "—"}
                        </td>
                        <td className="border-r border-[#D6E4F0] px-3 py-2">
                          <InlineEdit
                            editable={editable}
                            value={specificFacts}
                            placeholder="Describe the specific acts alleged"
                            emptyText="Not specified"
                            multiline
                            onChange={(value) => onFieldChange?.("specificFacts", value)}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <InlineEdit
                            editable={editable}
                            value={f("policy")}
                            placeholder="Add the relevant Code of Conduct provision"
                            invalid={tried && requiredKeys.includes("policy") && !f("policy")}
                            multiline
                            onChange={(value) => onFieldChange?.("policy", value)}
                          />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </DocSectionCard>

              <DocSectionCard title="Supporting Evidence on Record">
                <p className="mb-2 text-[12px] text-[#4B5E78]">
                  List the relevant records or materials on file that support the allegations. If
                  none are being relied on, state that here.
                </p>
                <div className="whitespace-pre-wrap">
                  {editable ? (
                    <InlineEdit
                      editable
                      value={f("supportingEvidence")}
                      placeholder="List the supporting evidence, or state none"
                      multiline
                      onChange={(value) => onFieldChange?.("supportingEvidence", value)}
                    />
                  ) : (
                    f("supportingEvidence") || "No supporting evidence is listed in this notice."
                  )}
                </div>
              </DocSectionCard>

              <DocSectionCard title="Notice of Possible Disciplinary Action">
                <p className="whitespace-pre-wrap text-[#22354F]">
                  If the allegations are substantiated after review, disciplinary action may be
                  considered in accordance with applicable company policies. No disciplinary
                  decision has been made at this stage.
                </p>
              </DocSectionCard>

              <DocSectionCard title="Opportunity to Be Heard">
                <div className="whitespace-pre-wrap">
                  <InlineEdit
                    editable={editable}
                    value={f("instructions")}
                    placeholder="Click to add instructions"
                    invalid={tried && requiredKeys.includes("instructions") && !f("instructions")}
                    multiline
                    onChange={(value) => onFieldChange?.("instructions", value)}
                  />
                </div>
              </DocSectionCard>

              <DocSectionCard title="Closing Statement">
                <p className="whitespace-pre-wrap text-[#22354F]">
                  We encourage you to provide a complete response and any relevant documents by the
                  deadline stated above. Please direct your response or questions to HR.
                </p>
              </DocSectionCard>

              {nteSignatories && (
                <footer className="pt-4">
                  <h3 className="mb-3 break-after-avoid text-[11px] font-bold uppercase tracking-[0.08em] text-[#0F2340]">
                    Signatories
                  </h3>
                  <div className="grid grid-cols-2 gap-x-8 gap-y-6 text-[12px] print:flex print:flex-wrap">
                    {nteSignatories.map((s) => (
                      <SignatureBlock
                        key={s.key}
                        label={s.label}
                        name={s.name}
                        role={s.role}
                        sig={s.sig}
                        dateSigned={s.dateSigned}
                        showDateLine
                        muted={s.muted ?? false}
                        className="print:w-[calc(50%-1rem)]"
                      />
                    ))}
                  </div>
                </footer>
              )}

              <section className="break-inside-avoid border-t border-[#D6E4F0] pt-4 text-[11.5px] leading-5">
                <h3 className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#0F2340]">
                  Employee Acknowledgment — Received Copy
                </h3>
                <p className="mt-1.5 text-[#22354F]">
                  I hereby acknowledge receipt of this Notice to Explain. I understand that by
                  signing below I am acknowledging receipt only and not admitting to any of the
                  allegations.
                </p>
                <div className="mt-4 grid grid-cols-3 gap-4">
                  <div>
                    <p className="text-[11px] text-[#4B5E78]">
                      Employee Signature over Printed Name
                    </p>
                    <div className="h-9 border-b border-[#B6C7DA]" />
                    <p className="mt-1 font-bold italic">{f("to") || "\u00A0"}</p>
                    <p className="text-[11px] text-[#4B5E78]">Employee</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#4B5E78]">Date Received</p>
                    <div className="h-9 border-b border-[#B6C7DA]" />
                  </div>
                  <div>
                    <p className="text-[11px] text-[#4B5E78]">Remarks</p>
                    <div className="mt-1 h-8 rounded-md border border-dashed border-[#C9DAEA]" />
                  </div>
                </div>
                <p className="mt-3 text-[11px] italic text-[#4B5E78]">
                  Note: If the employee refuses to receive or sign this notice, a notation shall be
                  made by the HR representative and witnessed by at least one (1) other management
                  representative. The NTE shall be deemed duly served.
                </p>
              </section>
            </>
          ) : (
            <>
              <DocSectionCard title="Statement of Purpose">
                <p className="whitespace-pre-wrap">
                  <InlineEdit
                    editable={editable}
                    value={f("purpose")}
                    placeholder="Click to add statement of purpose"
                    multiline
                    onChange={(value) => onFieldChange?.("purpose", value)}
                  />
                </p>
              </DocSectionCard>

              <DocSectionCard title="Findings & Investigation Results">
                <p className="whitespace-pre-wrap">
                  <InlineEdit
                    editable={editable}
                    value={f("findings")}
                    placeholder="Click to add findings"
                    emptyText="Not specified"
                    invalid={tried && requiredKeys.includes("findings") && !f("findings")}
                    multiline
                    onChange={(value) => onFieldChange?.("findings", value)}
                  />
                </p>
              </DocSectionCard>

              <DocSectionCard title="Code of Conduct Violations">
                {nodViolations.length > 0 ? (
                  <div className="space-y-2">
                    <div className="overflow-hidden rounded-lg border border-[#D6E4F0]">
                      <table className="w-full border-collapse text-[12px] leading-5">
                        <thead className="bg-[#F5F9FE] text-left text-[10px] font-bold uppercase tracking-[0.06em] text-[#334763]">
                          <tr>
                            <th className="w-[28%] border-r border-[#D6E4F0] px-3 py-2">
                              Code / Section
                            </th>
                            <th className="px-3 py-2">Description</th>
                            {editable && <th className="no-print w-10" />}
                          </tr>
                        </thead>
                        <tbody>
                          {nodViolations.map((violation, index) => (
                            <tr
                              key={`${violation.article}-${index}`}
                              className="border-t border-[#D6E4F0]"
                            >
                              <td className="border-r border-[#D6E4F0] px-3 py-2">
                                {editable ? (
                                  <PillSelect
                                    ariaLabel={`Violation ${index + 1} code or section`}
                                    {...(popoverBoundary
                                      ? { collisionBoundary: popoverBoundary }
                                      : {})}
                                    value={violation.article}
                                    selectedLabel={violation.article || undefined}
                                    showFullOptionLabels
                                    placeholder="Choose section"
                                    onChange={(article) => {
                                      if (
                                        nodViolations.some(
                                          (item, itemIndex) =>
                                            itemIndex !== index && item.article === article,
                                        )
                                      )
                                        return;
                                      const selected = violationOptions.find(
                                        (option) => option.value === article,
                                      );
                                      const next = [...nodViolations];
                                      next[index] = {
                                        article,
                                        description:
                                          selected?.description || next[index]?.description || "",
                                      };
                                      onViolationsChange?.(next);
                                    }}
                                    options={violationOptions.map((option) => ({
                                      value: option.value,
                                      label: option.label,
                                      disabled: nodViolations.some(
                                        (item, itemIndex) =>
                                          itemIndex !== index && item.article === option.value,
                                      ),
                                    }))}
                                    className="h-9 w-full min-w-44 rounded-lg border-[#D6E4F0] bg-white px-2 py-1 text-[12px]"
                                  />
                                ) : (
                                  violation.article || "—"
                                )}
                              </td>
                              <td className="px-3 py-2">
                                {editable ? (
                                  <textarea
                                    value={violation.description}
                                    onChange={(event) => {
                                      const next = [...nodViolations];
                                      next[index] = {
                                        article: next[index]?.article || "",
                                        description: event.target.value,
                                      };
                                      onViolationsChange?.(next);
                                    }}
                                    placeholder="Click to add violation description"
                                    className="doc-textarea w-full resize-none rounded border border-transparent p-1 leading-5 outline-none"
                                  />
                                ) : (
                                  violation.description || "—"
                                )}
                              </td>
                              {editable && (
                                <td className="no-print px-1 py-1">
                                  <button
                                    type="button"
                                    aria-label={`Remove violation ${index + 1}`}
                                    onClick={() =>
                                      onViolationsChange?.(
                                        nodViolations.filter((_, itemIndex) => itemIndex !== index),
                                      )
                                    }
                                    className="flex size-8 items-center justify-center rounded-md text-[#60748D] hover:bg-[#FDECEC] hover:text-destructive"
                                  >
                                    <Trash2 className="size-4" />
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {editable && (
                      <button
                        type="button"
                        className="rounded-lg border border-[#D6E4F0] bg-[#F5F9FE] px-3 py-1.5 text-xs font-semibold text-[#1D6FB8] hover:bg-[#ECF4FC]"
                        onClick={() =>
                          onViolationsChange?.([...nodViolations, { article: "", description: "" }])
                        }
                      >
                        + Add violation
                      </button>
                    )}
                  </div>
                ) : editable ? (
                  <div className="space-y-2">
                    <p className="italic text-[#9AA8BA]">No violations recorded.</p>
                    <button
                      type="button"
                      className="rounded-lg border border-[#D6E4F0] bg-[#F5F9FE] px-3 py-1.5 text-xs font-semibold text-[#1D6FB8] hover:bg-[#ECF4FC]"
                      onClick={() => onViolationsChange?.([{ article: "", description: "" }])}
                    >
                      + Add violation
                    </button>
                  </div>
                ) : (
                  <p className="italic text-[#9AA8BA]">No violations recorded.</p>
                )}
              </DocSectionCard>

              <DocSectionCard title="Disciplinary Action / Decision">
                {editable ? (
                  <PillSelect
                    ariaLabel="Decision or penalty"
                    {...(popoverBoundary ? { collisionBoundary: popoverBoundary } : {})}
                    value={f("penalty")}
                    placeholder="Choose decision / penalty"
                    invalid={tried && requiredKeys.includes("penalty") && !f("penalty")}
                    onChange={(value) => onFieldChange?.("penalty", value)}
                    options={PENALTIES.map((penalty) => ({ value: penalty, label: penalty }))}
                    className={cn(
                      "h-10 w-full rounded-lg border-[#D6E4F0] bg-[#F5F9FE] px-3 py-2 text-[12.5px] font-semibold",
                      tried &&
                        requiredKeys.includes("penalty") &&
                        !f("penalty") &&
                        "doc-required-empty",
                    )}
                  />
                ) : (
                  <p className="font-semibold whitespace-pre-wrap">
                    {f("penalty") || (
                      <span className="italic font-normal text-[#9AA8BA]">Not filled in yet.</span>
                    )}
                  </p>
                )}
              </DocSectionCard>

              <DocSectionCard title="Effectivity">
                {editable ? (
                  <EffectivityEdit
                    value={f("effectivity")}
                    penalty={f("penalty")}
                    popoverBoundary={popoverBoundary ?? null}
                    invalid={
                      tried &&
                      requiredKeys.includes("effectivity") &&
                      !isValidEffectivity(f("effectivity"), f("penalty"))
                    }
                    onChange={(value) => onFieldChange?.("effectivity", value)}
                  />
                ) : (
                  <p className="whitespace-pre-wrap">
                    {formatEffectivity(f("effectivity"), f("penalty")) || (
                      <span className="italic text-[#9AA8BA]">Not filled in yet.</span>
                    )}
                  </p>
                )}
              </DocSectionCard>

              <footer className="break-inside-avoid pt-3">
                <h3 className="mb-3 text-[11px] font-bold uppercase tracking-[0.08em] text-[#0F2340]">
                  Approved By
                </h3>
                <div className="grid grid-cols-2 gap-8 text-[12px]">
                  <SignatureBlock
                    label="Prepared by"
                    name={f("from")}
                    role={f("fromPosition") || "HR Department"}
                    sig={signature ?? null}
                    dateSigned={signature?.signedAt ? formatDocDate(signature.signedAt) : null}
                    showDateLine={!!signature}
                  />
                  <SignatureBlock
                    label={
                      approval?.decision === "rejected"
                        ? "Returned Management"
                        : "Approved Management"
                    }
                    name={approval ? approverDisplayName : ""}
                    role={approval ? formatDocDate(approval.at) : "Pending approval"}
                    sig={approval?.signature ?? null}
                    muted={!approval}
                  />
                </div>
              </footer>

              <section className="break-inside-avoid border-t border-[#D6E4F0] pt-4 text-[11.5px] leading-5">
                <h3 className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#0F2340]">
                  Employee Acknowledgment
                </h3>
                <p className="mt-1.5 text-[#22354F]">
                  I hereby acknowledge receipt of this Notice of Decision. I understand its contents
                  and constraints.
                </p>
                <div className="mt-4 grid grid-cols-3 gap-4">
                  <div>
                    <p className="text-[11px] text-[#4B5E78]">
                      Employee Signature over Printed Name
                    </p>
                    <div className="h-9 border-b border-[#B6C7DA]" />
                    <p className="mt-1 font-bold italic">{f("to") || "\u00A0"}</p>
                    <p className="text-[11px] text-[#4B5E78]">Employee</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-[#4B5E78]">Date Received</p>
                    <div className="h-9 border-b border-[#B6C7DA]" />
                  </div>
                  <div>
                    <p className="text-[11px] text-[#4B5E78]">Remarks</p>
                    <div className="mt-1 h-8 rounded-md border border-dashed border-[#C9DAEA]" />
                  </div>
                </div>
              </section>
            </>
          )}
        </div>
      </article>
    );
  }

  return (
    <article
      className={cn(
        "doc-sheet mx-auto w-full bg-white text-[#0F2340] shadow-[0_2px_14px_rgb(15_35_64/0.12)] print:min-h-0!",
        className,
      )}
      style={{
        fontFamily: "Georgia, 'Times New Roman', serif",
        maxWidth: `${paper.widthPx}px`,
        minHeight: `${paper.minHeightPx}px`,
      }}
    >
      <div className="px-[7%] py-[6%]">
        <header className="flex items-center gap-3 border-b-2 border-[#1D6FB8] pb-3">
          <HearMark className="size-10" />
          <div className="min-w-0" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            <p className="text-sm font-bold leading-tight">{ORG_NAME}</p>
            <p className="text-[11px] leading-tight text-[#4B5E78]">{ORG_ADDRESS}</p>
          </div>
        </header>

        <h2 className="mt-6 text-center text-lg font-bold uppercase tracking-[0.08em]">
          {DOC_LABEL[kind]}
        </h2>

        <table className="mt-5 w-full text-[13px] leading-6">
          <tbody>
            {meta.map((d) => (
              <tr key={d.key} className="align-top">
                <td className="w-24 pr-3 font-bold">{d.label}:</td>
                <td>
                  {d.key === "date" && editable ? (
                    <input
                      type="date"
                      value={f("date")}
                      onChange={(event) => onFieldChange?.("date", event.target.value)}
                      className="doc-date-input rounded border border-[#D6E4F0] px-2 py-1"
                    />
                  ) : d.key === "to" || d.key === "from" ? (
                    editable ? (
                      <InlineEdit
                        editable
                        value={f(d.key)}
                        placeholder={`Click to add ${d.label.toLowerCase()}`}
                        invalid={tried && requiredKeys.includes(d.key) && !f(d.key)}
                        onChange={(value) => onFieldChange?.(d.key, value)}
                      />
                    ) : (
                      withPos(d.key)
                    )
                  ) : d.key === "date" ? (
                    formatDocDate(f("date"))
                  ) : editable ? (
                    <InlineEdit
                      editable
                      value={f(d.key)}
                      placeholder={`Click to add ${d.label.toLowerCase()}`}
                      invalid={tried && requiredKeys.includes(d.key) && !f(d.key)}
                      multiline={d.multiline ?? false}
                      onChange={(value) => onFieldChange?.(d.key, value)}
                    />
                  ) : (
                    f(d.key) || <span className="text-[#9AA8BA]">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <hr className="my-4 border-[#D6E4F0]" />

        <div className="space-y-4 text-[13.5px] leading-7">
          {body.map((d) => (
            <section key={d.key}>
              {kind !== "explanation" && (
                <h3 className="text-[12px] font-bold uppercase tracking-wider text-[#1D6FB8]">
                  {d.label}
                </h3>
              )}
              <p className="whitespace-pre-wrap">
                {editable ? (
                  <InlineEdit
                    editable
                    value={f(d.key)}
                    placeholder={`Click to add ${d.label.toLowerCase()}`}
                    invalid={tried && requiredKeys.includes(d.key) && !f(d.key)}
                    multiline
                    onChange={(value) => onFieldChange?.(d.key, value)}
                  />
                ) : (
                  (d.key === "effectivity"
                    ? formatEffectivity(f(d.key), f("penalty"))
                    : f(d.key)) || <span className="italic text-[#9AA8BA]">Not filled in yet.</span>
                )}
              </p>
            </section>
          ))}
        </div>

        {nteSignatories ? (
          <footer className="mt-10">
            <h3 className="mb-4 break-after-avoid text-[12px] font-bold uppercase tracking-wider text-[#1D6FB8]">
              Signatories
            </h3>
            <div className="grid grid-cols-2 gap-x-8 gap-y-6 text-[12.5px] print:flex print:flex-wrap">
              {nteSignatories.map((s) => (
                <SignatureBlock
                  key={s.key}
                  label={s.label}
                  name={s.name}
                  role={s.role}
                  sig={s.sig}
                  dateSigned={s.dateSigned}
                  showDateLine
                  muted={s.muted ?? false}
                  className="print:w-[calc(50%-1rem)]"
                />
              ))}
            </div>
          </footer>
        ) : (
          <footer className="mt-10 grid grid-cols-2 gap-8 text-[12.5px]">
            <SignatureBlock
              label={kind === "explanation" ? "Respectfully submitted" : "Issued by"}
              name={f("from")}
              role={f("fromPosition")}
              sig={signature ?? null}
            />
            {kind !== "explanation" && (
              <SignatureBlock
                label={approval?.decision === "rejected" ? "Returned by" : "Approved by"}
                name={approval ? approverDisplayName : ""}
                role={approval ? formatDocDate(approval.at) : "Pending approval"}
                sig={approval?.signature ?? null}
                muted={!approval}
              />
            )}
          </footer>
        )}
      </div>
    </article>
  );
}

function SignatureBlock({
  label,
  name,
  role,
  sig,
  dateSigned,
  showDateLine,
  muted,
  className,
}: {
  label: string;
  name: string;
  role: string;
  sig: DocSignature | null;
  dateSigned?: string | null;
  showDateLine?: boolean;
  muted?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("break-inside-avoid", muted && "opacity-60", className)}>
      <p className="text-[#4B5E78]">{label}:</p>
      <div className="flex h-14 items-end">
        {sig?.image ? (
          <img
            src={sig.image}
            alt={`Signature of ${sig.name}`}
            className="max-h-14 max-w-[180px] object-contain"
          />
        ) : null}
      </div>
      <p className="border-t border-[#B6C7DA] pt-1 font-bold italic">{name || "\u00A0"}</p>
      <p className="text-[#4B5E78]">{role}</p>
      {showDateLine && (
        <p className="text-[11px] text-[#4B5E78]">
          {dateSigned ? `Date signed: ${dateSigned}` : "Date signed: ____________"}
        </p>
      )}
    </div>
  );
}

function EffectivityEdit({
  value,
  penalty,
  invalid,
  onChange,
  popoverBoundary,
}: {
  value: string;
  penalty: string;
  invalid?: boolean;
  onChange: (value: string) => void;
  popoverBoundary?: Element | null;
}) {
  const isSuspension = isSuspensionDecision(penalty);
  const range = /^Effective from (.*?) to(?: (.*))?$/.exec(value);
  const mode =
    value === "Effective immediately"
      ? "immediately"
      : value === EFFECTIVE_UPON_RECEIPT
        ? "receipt"
        : value.startsWith("Effective on")
          ? "specific"
          : range
            ? "suspension_range"
            : "";
  const date = mode === "specific" ? value.slice("Effective on".length).trim() : "";
  const startDate = mode === "suspension_range" ? (range?.[1] ?? "") : "";
  const endDate = mode === "suspension_range" ? (range?.[2] ?? "") : "";
  const today = format(new Date(), "yyyy-MM-dd");
  const sentence = isValidEffectivity(value, penalty) ? formatEffectivity(value, penalty) : "";
  const options = [
    { value: "immediately", label: "Effective immediately" },
    { value: "specific", label: "Effective on a specific date" },
    { value: "receipt", label: "Effective upon receipt of this notice" },
    ...(isSuspension ? [{ value: "suspension_range", label: "For suspension: a date range" }] : []),
  ];
  return (
    <div className="space-y-2">
      <div className="no-print flex flex-wrap items-center gap-2">
        <PillSelect
          ariaLabel="Effectivity"
          {...(popoverBoundary ? { collisionBoundary: popoverBoundary } : {})}
          value={mode}
          placeholder="Choose effectivity"
          invalid={invalid}
          onChange={(next) => {
            if (next === "immediately") onChange("Effective immediately");
            else if (next === "specific") onChange("Effective on ");
            else if (next === "receipt") onChange(EFFECTIVE_UPON_RECEIPT);
            else if (next === "suspension_range") onChange("Effective from  to ");
            else onChange("");
          }}
          options={options}
          className={cn(
            "h-10 min-w-56 rounded-lg border-[#D6E4F0] bg-[#F5F9FE] px-3 py-2 text-[12.5px]",
            invalid && "doc-required-empty",
          )}
        />
        {mode === "specific" && (
          <DatePicker
            id="effectivity-date"
            value={date}
            onChange={(nextDate) =>
              onChange(nextDate ? `Effective on ${nextDate}` : "Effective on ")
            }
            ariaLabel="Effectivity date"
            min={today}
            {...(invalid !== undefined ? { invalid } : {})}
            {...(popoverBoundary !== undefined ? { collisionBoundary: popoverBoundary } : {})}
            className="h-10 w-[10.5rem] rounded-md border-[#D6E4F0] px-3 py-2 text-xs"
          />
        )}
        {mode === "suspension_range" && isSuspension && (
          <>
            <label className="flex items-center gap-2 text-xs">
              From
              <DatePicker
                id="suspension-start-date"
                value={startDate}
                onChange={(nextDate) => onChange(`Effective from ${nextDate} to ${endDate}`)}
                ariaLabel="Suspension start date"
                {...(endDate ? { max: endDate } : {})}
                {...(invalid !== undefined ? { invalid } : {})}
                {...(popoverBoundary !== undefined ? { collisionBoundary: popoverBoundary } : {})}
                className="h-10 w-[10.5rem] rounded-md border-[#D6E4F0] px-3 py-2 text-xs"
              />
            </label>
            <label className="flex items-center gap-2 text-xs">
              To
              <DatePicker
                id="suspension-end-date"
                value={endDate}
                onChange={(nextDate) => onChange(`Effective from ${startDate} to ${nextDate}`)}
                ariaLabel="Suspension end date"
                {...(startDate ? { min: startDate } : {})}
                {...(invalid !== undefined ? { invalid } : {})}
                {...(popoverBoundary !== undefined ? { collisionBoundary: popoverBoundary } : {})}
                className="h-10 w-[10.5rem] rounded-md border-[#D6E4F0] px-3 py-2 text-xs"
              />
            </label>
          </>
        )}
      </div>
      <p aria-live="polite" className="no-print whitespace-pre-wrap text-[12.5px] text-[#0F2340]">
        {sentence || (
          <span className="italic text-[#9AA8BA]">
            Choose an option and complete any required date fields.
          </span>
        )}
      </p>
      <p className="hidden whitespace-pre-wrap print:block">{sentence}</p>
    </div>
  );
}

function InlineEdit({
  editable,
  value,
  placeholder,
  emptyText,
  onChange,
  invalid,
  multiline,
  className,
}: {
  editable: boolean;
  value: string;
  placeholder: string;
  emptyText?: string;
  onChange?: (value: string) => void;
  invalid?: boolean;
  multiline?: boolean;
  className?: string;
}) {
  const editorRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const usesInnerText = typeof editor.innerText === "string";
    const currentText = usesInnerText ? editor.innerText : (editor.textContent ?? "");
    // The sheet shows each field trimmed, so a space or line break left at the end while typing
    // is not a change. Writing the text back would move the cursor to the start of the field.
    if (currentText.trim() !== value.trim()) {
      if (usesInnerText) editor.innerText = value;
      else editor.textContent = value;
    }
  }, [value]);

  if (!editable) {
    return (
      <>
        {value || emptyText || (
          <span className="doc-inline-placeholder italic text-[#9AA8BA]">{placeholder}</span>
        )}
      </>
    );
  }
  return (
    <span
      role="textbox"
      ref={editorRef}
      aria-multiline={multiline || undefined}
      aria-invalid={invalid || undefined}
      contentEditable
      suppressContentEditableWarning
      spellCheck
      data-placeholder={placeholder}
      data-print-empty={emptyText}
      className={cn(
        "doc-inline-edit relative min-h-[1.5em] rounded-[3px] outline-none",
        multiline ? "block min-w-full whitespace-pre-wrap" : "block w-full min-w-[5ch]",
        invalid && "doc-required-empty",
        className,
      )}
      onInput={(event) => onChange?.(event.currentTarget.innerText)}
      onBlur={(event) => onChange?.(event.currentTarget.innerText)}
    />
  );
}

function DocSectionCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="break-inside-avoid overflow-hidden rounded-xl border border-[#D6E4F0] bg-white">
      <h3 className="border-b border-[#D6E4F0] bg-[#F0F6FC] px-4 py-2 text-[11px] font-bold uppercase tracking-[0.08em] text-[#0F2340]">
        {title}
      </h3>
      <div className="px-4 py-3 text-[12.5px] leading-6 text-[#0F2340]">{children}</div>
    </section>
  );
}
