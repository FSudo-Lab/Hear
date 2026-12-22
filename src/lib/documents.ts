import type { CaseView, CocSection, DocKind } from "./types";
import { NTE_DEADLINE_DAYS } from "./types";

export const ORG_NAME = "Hear Demo Workplace, Inc.";
export const ORG_ADDRESS = "18F Ayala Tower, Makati City, Metro Manila";

export interface FieldDef {
  key: string;
  label: string;
  multiline?: boolean;
  /** shown in document only, never editable */
  readonly?: boolean;
  options?: string[];
  internal?: boolean; // saved with the doc, not printed
}

export interface NodViolation {
  article: string;
  description: string;
}

export function parseNodViolations(raw: string | undefined): NodViolation[] {
  if (!raw?.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.every(
        (item) =>
          typeof item === "object" &&
          item !== null &&
          "article" in item &&
          typeof item.article === "string" &&
          "description" in item &&
          typeof item.description === "string",
      )
    ) {
      return parsed;
    }
  } catch {
    return [{ article: "", description: raw }];
  }
  return [{ article: "", description: raw }];
}

export const CODE_OF_CONDUCT: { section: string; title: string; text: string }[] = [
  {
    section: "1.1",
    title: "Respect in the workplace",
    text: "Treat colleagues, clients and partners with courtesy. Shouting, name-calling and humiliation in person or in chat are not allowed.",
  },
  {
    section: "1.2",
    title: "Harassment and discrimination",
    text: "Unwelcome conduct based on sex, gender, age, religion, disability, ethnicity or any protected trait is prohibited, consistent with RA 11313 (Safe Spaces Act) and RA 7877.",
  },
  {
    section: "2.1",
    title: "Health and safety",
    text: "Follow safety protocols, report hazards immediately and never disable safety equipment.",
  },
  {
    section: "3.1",
    title: "Honesty and company records",
    text: "Claims, timesheets, receipts and reports must be true and complete. Falsifying company records is a serious offense.",
  },
  {
    section: "3.2",
    title: "Use of company assets",
    text: "Company funds, vehicles, equipment and supplies are for business use only.",
  },
  {
    section: "4.1",
    title: "Conflicts of interest",
    text: "Disclose relationships, vendor interests, gifts or favors that could influence your decisions at work.",
  },
  {
    section: "5.1",
    title: "Confidentiality and data privacy",
    text: "Protect personal and company information in line with RA 10173 (Data Privacy Act). Access only the data your work requires.",
  },
  {
    section: "6.1",
    title: "Attendance and conduct",
    text: "Report to work on time, follow lawful instructions and come to work fit for duty.",
  },
  {
    section: "7.1",
    title: "Non-retaliation",
    text: "No one may be punished for raising a concern in good faith. Retaliation against a reporter or witness is itself a grave offense.",
  },
];

export interface SanctionRow {
  offense: string;
  gravity: "Light" | "Less grave" | "Grave";
  first: string;
  second: string;
  third: string;
}

export const SANCTION_TABLE: SanctionRow[] = [
  {
    offense: "Tardiness or unexcused absence",
    gravity: "Light",
    first: "Verbal warning",
    second: "Written warning",
    third: "1-day suspension",
  },
  {
    offense: "Discourtesy or disrespect",
    gravity: "Light",
    first: "Written warning",
    second: "3-day suspension",
    third: "7-day suspension",
  },
  {
    offense: "Insubordination",
    gravity: "Less grave",
    first: "3-day suspension",
    second: "7-day suspension",
    third: "Dismissal",
  },
  {
    offense: "Safety protocol violation",
    gravity: "Less grave",
    first: "Written warning",
    second: "7-day suspension",
    third: "Dismissal",
  },
  {
    offense: "Undisclosed conflict of interest",
    gravity: "Less grave",
    first: "7-day suspension",
    second: "15-day suspension",
    third: "Dismissal",
  },
  {
    offense: "Confidentiality or data privacy breach",
    gravity: "Grave",
    first: "15-day suspension",
    second: "Dismissal",
    third: "—",
  },
  {
    offense: "Harassment or discrimination",
    gravity: "Grave",
    first: "30-day suspension",
    second: "Dismissal",
    third: "—",
  },
  {
    offense: "Falsification of records or fraud",
    gravity: "Grave",
    first: "Dismissal",
    second: "—",
    third: "—",
  },
  {
    offense: "Retaliation against a reporter or witness",
    gravity: "Grave",
    first: "Dismissal",
    second: "—",
    third: "—",
  },
];

export const PENALTIES = [
  "No violation found — case dismissed",
  "Verbal warning",
  "Written warning",
  "1-day suspension",
  "3-day suspension",
  "7-day suspension",
  "15-day suspension",
  "30-day suspension",
  "Dismissal",
];

export const EFFECTIVE_UPON_RECEIPT = "Effective upon receipt of this notice";

