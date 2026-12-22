/**
 * Hear — shared data types and API contract.
 * Agreed by the team before building (requirement 10.1). Both backends
 * (local demo backend and Supabase) implement the HearApi interface below,
 * so screens never talk to storage directly.
 */

/** Account types. Approver is not one of them: it is a privilege on an Employee or HR account (H-020). */
export type Role = "admin" | "hr" | "employee";

export const ROLE_LABEL: Record<Role, string> = {
  admin: "System Admin",
  hr: "HR",
  employee: "Employee",
};

/** A client company. Every account and record belongs to exactly one (H-028). */
export interface Company {
  id: string;
  name: string;
  /** Short code, 2 to 8 capital letters or digits, e.g. FSUDO. */
  code: string;
  logoUrl: string | null;
  status: "active" | "suspended";
  createdAt: string;
}
/** How "File a report" is laid out on wide screens (H-027). Narrow screens always stack. */
export type ReportLayout = "scroll" | "onepage";

export interface Profile {
  id: string;
  /** The company this account belongs to; never changes (H-028). */
  companyId: string;
  /** Human-readable unique ID, e.g. EMP-0004. Avoids confusion between people with the same name. */
  userCode: string;
  name: string;
  email: string;
  role: Role;
  departmentId: string | null;
  position: string;
  /** Holds the Approver privilege. Only Employee and HR accounts can; HR switches it. */
  isApprover: boolean;
  /** Assigned the first time someone gets the privilege (1, 2, 3…) and kept if it is turned off. */
  approverNumber: number | null;
  active: boolean;
  createdAt: string;
  hasSignature: boolean;
  notificationPrefs: NotificationPrefs;
  /** The report form layout this person last chose. */
  reportLayout: ReportLayout;
  /** Null until this account accepts the current terms. */
  termsAcceptance: TermsAcceptance | null;
  /** True until they replace the temporary password from an invitation. */
  mustChangePassword: boolean;
}

export interface NotificationPrefs {
  newReports: boolean;
  statusChanges: boolean;
  approvals: boolean;
  messages: boolean;
  email: boolean;
}

/** What other users may see about a person (directory / pickers). */
export interface PersonRef {
  id: string;
  userCode: string;
  name: string;
  role: Role;
  department: string | null;
  position: string;
  isApprover?: boolean;
  approverNumber?: number | null;
}

export type ReporterRef = Pick<PersonRef, "id" | "name">;

export type ReporterNameVisibility = "hidden" | "shown";

export interface CompanySettings {
  reporterNameVisibility: ReporterNameVisibility;
  /** H-029: the company's AI assistant switch, set by the System Admin. */
  aiEnabled: boolean;
  /** H-029: monthly token limit for AI calls; null means no limit. */
  aiMonthlyTokenLimit: number | null;
}

/** H-029: whether Hear Assist can use AI right now, for the signed-in user's company. */
export interface AiStatus {
  /** The company's switch. Off hides Hear Assist and every AI button. */
  enabled: boolean;
  /** On, and the server has an AI provider key. Without one, answers come from the rules. */
  available: boolean;
  /** Share of the monthly limit used this month, or null when there is no limit. */
  usedPercent: number | null;
}

export interface TermsSection {
  id: string;
  title: string;
  body: string;
}

export interface TermsVersion {
  version: number;
  sections: TermsSection[];
  publishedAt: string;
  publishedByLabel: string;
}

/** The terms version this account accepted, and when. */
export interface TermsAcceptance {
  version: number;
  acceptedAt: string;
}

export interface Session {
  user: Profile;
  signature: string | null; // data URL of the saved eSignature, only for the owner
}

// ---------- Reference data ----------
export type RefKind = "categories" | "departments" | "locations" | "sources" | "positions";

export interface RefItem {
  id: string;
  name: string;
  active: boolean;
}
export interface Category extends RefItem {
  subcategories: string[];
}
export type Department = RefItem;
export interface ReferenceData {
  categories: Category[];
  departments: Department[];
  locations: RefItem[];
  sources: RefItem[];
  positions: RefItem[];
}

// ---------- Cases ----------
export type CaseStatus =
  | "pending_approval"
  | "rejected"
  | "investigation"
  | "nte_review"
  | "nte_issued"
  | "explanation_received"
  | "nod_review"
  | "closed";

