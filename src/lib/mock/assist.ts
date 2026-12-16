/**
 * Hear Assist — local version. It works only from the CaseView and messages the
 * signed-in user is allowed to see. With Supabase connected, the same inputs are
 * sent to the `hear-assist` edge function, which calls a language model.
 * Every draft goes back to the editor for a person to review; nothing is issued automatically.
 */
import type { AssistReply, CaseView, DocKind, Message } from "../types";
import { STATUS_LABEL } from "../types";
import { defaultFields, formatDocDate } from "../documents";

const fmt = (iso: string) =>
  new Date(iso).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
const place = (c: CaseView) =>
  c.location === "I can't remember"
    ? "at a location the reporter could not recall"
    : `at ${c.location}`;

export function assistReply(
  c: CaseView,
  messages: Message[],
  prompt: string,
  me: { name: string; position: string },
  now: number,
): AssistReply {
  const p = prompt.toLowerCase();
  const wantsDraft = /draft|write|gawa|sulat|generate/.test(p);
  const kind: DocKind | null = /explan|paliwanag/.test(p)
    ? "explanation"
    : /\bnod\b|decision/.test(p)
      ? "nod"
      : /\bnte\b|notice to explain/.test(p)
        ? "nte"
        : null;

  if (wantsDraft && kind) return draft(c, kind, me);
  if (/time|timeline|history|log/.test(p)) return { text: timeline(c) };
  if (/dead|due|sla|overdue/.test(p)) return { text: deadline(c, now) };
  if (/next|gagawin|suggest|what should/.test(p)) return { text: nextSteps(c, now) };
  if (/risk|severity|priority|insight/.test(p)) return { text: insights(c, messages) };
  return { text: `${summary(c)}\n\n${nextSteps(c, now)}` };
}

function summary(c: CaseView) {
  const when = c.incidentDateTo
    ? `between ${fmt(c.incidentDate)} and ${fmt(c.incidentDateTo)}`
    : `on ${fmt(c.incidentDate)}`;
  const lines = [
    `Case ${c.code} is a ${c.severity}-severity ${c.category.toLowerCase()} report (${c.subcategory.toLowerCase()}) concerning ${c.relation === "accused" ? "you" : c.accused.name}, said to have happened ${when} ${place(c)}.`,
    `Current status: ${STATUS_LABEL[c.status]}.`,
  ];
  if (c.description) lines.push(`Main points of the report: ${firstSentences(c.description, 2)}`);
  if (c.involved.length)
    lines.push(`Other people named: ${c.involved.map((x) => x.name).join(", ")}.`);
  return lines.join(" ");
}

function nextSteps(c: CaseView, now: number) {
  const p = c.permissions;
  if (p.decideReport)
    return "Next step for you: review the report and approve it for investigation, or reject it with a clear reason.";
  if (p.draftNte)
    return "Next step: gather the evidence, then draft the Notice to Explain. State the specific acts, dates and the policy concerned so the employee can answer each point.";
  if (p.decideDocument)
    return "Next step for you: read the notice waiting for approval. Check that the allegations are specific and the policy cited matches them, then approve or return it with remarks.";
  if (p.submitExplanation)
    return `Next step for you: reply to the Notice to Explain point by point before ${c.nteDueAt ? fmt(c.nteDueAt) : "the deadline"}. Stick to facts, dates and names of people who can confirm your account, and attach any proof through HR.`;
  if (p.proceedWithoutExplanation)
    return "The explanation deadline has passed. You may record that the period lapsed and proceed to draft the Notice of Decision on the available records.";
  if (p.draftNod)
    return "Next step: weigh the explanation against the evidence and draft the Notice of Decision. Choose the sanction from the Sanction Table and write a short internal resolution summary.";
  if (c.status === "nte_issued")
    return `Waiting for the employee's explanation. ${deadline(c, now)}`;
  if (c.status === "closed") return "This case is closed. No further action is needed.";
  return "No action is waiting on you right now.";
}

