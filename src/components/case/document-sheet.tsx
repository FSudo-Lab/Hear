import { cn } from "@/lib/utils";
import { HearMark } from "@/components/brand/logo";
import { DOC_FIELDS, ORG_ADDRESS, ORG_NAME, formatDocDate } from "@/lib/documents";
import { DOC_LABEL, type DocKind, type DocSignature } from "@/lib/types";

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
  className,
}: {
  kind: DocKind;
  fields: Record<string, string>;
  signature?: DocSignature | null;
  approval?: {
    byLabel: string;
    at: string;
    decision: "approved" | "rejected";
    remarks: string;
    signature: DocSignature | null;
  } | null;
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

        <footer className="mt-10 grid gap-8 text-[12.5px] sm:grid-cols-2">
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
        {kind === "nte" && (
          <p className="mt-8 border-t border-dashed border-[#C9DAEA] pt-3 text-[11.5px] text-[#4B5E78]">
            Received by: ______________________ &nbsp; Date: ____________
          </p>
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
  muted,
}: {
  label: string;
  name: string;
  role: string;
  sig: DocSignature | null;
  muted?: boolean;
}) {
  return (
    <div className={cn(muted && "opacity-60")}>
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
      <p className="border-t border-[#0F2340] pt-1 font-bold">{name || " "}</p>
      <p className="text-[#4B5E78]">{role}</p>
    </div>
  );
}