export const STATUS_LABEL: Record<CaseStatus, string> = {
  pending_approval: "Awaiting approver",
  rejected: "Report rejected",
  investigation: "Under investigation",
  nte_review: "NTE awaiting approval",
  nte_issued: "Awaiting explanation",
  explanation_received: "Explanation under review",
  nod_review: "NOD awaiting approval",
  closed: "Closed",
};

/** Index into the due-process track: Report → Review → Investigation → NTE → Explanation → NOD → Closed */
export const STATUS_STAGE: Record<CaseStatus, number> = {
  pending_approval: 1,
  rejected: 1,
  investigation: 2,
  nte_review: 3,
  nte_issued: 4,
  explanation_received: 5,
  nod_review: 5,
  closed: 6,
};

export const TRACK_STEPS = [
  "Report filed",
  "Approver review",
  "Investigation",
  "NTE",
  "Explanation",
  "NOD",
  "Closed",
];

export type Severity = "low" | "medium" | "high" | "critical";

export const CASE_PERSON_ROLE_LABEL = {
  witness: "Witness",
  affected: "Affected Person",
  co_respondent: "Co-respondent (also took part)",
  other: "Other",
} as const;

/** Role named in a case-invitation email. */
export const CASE_INVITE_ROLE_LABEL = {
  witness: "Witness",
  approver: "Approver",
  involved: "Person involved",
} as const;
export type CaseInviteRole = keyof typeof CASE_INVITE_ROLE_LABEL;

export interface CaseInviteSummary {
  id: string;
  name: string;
  email: string;
  role: CaseInviteRole;
  status: "pending" | "accepted";
  token: string;
  userId: string;
}

export type CaseInvitePreview =
  | { state: "pending"; caseId: string; code: string; role: CaseInviteRole; invitedBy: string }
  | { state: "accepted"; caseId: string }
  | { state: "wrong-user" }
  | { state: "inactive" };

export interface PendingCaseInvite {
  id: string;
  token: string;
  caseId: string;
  code: string;
  role: CaseInviteRole;
  invitedBy: string;
}

export interface CaseInviteResult {
  sent: boolean;
  message?: string;
  invite?: CaseInviteSummary & { code: string };
}

export interface CasePerson {
  employeeId: string | null;
  name: string;
  role: keyof typeof CASE_PERSON_ROLE_LABEL;
  roleOther: string;
}

export interface ReportInput {
  accusedId: string;
  involvedIds: string[];
  people?: CasePerson[];
  categoryId: string; // 'other' allowed
  categoryOther?: string;
  subcategory: string; // 'Other' allowed
  subcategoryOther?: string;
  severity: Severity;
  sourceId: string;
  sourceOther?: string;
  incidentDateFrom: string; // yyyy-mm-dd; empty when incidentDateUnknown
  incidentDateTo?: string;
  /** The reporter doesn't remember the date; the filing date is kept instead. */
  incidentDateUnknown?: boolean;
  locationId: string; // 'unknown' when the reporter cannot remember
  departmentId: string; // 'other' allowed; empty only when the location is 'unknown'
  departmentOther?: string;
  description: string;
  evidenceLinks?: string[];
  /** Section id from the published Code of Conduct; omitted when the reporter is not sure. */
  policySectionId?: string;
  /** Reporter ticked the truthfulness and terms acknowledgement. */
  termsAccepted: boolean;
}

export const DESCRIPTION_MIN = 50;
export const DESCRIPTION_MAX = 3000;
export const NTE_DEADLINE_DAYS = 5;
export const MAX_EVIDENCE_MB = 500;
export const MAX_EVIDENCE_BYTES = MAX_EVIDENCE_MB * 1024 * 1024;
export const MAX_EVIDENCE_LINKS = 5;
export const EVIDENCE_TYPES = ["image/", "video/", "application/pdf", "audio/"];

export type Relation = "reporter" | "accused" | "hr" | "approver" | "participant";

export interface CasePermissions {
  viewReporter: boolean;
  viewEvidence: boolean;
  uploadEvidence: boolean;
  /** The earlier reporter–HR chat: read only, shown when something was said there. */
  viewPrivateChat: boolean;
  /** The private chat between the reporter and the reported employee, from the NTE on. */
  viewPartiesChat: boolean;
  viewGroupChat: boolean;
  postGroupChat: boolean;
  manageParticipants: boolean;
  decideReport: boolean;
  draftNte: boolean;
  decideDocument: boolean;
  submitExplanation: boolean;
  proceedWithoutExplanation: boolean;
  draftNod: boolean;
  useAssistant: boolean;
}