function deadline(c: CaseView, now: number) {
  if (!c.nteDueAt) return "There is no explanation deadline on this case yet.";
  const days = Math.ceil((Date.parse(c.nteDueAt) - now) / 86400_000);
  if (c.status !== "nte_issued") return `The explanation period ended on ${fmt(c.nteDueAt)}.`;
  return days > 0
    ? `The explanation is due on ${fmt(c.nteDueAt)} (${days} day${days > 1 ? "s" : ""} left).`
    : `The explanation was due on ${fmt(c.nteDueAt)} and is ${-days || "less than 1"} day(s) overdue.`;
}

function timeline(c: CaseView) {
  return [
    "Timeline so far:",
    ...[...c.log].reverse().map((l) => `${fmt(l.at)}: ${l.action} (${l.actorLabel})`),
  ].join("\n");
}

function insights(c: CaseView, messages: Message[]) {
  const notes = [`Severity is marked ${c.severity}.`];
  if (c.severity === "critical" || c.severity === "high")
    notes.push("Treat this as a priority and keep evidence secured.");
  if (c.incidentDateTo)
    notes.push("The report covers a date range, so ask for records for each date in the range.");
  if (c.involved.length)
    notes.push(`${c.involved.length} other person(s) are named and may be asked for statements.`);
  if (messages.length)
    notes.push(
      `There are ${messages.length} message(s) you can see; the latest is from ${fmt(messages[messages.length - 1]!.createdAt)}.`,
    );
  if (/receipt|record|log|gate pass|invoice/i.test(c.description ?? ""))
    notes.push("The report refers to documents; request originals before the NTE is drafted.");
  if (/chat|message|email/i.test(c.description ?? ""))
    notes.push("The report mentions chats or emails; screenshots should be attached as evidence.");
  return notes.join(" ");
}

function draft(c: CaseView, kind: DocKind, me: { name: string; position: string }): AssistReply {
  const fields = defaultFields(kind, c, me);
  if (kind === "nte") {
    const when = c.incidentDateTo
      ? `between ${formatDocDate(c.incidentDate)} and ${formatDocDate(c.incidentDateTo)}`
      : `on ${formatDocDate(c.incidentDate)}`;
    fields["allegations"] =
      `It was reported that ${when}, ${place(c)}, you were involved in an incident of ${c.subcategory.toLowerCase()} (${c.category.toLowerCase()}). ${c.description ? `Specifically: ${neutral(firstSentences(c.description, 3))}` : ""}`.trim();
  }
  if (kind === "explanation") {
    const nte = c.documents.find((d) => d.kind === "nte" && d.status === "approved");
    fields["body"] =
      `This is my written explanation in reply to the Notice to Explain dated ${formatDocDate(nte?.fields["date"] ?? "")}.\n\n1. On the allegation that ${neutral(firstSentences(nte?.fields["allegations"] ?? "", 1)).replace(/^It was reported that /i, "")}\n[State what actually happened, with dates and times.]\n\n2. Supporting proof\n[List the documents or people who can confirm your account.]\n\nI respectfully ask that this explanation be considered before any decision is made.`;
  }
  if (kind === "nod") {
    const exp = c.documents.find((d) => d.kind === "explanation" && d.status === "submitted");
    fields["findings"] = exp
      ? `After reviewing the report, the evidence on file and the written explanation submitted on ${formatDocDate(exp.createdAt)}, HR finds that [state the findings for each allegation].`
      : (fields["findings"] ?? "");
    fields["resolutionSummary"] =
      `${c.category} (${c.subcategory}) case ${c.code}: [summarise the finding and the sanction in one or two sentences].`;
  }
  return {
    text: `I drafted the ${kind === "nte" ? "Notice to Explain" : kind === "nod" ? "Notice of Decision" : "written explanation"} from the case details you can see. Review every line and fill in the bracketed parts before you submit.`,
    draft: { kind, fields },
  };
}

function firstSentences(s: string, n: number) {
  const parts = s.replace(/\s+/g, " ").match(/[^.!?]+[.!?]?/g) ?? [s];
  return parts.slice(0, n).join(" ").trim();
}
const neutral = (s: string) =>
  s
    .replace(/\bI\b/g, "the reporter")
    .replace(/\bmy\b/gi, "the reporter's")
    .replace(/\bme\b/g, "the reporter");
