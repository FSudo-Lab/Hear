/**
 * Local backend for Hear (demo mode).
 *
 * It behaves like the server: every function checks the signed-in user, applies
 * the same access rules as the Supabase RLS policies in /supabase/migrations,
 * and returns only redacted data. Screens never read the stored records.
 *
 * Note: because this runs in the browser, someone with devtools can still read
 * localStorage. Real enforcement happens in Supabase; this mirrors it so the
 * whole product can be built, tested and demoed before the database is wired.
 */
import type {
  AccountQuery,
  ActivityFilter,
  ActivityLogEntry,
  AppNotification,
  AssistReply,
  AuditEntry,
  CaseDocument,
  CasePerson,
  Category,
  CaseFilters,
  CaseInvitePreview,
  CaseInviteResult,
  CaseInviteRole,
  CaseInviteSummary,
  PendingCaseInvite,
  CasePermissions,
  CaseStatus,
  CaseSummary,
  CaseView,
  Channel,
  CocDraft,
  CocImportSource,
  CocSection,
  CocVersion,
  CompanySettings,
  CompanyListing,
  PolicyRef,
  TermsSection,
  TermsVersion,
  DashboardCounts,
  DocKind,
  Evidence,
  HearApi,
  Invitation,
  LogEntry,
  MaintenanceStatus,
  Message,
  PersonRef,
  Profile,
  ReferenceData,
  RefItem,
  RefKind,
  Relation,
  ReportInput,
  ReporterNameVisibility,
  Role,
  Session,
  Stats,
} from "../types";
import {
  CASE_PERSON_ROLE_LABEL,
  CASE_INVITE_ROLE_LABEL,
  ROLE_LABEL,
  COC_CONTENT_MAX,
  COC_TITLE_MAX,
  DESCRIPTION_MAX,
  DESCRIPTION_MIN,
  EVIDENCE_TYPES,
  MAX_EVIDENCE_BYTES,
  MAX_EVIDENCE_MB,
  MAX_EVIDENCE_LINKS,
  MAX_CHAT_FILE_MB,
  NTE_DEADLINE_DAYS,
  STATUS_LABEL,
  STATUS_STAGE,
  DOC_LABEL,
} from "../types";
import { isValidEffectivity } from "../documents";
import {
  defaultPrefs,
  hashPassword,
  seedCoc,
  seedTerms,
  migrateApproverRole,
  migrateCompanies,
  migrateDepartments,
  openPendingReports,
  seedDb,
  seedSampleDb,
  DEMO_COMPANY_ID,
  DEMO_COMPANY_IDS,
  type Audience,
  type CaseRec,
  type CocStore,
  type CocVersionRec,
  type DB,
  type DocRec,
  type MsgRec,
  type UserRec,
} from "./db";
import { CocReadError, readCocFile } from "./coc-reader";
import { cocPublishProblem } from "../coc";
import { getBlob, putBlob } from "./blobs";
import { assistReply } from "./assist";
import { normalizeEvidenceUrl } from "../evidence";

export interface KV {
  get(k: string): string | null;
  set(k: string, v: string): void;
  remove(k: string): void;
}

export class HearError extends Error {}

const DB_KEY = "hear.db.v1";
const SESSION_KEY = "hear.session";
/** The signed-in person's company; absent means Demo Corp (H-028.2). */
const COMPANY_KEY = "hear.company";
/** Each company's data is saved separately. Demo Corp keeps the original key. */
const storeKey = (companyId: string) =>
  companyId === DEMO_COMPANY_ID ? DB_KEY : `${DB_KEY}.${companyId}`;
const ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const OPEN: CaseStatus[] = [
  "pending_approval",
  "investigation",
  "nte_review",
  "nte_issued",
  "explanation_received",
  "nod_review",
];
const SEV_RANK = { critical: 0, high: 1, medium: 2, low: 3 } as const;
const RATE_PER_HOUR = 3;
const RATE_PER_DAY = 10;
const COC_MAX_SECTIONS = 500;

const memKV = (): KV => {
  const m = new Map<string, string>();
  return {
    get: (k) => m.get(k) ?? null,
    set: (k, v) => void m.set(k, v),
    remove: (k) => void m.delete(k),
  };
};
const webKV = (s: Storage | undefined): KV | null =>
  s
    ? { get: (k) => s.getItem(k), set: (k, v) => s.setItem(k, v), remove: (k) => s.removeItem(k) }
    : null;

/** Keeps the demo database on the dev server so another browser can open an invitation. */
function pushDemoDb(raw: string) {
  if (typeof fetch === "undefined" || import.meta.env?.MODE === "test") return;
  void fetch("/api/demo-db", {
    method: "POST",
    headers: { "content-type": "text/plain;charset=utf-8" },
    body: raw,
  }).catch(() => {});
}

function browserStore(): KV | null {
  const web = webKV(typeof localStorage !== "undefined" ? localStorage : undefined);
  if (!web) return null;
  return {
    get: (k) => web.get(k),
    remove: (k) => web.remove(k),
    set: (k, v) => {
      web.set(k, v);
      if (k === DB_KEY) pushDemoDb(v);
    },
  };
}

