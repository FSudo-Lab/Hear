import { cn } from "@/lib/utils";
import { HearMark } from "@/components/brand/logo";
import {
  DEFAULT_PAPER_SIZE,
  DOC_FIELDS,
  ORG_ADDRESS,
  ORG_NAME,
  PAPER_SIZES,
  parseNodViolations,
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
  at: string;
  decision: "approved" | "rejected";
  remarks: string;
  signature: DocSignature | null;
};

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

  if (approval || caseView?.approver) {
    const approverName =
      caseView?.approver?.name ||
      (approval?.byLabel && approval.byLabel !== "You"
        ? approval.byLabel
        : approval?.signature?.name) ||
      approval?.byLabel ||
      "";
    const approverDate = approval?.signature?.signedAt
      ? formatDocDate(approval.signature.signedAt)
      : approval
        ? formatDocDate(approval.at)
        : null;
    list.push({
      key: `approver-${caseView?.approver?.id ?? "approver"}`,
      label:
        approval?.decision === "rejected" ? "Returned by (Approver)" : "Approved by (Approver)",
      name: approverName,
      role: caseView?.approver?.position || "Approver",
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
}: {
  kind: DocKind;
  fields: Record<string, string>;
  signature?: DocSignature | null;
  approval?: DocApproval | null;
  caseView?: CaseView | null;
  paperSize?: PaperSize;
  className?: string;
}) {
  const f = (k: string) => fields[k]?.trim() ?? "";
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
    kind === "nte" ? buildNteSignatories({ caseView, fields, signature, approval }) : null;
  const paper = PAPER_SIZES[paperSize];
  const approverDisplayName =
    caseView?.approver?.name ||
    (approval?.byLabel && approval.byLabel !== "You"
      ? approval.byLabel
      : approval?.signature?.name) ||
    approval?.byLabel ||
    "";

  if (kind === "nte" || kind === "nod") {
    const isNte = kind === "nte";
    const dateIssued = formatDocDate(f("date")) || "—";
    const positionDisplay = caseView?.accused?.position || f("toPosition") || "—";
    const deptDisplay = caseView?.department || "—";
    const empIdDisplay = caseView?.accused?.userCode || "—";
    const nodViolations = parseNodViolations(f("violations")).filter(
      (violation) => violation.article.trim() || violation.description.trim(),
    );
    const incidentDates = caseView
      ? caseView.incidentDateTo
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
              {isNte ? "Date Issued:" : "Issued:"} {dateIssued}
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
                    {f("to") || "—"}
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
                  <td className="w-[32%] px-3 py-2">{positionDisplay}</td>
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
                    {isNte ? f("caseCode") || "—" : f("employmentStatus") || "—"}
                  </td>
                </tr>
                {f("subject") && (
                  <tr>
                    <td className="bg-[#F7FAFD] px-3 py-2 font-semibold text-[#334763]">Subject</td>
                    <td colSpan={3} className="px-3 py-2">
                      {f("subject")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {isNte ? (
            <>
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
                  Incident Narrative — Background / Assessment / Allegations
                </p>
                <div className="rounded-lg bg-[#F5F9FE] p-3 whitespace-pre-wrap">
                  {f("allegations") || (
                    <span className="italic text-[#9AA8BA]">Not filled in yet.</span>
                  )}
                </div>
              </DocSectionCard>

              <DocSectionCard title="Alleged Violations — Code of Conduct & Discipline">
                <p className="whitespace-pre-wrap">
                  {f("policy") || <span className="italic text-[#9AA8BA]">Not filled in yet.</span>}
                </p>
              </DocSectionCard>

              <DocSectionCard title="Directive to Explain & Deadline">
                <p className="whitespace-pre-wrap">
                  {f("instructions") || (
                    <span className="italic text-[#9AA8BA]">Not filled in yet.</span>
                  )}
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
                        muted={s.muted}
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
                  {f("purpose") || (
                    <span className="italic text-[#9AA8BA]">Not filled in yet.</span>
                  )}
                </p>
              </DocSectionCard>

              <DocSectionCard title="Findings & Investigation Results">
                <p className="whitespace-pre-wrap">
                  {f("findings") || (
                    <span className="italic text-[#9AA8BA]">Not filled in yet.</span>
                  )}
                </p>
              </DocSectionCard>

              <DocSectionCard title="Code of Conduct Violations">
                {nodViolations.length > 0 ? (
                  <div className="overflow-hidden rounded-lg border border-[#D6E4F0]">
                    <table className="w-full border-collapse text-[12px] leading-5">
                      <thead className="bg-[#F5F9FE] text-left text-[10px] font-bold uppercase tracking-[0.06em] text-[#334763]">
                        <tr>
                          <th className="w-[28%] border-r border-[#D6E4F0] px-3 py-2">
                            Code / Section
                          </th>
                          <th className="px-3 py-2">Description</th>
                        </tr>
                      </thead>
                      <tbody>
                        {nodViolations.map((violation, index) => (
                          <tr
                            key={`${violation.article}-${index}`}
                            className="border-t border-[#D6E4F0]"
                          >
                            <td className="border-r border-[#D6E4F0] px-3 py-2">
                              {violation.article || "—"}
                            </td>
                            <td className="px-3 py-2">{violation.description || "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="italic text-[#9AA8BA]">No violations recorded.</p>
                )}
              </DocSectionCard>

              <DocSectionCard title="Disciplinary Action / Decision">
                <p className="font-semibold whitespace-pre-wrap">
                  {f("penalty") || (
                    <span className="italic font-normal text-[#9AA8BA]">Not filled in yet.</span>
                  )}
                </p>
              </DocSectionCard>

              <DocSectionCard title="Effectivity">
                <p className="whitespace-pre-wrap">
                  {formatEffectivity(f("effectivity")) || (
                    <span className="italic text-[#9AA8BA]">Not filled in yet.</span>
                  )}
                </p>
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
                  {d.key === "to" || d.key === "from"
                    ? withPos(d.key)
                    : d.key === "date"
                      ? formatDocDate(f("date"))
                      : f(d.key) || <span className="text-[#9AA8BA]">—</span>}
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
                {(d.key === "effectivity" ? formatEffectivity(f(d.key)) : f(d.key)) || (
                  <span className="italic text-[#9AA8BA]">Not filled in yet.</span>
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
                  muted={s.muted}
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
