/**
 * The jobs Hear Assist can do with a language model (H-029, H-030): `chat` answers a
 * question about the case; `draft_nte` writes the allegations, time of incident, suggested
 * Code of Conduct sections and supporting evidence of a Notice to Explain. Later tickets
 * (H-031, H-032) add their own task here without a new endpoint.
 */
import { MATERIAL_RULE } from "./context.ts";
import type { GenerateInput } from "./providers.ts";
import type { AssistCase, CocSectionLike, PolicySuggestion } from "./types.ts";

const BASE =
  "You are Hear Assist, the assistant inside Hear, a workplace case management app used by HR " +
  "in the Philippines. You work on one case at a time. Use only facts found in the case " +
  "material; when something is not there, say so instead of guessing. Never state or imply " +
  "that anyone is guilty; describe allegations neutrally. You never submit, approve, issue or " +
  "decide anything: you explain and suggest, and a person decides. " +
  MATERIAL_RULE;

const WHO: Record<string, string> = {
  hr: "the HR officer handling the case",
  approver: "an approver who reviews the report and the notices",
  accused:
    "the employee who received a Notice to Explain and is writing a reply. Help them understand " +
    "the process and write a factual, respectful explanation. Never tell them to hide, deny or " +
    "invent facts",
};

export function chatInput(c: AssistCase, material: string, prompt: string, today: string) {
  return {
    tier: "fast",
    maxTokens: 2048,
    system:
      `${BASE} You are helping ${WHO[c.relation] ?? "a person in the case"}. Answer in the ` +
      "language of the question (English, Filipino or Taglish). Keep it short: a few sentences " +
      "or a short list, plain text without Markdown headings.",
    prompt: `Today is ${today}.\n\n${material}\n\nQuestion: ${prompt}`,
  } satisfies GenerateInput;
}

const NTE_SCHEMA = {
  type: "object",
  required: ["allegations", "timeOfIncident", "policySuggestions", "supportingEvidence"],
  properties: {
    allegations: {
      type: "array",
      minItems: 1,
      maxItems: 10,
      description: "One item per specific act, each a full sentence.",
      items: { type: "string" },
    },
    timeOfIncident: { type: "string" },
    policySuggestions: {
      type: "array",
      maxItems: 3,
      items: {
        type: "object",
        required: ["sectionId", "reason"],
        properties: {
          sectionId: { type: "string", description: "sectionId from the Code of Conduct." },
          reason: { type: "string", description: "One line: why this section matches." },
        },
      },
    },
    supportingEvidence: {
      type: "array",
      description: "Evidence on file that relates to the allegations: file names only.",
      items: { type: "string" },
    },
  },
} as const;

export function draftNteInput(c: AssistCase, material: string, coc: string | null, today: string) {
  return {
    tier: "draft",
    maxTokens: 4096,
    schema: NTE_SCHEMA as unknown as Record<string, unknown>,
    system:
      `${BASE} You are drafting parts of a Notice to Explain (NTE) for the HR officer, who will ` +
      "check and edit every line before it goes for approval. Rules: write in English even when " +
      "the report is in Tagalog or Taglish. Allegations: one item per specific act, addressed to " +
      'the employee, neutral and specific, with the date, time and place when known, e.g. "It ' +
      'was reported that on March 3, 2026, at the Makati warehouse, you …". No conclusions of ' +
      'guilt and no words like "clearly" or "proven". Use only facts in the case material: never ' +
      "invent names, dates, times, places or amounts; write a missing fact as a placeholder in " +
      "square brackets, e.g. [time of the incident]. Name the reporter only if the case material " +
      "names them. Time of incident: from the incident date or dates. Policy: up to 3 sections " +
      "of the Code of Conduct that match the allegations, by sectionId, each with a one-line " +
      "reason; none if no Code of Conduct is given. Supporting evidence: only evidence files " +
      "listed in the case material that relate to the allegations. Do not write the To, From, " +
      "positions, date, case number or the instructions paragraph.",
    prompt:
      `Today is ${today}.\n\n${material}\n\n${coc ?? "No Code of Conduct has been published."}` +
      (c.policy ? `\n\nThe reporter chose section ${c.policy.number} when filing.` : ""),
  } satisfies GenerateInput;
}

const strings = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null;

const numbered = /^\s*(\d+[.)]|[-•*])\s+/;

/**
 * The NTE fields from the model's JSON, or null when the JSON is not what was asked for.
 * Only allegations, timeOfIncident, policy and supportingEvidence are ever set.
 */
export function parseDraftNte(
  text: string,
  c: AssistCase,
  sections: CocSectionLike[],
): { fields: Record<string, string>; suggestions: PolicySuggestion[] } | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const allegations = strings(o["allegations"])
    ?.map((a) => a.replace(numbered, "").trim())
    .filter(Boolean);
  const evidence = strings(o["supportingEvidence"]);
  const time = o["timeOfIncident"];
  const picks = o["policySuggestions"];
  if (!allegations?.length || !evidence || typeof time !== "string" || !Array.isArray(picks))
    return null;

  const byId = new Map(sections.map((s) => [s.id, s]));
  const suggestions: PolicySuggestion[] = [];
  for (const p of picks) {
    const id = (p as { sectionId?: unknown })?.sectionId;
    const reason = (p as { reason?: unknown })?.reason;
    const s = typeof id === "string" ? byId.get(id) : undefined;
    if (!s || typeof reason !== "string" || suggestions.some((x) => x.sectionId === s.id)) continue;
    suggestions.push({ sectionId: s.id, number: s.number, title: s.title, reason: reason.trim() });
  }
  // The section the reporter chose when filing is listed first (H-030).
  if (c.policy) {
    const chosen =
      byId.get(c.policy.sectionId) ?? sections.find((s) => s.number === c.policy!.number);
    const at = suggestions.findIndex((x) => x.sectionId === chosen?.id);
    if (at > 0) suggestions.unshift(...suggestions.splice(at, 1));
    if (at < 0 && chosen)
      suggestions.unshift({
        sectionId: chosen.id,
        number: chosen.number,
        title: chosen.title,
        reason: "Chosen by the reporter when filing the report.",
      });
  }
  suggestions.splice(3);

  const fields: Record<string, string> = {
    allegations: allegations.map((a, i) => `${i + 1}. ${a}`).join("\n"),
    timeOfIncident: time.trim(),
    supportingEvidence: evidence
      .map((e) => e.replace(numbered, "").trim())
      .filter(Boolean)
      .map((e) => `- ${e}`)
      .join("\n"),
  };
  if (suggestions.length) fields["policy"] = policyLine(suggestions);
  return { fields, suggestions };
}

/** The NTE's policy line for the chosen sections. */
export const policyLine = (picked: Pick<PolicySuggestion, "number" | "title">[]) =>
  picked.map((s) => `Code of Conduct, Section ${s.number} — ${s.title}`).join("\n");
