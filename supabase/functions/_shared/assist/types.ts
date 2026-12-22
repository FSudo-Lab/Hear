/**
 * Hear Assist backend (H-029): the shapes shared by the hear-assist Edge Function and the
 * app's tests. Imports nothing from the app; the case fields below are the subset of the
 * app's CaseView that the assistant reads.
 */

export type AssistTask = "chat" | "draft_nte";

export interface PersonLike {
  name: string;
  position?: string | null;
  department?: string | null;
}

export interface DocumentLike {
  kind: string;
  status: string;
  version: number;
  createdAt: string;
  fields: Record<string, string>;
}

/** What get_case returns for the signed-in user: already limited to what they may see. */
export interface AssistCase {
  id: string;
  code: string;
  status: string;
  category: string;
  subcategory: string;
  severity: string;
  department: string;
  relation: string;
  incidentDate: string;
  incidentDateTo: string | null;
  incidentDateUnknown?: boolean;
  createdAt: string;
  nteDueAt: string | null;
  /** Null when this user may not know who reported. */
  reporter: { name: string } | null;
  accused: PersonLike;
  people: { name: string; role: string; roleOther: string }[];
  description: string | null;
  source: string;
  location: string;
  policy: { sectionId: string; number: string; title: string } | null;
  documents: DocumentLike[];
  log: { at: string; action: string; actorLabel: string }[];
  permissions: {
    viewEvidence: boolean;
    viewPrivateChat: boolean;
    /** The private chat between the reporter and the reported employee; absent before it existed. */
    viewPartiesChat?: boolean;
    viewGroupChat: boolean;
    draftNte: boolean;
    useAssistant: boolean;
  };
}

export interface MessageLike {
  channel: string;
  senderLabel: string;
  senderRole?: string | null;
  body: string;
  createdAt: string;
}

export interface EvidenceLike {
  fileName: string;
  uploadedAt: string;
}

export interface CocSectionLike {
  id: string;
  number: string;
  title: string;
  content: string;
}

export interface PolicySuggestion {
  sectionId: string;
  number: string;
  title: string;
  reason: string;
}

export type FallbackReason = "off" | "no_provider" | "limit" | "unavailable";

export type AssistResult =
  | {
      kind: "answer";
      text: string;
      draft?: { kind: "nte"; fields: Record<string, string> };
      policySuggestions?: PolicySuggestion[];
      provider: string;
    }
  | { kind: "fallback"; reason: FallbackReason; notice?: string }
  | { kind: "status"; enabled: boolean; available: boolean; usedPercent: number | null };

export interface AiStatus {
  enabled: boolean;
  limit: number | null;
  used: number;
}

export interface AiLogRow {
  caseId: string | null;
  task: AssistTask;
  provider: string;
  model: string;
  fallbackUsed: boolean;
  inputTokens: number;
  outputTokens: number;
  status: "ok" | "error" | "blocked" | "fallback";
}

/** A message for the person, returned with HTTP 400. */
export class AssistError extends Error {}

export const BLOCKED_TEXT =
  "Hear Assist couldn't process this case content. Please draft it manually.";
export const DRAFT_FAILED_TEXT = "Hear Assist couldn't draft this. Try again or write it manually.";
export const LIMIT_TEXT = "Your company's monthly AI limit has been reached";
export const NOT_ALLOWED_TEXT =
  "Hear Assist is available to HR, approvers and employees replying to a notice.";