export interface CaseSummary {
  id: string;
  code: string;
  status: CaseStatus;
  category: string;
  subcategory: string;
  severity: Severity;
  department: string;
  accusedName: string | null; // hidden from the accused's own view? no — accused sees their own name
  relation: Relation;
  incidentDate: string;
  /** The reporter didn't remember the date; incidentDate is the filing date. */
  incidentDateUnknown?: boolean;
  createdAt: string;
  updatedAt: string;
  nteDueAt: string | null;
  needsMyAction: boolean;
}

export interface CaseView extends CaseSummary {
  /** Null when the reporter identity is unavailable to this case viewer. */
  reporter: ReporterRef | null;
  /** Visibility of the reporter's name to the reported employee, snapshotted at filing. */
  reporterNameVisibility: ReporterNameVisibility;
  accused: PersonRef;
  involved: PersonRef[];
  people: CasePerson[];
  /** The approver who decided the report (H-021); null while any eligible approver may still decide. */
  approver: PersonRef | null;
  /** Staff only: the report or notice is waiting and no approver is eligible to decide it. */
  noApproverAvailable: boolean;
  assignedHr: PersonRef | null;
  description: string | null; // the accused sees the allegations through the NTE, not the raw report
  source: string;
  location: string;
  incidentDateTo: string | null;
  explanationLapsed: boolean;
  resolutionSummary: string | null;
  /** Code of Conduct section snapshotted when the report was filed; later versions do not change it. */
  policy: PolicyRef | null;
  participants: PersonRef[];
  /** Case invitations HR has sent. Empty for every other viewer. */
  invites: CaseInviteSummary[];
  permissions: CasePermissions;
  documents: CaseDocument[];
  log: LogEntry[];
  version: number;
}

export type DocKind = "nte" | "explanation" | "nod";
export const DOC_LABEL: Record<DocKind, string> = {
  nte: "Notice to Explain",
  explanation: "Written Explanation",
  nod: "Notice of Decision",
};
export type DocStatus = "draft" | "pending_approval" | "approved" | "rejected" | "submitted";

export interface DocSignature {
  name: string;
  image: string;
  signedAt: string;
}

export interface CaseDocument {
  id: string;
  caseId: string;
  kind: DocKind;
  version: number;
  status: DocStatus;
  fields: Record<string, string>;
  authorLabel: string;
  createdAt: string;
  signature: DocSignature | null;
  approval: {
    byLabel: string;
    /** The deciding approver's real name and position, printed on the notice's signature line. */
    byName: string;
    byPosition: string;
    at: string;
    decision: "approved" | "rejected";
    remarks: string;
    signature: DocSignature | null;
  } | null;
  aiAssisted: boolean;
}

export interface Evidence {
  id: string;
  caseId: string;
  fileName: string;
  mime: string;
  size: number;
  uploaderLabel: string;
  uploadedAt: string;
}

/** group: the case chat. parties: reporter and reported employee. private: the earlier reporter–HR chat, read only. */
export type Channel = "group" | "parties" | "private";
export interface Message {
  id: string;
  caseId: string;
  channel: Channel;
  senderLabel: string;
  /** The sender's part in the case: Reporter, Reported employee, HR, Approver or Participant. */
  senderRole?: string | null;
  mine: boolean;
  body: string;
  createdAt: string;
  attachment?: ChatAttachment | null;
}

export interface ChatAttachment {
  path: string;
  name: string;
  mime: string;
  size: number;
}

export const MAX_CHAT_FILE_MB = 50;

/** A company in Hear, as FSudo's System Admin sees it (Hear revisions #24). */
export interface CompanyListing {
  id: string;
  name: string;
  code: string;
  /** Inactive until the HR officer signs in and chooses a password. */
  status: "active" | "inactive" | "suspended";
  hrName: string | null;
  hrEmail: string | null;
  people: number;
  createdAt: string;
}

export interface LogEntry {
  id: string;
  caseId: string;
  caseCode: string;
  at: string;
  action: string;
  actorLabel: string;
}

export interface AppNotification {
  id: string;
  caseId: string | null;
  title: string;
  body: string;
  createdAt: string;
  read: boolean;
}