export function isSuspensionDecision(decision: string | undefined) {
  return decision?.toLowerCase().includes("suspension") ?? false;
}

function isIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isValidEffectivity(value: string | undefined, decision?: string) {
  const effectivity = value ?? "";
  if (effectivity === "Effective immediately" || effectivity === EFFECTIVE_UPON_RECEIPT)
    return true;

  const specificDate = /^Effective on (\d{4}-\d{2}-\d{2})$/.exec(effectivity);
  if (specificDate) return isIsoDate(specificDate[1]!);

  const dateRange = /^Effective from (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})$/.exec(effectivity);
  return !!(
    dateRange &&
    isSuspensionDecision(decision) &&
    isIsoDate(dateRange[1]!) &&
    isIsoDate(dateRange[2]!) &&
    dateRange[1]! <= dateRange[2]!
  );
}

export const DOC_FIELDS: Record<DocKind, FieldDef[]> = {
  nte: [
    { key: "to", label: "To" },
    { key: "toPosition", label: "Position" },
    { key: "from", label: "From" },
    { key: "fromPosition", label: "Position" },
    { key: "date", label: "Date" },
    { key: "caseCode", label: "Case no.", readonly: true },
    { key: "subject", label: "Subject" },
    { key: "timeOfIncident", label: "Time of incident" },
    { key: "allegations", label: "Allegations", multiline: true },
    { key: "specificFacts", label: "Specific facts and details", multiline: true },
    {
      key: "policy",
      label: "Policy concerned",
      options: CODE_OF_CONDUCT.map((c) => `Code of Conduct, Section ${c.section} — ${c.title}`),
    },
    { key: "supportingEvidence", label: "Supporting evidence on record", multiline: true },
    { key: "instructions", label: "Instructions", multiline: true },
  ],
  explanation: [
    { key: "to", label: "To" },
    { key: "from", label: "From" },
    { key: "fromPosition", label: "Position" },
    { key: "date", label: "Date" },
    { key: "caseCode", label: "Case no.", readonly: true },
    { key: "subject", label: "Subject" },
    { key: "body", label: "Explanation", multiline: true },
  ],
  nod: [
    { key: "to", label: "To" },
    { key: "toPosition", label: "Position" },
    { key: "from", label: "From" },
    { key: "fromPosition", label: "Position" },
    { key: "date", label: "Date" },
    { key: "caseCode", label: "Case no.", readonly: true },
    { key: "employmentStatus", label: "Employment status" },
    { key: "subject", label: "Subject" },
    { key: "purpose", label: "Statement of purpose", multiline: true },
    { key: "violations", label: "Code of Conduct violations" },
    { key: "findings", label: "Findings", multiline: true },
    { key: "penalty", label: "Decision", options: PENALTIES },
    { key: "effectivity", label: "Effectivity" },
    {
      key: "resolutionSummary",
      label: "Resolution summary (internal, not printed)",
      multiline: true,
      internal: true,
    },
  ],
};

const today = () => new Date().toISOString().slice(0, 10);

export function defaultFields(
  kind: DocKind,
  c: CaseView,
  me: { name: string; position: string },
): Record<string, string> {
  const accused = c.accused;
  const accusedPos = [accused.position, accused.department].filter(Boolean).join(", ");
  // The section the reporter chose when filing (kept even after the Code of Conduct changes).
  const policy = c.policy
    ? `Code of Conduct, Section ${c.policy.number} — ${c.policy.title}`
    : guessPolicy(c.category);
  if (kind === "nte") {
    return {
      to: accused.name,
      toPosition: accused.position,
      from: me.name,
      fromPosition: me.position,
      date: today(),
      caseCode: c.code,
      subject: `Notice to Explain: ${c.category.toLowerCase()} (${c.subcategory.toLowerCase()})`,
      timeOfIncident: "",
      allegations: "",
      specificFacts: "",
      policy,
      supportingEvidence: "",
      instructions: `You are given ${numberWord(NTE_DEADLINE_DAYS)} (${NTE_DEADLINE_DAYS}) calendar days from receipt of this notice to submit a written explanation. Include any relevant information or documents you want considered. If you need clarification or additional time, contact HR before the deadline. No decision has been made; if you do not respond within the deadline, the matter may be decided based on the available information.`,
    };
  }
  if (kind === "explanation") {
    const nte = c.documents.find((d) => d.kind === "nte" && d.status === "approved");
    return {
      to: nte?.fields["from"] ?? "HR Department",
      from: me.name,
      fromPosition: accusedPos,
      date: today(),
      caseCode: c.code,
      subject:
        `Written explanation in reply to the Notice to Explain dated ${nte?.fields["date"] ?? ""}`.trim(),
      body: "",
    };
  }
  const exp = c.documents.find((d) => d.kind === "explanation" && d.status === "submitted");
  const nte = [...c.documents].reverse().find((d) => d.kind === "nte" && d.status === "approved");
  const ntePolicy = nte?.fields["policy"]?.match(/Section\s+(.+?)\s+—\s+(.+)/);
  const defaultViolations = c.policy
    ? [{ article: c.policy.number, description: c.policy.title }]
    : ntePolicy
      ? [{ article: ntePolicy[1]!.trim(), description: ntePolicy[2]!.trim() }]
      : [];
  return {
    to: accused.name,
    toPosition: accused.position,
    from: me.name,
    fromPosition: me.position,
    date: today(),
    caseCode: c.code,
    employmentStatus: "",
    subject: `Notice of Decision: ${c.code}`,
    purpose:
      "This Notice of Decision communicates the findings and decision following review of the incident, evidence, and the employee's explanation.",
    violations: JSON.stringify(defaultViolations),
    findings:
      c.explanationLapsed && !exp
        ? "The employee did not submit a written explanation within the period given in the Notice to Explain. The decision is based on the records available to HR."
        : "",
    penalty: "",
    effectivity: "",
    resolutionSummary: "",
  };
}