export function createLocalApi(
  opts: { store?: KV; sessionStore?: KV; now?: () => number } = {},
): HearApi {
  const store = opts.store ?? browserStore() ?? memKV();
  // sessionStorage: each browser tab can be signed in as a different demo user, handy for testing chat.
  const sess =
    opts.sessionStore ??
    webKV(typeof sessionStorage !== "undefined" ? sessionStorage : undefined) ??
    memKV();
  const now = opts.now ?? (() => Date.now());
  const iso = () => new Date(now()).toISOString();
  const listeners = new Set<() => void>();
  const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("hear") : null;
  channel?.addEventListener("message", () => listeners.forEach((l) => l()));

  const rand = (n: number) => {
    const bytes = new Uint8Array(n);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => ALPHA[b % ALPHA.length]).join("");
  };
  const uid = (p: string) => `${p}_${rand(10).toLowerCase()}`;

  const seeding = new Map<string, Promise<DB>>();
  const myCompany = () => sess.get(COMPANY_KEY) ?? DEMO_COMPANY_ID;

  /** One company's data: the signed-in person's, unless another is named (sign-in and sign-up only). */
  async function load(companyId = myCompany()): Promise<DB> {
    const db = await loadCompany(companyId);
    // Maintenance covers the whole site, so every company reads Demo Corp's copy.
    const site = companyId === DEMO_COMPANY_ID ? db : await loadCompany(DEMO_COMPANY_ID);
    if (site.maintenance) db.maintenance = site.maintenance;
    return db;
  }

  async function loadCompany(companyId: string): Promise<DB> {
    const key = storeKey(companyId);
    const raw = store.get(key);
    if (raw) {
      const db = JSON.parse(raw) as DB;
      const movedDepartments = migrateDepartments(db);
      const movedApprovers = migrateApproverRole(db);
      const openedReports = openPendingReports(db);
      const addedCompany = migrateCompanies(db);
      const addedMaintenance = !db.maintenance;
      db.maintenance ??= {
        enabled: false,
        message: null,
        expectedEndAt: null,
        changedAt: null,
        changedByLabel: null,
      };
      if (movedDepartments || movedApprovers || openedReports || addedCompany || addedMaintenance)
        store.set(key, JSON.stringify(db));
      if (!db.terms) {
        db.terms = seedTerms(new Date(now()).toISOString());
        store.set(key, JSON.stringify(db));
      }
      return db;
    }
    const seed = companyId === DEMO_COMPANY_ID ? seedDb : seedSampleDb;
    if (!seeding.has(key))
      seeding.set(
        key,
        seed(now()).then((d) => {
          store.set(key, JSON.stringify(d));
          return d;
        }),
      );
    return JSON.parse(JSON.stringify(await seeding.get(key)));
  }

  /** For people who are not signed in yet: the company whose data matches, or Demo Corp. */
  async function loadWhere(matches: (db: DB) => boolean): Promise<DB> {
    for (const id of DEMO_COMPANY_IDS) {
      const db = await load(id);
      if (matches(db)) return db;
    }
    return load(DEMO_COMPANY_ID);
  }
  const hasEmail = (em: string) => (db: DB) => db.users.some((u) => u.email.toLowerCase() === em);
  /** One email is one account in one company. */
  const emailTaken = async (em: string) => hasEmail(em)(await loadWhere(hasEmail(em)));

  function commit(db: DB) {
    db.rev += 1;
    store.set(storeKey(db.companies[0]!.id), JSON.stringify(db));
    channel?.postMessage(db.rev);
    listeners.forEach((l) => l());
  }

  function current(db: DB): UserRec | null {
    const id = sess.get(SESSION_KEY);
    const u = id ? db.users.find((x) => x.id === id) : null;
    return u && u.active ? u : null;
  }
  function me(db: DB): UserRec {
    const u = current(db);
    if (!u) throw new HearError("Your session ended. Sign in again to continue.");
    need(
      !db.maintenance?.enabled || u.role === "admin",
      "Hear is under maintenance. Please try again later.",
    );
    return u;
  }
  const need = (cond: unknown, msg: string) => {
    if (!cond) throw new HearError(msg);
  };

  // ---------- mapping helpers ----------
  const userById = (db: DB, id: string | null) =>
    id ? (db.users.find((u) => u.id === id) ?? null) : null;
  const depName = (db: DB, id: string | null) =>
    db.ref.departments.find((d) => d.id === id)?.name ?? null;
  const toProfile = (u: UserRec): Profile => ({
    id: u.id,
    companyId: u.companyId,
    userCode: u.userCode,
    name: u.name,
    email: u.email,
    role: u.role,
    departmentId: u.departmentId,
    position: u.position,
    isApprover: isTagged(u),
    approverNumber: u.approverNumber,
    active: u.active,
    createdAt: u.createdAt,
    hasSignature: !!u.signature,
    notificationPrefs: u.notificationPrefs,
    reportLayout: u.reportLayout ?? "onepage",
    termsAcceptance:
      u.termsAcceptedVersion != null && u.termsAcceptedAt
        ? { version: u.termsAcceptedVersion, acceptedAt: u.termsAcceptedAt }
        : null,
    mustChangePassword: !!u.mustChangePassword,
  });
  const toRef = (db: DB, u: UserRec): PersonRef => ({
    id: u.id,
    userCode: u.userCode,
    name: u.name,
    role: u.role,
    department: depName(db, u.departmentId),
    position: u.position,
    isApprover: isTagged(u),
    approverNumber: u.approverNumber,
  });
  const audit = (db: DB, actorId: string, action: string) =>
    db.audit.unshift({ id: uid("a"), at: iso(), actorId, action });
  const log = (
    db: DB,
    c: CaseRec,
    action: string,
    actorId: string | null,
    audience: Audience,
    publicLabel?: string,
  ) =>
    db.logs.push({
      id: uid("l"),
      caseId: c.id,
      at: iso(),
      action,
      actorId,
      audience,
      ...(publicLabel ? { publicLabel } : {}),
    });
  const recordActivity = (
    db: DB,
    actorId: string | null,
    action: string,
    opts?: { caseId?: string | null; audience?: Audience },
  ) => {
    db.activities ??= [];
    db.activities.unshift({
      id: uid("act"),
      at: iso(),
      actorId,
      action,
      ...(opts?.caseId ? { caseId: opts.caseId, audience: opts.audience ?? "staff" } : {}),
    });
  };

  type PrefKey = "newReports" | "statusChanges" | "approvals" | "messages";
  function notify(
    db: DB,
    userId: string | null,
    caseId: string | null,
    title: string,
    body: string,
    /** null = always sent: the person cannot turn this one off. */
    pref: PrefKey | null,
  ) {
    const u = userById(db, userId);
    if (!u || !u.active || (pref && !u.notificationPrefs[pref])) return;
    db.notifications.push({
      id: uid("n"),
      userId: u.id,
      caseId,
      title,
      body,
      createdAt: iso(),
      read: false,
    });
  }

  const isInvolved = (c: CaseRec, userId: string) =>
    c.reporterId === userId || c.accusedId === userId || c.involvedIds.includes(userId);
  const caseCategory = (db: DB, c: CaseRec) =>
    c.categoryId === "other"
      ? c.categoryOther || "Other"
      : (db.ref.categories.find((x) => x.id === c.categoryId)?.name ?? "Unknown");
  const caseSub = (c: CaseRec) =>
    c.subcategory === "Other" ? c.subcategoryOther || "Other" : c.subcategory;
  const caseDept = (db: DB, c: CaseRec) =>
    c.departmentId === "other"
      ? c.departmentOther || "Other"
      : (depName(db, c.departmentId) ?? "Unknown");
  const noticeIssued = (c: CaseRec) => STATUS_STAGE[c.status] >= 4 && c.status !== "rejected";
  const companyReporterVisibility = (db: DB): ReporterNameVisibility =>
    db.settings?.reporterNameVisibility ?? "hidden";
  // Saved demo databases from before H-029 have no AI settings: AI on, no limit.
  const companySettings = (db: DB): CompanySettings => ({
    reporterNameVisibility: companyReporterVisibility(db),
    aiEnabled: db.settings?.aiEnabled ?? true,
    aiMonthlyTokenLimit: db.settings?.aiMonthlyTokenLimit ?? null,
  });
  const caseReporterVisibility = (c: CaseRec): ReporterNameVisibility =>
    c.reporterNameVisibility ?? "hidden";
  const visibilityLabel = (v: ReporterNameVisibility) => (v === "shown" ? "Shown" : "Hidden");

  // ---------- code of conduct ----------
  /** Workspaces saved before H-015 get the demo Code of Conduct the first time it is read. */
  const cocStore = (db: DB): CocStore => (db.coc ??= seedCoc(db.audit.at(-1)?.at ?? iso()));
  const liveCoc = (db: DB) => cocStore(db).versions.at(-1) ?? null;
  const needCocEditor = (u: UserRec) =>
    need(u.role === "hr", "Only HR can edit and publish the Code of Conduct.");
  const toCocVersion = (db: DB, v: CocVersionRec): CocVersion => ({
    version: v.version,
    sections: v.sections.map((s) => ({ ...s })),
    publishedAt: v.publishedAt,
    publishedByLabel: userById(db, v.publishedById)?.name ?? "HR",
  });
  function toCocDraft(db: DB): CocDraft {
    const { draft } = cocStore(db);
    const live = liveCoc(db);
    if (!draft)
      return {
        sections: (live?.sections ?? []).map((s) => ({ ...s })),
        basedOnVersion: live?.version ?? null,
        updatedAt: null,
        updatedByLabel: null,
        dirty: false,
        source: null,
      };
    const { blobId: _blobId, ...source } = draft.source ?? { blobId: "" };
    return {
      sections: draft.sections.map((s) => ({ ...s })),
      basedOnVersion: draft.basedOnVersion,
      updatedAt: draft.updatedAt,
      updatedByLabel: userById(db, draft.updatedById)?.name ?? "HR",
      dirty: true,
      source: draft.source ? (source as CocImportSource) : null,
    };
  }
  /** Drafts may be unfinished; this only checks shape and size. Publishing checks the rest. */
  function cleanSections(input: CocSection[]): CocSection[] {
    need(Array.isArray(input), "The draft could not be saved.");
    need(
      input.length <= COC_MAX_SECTIONS,
      `Keep the Code of Conduct under ${COC_MAX_SECTIONS} sections.`,
    );
    const ids = new Set<string>();
    return input.map((s) => {
      need(s && typeof s === "object", "The draft could not be saved.");
      const str = (v: unknown) => (typeof v === "string" ? v : "");
      let id = /^[\w-]{1,40}$/.test(str(s.id)) ? s.id : "";
      if (!id || ids.has(id)) id = uid("sec");
      ids.add(id);
      const title = str(s.title);
      const content = str(s.content);
      need(title.length <= COC_TITLE_MAX, `Keep section titles under ${COC_TITLE_MAX} characters.`);
      need(
        content.length <= COC_CONTENT_MAX,
        `Keep each section under ${COC_CONTENT_MAX} characters.`,
      );
      return {
        id,
        number: str(s.number).slice(0, 20),
        title,
        content,
        ...(s.unsure ? { unsure: true, unsureReason: str(s.unsureReason).slice(0, 500) } : {}),
      };
    });
  }

  /** The single access rule. null = no access at all. Conflicted staff fall through to their personal relation only. */
  /** Holds the Approver privilege (H-020). System Admin accounts never do. */
  function isTagged(user: UserRec) {
    return user.role !== "admin" && (user.approverTagged ?? user.approverNumber != null);
  }

  /**
   * H-021: every active approver may decide, except the reporter, the reported employee, the
   * people listed in the report and anyone added to the case chat.
   */
  function isEligibleApprover(c: CaseRec, user: UserRec) {
    return (
      isTagged(user) &&
      user.active &&
      !isInvolved(c, user.id) &&
      !c.participantIds.includes(user.id)
    );
  }

  function eligibleApprovers(db: DB, c: CaseRec) {
    return db.users.filter((x) => isEligibleApprover(c, x));
  }

  /** Report or notice of this case waiting for an approver's decision. */
  const awaitingApprover = (c: CaseRec) =>
    c.status === "pending_approval" || c.status === "nte_review" || c.status === "nod_review";

  /** Reports and notices this person could decide on now. */
  function pendingApprovalsFor(db: DB, userId: string) {
    const u = userById(db, userId);
    if (!u) return 0;
    return db.cases.filter((c) => awaitingApprover(c) && isEligibleApprover(c, u)).length;
  }

  /** Sends a new approval request to every eligible approver, or tells HR there is nobody. */
  function requestApproval(db: DB, c: CaseRec, title: string, body: string) {
    const pool = eligibleApprovers(db, c);
    pool.forEach((a) => notify(db, a.id, c.id, title, body, "approvals"));
    if (pool.length) return;
    log(db, c, "No approver is available for this case", null, "staff");
    db.users
      .filter((x) => x.role === "hr" && x.active && !isInvolved(c, x.id))
      .forEach(({ id }) =>
        notify(
          db,
          id,
          c.id,
          "No approver available",
          `${c.code} has no available approver. Give someone the Approver privilege to review it.`,
          null, // HR must act, so this is sent even when "Approvals" is off (H-021.1)
        ),
      );
  }

  function relationOf(c: CaseRec, u: UserRec): Relation | null {
    if (c.reporterId === u.id) return "reporter";
    if (c.accusedId === u.id) return noticeIssued(c) ? "accused" : null; // the accused learns of a case only through an approved NTE
    if (u.role === "hr" && !isInvolved(c, u.id)) return "hr";
    // Approvers see every case they may decide on, and the ones they decided (H-021).
    if ((c.approverId === u.id && !isInvolved(c, u.id)) || isEligibleApprover(c, u))
      return "approver";
    if (c.participantIds.includes(u.id)) return "participant";
    return null;
  }

  function hasSubmittedExplanation(db: DB, c: CaseRec) {
    return db.docs.some(
      (d) => d.caseId === c.id && d.kind === "explanation" && d.status === "submitted",
    );
  }

  /** May this person read, or post in, this chat? */
  function chatAllowed(p: CasePermissions, ch: Channel, post: boolean) {
    if (ch === "group") return post ? p.postGroupChat : p.viewGroupChat;
    if (ch === "parties") return p.viewPartiesChat;
    return !post && p.viewPrivateChat;
  }

  /** Once the Notice to Explain is issued, the people named in the report join the case chat. */
  function addNamedPeople(db: DB, c: CaseRec) {
    for (const id of c.involvedIds) {
      const person = userById(db, id);
      if (!person || !person.active || person.role === "admin") continue;
      if (id === c.reporterId || id === c.accusedId || c.participantIds.includes(id)) continue;
      c.participantIds.push(id);
      log(db, c, `${person.name} joined the case chat (named in the report)`, null, "staff");
      notify(
        db,
        id,
        c.id,
        "Added to a case",
        `You were named in ${c.code}. You can now read and write in its case chat.`,
        "messages",
      );
    }
  }

  function permsFor(db: DB, c: CaseRec, u: UserRec, rel: Relation): CasePermissions {
    const closed = c.status === "closed" || c.status === "rejected";
    // Any eligible approver may decide; turning the privilege off removes them at once.
    const mineToApprove = (rel === "approver" || rel === "hr") && isEligibleApprover(c, u);
    const pastDue = !!c.nteDueAt && now() > Date.parse(c.nteDueAt);
    return {
      viewReporter: rel !== "accused" || caseReporterVisibility(c) === "shown",
      viewEvidence: rel === "hr" || rel === "approver" || rel === "reporter",
      uploadEvidence: (rel === "reporter" || rel === "hr") && !closed,
      // The earlier reporter–HR chat: read only, shown when something was said there.
      viewPrivateChat:
        (rel === "reporter" || rel === "hr") &&
        db.messages.some((m) => m.caseId === c.id && m.channel === "private"),
      // The private chat is between the reporter and the reported employee (call of Dec 21).
      viewPartiesChat: (rel === "reporter" || rel === "accused") && noticeIssued(c),
      // One case chat for everyone in the case (Hear revisions #29).
      viewGroupChat:
        rel === "hr" ||
        rel === "approver" ||
        rel === "reporter" ||
        rel === "accused" ||
        c.participantIds.includes(u.id),
      postGroupChat:
        (rel === "hr" ||
          rel === "reporter" ||
          rel === "accused" ||
          c.participantIds.includes(u.id)) &&
        !closed,
      manageParticipants: rel === "hr" && !closed,
      decideReport: mineToApprove && c.status === "pending_approval",
      draftNte: rel === "hr" && c.status === "investigation",
      decideDocument: mineToApprove && (c.status === "nte_review" || c.status === "nod_review"),
      submitExplanation:
        rel === "accused" && c.status === "nte_issued" && !hasSubmittedExplanation(db, c),
      proceedWithoutExplanation: rel === "hr" && c.status === "nte_issued" && pastDue,
      draftNod: rel === "hr" && c.status === "explanation_received",
      useAssistant: rel === "hr" || rel === "approver" || rel === "accused",
    };
  }

  function needsAction(db: DB, c: CaseRec, u: UserRec, rel: Relation) {
    const p = permsFor(db, c, u, rel);
    return (
      p.decideReport ||
      p.decideDocument ||
      p.submitExplanation ||
      p.proceedWithoutExplanation ||
      ((p.draftNte || p.draftNod) && (c.assignedHrId === u.id || !c.assignedHrId))
    );
  }

  /** How a person is named to the viewer. */
  /** The sender's part in the case, shown beside their name in the chat (Hear revisions #13). */
  function senderRole(db: DB, c: CaseRec, id: string | null) {
    if (!id) return null;
    if (id === c.reporterId) return "Reporter";
    if (id === c.accusedId) return "Reported employee";
    const who = userById(db, id);
    if (who?.role === "hr") return "HR";
    if (c.approverId === id || (who && isEligibleApprover(c, who))) return "Approver";
    return "Participant";
  }

  function labelFor(
    db: DB,
    c: CaseRec,
    actorId: string | null,
    viewer: UserRec,
    rel?: Relation,
  ): string {
    if (!actorId) return "Hear";
    if (actorId === viewer.id) return "You";
    if (rel === "accused" && actorId === c.reporterId && caseReporterVisibility(c) === "hidden") {
      return "Confidential reporter";
    }
    const a = userById(db, actorId);
    return a ? a.name : "Former user";
  }

  function audienceOk(a: Audience, rel: Relation) {
    if (a === "all") return true;
    if (rel === "hr" || rel === "approver") return true;
    if (a === "reporter") return rel === "reporter";
    if (a === "accused") return rel === "accused";
    return false;
  }

  function summary(db: DB, c: CaseRec, u: UserRec, rel: Relation): CaseSummary {
    return {
      id: c.id,
      code: c.code,
      status: c.status,
      category: caseCategory(db, c),
      subcategory: caseSub(c),
      severity: c.severity,
      department: caseDept(db, c),
      accusedName: userById(db, c.accusedId)?.name ?? null,
      relation: rel,
      incidentDate: c.incidentDateFrom,
      incidentDateUnknown: !!c.incidentDateUnknown,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      nteDueAt: c.nteDueAt,
      needsMyAction: needsAction(db, c, u, rel),
    };
  }

  function docVisible(d: DocRec, rel: Relation, u: UserRec) {
    if (rel === "hr") return true;
    if (rel === "approver") return d.status !== "draft";
    if (rel === "accused")
      return (
        (d.kind !== "explanation" && d.status === "approved") ||
        (d.kind === "explanation" && d.authorId === u.id)
      );
    return false;
  }

  function toDoc(db: DB, c: CaseRec, d: DocRec, u: UserRec, rel: Relation): CaseDocument {
    const fields = { ...d.fields };
    if (rel === "accused") delete fields["resolutionSummary"];
    return {
      id: d.id,
      caseId: d.caseId,
      kind: d.kind,
      version: d.version,
      status: d.status,
      fields,
      authorLabel: labelFor(db, c, d.authorId, u, rel),
      createdAt: d.createdAt,
      signature: d.signature,
      aiAssisted: d.aiAssisted,
      approval: d.approval
        ? {
            byLabel: labelFor(db, c, d.approval.byId, u, rel),
            byName: userById(db, d.approval.byId)?.name ?? "Former user",
            byPosition: userById(db, d.approval.byId)?.position ?? "",
            at: d.approval.at,
            decision: d.approval.decision,
            remarks: d.approval.remarks,
            signature: d.approval.signature,
          }
        : null,
    };
  }

  function view(db: DB, c: CaseRec, u: UserRec, rel: Relation): CaseView {
    const p = permsFor(db, c, u, rel);
    const staffOrReporter = rel === "hr" || rel === "approver" || rel === "reporter";
    const ref = (id: string) => toRef(db, userById(db, id)!);
    const reporter = ref(c.reporterId);
    const visibility = caseReporterVisibility(c);
    return {
      ...summary(db, c, u, rel),
      reporter: p.viewReporter ? { id: reporter.id, name: reporter.name } : null,
      reporterNameVisibility: visibility,
      accused: ref(c.accusedId),
      involved: staffOrReporter ? c.involvedIds.map(ref) : [],
      people: staffOrReporter
        ? (c.people ??
          c.involvedIds.map((id) => ({
            employeeId: id,
            name: ref(id).name,
            role: "other" as const,
            roleOther: "Person involved",
          })))
        : [],
      approver: c.approverId ? ref(c.approverId) : null,
      noApproverAvailable:
        (rel === "hr" || rel === "approver") &&
        awaitingApprover(c) &&
        eligibleApprovers(db, c).length === 0,
      assignedHr: c.assignedHrId ? ref(c.assignedHrId) : null,
      // The reported employee reads what was reported (Hear revisions #31), and so do the
      // people in the case chat, who are asked about it (call of Dec 21).
      description:
        staffOrReporter || rel === "accused" || rel === "participant" ? c.description : null,
      source:
        c.sourceId === "other"
          ? staffOrReporter && c.sourceOther
            ? `Other: ${c.sourceOther}`
            : "Other"
          : (db.ref.sources.find((s) => s.id === c.sourceId)?.name ?? "—"),
      location:
        c.locationId === "unknown"
          ? "I can't remember"
          : (db.ref.locations.find((s) => s.id === c.locationId)?.name ?? "—"),
      incidentDateTo: c.incidentDateTo,
      explanationLapsed: c.explanationLapsed,
      resolutionSummary: rel === "accused" || rel === "participant" ? null : c.resolutionSummary,
      policy: staffOrReporter ? (c.policy ?? null) : null,
      participants: c.participantIds.map((id) => {
        const participant = ref(id);
        if (id === c.reporterId && rel === "accused" && visibility === "hidden") {
          return {
            ...participant,
            name: "Confidential reporter",
            userCode: "—",
            department: null,
            position: "",
          };
        }
        return id === c.reporterId && rel !== "hr" && id !== u.id
          ? { ...participant, userCode: "—", department: null, position: "" }
          : participant;
      }),
      invites:
        rel === "hr"
          ? (db.caseInvites ?? [])
              .filter((invite) => invite.caseId === c.id && !invite.removedAt)
              .map((invite): CaseInviteSummary => ({
                id: invite.id,
                name: invite.name,
                email: invite.email,
                role: invite.role,
                status: invite.acceptedAt ? "accepted" : "pending",
                token: invite.token,
                userId: invite.userId,
              }))
          : [],
      permissions: p,
      documents: db.docs
        .filter((d) => d.caseId === c.id && docVisible(d, rel, u))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((d) => toDoc(db, c, d, u, rel)),
      log: db.logs
        .filter((l) => l.caseId === c.id && audienceOk(l.audience, rel))
        .sort((a, b) => b.at.localeCompare(a.at))
        .map((l) => ({
          id: l.id,
          caseId: c.id,
          caseCode: c.code,
          at: l.at,
          action: l.action,
          actorLabel: labelFor(db, c, l.actorId, u, rel),
        })),
      version: c.version,
    };
  }

  function getCaseFor(db: DB, id: string, u: UserRec) {
    const c = db.cases.find((x) => x.id === id);
    const rel = c ? relationOf(c, u) : null;
    // Same message for "missing" and "forbidden" so a case code alone reveals nothing.
    if (!c || !rel)
      throw new HearError("This case does not exist or you do not have access to it.");
    return { c, rel };
  }

  function touch(c: CaseRec) {
    c.updatedAt = iso();
    c.version += 1;
  }

  function pickHr(
    db: DB,
    c: Pick<CaseRec, "reporterId" | "accusedId" | "involvedIds">,
  ): string | null {
    const load = (id: string) =>
      db.cases.filter((x) => x.assignedHrId === id && OPEN.includes(x.status)).length;
    const pool = db.users.filter(
      (u) => u.role === "hr" && u.active && !isInvolved(c as CaseRec, u.id),
    );
    pool.sort((a, b) => load(a.id) - load(b.id) || a.userCode.localeCompare(b.userCode));
    return pool[0]?.id ?? null;
  }

  async function validateFiles(files: File[]) {
    need(files.length <= 5, "Attach up to 5 files at a time.");
    for (const f of files) {
      need(
        EVIDENCE_TYPES.some((t) => f.type.startsWith(t)),
        `"${f.name}" is not supported. Attach images, videos, audio or PDF files.`,
      );
      need(f.size <= MAX_EVIDENCE_BYTES, `"${f.name}" is larger than ${MAX_EVIDENCE_MB} MB.`);
    }
  }
  async function storeEvidence(
    db: DB,
    c: CaseRec,
    files: File[],
    u: UserRec,
    links: string[] = [],
  ) {
    for (const f of files) {
      const id = uid("ev");
      await putBlob(id, f);
      db.evidence.push({
        id,
        caseId: c.id,
        fileName: f.name,
        mime: f.type,
        size: f.size,
        uploaderId: u.id,
        uploadedAt: iso(),
      });
    }
    for (const url of links) {
      db.evidence.push({
        id: uid("ev"),
        caseId: c.id,
        fileName: url,
        mime: "text/uri-list",
        size: 0,
        uploaderId: u.id,
        uploadedAt: iso(),
        url,
      });
    }
  }

  const visibleCases = (db: DB, u: UserRec) =>
    db.cases
      .map((c) => ({ c, rel: relationOf(c, u) }))
      .filter((x): x is { c: CaseRec; rel: Relation } => !!x.rel);

  // ---------- API ----------
  const api: HearApi = {
    async getMaintenance(): Promise<MaintenanceStatus> {
      const db = await load();
      return { ...db.maintenance! };
    },

    async setMaintenance(input) {
      const db = await load();
      const u = current(db);
      need(u, "Your session ended. Sign in again to continue.");
      need(u!.role === "admin", "Only the System Admin can manage maintenance mode.");
      need(
        !input.message || input.message.trim().length <= 500,
        "Keep the maintenance message to 500 characters or fewer.",
      );
      if (input.enabled && input.expectedEndAt)
        need(
          Date.parse(input.expectedEndAt) > now(),
          "Choose a future date and time for the expected end.",
        );
      const status: MaintenanceStatus = {
        enabled: input.enabled,
        message: input.enabled ? input.message?.trim() || null : null,
        expectedEndAt: input.enabled ? (input.expectedEndAt ?? null) : null,
        changedAt: iso(),
        changedByLabel: u!.name,
      };
      db.maintenance = status;
      if (myCompany() !== DEMO_COMPANY_ID) {
        const site = await load(DEMO_COMPANY_ID);
        site.maintenance = status;
        commit(site);
      }
      audit(db, u!.id, `${input.enabled ? "Turned on" : "Turned off"} maintenance mode`);
      commit(db);
      return { ...status };
    },

    async getSession() {
      const db = await load();
      const u = current(db);
      return u ? { user: toProfile(u), signature: u.signature } : null;
    },

    async signIn(email, password) {
      const em = email.trim().toLowerCase();
      const db = await loadWhere(hasEmail(em));
      const u = db.users.find((x) => x.email.toLowerCase() === em);
      const ok = u && u.passwordHash === (await hashPassword(u.email, password));
      need(ok, "That email and password do not match an account.");
      need(u!.active, "This account is deactivated. Contact your HR or System Admin.");
      sess.set(COMPANY_KEY, u!.companyId);
      sess.set(SESSION_KEY, u!.id);
      return { user: toProfile(u!), signature: u!.signature } satisfies Session;
    },

    async signUp({ name, email, password, inviteToken, acceptTerms }) {
      const db = await loadWhere((d) => d.invitations.some((i) => i.token === inviteToken));
      need(!db.maintenance?.enabled, "Hear is under maintenance. Sign-up is temporarily closed.");
      const em = email.trim().toLowerCase();
      need(
        acceptTerms === true,
        "Read and agree to the Terms and Conditions before creating an account.",
      );
      need(inviteToken, "Ask your HR team for an invitation."); // invite-only (H-028.1)
      need(name.trim().length >= 2, "Enter your full name.");
      need(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em), "Enter a valid work email.");
      need(password.length >= 8, "Use at least 8 characters for your password.");
      need(!(await emailTaken(em)), "An account with this email already exists. Sign in instead.");
      const inv = inviteToken
        ? db.invitations.find((i) => i.token === inviteToken && !i.acceptedAt)
        : null;
      need(!inviteToken || inv, "This invitation link is invalid or was already used.");
      need(
        !inv || inv.email.toLowerCase() === em,
        "Use the email address the invitation was sent to.",
      );
      const role: Role = inv?.role ?? "employee"; // no role picker: the role comes only from an invitation
      const u = await newUser(
        db,
        {
          companyId: inv!.companyId,
          name: name.trim(),
          email: em,
          role,
          departmentId: inv?.departmentId ?? null,
          position: role === "hr" ? "HR Officer" : "Associate",
        },
        password,
        !!inv?.giveApprover && role !== "admin",
      );
      if (inv) inv.acceptedAt = iso();
      const terms = db.terms!.current;
      u.termsAcceptedVersion = terms.version;
      u.termsAcceptedAt = iso();
      audit(
        db,
        u.id,
        `${u.name} (${u.userCode}) created an account${inv ? " from an invitation" : ""} and accepted Terms and Conditions version ${terms.version}`,
      );
      commit(db);
      sess.set(COMPANY_KEY, u.companyId);
      sess.set(SESSION_KEY, u.id);
      return { user: toProfile(u), signature: null };
    },

    async signOut() {
      sess.remove(SESSION_KEY);
      sess.remove(COMPANY_KEY);
    },

    async getInvitation(token) {
      const db = await loadWhere((d) => d.invitations.some((i) => i.token === token));
      need(!db.maintenance?.enabled, "Hear is under maintenance. Sign-up is temporarily closed.");
      const i = db.invitations.find((x) => x.token === token && !x.acceptedAt);
      return i ? toInvitation(db, i) : null;
    },

    async requestPasswordReset(email) {
      const db = await loadWhere(hasEmail(email.trim().toLowerCase()));
      const u = db.users.find((x) => x.email.toLowerCase() === email.trim().toLowerCase());
      if (!u) return { resetToken: null }; // same response either way in production; demo shows the link
      u.resetToken = rand(16);
      commit(db);
      return { resetToken: u.resetToken };
    },

    async resetPassword(token, password) {
      const db = await loadWhere((d) => d.users.some((x) => x.resetToken === token));
      const u = db.users.find((x) => x.resetToken === token);
      need(u, "This reset link has expired. Request a new one.");
      need(password.length >= 8, "Use at least 8 characters for your password.");
      u!.passwordHash = await hashPassword(u!.email, password);
      u!.resetToken = null;
      recordActivity(db, u!.id, "Reset account password");
      commit(db);
    },

    async changePassword(cur, next) {
      const db = await load();
      const u = me(db);
      need(
        u.passwordHash === (await hashPassword(u.email, cur)),
        "Your current password is incorrect.",
      );
      need(next.length >= 8, "Use at least 8 characters for your new password.");
      need(
        (await hashPassword(u.email, next)) !== u.passwordHash,
        "Choose a password that is different from your current one.",
      );
      u.passwordHash = await hashPassword(u.email, next);
      u.mustChangePassword = false;
      recordActivity(db, u.id, "Changed account password");
      commit(db);
    },

    async completeTemporaryPassword(next) {
      const db = await load();
      const u = me(db);
      need(u.mustChangePassword, "This account already has a password.");
      need(next.length >= 8, "Use at least 8 characters for your new password.");
      need(
        (await hashPassword(u.email, next)) !== u.passwordHash,
        "Choose a password that is different from the temporary one.",
      );
      u.passwordHash = await hashPassword(u.email, next);
      u.mustChangePassword = false;
      recordActivity(db, u.id, "Chose a new password");
      commit(db);
      return { user: toProfile(u), signature: u.signature };
    },

    async updateProfile(patch) {
      const db = await load();
      const u = me(db);
      if (patch.name !== undefined) {
        need(patch.name.trim().length >= 2, "Enter your full name.");
        u.name = patch.name.trim();
      }
      if (patch.position !== undefined) u.position = patch.position;
      if (patch.departmentId !== undefined) u.departmentId = patch.departmentId;
      if (patch.notificationPrefs)
        u.notificationPrefs = { ...u.notificationPrefs, ...patch.notificationPrefs };
      if (patch.reportLayout) u.reportLayout = patch.reportLayout;
      const layoutOnly = Object.keys(patch).length === 1 && !!patch.reportLayout;
      const prefsOnly =
        patch.notificationPrefs &&
        patch.name === undefined &&
        patch.position === undefined &&
        patch.departmentId === undefined;
      // Switching the report form layout is a view choice, not activity worth listing (H-027).
      if (!layoutOnly)
        recordActivity(
          db,
          u.id,
          prefsOnly ? "Updated notification preferences" : "Updated profile details",
        );
      commit(db);
      return toProfile(u);
    },

    async saveSignature(dataUrl) {
      const db = await load();
      const u = me(db);
      need(!dataUrl || isValidSignatureDataUrl(dataUrl), SIGNATURE_ERROR);
      u.signature = dataUrl;
      recordActivity(db, u.id, dataUrl ? "Updated eSignature" : "Removed eSignature");
      commit(db);
    },

    // ----- people -----
    async listPeople() {
      const db = await load();
      const u = me(db);
      return db.users
        .filter((x) => x.active && x.id !== u.id)
        .map((x) => toRef(db, x))
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    async listApprovers() {
      const db = await load();
      me(db);
      return db.users
        .filter((x) => isTagged(x) && x.active)
        .sort((a, b) => (a.approverNumber ?? 0) - (b.approverNumber ?? 0))
        .map((x) => toRef(db, x));
    },

    async listApproverPrivileges() {
      const db = await load();
      need(me(db).role === "hr", "Only HR can change the Approver privilege.");
      return db.users
        .filter((x) => x.active && x.role !== "admin")
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((x) => ({ person: toRef(db, x), isApprover: isTagged(x) }));
    },

    async countPendingApprovals(id) {
      const db = await load();
      need(me(db).role === "hr", "Only HR can change the Approver privilege.");
      return pendingApprovalsFor(db, id);
    },

    async setApproverPrivilege(id, on) {
      const db = await load();
      const actor = me(db);
      need(actor.role === "hr", "Only HR can change the Approver privilege.");
      const user = userById(db, id);
      need(user, "Account not found.");
      need(user!.role !== "admin", "System Admin accounts cannot be approvers.");
      need(user!.active, "Reactivate this account before changing the Approver privilege.");
      if (isTagged(user!) === on) return;
      // The number is assigned once and kept, so turning it off and on again keeps it.
      if (on && !user!.approverNumber)
        user!.approverNumber = Math.max(0, ...db.users.map((x) => x.approverNumber ?? 0)) + 1;
      user!.approverTagged = on;
      audit(
        db,
        actor.id,
        `Turned ${on ? "on" : "off"} the Approver privilege for ${user!.name} (${user!.userCode})${on ? ` as Approver ${user!.approverNumber}` : ""}`,
      );
      commit(db);
    },

    async listAccounts(q: AccountQuery) {
      const db = await load();
      const u = me(db);
      need(u.role === "admin" || u.role === "hr", "Only System Admin and HR can view accounts.");
      const term = (q.q ?? "").toLowerCase();
      const rows = db.users.filter(
        (x) =>
          (!term || [x.name, x.email, x.userCode].some((s) => s.toLowerCase().includes(term))) &&
          (!q.role || q.role === "all" || x.role === q.role) &&
          (!q.approversOnly || isTagged(x)) &&
          (!q.status || q.status === "all" || (q.status === "active") === x.active),
      );
      const order: Record<Role, number> = { admin: 0, hr: 1, employee: 2 };
      rows.sort((a, b) =>
        q.sort === "newest"
          ? b.createdAt.localeCompare(a.createdAt)
          : q.sort === "role"
            ? order[a.role] - order[b.role] || a.name.localeCompare(b.name)
            : a.name.localeCompare(b.name),
      );
      const size = q.pageSize ?? 8;
      const page = Math.max(1, q.page ?? 1);
      return {
        rows: rows.slice((page - 1) * size, page * size).map(toProfile),
        total: rows.length,
      };
    },

    async inviteUser({ name, email, role, departmentId, giveApprover = false }) {
      const db = await load();
      const u = me(db);
      const allowed: Role[] = u.role === "admin" || u.role === "hr" ? ["hr", "employee"] : [];
      need(allowed.includes(role), "You cannot send invitations.");
      need(!giveApprover || u.role === "hr", "Only HR can give the Approver privilege.");
      const em = email.trim().toLowerCase();
      need(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em), "Enter a valid email address.");
      // The name is optional: the person enters their own at first sign-in (#15).
      need(name.trim().length <= 120, "Keep the name under 120 characters.");
      need(!(await emailTaken(em)), "Someone already has an account with this email.");
      const pending = db.invitations.find((x) => x.email === em && !x.acceptedAt);
      const tempPassword = `Hear-${rand(6)}`;
      const position = role === "hr" ? "HR Officer" : "Associate";
      const person = await newUser(
        db,
        {
          companyId: u.companyId,
          name: name.trim().length >= 2 ? name.trim() : em.split("@")[0]!,
          email: em,
          role,
          departmentId: departmentId ?? pending?.departmentId ?? null,
          position,
        },
        tempPassword,
        giveApprover && role !== "admin",
      );
      person.mustChangePassword = true;
      if (pending) {
        pending.acceptedAt = iso();
        pending.name = person.name;
        pending.role = role;
        pending.giveApprover = giveApprover;
      } else {
        db.invitations.unshift({
          id: uid("inv"),
          companyId: u.companyId,
          email: em,
          name: person.name,
          role,
          giveApprover,
          departmentId,
          token: rand(20),
          invitedById: u.id,
          createdAt: iso(),
          acceptedAt: iso(),
        });
      }
      audit(
        db,
        u.id,
        `Invited ${em} as ${ROLE_LABEL[role]}${giveApprover ? " with the Approver privilege" : ""}`,
      );
      commit(db);
      return { profile: toProfile(person), tempPassword };
    },

    async sendEmail(input) {
      // Same checks as email_to_send() on Supabase. The demo has no mail server, so nothing
      // leaves the browser.
      const db = await load();
      const u = me(db);
      if (input.kind === "account") {
        need(u.role === "admin" || u.role === "hr", "You cannot send invitations.");
        const em = input.email.trim().toLowerCase();
        const t = db.users.find((x) => x.email.toLowerCase() === em && x.companyId === u.companyId);
        need(t?.mustChangePassword, "This account no longer has a temporary password to send.");
      } else if (input.kind === "case") {
        const inv = db.caseInvites?.find(
          (x) => x.token === input.token && !x.acceptedAt && !x.removedAt,
        );
        need(inv, "This invitation was accepted or removed.");
        const { c, rel } = getCaseFor(db, inv!.caseId, u);
        need(permsFor(db, c, u, rel).manageParticipants, "Only HR can invite people to a case.");
      } else {
        const code = input.code.trim().toUpperCase();
        need(
          db.cases.some((x) => x.code === code && x.reporterId === u.id),
          "Only the person who filed this report can send this notice.",
        );
      }
    },

    async listInvitations() {
      const db = await load();
      const u = me(db);
      need(u.role === "admin" || u.role === "hr", "Only System Admin and HR can view invitations.");
      return db.invitations.map((i) => toInvitation(db, i));
    },

    async updateAccount(id, patch) {
      const db = await load();
      const u = me(db);
      const t = db.users.find((x) => x.id === id);
      need(t, "Account not found.");
      const canEdit = u.role === "admin" || (u.role === "hr" && t!.role === "employee");
      need(canEdit, "You cannot edit this account.");
      need(!(patch.active === false && t!.id === u.id), "You cannot deactivate your own account.");
      Object.assign(t!, patch);
      audit(
        db,
        u.id,
        `${patch.active === false ? "Deactivated" : patch.active === true ? "Reactivated" : "Edited"} ${t!.name} (${t!.userCode})`,
      );
      commit(db);
      return toProfile(t!);
    },

    // ----- company settings -----
    async listCompanies(): Promise<CompanyListing[]> {
      const db = await load();
      const u = me(db);
      need(
        u.role === "admin" && u.companyId === DEMO_COMPANY_ID,
        "Only the Hear System Admin can see companies.",
      );
      const out: CompanyListing[] = [];
      for (const id of DEMO_COMPANY_IDS) {
        const x = await load(id);
        const co = x.companies.find((c) => c.id === id)!;
        const hr = x.users.find((p) => p.role === "hr" && p.companyId === id);
        const active = x.users.some(
          (p) => p.companyId === id && p.active && p.role !== "employee" && !p.mustChangePassword,
        );
        out.push({
          id,
          name: co.name,
          code: co.code,
          status: co.status === "suspended" ? "suspended" : active ? "active" : "inactive",
          hrName: hr?.name ?? null,
          hrEmail: hr?.email ?? null,
          people: x.users.filter((p) => p.companyId === id && p.active && p.role !== "admin")
            .length,
          createdAt: co.createdAt,
        });
      }
      return out;
    },

    async createCompany() {
      const db = await load();
      const u = me(db);
      need(
        u.role === "admin" && u.companyId === DEMO_COMPANY_ID,
        "Only the Hear System Admin can add companies.",
      );
      throw new HearError(
        "The demo has two fixed companies. Adding a company works on the live site.",
      );
    },

    async getMyCompany() {
      const db = await load();
      const u = me(db);
      return db.companies.find((c) => c.id === u.companyId)!;
    },

    async getCompanySettings(): Promise<CompanySettings> {
      const db = await load();
      me(db);
      return companySettings(db);
    },

    async updateCompanySettings(patch): Promise<CompanySettings> {
      const db = await load();
      const u = me(db);
      need(
        u.role === "hr" || u.role === "admin",
        "Only HR or the System Admin can change company settings.",
      );
      const prev = companyReporterVisibility(db);
      const next = patch.reporterNameVisibility ?? prev;
      need(next === "hidden" || next === "shown", "Choose Hidden or Shown.");
      db.settings = { ...db.settings, reporterNameVisibility: next };
      if (next !== prev) {
        audit(
          db,
          u.id,
          `Changed "Reporter name visible to reported employee" from ${visibilityLabel(prev)} to ${visibilityLabel(next)}`,
        );
        commit(db);
      }
      return companySettings(db);
    },

    // H-029. Demo mode has no AI provider: Hear Assist answers from the rules, and the switch
    // only shows or hides it, as on Supabase.
    async updateAiSettings(enabled, monthlyTokenLimit): Promise<CompanySettings> {
      const db = await load();
      const u = me(db);
      need(u.role === "admin", "Only the System Admin can change the AI assistant settings.");
      need(
        monthlyTokenLimit === null ||
          (Number.isInteger(monthlyTokenLimit) && monthlyTokenLimit >= 1),
        "The monthly limit must be at least 1 token, or empty for no limit.",
      );
      const prev = companySettings(db);
      db.settings = { ...db.settings, aiEnabled: enabled, aiMonthlyTokenLimit: monthlyTokenLimit };
      const changes: string[] = [];
      if (prev.aiEnabled !== enabled)
        changes.push(`Turned the AI assistant ${enabled ? "on" : "off"}`);
      if (prev.aiMonthlyTokenLimit !== monthlyTokenLimit)
        changes.push(
          monthlyTokenLimit === null
            ? "removed its monthly limit"
            : `set its monthly limit to ${monthlyTokenLimit} tokens`,
        );
      if (changes.length) {
        if (!changes[0]!.startsWith("Turned"))
          changes[0] = `Changed the AI assistant: ${changes[0]}`;
        audit(db, u.id, changes.join(" and "));
        commit(db);
      }
      return companySettings(db);
    },

    async getAiStatus() {
      const db = await load();
      me(db);
      return { enabled: companySettings(db).aiEnabled, available: false, usedPercent: null };
    },

    async getTerms() {
      const db = await load();
      return toTerms(db, db.terms!.current);
    },

    async acceptTerms() {
      const db = await load();
      const u = me(db);
      const current = db.terms!.current;
      if (u.termsAcceptedVersion !== current.version) {
        u.termsAcceptedVersion = current.version;
        u.termsAcceptedAt = iso();
        audit(db, u.id, `Accepted Terms and Conditions version ${current.version}`);
        commit(db);
      }
      return { user: toProfile(u), signature: u.signature };
    },

    async publishTerms(sections) {
      const db = await load();
      const u = me(db);
      need(
        u.role === "hr" || u.role === "admin",
        "Only HR or the System Admin can publish the Terms and Conditions.",
      );
      const nextSections = cleanTerms(sections);
      const current = db.terms!.current;
      const same =
        nextSections.length === current.sections.length &&
        nextSections.every(
          (s, i) => s.title === current.sections[i]?.title && s.body === current.sections[i]?.body,
        );
      if (same) return toTerms(db, current);
      const published = {
        version: current.version + 1,
        sections: nextSections,
        publishedAt: iso(),
        publishedById: u.id,
      };
      db.terms = { current: published, history: [...db.terms!.history, current] };
      audit(db, u.id, `Published Terms and Conditions version ${published.version}`);
      commit(db);
      return toTerms(db, published);
    },

    // ----- reference data -----
    async getReferenceData(includeInactive = false): Promise<ReferenceData> {
      const db = await load();
      const f = <T extends { active: boolean }>(xs: T[]) =>
        includeInactive ? xs : xs.filter((x) => x.active);
      return {
        categories: f(db.ref.categories),
        departments: f(db.ref.departments),
        locations: f(db.ref.locations),
        sources: f(db.ref.sources),
        positions: f(db.ref.positions),
      };
    },

    async saveRefItem(kind, item) {
      const db = await load();
      const u = me(db);
      needRefAccess(u, kind);
      const list: RefItem[] = db.ref[kind];
      const name = item.name.trim().replace(/\s+/g, " ");
      const place = kind === "locations" || kind === "departments";
      need(name.length > 0, place ? `Enter a ${kindLabel(kind)} name.` : "Enter a name.");
      need(place || name.length >= 2, "Enter a name.");
      const existing = item.id ? list.find((y) => y.id === item.id) : undefined;
      if (item.id && !existing) throw new HearError("Item not found.");
      const same = list.find(
        (x) => x.name.toLowerCase() === name.toLowerCase() && x.id !== item.id,
      );
      need(
        !same,
        same?.active === false
          ? `"${same.name}" already exists but is turned off. Turn it back on instead.`
          : `"${name}" already exists.`,
      );
      if (existing) {
        const old = existing.name;
        existing.name = name;
        if ("subcategories" in existing && item.subcategories)
          (existing as Category).subcategories = clean(item.subcategories);
        audit(db, u.id, `Renamed ${kindLabel(kind)} "${old}" to "${name}"`);
      } else {
        const it = { id: uid(kind.slice(0, 3)), name, active: true };
        if (kind === "categories")
          db.ref.categories.push({ ...it, subcategories: clean(item.subcategories ?? []) });
        else db.ref[kind].push(it);
        audit(db, u.id, `Added ${kindLabel(kind)} "${name}"`);
      }
      commit(db);
    },

    async setRefActive(kind, id, active) {
      const db = await load();
      const u = me(db);
      needRefAccess(u, kind);
      const x = (db.ref[kind] as RefItem[]).find((y) => y.id === id);
      if (!x) throw new HearError("Item not found.");
      x.active = active; // deactivate, never delete: old cases keep their labels
      audit(db, u.id, `${active ? "Reactivated" : "Deactivated"} ${kindLabel(kind)} "${x.name}"`);
      commit(db);
    },

    async listAudit(): Promise<AuditEntry[]> {
      const db = await load();
      const u = me(db);
      need(u.role === "admin", "Only the System Admin can view the audit log.");
      return db.audit.slice(0, 200).map((a) => ({
        id: a.id,
        at: a.at,
        action: a.action,
        actorLabel: userById(db, a.actorId)?.name ?? "System",
      }));
    },

    // ----- cases -----
    async submitReport(input: ReportInput, files: File[]) {
      const db = await load();
      const u = me(db);
      need(
        u.role !== "admin",
        "System Admin accounts cannot file reports. Use a personal account.",
      );
      need(u.signature, "Add your eSignature in your Profile before filing a report.");
      need(
        input.termsAccepted === true,
        "Confirm this report is true and agree to the Terms and Conditions before submitting.",
      );
      // rate limit (anti-spam)
      const mine = db.cases
        .filter((c) => c.reporterId === u.id)
        .map((c) => Date.parse(c.createdAt));
      const lastHour = mine.filter((t) => now() - t < 3600_000);
      if (lastHour.length >= RATE_PER_HOUR) {
        const at = new Date(Math.min(...lastHour) + 3600_000).toLocaleTimeString("en-PH", {
          hour: "numeric",
          minute: "2-digit",
        });
        throw new HearError(
          `You've filed ${RATE_PER_HOUR} reports in the last hour. You can file again after ${at}.`,
        );
      }
      need(
        mine.filter((t) => now() - t < 86400_000).length < RATE_PER_DAY,
        `You've reached the limit of ${RATE_PER_DAY} reports in 24 hours.`,
      );

      // validation (same rules as the database constraints)
      const accused = db.users.find((x) => x.id === input.accusedId && x.active);
      need(accused, "Choose the person you are reporting from the list.");
      need(accused!.id !== u.id, "You cannot report yourself.");
      const people: CasePerson[] | undefined = input.people?.map((person) => {
        need(
          Object.prototype.hasOwnProperty.call(CASE_PERSON_ROLE_LABEL, person.role),
          "Choose a role for each person.",
        );
        const employee = person.employeeId
          ? db.users.find((x) => x.id === person.employeeId && x.active && x.role !== "admin")
          : null;
        need(!person.employeeId || employee, "Choose a valid employee.");
        need(
          !employee || (employee.id !== u.id && employee.id !== accused!.id),
          "The reporter and reported person are already listed separately.",
        );
        const name = employee?.name ?? person.name.trim();
        need(name.length > 0, "Enter a name for each person.");
        const roleOther = person.role === "other" ? person.roleOther.trim() : "";
        need(
          person.role !== "other" || roleOther.length > 0,
          "Describe the person's role when choosing Other.",
        );
        return { employeeId: employee?.id ?? null, name, role: person.role, roleOther };
      });
      const involved = [
        ...new Set(
          people ? people.flatMap((p) => (p.employeeId ? [p.employeeId] : [])) : input.involvedIds,
        ),
      ].filter((id) => id !== accused!.id && id !== u.id);
      need(
        involved.every((id) => db.users.some((x) => x.id === id && x.active)),
        "One of the persons involved is not a valid account.",
      );
      if (input.categoryId === "other")
        need(
          (input.categoryOther ?? "").trim().length >= 3,
          'Describe the category in the "Other" field.',
        );
      else {
        const cat = db.ref.categories.find((c) => c.id === input.categoryId && c.active);
        need(cat, "Choose a category from the list.");
        need(
          input.subcategory === "Other" || cat!.subcategories.includes(input.subcategory),
          "That subcategory does not belong to the chosen category.",
        );
      }
      if (input.subcategory === "Other" || input.categoryId === "other")
        need(
          (input.subcategoryOther ?? "").trim().length >= 3 || input.categoryId === "other",
          'Describe the subcategory in the "Other" field.',
        );
      if (input.sourceId === "other") {
        const sourceOther = (input.sourceOther ?? "").trim();
        need(
          sourceOther.length >= 3 && sourceOther.length <= 300,
          "Describe how you know about this (3–300 characters).",
        );
      } else
        need(
          db.ref.sources.some((s) => s.id === input.sourceId && s.active),
          "Tell us how you know about this.",
        );
      need(
        input.locationId === "unknown" ||
          db.ref.locations.some((s) => s.id === input.locationId && s.active),
        "Choose where it happened.",
      );
      if (!input.departmentId && input.locationId === "unknown") {
        // Someone who can't remember where it happened may not know the department either.
      } else if (input.departmentId === "other")
        need((input.departmentOther ?? "").trim().length >= 2, "Enter the department name.");
      else {
        const dep = db.ref.departments.find((s) => s.id === input.departmentId);
        need(dep?.active, "Choose a department.");
      }
      const today = new Date(now()).toISOString().slice(0, 10);
      const dateUnknown = !!input.incidentDateUnknown;
      const dateFrom = dateUnknown ? today : input.incidentDateFrom;
      need(
        /^\d{4}-\d{2}-\d{2}$/.test(dateFrom),
        'Enter the incident date, or tick "I don\'t remember".',
      );
      need(dateFrom <= today, "The incident date cannot be in the future.");
      if (input.incidentDateTo && !dateUnknown) {
        need(input.incidentDateTo <= today, "The end date cannot be in the future.");
        need(
          input.incidentDateTo >= input.incidentDateFrom,
          "The end date must be on or after the start date.",
        );
      }
      const desc = input.description.trim();
      need(
        desc.length >= DESCRIPTION_MIN,
        `Describe what happened in at least ${DESCRIPTION_MIN} characters.`,
      );
      need(
        desc.length <= DESCRIPTION_MAX,
        `Keep the description under ${DESCRIPTION_MAX} characters.`,
      );
      await validateFiles(files);

      // Snapshot the chosen section, so later Code of Conduct versions never change this report.
      let policy: PolicyRef | null = null;
      if (input.policySectionId) {
        const live = liveCoc(db);
        const sec = live?.sections.find((s) => s.id === input.policySectionId);
        need(
          sec,
          "That Code of Conduct section is no longer published. Choose the policy concerned again.",
        );
        policy = {
          sectionId: sec!.id,
          number: sec!.number,
          title: sec!.title,
          version: live!.version,
        };
      }

      const links = input.evidenceLinks ?? [];
      need(
        Array.isArray(links) && links.length <= MAX_EVIDENCE_LINKS,
        `Attach up to ${MAX_EVIDENCE_LINKS} evidence links.`,
      );
      const evidenceLinks = links.map((link) => {
        const url = normalizeEvidenceUrl(link);
        need(url, "Enter a valid evidence link starting with https:// or http://.");
        return url!;
      });

      let code: string;
      do code = `HEAR-${new Date(now()).getFullYear().toString().slice(2)}-${rand(4)}`;
      while (db.cases.some((c) => c.code === code));
      const base = { reporterId: u.id, accusedId: accused!.id, involvedIds: involved };
      const c: CaseRec = {
        id: uid("c"),
        code,
        ...base,
        ...(people ? { people } : {}),
        categoryId: input.categoryId,
        categoryOther: input.categoryOther?.trim() ?? "",
        subcategory: input.categoryId === "other" ? "Other" : input.subcategory,
        subcategoryOther: input.subcategoryOther?.trim() ?? "",
        severity: input.severity,
        sourceId: input.sourceId,
        ...(input.sourceId === "other" ? { sourceOther: input.sourceOther!.trim() } : {}),
        incidentDateFrom: dateFrom,
        incidentDateTo: dateUnknown ? null : input.incidentDateTo || null,
        ...(dateUnknown ? { incidentDateUnknown: true } : {}),
        locationId: input.locationId,
        departmentId: input.departmentId,
        departmentOther: input.departmentOther?.trim() ?? "",
        description: desc,
        approverId: null,
        assignedHrId: pickHr(db, base),
        status: "pending_approval",
        participantIds: [],
        nteDueAt: null,
        explanationLapsed: false,
        resolutionSummary: null,
        createdAt: iso(),
        updatedAt: iso(),
        closedAt: null,
        reporterNameVisibility: companyReporterVisibility(db),
        policy,
        termsVersion: db.terms!.current.version,
        termsAcceptedAt: iso(),
        version: 1,
      };
      db.cases.push(c);
      await storeEvidence(db, c, files, u, evidenceLinks);
      log(
        db,
        c,
        files.length
          ? `Report filed with ${files.length} attachment${files.length > 1 ? "s" : ""}`
          : "Report filed",
        u.id,
        "reporter",
        "Report received",
      );
      const cat = caseCategory(db, c);
      if (c.assignedHrId) {
        log(db, c, `Assigned to ${userById(db, c.assignedHrId)!.name}`, null, "staff");
        notify(
          db,
          c.assignedHrId,
          c.id,
          "New report filed",
          `${c.code} (${cat}) was assigned to you and is awaiting approver review.`,
          "newReports",
        );
      } else {
        log(db, c, "No HR officer without a conflict is available", null, "staff");
        db.users
          .filter((x) => x.role === "admin")
          .forEach((a) =>
            notify(
              db,
              a.id,
              null,
              "A case needs an HR officer",
              `${c.code} could not be assigned: every HR account is part of the report. Invite another HR officer.`,
              "newReports",
            ),
          );
      }
      if (eligibleApprovers(db, c).length)
        requestApproval(
          db,
          c,
          "New report to review",
          `${c.code} (${cat}) is waiting for an approver's decision.`,
        );
      else {
        // No approver without a conflict: straight to investigation, and HR is told (#27).
        c.status = "investigation";
        log(
          db,
          c,
          "Approved automatically: no approver without a conflict was available",
          null,
          "staff",
          "Reviewed and accepted",
        );
        notify(
          db,
          c.reporterId,
          c.id,
          "Your report was accepted",
          `${c.code} is now under investigation.`,
          "statusChanges",
        );
        db.users
          .filter(
            (x) =>
              x.role === "hr" && x.active && x.companyId === u.companyId && !isInvolved(c, x.id),
          )
          .forEach(({ id }) =>
            notify(
              db,
              id,
              c.id,
              "Report approved automatically",
              `${c.code} had no approver without a conflict, so it went straight to investigation.`,
              null,
            ),
          );
      }
      commit(db);
      return {
        id: c.id,
        code: c.code,
        reported: { name: accused!.name, email: accused!.email },
      };
    },

    async listCases(f: CaseFilters) {
      const db = await load();
      const u = me(db);
      const q = (f.q ?? "").trim().toLowerCase();
      let rows = visibleCases(db, u)
        .map(({ c, rel }) => summary(db, c, u, rel))
        .filter(
          (s) =>
            (!q ||
              [s.code, s.category, s.subcategory, s.department, s.accusedName ?? ""].some((x) =>
                x.toLowerCase().includes(q),
              )) &&
            (!f.status ||
              f.status === "all" ||
              (f.status === "open" ? OPEN.includes(s.status) : s.status === f.status)) &&
            (!f.relation || f.relation === "all" || s.relation === f.relation),
        );
      if (f.categoryId)
        rows = rows.filter((s) => db.cases.find((c) => c.id === s.id)!.categoryId === f.categoryId);
      if (f.departmentId)
        rows = rows.filter(
          (s) => db.cases.find((c) => c.id === s.id)!.departmentId === f.departmentId,
        );
      // the accused sees a case only as a notice; hide the accused name from their own list for clarity
      rows = rows.map((s) => (s.relation === "accused" ? { ...s, accusedName: null } : s));
      const sort = f.sort ?? "updated";
      rows.sort((a, b) =>
        sort === "newest"
          ? b.createdAt.localeCompare(a.createdAt)
          : sort === "oldest"
            ? a.createdAt.localeCompare(b.createdAt)
            : sort === "severity"
              ? SEV_RANK[a.severity] - SEV_RANK[b.severity]
              : b.updatedAt.localeCompare(a.updatedAt),
      );
      return rows;
    },

    async getCase(id) {
      const db = await load();
      const u = me(db);
      const { c, rel } = getCaseFor(db, id, u);
      return view(db, c, u, rel);
    },

    async decideReport(caseId, approve, remarks) {
      const db = await load();
      const u = me(db);
      const { c, rel } = getCaseFor(db, caseId, u);
      if (c.status !== "pending_approval") {
        const by = userById(db, c.approverId)?.name;
        throw new HearError(
          by
            ? `This report was already decided by ${by}. Refresh to see the latest status.`
            : `This report was already ${c.status === "rejected" ? "rejected" : "approved"}. Refresh to see the latest status.`,
        );
      }
      need(
        permsFor(db, c, u, rel).decideReport,
        "Only an approver who is not part of this report can decide on it.",
      );
      need(
        approve || remarks.trim().length >= 10,
        "Give a reason for rejecting (at least 10 characters) so the reporter knows what to do next.",
      );
      c.status = approve ? "investigation" : "rejected";
      c.approverId = u.id; // the first decision counts
      if (!approve) c.closedAt = iso();
      touch(c);
      log(
        db,
        c,
        approve ? "Report approved for investigation" : `Report rejected: ${remarks.trim()}`,
        u.id,
        "reporter",
        approve ? "Reviewed and accepted" : "Reviewed and not accepted",
      );
      if (remarks.trim() && approve)
        log(db, c, `Approver remarks: ${remarks.trim()}`, u.id, "staff");
      notify(
        db,
        c.reporterId,
        c.id,
        approve ? "Your report was accepted" : "Your report was not accepted",
        approve ? `${c.code} is now under investigation.` : `${c.code}: ${remarks.trim()}`,
        "statusChanges",
      );
      if (approve)
        notify(
          db,
          c.assignedHrId,
          c.id,
          "Report approved",
          `${c.code} is ready for investigation.`,
          "approvals",
        );
      commit(db);
    },

    async saveDocument(caseId, kind: DocKind, fields, { submit, signature, aiAssisted }) {
      const db = await load();
      const u = me(db);
      const { c, rel } = getCaseFor(db, caseId, u);
      const p = permsFor(db, c, u, rel);
      if (kind === "nte")
        need(
          p.draftNte,
          c.status === "nte_review"
            ? "The NTE is already waiting for approval."
            : "An NTE can be drafted only after the report is approved and while the case is under investigation.",
        );
      if (kind === "nod")
        need(
          p.draftNod,
          "A NOD can be drafted only after the explanation is received or the deadline has passed.",
        );
      if (kind === "explanation")
        need(p.submitExplanation, "You can reply only to an issued Notice to Explain.");
      const required: Record<DocKind, string[]> = {
        nte: ["to", "subject", "allegations", "policy", "instructions"],
        explanation: ["body"],
        nod: ["to", "subject", "employmentStatus", "findings", "penalty", "resolutionSummary"],
      };
      if (submit) {
        for (const k of required[kind])
          need(
            (fields[k] ?? "").trim().length > 0,
            `Fill in "${k === "resolutionSummary" ? "Resolution summary" : k === "employmentStatus" ? "Employment status" : k[0]!.toUpperCase() + k.slice(1)}" before submitting.`,
          );
        if (kind === "nod")
          need(
            isValidEffectivity(fields["effectivity"], fields["penalty"]),
            "Choose a valid effectivity before submitting.",
          );
      }
      if (signature) need(u.signature, "Save your eSignature in Settings first.");
      const sig =
        signature && u.signature ? { name: u.name, image: u.signature, signedAt: iso() } : null;
      const clean = { ...fields, caseCode: c.code };

      const existingDraft = db.docs.find(
        (d) => d.caseId === c.id && d.kind === kind && d.status === "draft" && d.authorId === u.id,
      );
      const versions = db.docs
        .filter((d) => d.caseId === c.id && d.kind === kind)
        .map((d) => d.version);
      const doc: DocRec = existingDraft ?? {
        id: uid("d"),
        caseId: c.id,
        kind,
        version: (versions.length ? Math.max(...versions) : 0) + 1,
        status: "draft",
        fields: {},
        authorId: u.id,
        createdAt: iso(),
        signature: null,
        approval: null,
        aiAssisted: false,
      };
      doc.fields = clean;
      doc.signature = sig;
      doc.aiAssisted = doc.aiAssisted || !!aiAssisted;
      if (!existingDraft) db.docs.push(doc);

      if (submit) {
        if (kind === "explanation") {
          doc.status = "submitted";
          c.status = "explanation_received";
          log(db, c, "Written explanation submitted", u.id, "accused", "Explanation received");
          notify(
            db,
            c.assignedHrId,
            c.id,
            "Explanation received",
            `${c.code}: the employee replied to the NTE.`,
            "statusChanges",
          );
        } else {
          doc.status = "pending_approval";
          c.status = kind === "nte" ? "nte_review" : "nod_review";
          log(
            db,
            c,
            `${DOC_LABEL[kind]} v${doc.version} sent for approval${doc.aiAssisted ? " (AI-assisted, reviewed by HR)" : ""}`,
            u.id,
            "staff",
          );
          requestApproval(
            db,
            c,
            `${kind.toUpperCase()} to approve`,
            `${c.code}: ${DOC_LABEL[kind]} v${doc.version} is waiting for an approver's decision.`,
          );
        }
        doc.createdAt = iso();
        touch(c);
      } else {
        recordActivity(db, u.id, `Saved ${DOC_LABEL[kind]} v${doc.version} draft`, {
          caseId: c.id,
          audience: kind === "explanation" ? "accused" : "staff",
        });
      }
      commit(db);
      return toDoc(db, c, doc, u, rel);
    },

    async decideDocument(docId, approve, remarks, sign) {
      const db = await load();
      const u = me(db);
      const d = db.docs.find((x) => x.id === docId);
      need(d, "Document not found.");
      const { c, rel } = getCaseFor(db, d!.caseId, u);
      if (d!.status !== "pending_approval") {
        const by = userById(db, d!.approval?.byId ?? null)?.name;
        throw new HearError(
          by
            ? `This ${DOC_LABEL[d!.kind]} was already decided by ${by}. Refresh to see the latest version.`
            : `This ${DOC_LABEL[d!.kind]} was already ${d!.status === "approved" ? "approved" : "decided"}. Refresh to see the latest version.`,
        );
      }
      need(
        permsFor(db, c, u, rel).decideDocument,
        "Only an approver who is not part of this case can approve its notices.",
      );
      need(
        approve || remarks.trim().length >= 10,
        "Explain what HR should revise (at least 10 characters).",
      );
      // An approved notice always carries the approver's signature (call of Dec 21).
      if (sign || approve)
        need(
          u.signature,
          "Save your eSignature in Settings first. An approved notice carries your signature.",
        );
      d!.status = approve ? "approved" : "rejected";
      d!.approval = {
        byId: u.id,
        at: iso(),
        decision: approve ? "approved" : "rejected",
        remarks: remarks.trim(),
        signature:
          approve && u.signature ? { name: u.name, image: u.signature, signedAt: iso() } : null,
      };
      const label = DOC_LABEL[d!.kind];
      if (!approve) {
        c.status = d!.kind === "nte" ? "investigation" : "explanation_received";
        log(
          db,
          c,
          `${label} v${d!.version} returned for revision: ${remarks.trim()}`,
          u.id,
          "staff",
        );
        notify(
          db,
          c.assignedHrId,
          c.id,
          `${d!.kind.toUpperCase()} returned for revision`,
          `${c.code}: ${remarks.trim()}`,
          "approvals",
        );
      } else if (d!.kind === "nte") {
        c.status = "nte_issued";
        c.nteDueAt = new Date(now() + NTE_DEADLINE_DAYS * 86400_000).toISOString();
        addNamedPeople(db, c);
        log(
          db,
          c,
          "NTE approved and issued",
          u.id,
          "all",
          "Notice issued to the concerned employee",
        );
        notify(
          db,
          c.accusedId,
          c.id,
          "You received a Notice to Explain",
          `Read the notice for ${c.code} and submit your explanation within ${NTE_DEADLINE_DAYS} days.`,
          "statusChanges",
        );
        notify(
          db,
          c.reporterId,
          c.id,
          "Your report moved forward",
          `${c.code}: a notice was issued.`,
          "statusChanges",
        );
        notify(
          db,
          c.assignedHrId,
          c.id,
          "NTE approved",
          `${c.code}: the NTE was issued. The explanation is due in ${NTE_DEADLINE_DAYS} days.`,
          "approvals",
        );
      } else {
        c.status = "closed";
        c.closedAt = iso();
        c.resolutionSummary = d!.fields["resolutionSummary"] ?? null;
        log(
          db,
          c,
          "NOD approved and issued; case closed",
          u.id,
          "all",
          "Decision issued and case closed",
        );
        notify(
          db,
          c.accusedId,
          c.id,
          "You received a Notice of Decision",
          `${c.code}: read the decision.`,
          "statusChanges",
        );
        notify(
          db,
          c.reporterId,
          c.id,
          "Your report is closed",
          `${c.code} was resolved. Thank you for speaking up.`,
          "statusChanges",
        );
        notify(db, c.assignedHrId, c.id, "NOD approved", `${c.code} is now closed.`, "approvals");
      }
      touch(c);
      commit(db);
    },

    async proceedWithoutExplanation(caseId) {
      const db = await load();
      const u = me(db);
      const { c, rel } = getCaseFor(db, caseId, u);
      need(
        permsFor(db, c, u, rel).proceedWithoutExplanation,
        "HR can proceed only after the explanation deadline has passed.",
      );
      c.status = "explanation_received";
      c.explanationLapsed = true;
      touch(c);
      log(
        db,
        c,
        "Explanation deadline lapsed; HR proceeded to decision",
        u.id,
        "all",
        "Explanation period ended",
      );
      notify(
        db,
        c.accusedId,
        c.id,
        "Explanation period ended",
        `${c.code}: the case will be decided on the available records.`,
        "statusChanges",
      );
      commit(db);
    },

    async addParticipant(caseId, userId) {
      const db = await load();
      const u = me(db);
      const { c, rel } = getCaseFor(db, caseId, u);
      need(permsFor(db, c, u, rel).manageParticipants, "Only HR can add people to the case chat.");
      const t = db.users.find((x) => x.id === userId && x.active);
      need(t, "Choose an active account.");
      need(!c.participantIds.includes(userId), `${t!.name} is already in the chat.`);
      c.participantIds.push(userId);
      touch(c);
      log(
        db,
        c,
        `${userId === c.reporterId ? "Reporter" : t!.name} added to the case chat`,
        u.id,
        "staff",
      );
      notify(
        db,
        userId,
        c.id,
        "Added to a case chat",
        `HR added you to the chat for ${c.code}.`,
        "messages",
      );
      commit(db);
    },

    async removeParticipant(caseId, userId) {
      const db = await load();
      const u = me(db);
      const { c, rel } = getCaseFor(db, caseId, u);
      need(
        permsFor(db, c, u, rel).manageParticipants,
        "Only HR can remove people from the case chat.",
      );
      c.participantIds = c.participantIds.filter((x) => x !== userId);
      for (const invite of db.caseInvites ?? []) {
        if (invite.caseId === caseId && invite.userId === userId && !invite.removedAt)
          invite.removedAt = iso();
      }
      touch(c);
      log(
        db,
        c,
        `${userId === c.reporterId ? "Reporter" : userById(db, userId)?.name} removed from the case chat`,
        u.id,
        "staff",
      );
      commit(db);
    },

    async inviteToCase(caseId, input): Promise<CaseInviteResult> {
      const db = await load();
      const u = me(db);
      const { c, rel } = getCaseFor(db, caseId, u);
      need(permsFor(db, c, u, rel).manageParticipants, "Only HR can add people to a case.");
      const role = input.role;
      need(
        role === "witness" || role === "approver" || role === "involved",
        "Choose a part in the case for this person.",
      );
      const email = input.email?.trim().toLowerCase() ?? "";
      const person = input.userId
        ? db.users.find((x) => x.id === input.userId)
        : db.users.find((x) => x.email.toLowerCase() === email);
      const label = person?.name || email || "That person";
      if (!person || !person.active) {
        return {
          sent: false,
          message: `${label} doesn't have a Hear account yet, so they weren't added.`,
        };
      }
      need(person.role !== "admin", "System Admin accounts are not added to a case.");
      need(
        person.id !== c.accusedId || noticeIssued(c),
        `${person.name} is the reported employee. They can join the case once the Notice to Explain is issued.`,
      );
      need(!c.participantIds.includes(person.id), `${person.name} is already in this case.`);
      db.caseInvites ??= [];
      // HR adds people directly (call of Dec 21); an invitation from before is replaced.
      for (const old of db.caseInvites)
        if (old.caseId === c.id && old.userId === person.id && !old.removedAt && !old.acceptedAt)
          old.removedAt = iso();
      const invite = {
        id: uid("ci"),
        caseId: c.id,
        userId: person.id,
        email: person.email,
        name: person.name,
        role: role as CaseInviteRole,
        token: rand(20),
        invitedById: u.id,
        createdAt: iso(),
        acceptedAt: iso(),
        removedAt: null,
      };
      db.caseInvites.unshift(invite);
      c.participantIds.push(person.id);
      touch(c);
      log(
        db,
        c,
        `${person.name} was added to the case as ${CASE_INVITE_ROLE_LABEL[role]}`,
        u.id,
        "staff",
      );
      notify(
        db,
        person.id,
        c.id,
        "Added to a case",
        `HR added you to ${c.code} as ${CASE_INVITE_ROLE_LABEL[role]}.`,
        "messages",
      );
      commit(db);
      const summary: CaseInviteSummary = {
        id: invite.id,
        name: invite.name,
        email: invite.email,
        role: invite.role,
        status: "accepted",
        token: invite.token,
        userId: invite.userId,
      };
      return { sent: true, invite: { ...summary, code: c.code } };
    },

    async removeCaseInvite(inviteId) {
      const db = await load();
      const u = me(db);
      const invite = (db.caseInvites ?? []).find((item) => item.id === inviteId);
      need(invite, "This invitation is no longer active.");
      const { c, rel } = getCaseFor(db, invite!.caseId, u);
      need(permsFor(db, c, u, rel).manageParticipants, "Only HR can remove a case invitation.");
      if (!invite!.removedAt) invite!.removedAt = iso();
      c.participantIds = c.participantIds.filter((id) => id !== invite!.userId);
      touch(c);
      log(db, c, `${invite!.name} was removed from the case invitation`, u.id, "staff");
      commit(db);
    },

    async getCaseInvite(token): Promise<CaseInvitePreview> {
      const db = await load();
      const u = me(db);
      const invite = (db.caseInvites ?? []).find((item) => item.token === token.trim());
      if (!invite || invite.removedAt) return { state: "inactive" };
      if (invite.userId !== u.id) return { state: "wrong-user" };
      if (invite.acceptedAt) return { state: "accepted", caseId: invite.caseId };
      const c = db.cases.find((item) => item.id === invite.caseId);
      if (!c) return { state: "inactive" };
      return {
        state: "pending",
        caseId: c.id,
        code: c.code,
        role: invite.role,
        invitedBy: userById(db, invite.invitedById)?.name ?? "HR",
      };
    },

    async myPendingCaseInvites() {
      const db = await load();
      const u = me(db);
      const pending: PendingCaseInvite[] = [];
      for (const invite of db.caseInvites ?? []) {
        if (invite.userId !== u.id || invite.removedAt || invite.acceptedAt) continue;
        const c = db.cases.find((item) => item.id === invite.caseId);
        if (!c) continue;
        pending.push({
          id: invite.id,
          token: invite.token,
          caseId: c.id,
          code: c.code,
          role: invite.role,
          invitedBy: userById(db, invite.invitedById)?.name ?? "HR",
        });
      }
      return pending;
    },

    async acceptCaseInvite(token) {
      const db = await load();
      const u = me(db);
      const invite = (db.caseInvites ?? []).find((item) => item.token === token.trim());
      need(invite && !invite.removedAt, "This invitation is no longer active.");
      need(invite!.userId === u.id, "You don't have access to this case.");
      const c = db.cases.find((item) => item.id === invite!.caseId);
      need(c, "This invitation is no longer active.");
      if (!invite!.acceptedAt) invite!.acceptedAt = iso();
      if (!c!.participantIds.includes(u.id)) c!.participantIds.push(u.id);
      touch(c!);
      log(db, c!, `${u.name} joined the case`, u.id, "staff");
      commit(db);
      return { caseId: c!.id };
    },

    // ----- evidence -----
    async listEvidence(caseId): Promise<Evidence[]> {
      const db = await load();
      const u = me(db);
      const { c, rel } = getCaseFor(db, caseId, u);
      if (!permsFor(db, c, u, rel).viewEvidence) return [];
      return db.evidence
        .filter((e) => e.caseId === c.id && (rel !== "reporter" || e.uploaderId === u.id))
        .map((e) => ({
          id: e.id,
          caseId: e.caseId,
          fileName: e.fileName,
          mime: e.mime,
          size: e.size,
          uploaderLabel: labelFor(db, c, e.uploaderId, u, rel),
          uploadedAt: e.uploadedAt,
        }));
    },

    async uploadEvidence(caseId, files) {
      const db = await load();
      const u = me(db);
      const { c, rel } = getCaseFor(db, caseId, u);
      need(
        permsFor(db, c, u, rel).uploadEvidence,
        "Only the reporter and HR can attach evidence to an open case.",
      );
      need(files.length > 0, "Choose at least one file.");
      await validateFiles(files);
      await storeEvidence(db, c, files, u);
      touch(c);
      log(
        db,
        c,
        `${files.length} evidence file${files.length > 1 ? "s" : ""} attached`,
        u.id,
        "reporter",
      );
      if (rel === "reporter")
        notify(
          db,
          c.assignedHrId,
          c.id,
          "New evidence",
          `${c.code}: the reporter attached ${files.length} file(s).`,
          "statusChanges",
        );
      commit(db);
    },

    async openEvidence(evidenceId) {
      const db = await load();
      const u = me(db); // signed-out users never get a link
      const e = db.evidence.find((x) => x.id === evidenceId);
      need(e, "File not found.");
      const { c, rel } = getCaseFor(db, e!.caseId, u);
      need(
        permsFor(db, c, u, rel).viewEvidence && (rel !== "reporter" || e!.uploaderId === u.id),
        "You do not have access to this file.",
      );
      if (e!.url) {
        const url = normalizeEvidenceUrl(e!.url);
        need(url, "This evidence link is invalid.");
        return url!;
      }
      const blob = await getBlob(e!.id);
      need(blob, "This file is no longer available on this device.");
      return URL.createObjectURL(blob!);
    },

    // ----- chat -----
    async listMessages(caseId, ch: Channel): Promise<Message[]> {
      const db = await load();
      const u = me(db);
      const { c, rel } = getCaseFor(db, caseId, u);
      const p = permsFor(db, c, u, rel);
      need(chatAllowed(p, ch, false), "You are not part of this conversation.");
      return db.messages
        .filter((m) => m.caseId === c.id && m.channel === ch)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((m) => ({
          id: m.id,
          caseId: m.caseId,
          channel: m.channel,
          body: m.body,
          createdAt: m.createdAt,
          mine: m.senderId === u.id,
          senderLabel: labelFor(db, c, m.senderId, u, rel),
          senderRole: senderRole(db, c, m.senderId),
          attachment: m.attachment ?? null,
        }));
    },

    async openChatFile(caseId, attachment) {
      const db = await load();
      const u = me(db);
      const { c, rel } = getCaseFor(db, caseId, u);
      const p = permsFor(db, c, u, rel);
      const m = db.messages.find(
        (x) => x.caseId === c.id && x.attachment?.path === attachment.path,
      );
      need(m && chatAllowed(p, m.channel, false), "You do not have access to this file.");
      const blob = await getBlob(attachment.path);
      need(blob, "This file is no longer available on this device.");
      return URL.createObjectURL(blob!);
    },

    async sendMessage(caseId, ch, body, file) {
      const db = await load();
      const u = me(db);
      const { c, rel } = getCaseFor(db, caseId, u);
      const p = permsFor(db, c, u, rel);
      need(
        c.status !== "closed" && c.status !== "rejected",
        "This case is closed. The conversation is kept for the record.",
      );
      need(ch !== "private", "The private chat with HR has closed. Use the case chat.");
      need(chatAllowed(p, ch, true), "You cannot post in this conversation.");
      const text = body.trim();
      need(
        (text.length > 0 || !!file) && text.length <= 2000,
        "Messages must be between 1 and 2,000 characters.",
      );
      let attachment: MsgRec["attachment"] = null;
      if (file) {
        need(
          /^(image\/|video\/|audio\/|application\/pdf)/.test(file.type),
          "Send pictures, videos, audio or PDF files.",
        );
        need(
          file.size <= MAX_CHAT_FILE_MB * 1024 * 1024,
          `Files sent in the chat must be ${MAX_CHAT_FILE_MB} MB or smaller.`,
        );
        const path = uid("cf");
        await putBlob(path, file);
        attachment = { path, name: file.name || "file", mime: file.type, size: file.size };
      }
      db.messages.push({
        id: uid("m"),
        caseId: c.id,
        channel: ch,
        senderId: u.id,
        body: text,
        createdAt: iso(),
        attachment,
      });
      const recipients =
        ch === "parties"
          ? [u.id === c.reporterId ? c.accusedId : c.reporterId]
          : [
              c.assignedHrId,
              c.reporterId,
              noticeIssued(c) ? c.accusedId : null,
              ...c.participantIds,
            ];
      [...new Set(recipients)]
        .filter((r) => r && r !== u.id)
        .forEach((r) => {
          const senderName =
            u.id === c.reporterId && r === c.accusedId && caseReporterVisibility(c) === "hidden"
              ? "Confidential reporter"
              : u.name;
          notify(
            db,
            r!,
            c.id,
            ch === "parties" ? "New private message" : "New message in case chat",
            `${c.code}: ${senderName} sent a message.`,
            "messages",
          );
        });
      recordActivity(
        db,
        u.id,
        ch === "parties" ? "Sent a private message" : "Sent a message in case chat",
        {
          caseId: c.id,
          audience: ch === "parties" ? "reporter" : "staff",
        },
      );
      commit(db);
    },

    // ----- notifications & dashboards -----
    async listNotifications(): Promise<AppNotification[]> {
      const db = await load();
      const u = me(db);
      return db.notifications
        .filter((n) => n.userId === u.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 100)
        .map(({ id, caseId, title, body, createdAt, read }) => ({
          id,
          caseId,
          title,
          body,
          createdAt,
          read,
        }));
    },

    async markNotificationsRead(id) {
      const db = await load();
      const u = me(db);
      db.notifications
        .filter((n) => n.userId === u.id && (!id || n.id === id))
        .forEach((n) => (n.read = true));
      commit(db);
    },

    async getDashboard(): Promise<DashboardCounts> {
      const db = await load();
      const u = me(db);
      if (u.role === "admin") {
        return {
          open: db.cases.filter((c) => OPEN.includes(c.status)).length,
          awaitingExplanation: db.cases.filter((c) => c.status === "nte_issued").length,
          closed: db.cases.filter((c) => c.status === "closed" || c.status === "rejected").length,
          needsAction: db.cases.filter((c) => !c.assignedHrId && OPEN.includes(c.status)).length,
          extra: [
            { label: "Active users", value: db.users.filter((x) => x.active).length },
            {
              label: "HR accounts",
              value: db.users.filter((x) => x.role === "hr" && x.active).length,
            },
            {
              label: "Pending invitations",
              value: db.invitations.filter((i) => !i.acceptedAt).length,
            },
          ],
        };
      }
      const vis = visibleCases(db, u);
      const mineAs = (r: Relation) => vis.filter((x) => x.rel === r);
      const scope =
        u.role === "employee" ? vis : vis.filter((x) => x.rel === "hr" || x.rel === "approver");
      const base = {
        open: scope.filter((x) => OPEN.includes(x.c.status)).length,
        awaitingExplanation: scope.filter((x) => x.c.status === "nte_issued").length,
        closed: scope.filter((x) => x.c.status === "closed" || x.c.status === "rejected").length,
        needsAction: vis.filter((x) => needsAction(db, x.c, u, x.rel)).length,
      };
      const approverItems = isTagged(u)
        ? [
            {
              label: "Reports to approve",
              value: vis.filter(
                (x) => x.c.status === "pending_approval" && isEligibleApprover(x.c, u),
              ).length,
            },
            {
              label: "NTE / NOD to approve",
              value: vis.filter(
                (x) =>
                  (x.c.status === "nte_review" || x.c.status === "nod_review") &&
                  isEligibleApprover(x.c, u),
              ).length,
            },
          ]
        : [];
      if (u.role === "employee")
        return {
          ...base,
          extra: [
            { label: "My reports", value: mineAs("reporter").length },
            { label: "Notices to me", value: mineAs("accused").length },
            ...approverItems,
          ],
        };
      return {
        ...base,
        extra: [
          {
            label: "Assigned to me",
            value: vis.filter((x) => x.c.assignedHrId === u.id && OPEN.includes(x.c.status)).length,
          },
          {
            label: "Overdue explanations",
            value: vis.filter(
              (x) =>
                x.c.status === "nte_issued" && x.c.nteDueAt && now() > Date.parse(x.c.nteDueAt),
            ).length,
          },
          ...approverItems,
        ],
        noApprover: vis
          .filter(
            (x) => x.rel === "hr" && awaitingApprover(x.c) && !eligibleApprovers(db, x.c).length,
          )
          .map((x) => ({ id: x.c.id, code: x.c.code })),
      };
    },

    async getRecentActivity(): Promise<LogEntry[]> {
      const db = await load();
      const u = me(db);
      const vis = new Map(visibleCases(db, u).map((x) => [x.c.id, x]));
      return db.logs
        .filter((l) => vis.has(l.caseId) && audienceOk(l.audience, vis.get(l.caseId)!.rel))
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 200)
        .map((l) => {
          const { c, rel } = vis.get(l.caseId)!;
          return {
            id: l.id,
            caseId: c.id,
            caseCode: c.code,
            at: l.at,
            action: l.action,
            actorLabel: labelFor(db, c, l.actorId, u, rel),
          };
        });
    },

    async listActivityLog(filter: ActivityFilter = "all"): Promise<ActivityLogEntry[]> {
      const db = await load();
      const u = me(db);
      need(u.role === "hr", "Only HR can view the activity log.");
      const vis = new Map(visibleCases(db, u).map((x) => [x.c.id, x]));

      const toCaseEntry = (
        id: string,
        at: string,
        action: string,
        actorId: string | null,
        caseId: string,
      ): ActivityLogEntry => {
        const { c, rel } = vis.get(caseId)!;
        const actor = actorId ? userById(db, actorId) : null;
        const isMine = actorId === u.id;
        const hideReporterRole = actorId === c.reporterId && rel !== "hr";
        return {
          id,
          at,
          action,
          actorLabel: labelFor(db, c, actorId, u, rel),
          actorRole: hideReporterRole ? "employee" : (actor?.role ?? "system"),
          actorIsApprover: !hideReporterRole && !!actor && isTagged(actor),
          isMine,
          caseId: c.id,
          caseCode: c.code,
        };
      };

      const caseLogs = db.logs
        .filter((l) => vis.has(l.caseId) && audienceOk(l.audience, vis.get(l.caseId)!.rel))
        .map((l) => toCaseEntry(l.id, l.at, l.action, l.actorId, l.caseId));

      const extraActivities = (db.activities ?? []).flatMap((a): ActivityLogEntry[] => {
        if (a.caseId) {
          if (!vis.has(a.caseId) || !audienceOk(a.audience ?? "staff", vis.get(a.caseId)!.rel))
            return [];
          return [toCaseEntry(a.id, a.at, a.action, a.actorId, a.caseId)];
        }
        const actor = a.actorId ? userById(db, a.actorId) : null;
        if (actor?.role === "admin") return [];
        const isMine = a.actorId === u.id;
        return [
          {
            id: a.id,
            at: a.at,
            action: a.action,
            actorLabel: isMine ? "You" : (actor?.name ?? (a.actorId ? "Former user" : "Hear")),
            actorRole: actor?.role ?? "system",
            actorIsApprover: !!actor && isTagged(actor),
            isMine,
            caseId: null,
            caseCode: null,
          },
        ];
      });

      const auditEntries = db.audit.map((a): ActivityLogEntry => {
        const actor = userById(db, a.actorId);
        const isMine = a.actorId === u.id;
        return {
          id: a.id,
          at: a.at,
          action: a.action,
          actorLabel: isMine ? "You" : (actor?.name ?? "System"),
          actorRole: actor?.role ?? "system",
          actorIsApprover: !!actor && isTagged(actor),
          isMine,
          caseId: null,
          caseCode: null,
        };
      });

      const all = [...caseLogs, ...extraActivities, ...auditEntries].sort((a, b) =>
        b.at.localeCompare(a.at),
      );
      const filtered =
        filter === "mine"
          ? all.filter((e) => e.isMine)
          : filter === "employee"
            ? all.filter((e) => e.actorRole === "employee")
            : filter === "approver"
              ? all.filter((e) => e.actorIsApprover)
              : all;
      return filtered.slice(0, 200);
    },

    async getStats({ from, to, categoryId }): Promise<Stats> {
      const db = await load();
      const u = me(db);
      need(
        u.role !== "employee" || isTagged(u),
        "Statistics are available to HR, approvers and the System Admin.",
      );
      const cs = db.cases.filter(
        (c) =>
          (!from || c.createdAt.slice(0, 10) >= from) &&
          (!to || c.createdAt.slice(0, 10) <= to) &&
          (!categoryId || c.categoryId === categoryId),
      );
      const count = (keyFn: (c: CaseRec) => string) => {
        const m = new Map<string, number>();
        cs.forEach((c) => m.set(keyFn(c), (m.get(keyFn(c)) ?? 0) + 1));
        return [...m].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
      };
      const months = new Map<string, number>();
      for (let i = 5; i >= 0; i--) {
        const d = new Date(now());
        d.setDate(1);
        d.setMonth(d.getMonth() - i);
        months.set(d.toISOString().slice(0, 7), 0);
      }
      cs.forEach((c) => {
        const k = c.createdAt.slice(0, 7);
        if (months.has(k)) months.set(k, months.get(k)! + 1);
      });
      const closed = cs.filter((c) => c.status === "closed" && c.closedAt);
      return {
        total: cs.length,
        byStatus: count((c) => STATUS_LABEL[c.status]),
        byCategory: count((c) => caseCategory(db, c)),
        byDepartment: count((c) => caseDept(db, c)),
        byMonth: [...months].map(([k, value]) => ({
          label: new Date(k + "-01T00:00:00").toLocaleDateString("en-PH", { month: "short" }),
          value,
        })),
        avgDaysToClose: closed.length
          ? Math.round(
              closed.reduce(
                (s, c) => s + (Date.parse(c.closedAt!) - Date.parse(c.createdAt)) / 86400_000,
                0,
              ) / closed.length,
            )
          : null,
      };
    },

    async exportCsv(f) {
      const db = await load();
      const u = me(db);
      need(
        u.role === "hr" || u.role === "admin",
        "Only HR and the System Admin can export case data.",
      );
      const source =
        u.role === "admin"
          ? db.cases.map((c) => ({ c, rel: "approver" as Relation }))
          : visibleCases(db, u).filter((x) => x.rel === "hr");
      const ids = new Set((await api.listCases(f)).map((s) => s.id));
      const rows = source.filter((x) => u.role === "admin" || ids.has(x.c.id));
      const head = [
        "Case code",
        "Status",
        "Category",
        "Subcategory",
        "Severity",
        "Department",
        "Location",
        "Incident date",
        "Filed",
        "Last update",
        "Approver no.",
        ...(u.role === "hr" ? ["Reported person", "Assigned HR"] : []),
      ];
      const esc = (v: string) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const lines = rows.map(({ c }) =>
        [
          c.code,
          STATUS_LABEL[c.status],
          caseCategory(db, c),
          caseSub(c),
          c.severity,
          caseDept(db, c),
          c.locationId === "unknown"
            ? "I can't remember"
            : (db.ref.locations.find((l) => l.id === c.locationId)?.name ?? ""),
          c.incidentDateFrom,
          c.createdAt.slice(0, 10),
          c.updatedAt.slice(0, 10),
          String(userById(db, c.approverId)?.approverNumber ?? ""),
          ...(u.role === "hr"
            ? [userById(db, c.accusedId)?.name ?? "", userById(db, c.assignedHrId)?.name ?? ""]
            : []),
        ]
          .map(esc)
          .join(","),
      );
      audit(db, u.id, `Exported ${rows.length} case(s) to CSV`);
      commit(db);
      // Reporter identity is never exported, for any role.
      return [head.map(esc).join(","), ...lines].join("\n");
    },

    // ----- code of conduct -----
    async getCodeOfConduct(): Promise<CocVersion | null> {
      const db = await load();
      me(db);
      const live = liveCoc(db);
      return live ? toCocVersion(db, live) : null;
    },

    async getCocDraft(): Promise<CocDraft> {
      const db = await load();
      needCocEditor(me(db));
      return toCocDraft(db);
    },

    async saveCocDraft(sections): Promise<CocDraft> {
      const db = await load();
      const u = me(db);
      needCocEditor(u);
      const store = cocStore(db);
      const live = liveCoc(db);
      store.draft = {
        sections: cleanSections(sections),
        basedOnVersion: store.draft?.basedOnVersion ?? live?.version ?? null,
        updatedAt: iso(),
        updatedById: u.id,
        source: store.draft?.source ?? null,
      };
      commit(db);
      return toCocDraft(db);
    },

    async discardCocDraft(): Promise<CocDraft> {
      const db = await load();
      needCocEditor(me(db));
      const store = cocStore(db);
      if (store.draft) {
        store.draft = null;
        commit(db);
      }
      return toCocDraft(db);
    },

    async publishCoc(): Promise<CocVersion> {
      const db = await load();
      const u = me(db);
      needCocEditor(u);
      const store = cocStore(db);
      need(store.draft, "Nothing to publish. Make a change to the draft first.");
      const sections = store.draft!.sections.map(({ id, number, title, content }) => ({
        id,
        number: number.trim(),
        title: title.trim(),
        content: content.trim(),
      }));
      const problem = cocPublishProblem(sections);
      need(!problem, problem ?? "");
      const rec: CocVersionRec = {
        version: (liveCoc(db)?.version ?? 0) + 1,
        sections,
        publishedAt: iso(),
        publishedById: u.id,
      };
      store.versions.push(rec);
      store.draft = null;
      audit(
        db,
        u.id,
        `Published Code of Conduct version ${rec.version} (${sections.length} sections)`,
      );
      recordActivity(db, u.id, `Published Code of Conduct version ${rec.version}`);
      commit(db);
      return toCocVersion(db, rec);
    },

    async importCocFile(file): Promise<CocDraft> {
      const db = await load();
      const u = me(db);
      needCocEditor(u);
      const live = liveCoc(db);
      let read;
      try {
        read = await readCocFile(file);
      } catch (e) {
        if (e instanceof CocReadError) throw new HearError(e.message);
        throw new HearError(`"${file.name}" could not be read. Try another copy of the file.`);
      }
      const blobId = uid("coc");
      await putBlob(blobId, file);
      const store = cocStore(db);
      store.draft = {
        sections: cleanSections(read.sections.map((s) => ({ ...s, id: "" }))),
        basedOnVersion: live?.version ?? null,
        updatedAt: iso(),
        updatedById: u.id,
        source: {
          fileName: file.name,
          mime: file.type || "application/octet-stream",
          size: file.size,
          importedAt: iso(),
          blobId,
          text: read.text,
          warnings: read.warnings,
        },
      };
      audit(db, u.id, `Imported a Code of Conduct draft from "${file.name}"`);
      commit(db);
      return toCocDraft(db);
    },

    async openCocSource() {
      const db = await load();
      needCocEditor(me(db));
      const src = cocStore(db).draft?.source;
      need(src, "This draft was not imported from a file.");
      const blob = await getBlob(src!.blobId);
      need(blob, "The original file is no longer stored in this browser.");
      return URL.createObjectURL(blob!);
    },

    async assist(caseId, prompt, task = "chat"): Promise<AssistReply> {
      const db = await load();
      const u = me(db);
      const { c, rel } = getCaseFor(db, caseId, u);
      const p = permsFor(db, c, u, rel);
      need(
        p.useAssistant,
        "Hear Assist is available to HR, approvers and employees replying to a notice.",
      );
      const v = view(db, c, u, rel); // the assistant only sees what this user may see
      const msgs = p.viewPrivateChat ? await api.listMessages(caseId, "private") : [];
      const parties = p.viewPartiesChat ? await api.listMessages(caseId, "parties") : [];
      const group = p.viewGroupChat ? await api.listMessages(caseId, "group") : [];
      const reply = assistReply(
        v,
        [...msgs, ...parties, ...group],
        task === "draft_nte" ? "draft the NTE" : prompt,
        { name: u.name, position: u.position },
        now(),
      );
      return { ...reply, source: "rules" };
    },

    subscribe(cb) {
      listeners.add(cb);
      let lastRev = -1;
      const poll = setInterval(() => {
        const raw = store.get(storeKey(myCompany()));
        const m = raw?.match(/"rev":(\d+)/);
        const rev = m ? Number(m[1]) : -1;
        if (lastRev !== -1 && rev !== lastRev) cb();
        lastRev = rev;
      }, 2500);
      return () => {
        listeners.delete(cb);
        clearInterval(poll);
      };
    },
  };

  async function newUser(
    db: DB,
    p: {
      companyId: string;
      name: string;
      email: string;
      role: Role;
      departmentId: string | null;
      position: string;
    },
    password: string,
    approver = false,
  ) {
    const prefix = { admin: "ADM", hr: "HR", employee: "EMP" }[p.role];
    const n = db.users.filter((u) => u.role === p.role).length + 1;
    let code = `${prefix}-${String(n).padStart(4, "0")}`;
    while (db.users.some((u) => u.userCode === code))
      code = `${prefix}-${String(Number(code.split("-")[1]) + 1).padStart(4, "0")}`;
    const approverNumber = approver
      ? Math.max(0, ...db.users.map((u) => u.approverNumber ?? 0)) + 1
      : null;
    const u: UserRec = {
      id: uid("u"),
      userCode: code,
      ...p,
      approverNumber,
      approverTagged: approver,
      active: true,
      createdAt: iso(),
      passwordHash: await hashPassword(p.email, password),
      signature: null,
      notificationPrefs: defaultPrefs(),
      resetToken: null,
    };
    db.users.push(u);
    return u;
  }

  const toTerms = (db: DB, v: NonNullable<DB["terms"]>["current"]): TermsVersion => ({
    version: v.version,
    sections: v.sections.map((s) => ({ ...s })),
    publishedAt: v.publishedAt,
    publishedByLabel: v.publishedById ? (userById(db, v.publishedById)?.name ?? "—") : "Hear",
  });

  function toInvitation(db: DB, i: DB["invitations"][number]): Invitation {
    return {
      id: i.id,
      email: i.email,
      name: i.name,
      role: i.role,
      giveApprover: !!i.giveApprover,
      token: i.token,
      invitedByLabel: userById(db, i.invitedById)?.name ?? "—",
      createdAt: i.createdAt,
      acceptedAt: i.acceptedAt,
    };
  }

  return api;
}