export interface DashboardCounts {
  open: number;
  awaitingExplanation: number;
  closed: number;
  needsAction: number;
  extra: { label: string; value: number }[];
  /** HR only: cases waiting for a decision that no approver may make (H-021.1). */
  noApprover?: { id: string; code: string }[];
}

export interface Stats {
  total: number;
  byStatus: { label: string; value: number }[];
  byCategory: { label: string; value: number }[];
  byDepartment: { label: string; value: number }[];
  byMonth: { label: string; value: number }[];
  avgDaysToClose: number | null;
}

export interface CaseFilters {
  q?: string;
  status?: CaseStatus | "open" | "all";
  categoryId?: string;
  departmentId?: string;
  relation?: Relation | "all";
  sort?: "newest" | "oldest" | "updated" | "severity";
}

export interface AccountQuery {
  q?: string;
  role?: Role | "all";
  /** Only people with the Approver privilege. */
  approversOnly?: boolean;
  status?: "active" | "inactive" | "all";
  sort?: "name" | "newest" | "role";
  page?: number;
  pageSize?: number;
}

export interface Invitation {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** The new account starts with the Approver privilege. */
  giveApprover: boolean;
  token: string;
  invitedByLabel: string;
  createdAt: string;
  acceptedAt: string | null;
}

export interface AuditEntry {
  id: string;
  at: string;
  actorLabel: string;
  action: string;
}

export interface MaintenanceStatus {
  enabled: boolean;
  message: string | null;
  expectedEndAt: string | null;
  changedAt: string | null;
  changedByLabel: string | null;
}

export type ActivityFilter = "all" | "mine" | "employee" | "approver";

export interface ActivityLogEntry {
  id: string;
  at: string;
  action: string;
  actorLabel: string;
  actorRole: Role | "system";
  /** The actor holds the Approver privilege (for the "Approvers" filter). */
  actorIsApprover?: boolean;
  isMine: boolean;
  caseId: string | null;
  caseCode: string | null;
}

// ---------- Code of Conduct ----------
/** One section or subsection. Depth comes from the number: "2" is a section, "2.1" sits under it. */
export interface CocSection {
  id: string;
  number: string;
  title: string;
  content: string;
  /** Set by the AI reader when it could not read this section with confidence. */
  unsure?: boolean;
  unsureReason?: string;
}

export interface CocVersion {
  version: number;
  sections: CocSection[];
  publishedAt: string;
  publishedByLabel: string;
}

/** The file a draft was filled from by the AI reader (H-015.3). */
export interface CocImportSource {
  fileName: string;
  mime: string;
  size: number;
  importedAt: string;
  /** Plain text the reader pulled out of the file, shown when the file cannot preview itself. */
  text: string;
  warnings: string[];
}

export interface CocDraft {
  sections: CocSection[];
  /** Live version this draft started from; null when nothing was published yet. */
  basedOnVersion: number | null;
  updatedAt: string | null;
  updatedByLabel: string | null;
  /** false while the draft is an unedited copy of the live version. */
  dirty: boolean;
  source: CocImportSource | null;
}

export interface PolicyRef {
  sectionId: string;
  number: string;
  title: string;
  version: number;
}

export const policyLabel = (p: Pick<PolicyRef, "number" | "title">) => `${p.number} - ${p.title}`;

/** Depth of a section number: "3" → 0, "3.1" → 1, "3.1.2" → 2. */
export const cocDepth = (number: string) => Math.max(0, number.split(".").length - 1);

export const COC_FILE_TYPES: Record<string, string> = {
  "application/pdf": "PDF",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "DOCX",
  "image/png": "PNG",
  "image/jpeg": "JPG",
};
export const COC_MAX_MB = 20;
export const COC_TITLE_MAX = 150;
export const COC_CONTENT_MAX = 20000;

export type AssistTask = "chat" | "draft_nte";

/** A Code of Conduct section the AI suggests for an NTE (H-030). */
export interface PolicySuggestion {
  sectionId: string;
  number: string;
  title: string;
  reason: string;
}

export interface AssistReply {
  text: string;
  draft?: { kind: DocKind; fields: Record<string, string> };
  /** H-030: suggested Code of Conduct sections for an AI-drafted NTE. */
  policySuggestions?: PolicySuggestion[];
  /** Shown above the answer, e.g. when the monthly AI limit has been reached. */
  notice?: string;
  /** "ai" when a language model wrote it, "rules" for Hear's built-in answers (H-029). */
  source?: "ai" | "rules";
}