export function guessPolicy(category: string): string {
  const map: Record<string, string> = {
    Fraud: "3.1",
    Harassment: "1.2",
    "Safety violation": "2.1",
    "Conflict of interest": "4.1",
    Misconduct: "6.1",
    "Data privacy": "5.1",
  };
  const sec = CODE_OF_CONDUCT.find((c) => c.section === (map[category] ?? "1.1"))!;
  return `Code of Conduct, Section ${sec.section} — ${sec.title}`;
}

function numberWord(n: number) {
  return (
    ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] ??
    String(n)
  );
}

export type PaperSize = "a4" | "letter" | "legal";

export const PAPER_SIZES: Record<
  PaperSize,
  { label: string; cssSize: string; widthPx: number; minHeightPx: number }
> = {
  a4: { label: "A4", cssSize: "A4", widthPx: 794, minHeightPx: 1123 },
  letter: { label: "Letter", cssSize: "letter", widthPx: 816, minHeightPx: 1056 },
  legal: { label: "Legal", cssSize: "legal", widthPx: 816, minHeightPx: 1344 },
};

export const DEFAULT_PAPER_SIZE: PaperSize = "a4";

export function formatDocDate(iso: string) {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? iso + "T00:00:00" : iso);
  return d.toLocaleDateString("en-PH", { year: "numeric", month: "long", day: "numeric" });
}

export function formatEffectivity(raw: string, decision?: string) {
  const v = raw.trim();
  if (!v) return "";
  if (v === "Effective immediately") return "Effective immediately";
  if (v === EFFECTIVE_UPON_RECEIPT) return EFFECTIVE_UPON_RECEIPT;

  const specificDate = /^Effective on (\d{4}-\d{2}-\d{2})$/.exec(v);
  if (specificDate && isIsoDate(specificDate[1]!)) {
    return `Effective on ${formatDocDate(specificDate[1]!)}`;
  }
  if (v.startsWith("Effective on")) return "";

  const dateRange = /^Effective from (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})$/.exec(v);
  if (
    dateRange &&
    isSuspensionDecision(decision) &&
    isIsoDate(dateRange[1]!) &&
    isIsoDate(dateRange[2]!) &&
    dateRange[1]! <= dateRange[2]!
  ) {
    const [start, end] = [dateRange[1]!, dateRange[2]!];
    const sameYear = start.slice(0, 4) === end.slice(0, 4);
    const dateOnly = (iso: string) =>
      new Date(`${iso}T00:00:00`).toLocaleDateString("en-PH", {
        month: "long",
        day: "numeric",
      });
    return sameYear
      ? `Effective ${dateOnly(start)} to ${dateOnly(end)}, ${end.slice(0, 4)}`
      : `Effective ${formatDocDate(start)} to ${formatDocDate(end)}`;
  }
  if (v.startsWith("Effective from")) return "";

  return v;
}

const SAMPLE_COC_PARTS: Record<string, string> = {
  "1": "Respect and dignity",
  "2": "Health and safety",
  "3": "Integrity",
  "4": "Conflicts of interest",
  "5": "Confidentiality",
  "6": "Attendance and conduct",
  "7": "Speaking up",
};

/**
 * A sample Code of Conduct, the one demo mode uses, for a company that has none yet
 * (call of Dec 21). HR edits it like any other draft before publishing.
 */
export function sampleCocSections(): CocSection[] {
  const sections: CocSection[] = [];
  for (const [n, title] of Object.entries(SAMPLE_COC_PARTS)) {
    sections.push({ id: `coc${n}`, number: n, title, content: "" });
    for (const c of CODE_OF_CONDUCT.filter((x) => x.section.split(".")[0] === n))
      sections.push({
        id: `coc${c.section.replace(".", "_")}`,
        number: c.section,
        title: c.title,
        content: c.text,
      });
  }
  return sections;
}