/**
 * Locations and their departments belong to HR; positions to HR or the System Admin;
 * other report options to the System Admin.
 */
function needRefAccess(u: { role: string }, kind: RefKind) {
  if (kind === "locations" || kind === "departments") {
    if (u.role !== "hr") throw new HearError("Only HR can manage locations and departments.");
  } else if (!(u.role === "admin" || (u.role === "hr" && kind === "positions")))
    throw new HearError("Only the System Admin can change report options.");
}

function cleanTerms(sections: TermsSection[]): TermsSection[] {
  if (!Array.isArray(sections) || sections.length === 0)
    throw new HearError("Add at least one section.");
  if (sections.length > 12) throw new HearError("Keep the terms to 12 sections or fewer.");
  const used = new Set<string>();
  return sections.map((section, index) => {
    const title = section.title?.trim() ?? "";
    const body = section.body?.trim() ?? "";
    if (title.length < 3 || title.length > 150)
      throw new HearError("Each section title needs 3 to 150 characters.");
    if (body.length < 20 || body.length > 8000)
      throw new HearError("Each section needs 20 to 8,000 characters.");
    let id = (section.id ?? "").trim().toLowerCase();
    if (!/^[a-z0-9-]{1,40}$/.test(id) || used.has(id)) id = `section-${index + 1}`;
    used.add(id);
    return { id, title, body };
  });
}

const clean = (xs: string[]) => [
  ...new Set(xs.map((s) => s.trim()).filter((s) => s && s.toLowerCase() !== "other")),
];
const kindLabel = (k: RefKind) =>
  ({
    categories: "category",
    departments: "department",
    locations: "location",
    sources: "source of knowledge",
    positions: "position",
  })[k];

export function resetLocalData() {
  for (const id of DEMO_COMPANY_IDS) localStorage.removeItem(storeKey(id));
  sessionStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(COMPANY_KEY);
}

const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;
const SIGNATURE_ERROR = "Please upload a PNG or JPG image under 2 MB.";

function isValidSignatureDataUrl(dataUrl: string): boolean {
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return false;
  const b64 = match[2]!;
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  const bytes = (b64.length * 3) / 4 - padding;
  return bytes > 0 && bytes <= MAX_SIGNATURE_BYTES;
}