/** An email Hear sends itself. The server looks up who it goes to. */
export type EmailRequest =
  | { kind: "account"; email: string; temporaryPassword: string }
  | { kind: "case"; token: string }
  | { kind: "reported"; code: string };

/** What a realtime callback reports: see HearApi.subscribe. */
export type ChangeKind = "data" | "session";

/** The single API contract used by every screen. */
export interface HearApi {
  // system
  getMaintenance(): Promise<MaintenanceStatus>;
  setMaintenance(input: {
    enabled: boolean;
    message?: string | null;
    expectedEndAt?: string | null;
  }): Promise<MaintenanceStatus>;

  // auth
  getSession(): Promise<Session | null>;
  signIn(email: string, password: string): Promise<Session>;
  signUp(input: {
    name: string;
    email: string;
    password: string;
    inviteToken?: string;
    /** Required. The new account accepts the terms version published at sign-up. */
    acceptTerms: boolean;
  }): Promise<Session>;
  signOut(): Promise<void>;
  getInvitation(token: string): Promise<Invitation | null>;
  requestPasswordReset(email: string): Promise<{ resetToken: string | null }>;
  resetPassword(token: string, password: string): Promise<void>;
  changePassword(current: string, next: string): Promise<void>;
  /** Replaces the invitation password. Only works while mustChangePassword is set. */
  completeTemporaryPassword(next: string): Promise<Session>;
  updateProfile(
    patch: Partial<
      Pick<Profile, "name" | "position" | "departmentId" | "notificationPrefs" | "reportLayout">
    >,
  ): Promise<Profile>;
  saveSignature(dataUrl: string | null): Promise<void>;

  // people & accounts
  listPeople(): Promise<PersonRef[]>;
  /** HR only. Every active Employee and HR account and whether it has the Approver privilege. */
  listApproverPrivileges(): Promise<{ person: PersonRef; isApprover: boolean }[]>;
  /** HR only. Reports and notices waiting for this person's approval (shown before turning the privilege off). */
  countPendingApprovals(id: string): Promise<number>;
  /** HR only. Turns the Approver privilege on or off for an Employee or HR account. */
  setApproverPrivilege(id: string, on: boolean): Promise<void>;
  listApprovers(): Promise<PersonRef[]>;
  listAccounts(q: AccountQuery): Promise<{ rows: Profile[]; total: number }>;
  inviteUser(input: {
    name: string;
    email: string;
    role: Role;
    departmentId: string | null;
    /** HR only, for Employee or HR invitations. */
    giveApprover?: boolean;
  }): Promise<{ profile: Profile; tempPassword: string } | Invitation>;
  listInvitations(): Promise<Invitation[]>;
  /**
   * Sends one of Hear's own emails. The server finds the recipient and checks that the
   * signed-in person may send it: HR or the System Admin for a new account's temporary
   * password, case managers for a case invitation, the reporter for the reported notice.
   */
  sendEmail(input: EmailRequest): Promise<void>;
  updateAccount(
    id: string,
    patch: Partial<Pick<Profile, "name" | "position" | "departmentId" | "active">>,
  ): Promise<Profile>;

  // company settings
  /** The signed-in person's own company (H-028.3). */
  getMyCompany(): Promise<Company>;
  getCompanySettings(): Promise<CompanySettings>;
  updateCompanySettings(patch: Partial<CompanySettings>): Promise<CompanySettings>;
  /** H-029: System Admin only. A null limit means no limit. */
  updateAiSettings(enabled: boolean, monthlyTokenLimit: number | null): Promise<CompanySettings>;
  getAiStatus(): Promise<AiStatus>;

  /** The published terms. Readable without signing in. */
  getTerms(): Promise<TermsVersion>;
  /** Records that the signed-in user accepts the current version. */
  acceptTerms(): Promise<Session>;
  /** HR or System Admin. Publishes a new version when the text changed. */
  publishTerms(sections: TermsSection[]): Promise<TermsVersion>;

  // reference data
  getReferenceData(includeInactive?: boolean): Promise<ReferenceData>;
  /** Locations and departments are HR only; each list has unique names. */
  saveRefItem(kind: RefKind, item: Partial<Category> & { name: string }): Promise<void>;
  setRefActive(kind: RefKind, id: string, active: boolean): Promise<void>;
  listAudit(): Promise<AuditEntry[]>;

