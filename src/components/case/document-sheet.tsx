import { cn } from "@/lib/utils";
import { HearMark } from "@/components/brand/logo";
import { DOC_FIELDS, ORG_ADDRESS, ORG_NAME, formatDocDate } from "@/lib/documents";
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
    const approverName = approval?.byLabel || caseView?.approver?.name || "";
    const approverDate = approval?.signature?.signedAt
      ? formatDocDate(approval.signature.signedAt)
      : approval
        ? formatDocDate(approval.at)
        : null;
    list.push({
      key: `approver-${caseView?.approver?.id ?? "approver"}`,
      label: approval?.decision === "rejected" ? "Returned by (Approver)" : "Approved by (Approver)",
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
  className,
}: {
  kind: DocKind;
  fields: Record<string, string>;
  signature?: DocSignature | null;
  approval?: DocApproval | null;
  caseView?: CaseView | null;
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
    kind === "nte"
      ? buildNteSignatories({ caseView, fields, signature, approval })
      : null;

  return (
    <article
      className={cn(
        "doc-sheet mx-auto w-full max-w-[820px] bg-white text-[#0F2340] shadow-[0_2px_14px_rgb(15_35_64/0.12)]",
        className,
      )}
      style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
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
                {f(d.key) || <span className="italic text-[#9AA8BA]">Not filled in yet.</span>}
              </p>
            </section>
          ))}
        </div>

        {nteSignatories ? (
          <footer className="mt-10">
            <h3 className="mb-4 text-[12px] font-bold uppercase tracking-wider text-[#1D6FB8]">
              Signatories
            </h3>
            <div className="grid grid-cols-2 gap-x-8 gap-y-6 text-[12.5px]">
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
                name={approval?.byLabel ?? ""}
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
}: {
  label: string;
  name: string;
  role: string;
  sig: DocSignature | null;
  dateSigned?: string | null;
  showDateLine?: boolean;
  muted?: boolean;
}) {
  return (
    <div className={cn("break-inside-avoid", muted && "opacity-60")}>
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
      <p className="border-t border-[#0F2340] pt-1 font-bold">{name || "\u00A0"}</p>
      <p className="text-[#4B5E78]">{role}</p>
      {showDateLine && (
        <p className="text-[11px] text-[#4B5E78]">
          {dateSigned ? `Date signed: ${dateSigned}` : "Date signed: ____________"}
        </p>
      )}
    </div>
  );
}