  // cases
  submitReport(
    input: ReportInput,
    files: File[],
  ): Promise<{
    id: string;
    code: string;
    reported: { name: string; email: string };
  }>;
  listCases(f: CaseFilters): Promise<CaseSummary[]>;
  getCase(id: string): Promise<CaseView>;
  decideReport(caseId: string, approve: boolean, remarks: string): Promise<void>;
  saveDocument(
    caseId: string,
    kind: DocKind,
    fields: Record<string, string>,
    opts: { submit: boolean; signature?: boolean; aiAssisted?: boolean },
  ): Promise<CaseDocument>;
  decideDocument(docId: string, approve: boolean, remarks: string, sign: boolean): Promise<void>;
  proceedWithoutExplanation(caseId: string): Promise<void>;
  addParticipant(caseId: string, userId: string): Promise<void>;
  removeParticipant(caseId: string, userId: string): Promise<void>;
  /** HR invites an existing Hear account to a case. No email is sent from this method. */
  inviteToCase(
    caseId: string,
    input: { userId?: string; email?: string; role: CaseInviteRole },
  ): Promise<CaseInviteResult>;
  removeCaseInvite(inviteId: string): Promise<void>;
  /** What the signed-in person may do with an invitation link. */
  getCaseInvite(token: string): Promise<CaseInvitePreview>;
  /** Pending case invitations for the signed-in person, including when they are already in the app. */
  myPendingCaseInvites(): Promise<PendingCaseInvite[]>;
  acceptCaseInvite(token: string): Promise<{ caseId: string }>;

  // evidence
  listEvidence(caseId: string): Promise<Evidence[]>;
  uploadEvidence(caseId: string, files: File[]): Promise<void>;
  openEvidence(evidenceId: string): Promise<string>; // short-lived object URL, auth checked each time

  // chat
  listMessages(caseId: string, channel: Channel): Promise<Message[]>;
  /** Sends a message, with a picture or file when given (Hear revisions #17). */
  sendMessage(caseId: string, channel: Channel, body: string, file?: File | null): Promise<void>;
  /** A link to open a file sent in the case chat. */
  openChatFile(caseId: string, attachment: ChatAttachment): Promise<string>;

  // companies (FSudo's System Admin only)
  listCompanies(): Promise<CompanyListing[]>;
  /** Adds a company and creates its HR officer's account with a temporary password. */
  createCompany(input: {
    name: string;
    hrEmail: string;
    hrName?: string;
  }): Promise<{ companyId: string; email: string; tempPassword: string }>;

  // notifications & dashboards
  listNotifications(): Promise<AppNotification[]>;
  markNotificationsRead(id?: string): Promise<void>;
  getDashboard(): Promise<DashboardCounts>;
  getRecentActivity(): Promise<LogEntry[]>;
  listActivityLog(filter?: ActivityFilter): Promise<ActivityLogEntry[]>;
  getStats(f: { from?: string; to?: string; categoryId?: string }): Promise<Stats>;
  exportCsv(f: CaseFilters): Promise<string>;

  // code of conduct
  /** The live version every signed-in user sees; null until HR publishes one. */
  getCodeOfConduct(): Promise<CocVersion | null>;
  /** HR only. The working copy; starts as a copy of the live version. */
  getCocDraft(): Promise<CocDraft>;
  /** HR only. Saves the working copy. Nothing changes for employees until publishCoc(). */
  saveCocDraft(sections: CocSection[]): Promise<CocDraft>;
  /** HR only. Throws the draft away and starts again from the live version. */
  discardCocDraft(): Promise<CocDraft>;
  /** HR only. Makes the draft the new live version, replacing the current one. */
  publishCoc(): Promise<CocVersion>;
  /** HR only. AI reads a PDF, DOCX, PNG or JPG and fills the draft for review; never publishes. */
  importCocFile(file: File): Promise<CocDraft>;
  /** HR only. Short-lived object URL of the file the draft was imported from. */
  openCocSource(): Promise<string>;

  // assistant
  assist(caseId: string, prompt: string, task?: AssistTask): Promise<AssistReply>;

  /**
   * Realtime: called whenever shared data changes. "data": others changed what screens show;
   * "session": the signed-in account changed (sign-in, sign-out, own profile); no kind: anything
   * (demo backend). Returns unsubscribe.
   */
  subscribe(cb: (kind?: ChangeKind) => void): () => void;
}
