import type {
  Company,
  Category,
  CasePerson,
  Department,
  CompanySettings,
  DocKind,
  DocStatus,
  NotificationPrefs,
  ReportLayout,
  RefItem,
  ReporterNameVisibility,
  Role,
  Severity,
  CaseStatus,
  CaseInviteRole,
  Channel,
  CocImportSource,
  CocSection,
  PolicyRef,
  TermsSection,
  MaintenanceStatus,
} from "../types";
import { CODE_OF_CONDUCT } from "../documents";
import { SUGGESTED_TERMS } from "../terms";

export interface UserRec {
  id: string;
  /** H-028. Older saved data may lack it; migrateCompanies fills it in. */
  companyId: string;
  userCode: string;
  name: string;
  email: string;
  role: Role;
  departmentId: string | null;
  position: string;
  approverNumber: number | null;
  /** The Approver privilege. Older saved data may lack it; migrateApproverRole fills it in. */
  approverTagged?: boolean;
  active: boolean;
  createdAt: string;
  passwordHash: string;
  signature: string | null;
  notificationPrefs: NotificationPrefs;
  /** Absent until the person picks a report form layout (H-027). */
  reportLayout?: ReportLayout;
  resetToken: string | null;
  /** Absent on accounts created before terms were added. */
  termsAcceptedVersion?: number | null;
  termsAcceptedAt?: string | null;
  /** Set when an invitation creates the account with a temporary password. */
  mustChangePassword?: boolean;
}

export interface CaseRec {
  id: string;
  code: string;
  reporterId: string;
  accusedId: string;
  involvedIds: string[];
  people?: CasePerson[];
  categoryId: string;
  categoryOther: string;
  subcategory: string;
  subcategoryOther: string;
  severity: Severity;
  sourceId: string;
  sourceOther?: string;
  incidentDateFrom: string;
  incidentDateTo: string | null;
  /** The reporter didn't remember the date (Hear revisions #21). */
  incidentDateUnknown?: boolean;
  locationId: string;
  departmentId: string;
  departmentOther: string;
  description: string;
  /** The approver who decided the report (H-021). Null while it waits for any eligible approver. */
  approverId: string | null;
  assignedHrId: string | null;
  status: CaseStatus;
  participantIds: string[];
  nteDueAt: string | null;
  explanationLapsed: boolean;
  resolutionSummary: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  reporterNameVisibility?: ReporterNameVisibility;
  /** Code of Conduct section snapshotted at filing; absent on cases filed before H-015. */
  policy?: PolicyRef | null;
  /** Terms version the reporter acknowledged when filing. */
  termsVersion?: number;
  termsAcceptedAt?: string;
  version: number;
}

export interface CocVersionRec {
  version: number;
  sections: CocSection[];
  publishedAt: string;
  publishedById: string;
}

export interface CocDraftRec {
  sections: CocSection[];
  basedOnVersion: number | null;
  updatedAt: string;
  updatedById: string;
  source: (CocImportSource & { blobId: string }) | null;
}

export interface CocStore {
  /** Every published version, oldest first; the last one is live. */
  versions: CocVersionRec[];
  /** HR's working copy; null means "same as the live version". */
  draft: CocDraftRec | null;
}

export interface DocRec {
  id: string;
  caseId: string;
  kind: DocKind;
  version: number;
  status: DocStatus;
  fields: Record<string, string>;
  authorId: string;
  createdAt: string;
  signature: { name: string; image: string; signedAt: string } | null;
  approval: {
    byId: string;
    at: string;
    decision: "approved" | "rejected";
    remarks: string;
    signature: { name: string; image: string; signedAt: string } | null;
  } | null;
  aiAssisted: boolean;
}

/** Who may read a log line, on top of being able to open the case at all. */
export type Audience = "all" | "staff" | "reporter" | "accused";

export interface LogRec {
  id: string;
  caseId: string;
  at: string;
  action: string;
  actorId: string | null;
  audience: Audience;
  /** Safe wording for the public tracking page; absent = not shown publicly. */
  publicLabel?: string;
}

export interface MsgRec {
  id: string;
  caseId: string;
  channel: Channel;
  senderId: string;
  body: string;
  createdAt: string;
  /** A picture or file; path is the blob id on this device. */
  attachment?: { path: string; name: string; mime: string; size: number } | null;
}
export interface EvidenceRec {
  id: string;
  caseId: string;
  fileName: string;
  mime: string;
  size: number;
  uploaderId: string;
  uploadedAt: string;
  url?: string;
}
export interface NotifRec {
  id: string;
  userId: string;
  caseId: string | null;
  title: string;
  body: string;
  createdAt: string;
  read: boolean;
}
export interface InviteRec {
  id: string;
  companyId: string;
  email: string;
  name: string;
  role: Role;
  /** The account starts with the Approver privilege. */
  giveApprover?: boolean;
  departmentId: string | null;
  token: string;
  invitedById: string;
  createdAt: string;
  acceptedAt: string | null;
}

export interface CaseInviteRec {
  id: string;
  caseId: string;
  userId: string;
  email: string;
  name: string;
  role: CaseInviteRole;
  token: string;
  invitedById: string;
  createdAt: string;
  acceptedAt: string | null;
  removedAt: string | null;
}
export interface AuditRec {
  id: string;
  at: string;
  actorId: string;
  action: string;
}

export interface ActivityRec {
  id: string;
  at: string;
  actorId: string | null;
  action: string;
  caseId?: string | null;
  audience?: Audience;
}

export interface TermsVersionRec {
  version: number;
  sections: TermsSection[];
  publishedAt: string;
  publishedById: string | null;
}

export interface TermsStore {
  current: TermsVersionRec;
  history: TermsVersionRec[];
}

export interface DB {
  schema: 1;
  rev: number;
  /** H-028. Older saved data may lack it; migrateCompanies fills it in. */
  companies: CompanyRec[];
  users: UserRec[];
  cases: CaseRec[];
  docs: DocRec[];
  logs: LogRec[];
  messages: MsgRec[];
  evidence: EvidenceRec[];
  notifications: NotifRec[];
  invitations: InviteRec[];
  caseInvites?: CaseInviteRec[];
  audit: AuditRec[];
  activities?: ActivityRec[];
  /** Older saved demo databases lack the H-029 AI settings. */
  settings?: Partial<CompanySettings>;
  terms?: TermsStore;
  coc?: CocStore;
  maintenance?: MaintenanceStatus;
  ref: {
    categories: Category[];
    departments: Department[];
    locations: RefItem[];
    sources: RefItem[];
    positions: RefItem[];
  };
}

export const DEMO_PASSWORD = "hear1234";

export const defaultPrefs = (): NotificationPrefs => ({
  newReports: true,
  statusChanges: true,
  approvals: true,
  messages: true,
  email: false,
});

const ref = (prefix: string, names: string[]): RefItem[] =>
  names.map((name, i) => ({ id: `${prefix}${i + 1}`, name, active: true }));

export function seedRef(): DB["ref"] {
  const cats: [string, string[]][] = [
    ["Fraud", ["Expense claims", "Payroll", "Procurement", "Asset misuse"]],
    ["Harassment", ["Verbal", "Sexual", "Bullying", "Discrimination"]],
    ["Safety violation", ["Unsafe conditions", "Faulty equipment", "Ignored protocol"]],
    ["Conflict of interest", ["Undisclosed relationship", "Vendor interest", "Gifts and favors"]],
    ["Misconduct", ["Attendance", "Insubordination", "Confidentiality breach", "Substance use"]],
    ["Data privacy", ["Data leak", "Unauthorized access"]],
  ];
  return {
    categories: cats.map(([name, subcategories], i) => ({
      id: `cat${i + 1}`,
      name,
      subcategories,
      active: true,
    })),
    departments: SEED_DEPARTMENTS.map(([id, name]) => ({
      id,
      name,
      active: true,
    })),
    locations: ref("loc", [
      "Head office, Makati",
      "Ortigas branch",
      "Cebu branch",
      "Davao branch",
      "Warehouse, Laguna",
      "Remote or online",
    ]),
    sources: ref("src", [
      "I saw it happen",
      "It happened to me",
      "A colleague told me",
      "Found in documents or records",
      "Saw it in chat or email",
    ]),
    positions: ref("pos", [
      "Associate",
      "Senior Associate",
      "Supervisor",
      "Manager",
      "Director",
      "HR Officer",
      "Compliance Officer",
    ]),
  };
}

const SEED_DEPARTMENTS: [string, string][] = [
  ["dep1", "Sales"],
  ["dep2", "Finance"],
  ["dep3", "Operations"],
  ["dep4", "Human Resources"],
  ["dep5", "IT"],
  ["dep6", "Legal"],
  ["dep7", "Compliance"],
  ["dep8", "Marketing"],
  ["dep10", "Customer Service"],
  ["dep17", "Logistics"],
];

export function migrateDepartments(db: DB): boolean {
  const kept = new Map<string, Department>();
  const merged = new Map<string, string>();
  let changed = false;
  for (const department of db.ref.departments) {
    if ("locationId" in department) {
      delete department.locationId;
      changed = true;
    }
    const key = department.name.trim().replace(/\s+/g, " ").toLowerCase();
    const existing = kept.get(key);
    if (existing) {
      existing.active ||= department.active;
      merged.set(department.id, existing.id);
      changed = true;
    } else kept.set(key, department);
  }
  if (merged.size) {
    db.ref.departments = [...kept.values()];
    for (const row of [...db.users, ...db.cases, ...db.invitations]) {
      if (row.departmentId) row.departmentId = merged.get(row.departmentId) ?? row.departmentId;
    }
  }
  return changed;
}

/**
 * H-020: Approver is a privilege, not an account type. Saved demo data from before that keeps
 * working: approver accounts become Employee accounts with the privilege on (same user code,
 * number, cases and history), the H-012.2 tag becomes the privilege, and pending approver
 * invitations become Employee invitations that give the privilege. Returns true when anything changed.
 */
export type CompanyRec = Company;

/** The demo workspace's company (H-028.1). */
export const DEMO_COMPANY_ID = "co_demo";
export const demoCompany = (createdAt: string): CompanyRec => ({
  id: DEMO_COMPANY_ID,
  name: "Demo Corp",
  code: "DEMO",
  logoUrl: null,
  status: "active",
  createdAt,
});

/**
 * The second demo company (H-028.2). Each company has its own saved database, so one
 * company's screens can never read the other's records.
 */
export const SAMPLE_COMPANY_ID = "co_sample";
export const DEMO_COMPANY_IDS = [DEMO_COMPANY_ID, SAMPLE_COMPANY_ID];

const SAMPLE_NAMES: Record<string, string> = {
  "Alex Admin": "Sam Admin",
  "Hannah Reyes": "Grace Tan",
  "Ramon Dela Cruz": "Noel Bautista",
  "Ethan Cruz": "Carlo Mendoza",
  "Mia Santos": "Bea Aquino",
  "Leo Garcia": "Jun Ramos",
  "Paula Lim": "Tess Navarro",
  "Dante Villanueva": "Victor Salazar",
};

/** Sample Inc: the demo data again, with its own people (@sample.com), record ids and case codes. */
export async function seedSampleDb(timestamp = Date.now()): Promise<DB> {
  const base = await seedDb(timestamp);
  const swaps = new Map<string, string>();
  const records = [
    base.users,
    base.cases,
    base.docs,
    base.logs,
    base.messages,
    base.evidence,
    base.notifications,
    base.invitations,
    base.audit,
  ].flat();
  for (const r of records) swaps.set(r.id, `s_${r.id}`);
  const codes = base.cases.map(
    (c) => [c.code, c.code.replace(/^HEAR-(\d+)-/, "HEAR-$1-S")] as const,
  );
  const text = (v: string) => {
    let out = swaps.get(v) ?? v;
    for (const [from, to] of [...Object.entries(SAMPLE_NAMES), ...codes])
      out = out.replaceAll(from, to);
    return out.replaceAll("@demo.com", "@sample.com");
  };
  const walk = (v: unknown): unknown =>
    typeof v === "string"
      ? text(v)
      : Array.isArray(v)
        ? v.map(walk)
        : v && typeof v === "object"
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
          : v;
  const db = walk(base) as DB;
  db.companies = [
    { ...db.companies[0]!, id: SAMPLE_COMPANY_ID, name: "Sample Inc", code: "SAMPLE" },
  ];
  for (const u of db.users) {
    u.companyId = SAMPLE_COMPANY_ID;
    u.passwordHash = await hashPassword(u.email, DEMO_PASSWORD);
  }
  for (const i of db.invitations) i.companyId = SAMPLE_COMPANY_ID;
  return db;
}

/** Demo data saved before H-028.1 has no companies: put everything in the demo company. */
export function migrateCompanies(db: DB): boolean {
  let changed = false;
  if (!Array.isArray(db.companies) || db.companies.length === 0) {
    db.companies = [demoCompany(db.audit?.[0]?.at ?? new Date(0).toISOString())];
    changed = true;
  }
  for (const row of [...db.users, ...db.invitations] as { companyId?: string }[]) {
    if (!row.companyId) {
      row.companyId = DEMO_COMPANY_ID;
      changed = true;
    }
  }
  return changed;
}

export function migrateApproverRole(db: DB): boolean {
  let changed = false;
  for (const u of db.users) {
    const legacyRole = (u.role as string) === "approver";
    const on = legacyRole || (u.approverTagged ?? u.approverNumber != null);
    if (legacyRole) {
      u.role = "employee";
      changed = true;
    }
    if (u.role === "admin" && on) {
      u.approverTagged = false; // System Admin accounts cannot be approvers.
      changed = true;
    } else if (u.approverTagged !== on && u.role !== "admin") {
      u.approverTagged = on;
      changed = true;
    } else if (u.approverTagged === undefined) {
      u.approverTagged = false;
      changed = true;
    }
  }
  for (const i of db.invitations) {
    if ((i.role as string) === "approver") {
      i.role = "employee";
      i.giveApprover = true;
      changed = true;
    }
  }
  return changed;
}

/**
 * H-021: reports go to every eligible approver instead of one chosen approver. Saved demo data
 * keeps the approver who decided each report; reports still waiting lose their chosen approver,
 * so any eligible approver can now decide on them. Returns true when anything changed.
 */
export function openPendingReports(db: DB): boolean {
  let changed = false;
  for (const c of db.cases) {
    if (c.status === "pending_approval" && c.approverId) {
      c.approverId = null;
      changed = true;
    }
  }
  return changed;
}

export async function sha256(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export const hashPassword = (email: string, pw: string) =>
  sha256(`hear:${email.toLowerCase()}:${pw}`);

const dateOnly = (iso: string) => iso.slice(0, 10);

export async function seedDb(timestamp = Date.now()): Promise<DB> {
  const daysAgo = (n: number, h = 9) => {
    const d = new Date(timestamp);
    d.setDate(d.getDate() - n);
    d.setHours(h, 15, 0, 0);
    return d.toISOString();
  };
  const R = seedRef();
  const u = async (
    id: string,
    userCode: string,
    name: string,
    email: string,
    role: Role,
    dep: string,
    position: string,
    approverNumber: number | null = null,
  ): Promise<UserRec> => ({
    id,
    companyId: DEMO_COMPANY_ID,
    userCode,
    name,
    email,
    role,
    departmentId: dep,
    position,
    approverNumber,
    approverTagged: approverNumber != null,
    active: true,
    createdAt: daysAgo(60),
    passwordHash: await hashPassword(email, DEMO_PASSWORD),
    signature: null,
    notificationPrefs: defaultPrefs(),
    resetToken: null,
    termsAcceptedVersion: 1,
    termsAcceptedAt: daysAgo(60),
  });

  const users = [
    await u("u_admin", "ADM-0001", "Alex Admin", "admin@demo.com", "admin", "dep5", "Director"),
    await u("u_hr", "HR-0001", "Hannah Reyes", "hr@demo.com", "hr", "dep4", "HR Officer"),
    await u(
      "u_ethan",
      "EMP-0001",
      "Ethan Cruz",
      "ethan@demo.com",
      "employee",
      "dep1",
      "Senior Associate",
    ),
    await u("u_mia", "EMP-0002", "Mia Santos", "mia@demo.com", "employee", "dep2", "Associate"),
    await u("u_leo", "EMP-0003", "Leo Garcia", "leo@demo.com", "employee", "dep3", "Supervisor"),
    await u(
      "u_paula",
      "APR-0001",
      "Paula Lim",
      "approver@demo.com",
      "employee",
      "dep6",
      "Manager",
      1,
    ),
    // Supporting accounts so conflict-of-interest reassignment and approver numbering can be tested.
    await u("u_ramon", "HR-0002", "Ramon Dela Cruz", "hr2@demo.com", "hr", "dep4", "HR Officer"),
    await u(
      "u_dante",
      "APR-0002",
      "Dante Villanueva",
      "approver2@demo.com",
      "employee",
      "dep7",
      "Compliance Officer",
      2,
    ),
  ];

  const c1Filed = daysAgo(20, 10);
  const c1: CaseRec = {
    id: "c1",
    code: "HEAR-26-7KQ4",
    reporterId: "u_ethan",
    accusedId: "u_leo",
    involvedIds: ["u_mia"],
    categoryId: "cat1",
    categoryOther: "",
    subcategory: "Expense claims",
    subcategoryOther: "",
    severity: "high",
    sourceId: "src4",
    incidentDateFrom: dateOnly(daysAgo(34)),
    incidentDateTo: dateOnly(daysAgo(24)),
    locationId: "loc5",
    departmentId: "dep3",
    departmentOther: "",
    description:
      "Between the second and fourth week of last month, three fuel reimbursement claims were filed under the Laguna warehouse cost center for trips that do not appear in the vehicle logbook. The receipts carry the same station and nearly identical times on different dates. I compared them with the gate pass records while preparing the monthly reconciliation.",
    approverId: "u_paula",
    assignedHrId: "u_hr",
    status: "nte_issued",
    participantIds: ["u_leo"],
    nteDueAt: daysAgo(2, 17),
    explanationLapsed: false,
    resolutionSummary: null,
    createdAt: c1Filed,
    updatedAt: daysAgo(7, 14),
    closedAt: null,
    reporterNameVisibility: "hidden",
    version: 6,
  };
  const c2Filed = daysAgo(3, 15);
  const c2: CaseRec = {
    id: "c2",
    code: "HEAR-26-M3TD",
    reporterId: "u_mia",
    accusedId: "u_ethan",
    involvedIds: [],
    categoryId: "cat2",
    categoryOther: "",
    subcategory: "Verbal",
    subcategoryOther: "",
    severity: "medium",
    sourceId: "src2",
    incidentDateFrom: dateOnly(daysAgo(5)),
    incidentDateTo: null,
    locationId: "loc1",
    departmentId: "dep2",
    departmentOther: "",
    description:
      "During the Monday budget huddle, I was repeatedly interrupted and called names in front of the team after I flagged a variance in the Sales forecast. It continued in the team group chat afterwards. Two other members of the Finance team were present in the meeting room.",
    approverId: null, // waiting for any eligible approver (H-021)
    assignedHrId: "u_hr",
    status: "pending_approval",
    participantIds: [],
    nteDueAt: null,
    explanationLapsed: false,
    resolutionSummary: null,
    createdAt: c2Filed,
    updatedAt: c2Filed,
    closedAt: null,
    reporterNameVisibility: "hidden",
    version: 1,
  };

  const nteFields = {
    to: "Leo Garcia",
    toPosition: "Supervisor, Operations",
    from: "Hannah Reyes",
    fromPosition: "HR Officer",
    date: dateOnly(daysAgo(8)),
    subject: "Notice to Explain: irregular fuel reimbursement claims",
    caseCode: "HEAR-26-7KQ4",
    allegations:
      "Records show three fuel reimbursement claims filed under the Laguna warehouse cost center that do not match the vehicle logbook and gate pass records for the same dates.",
    policy: "Code of Conduct, Section 3.1 — Dishonesty and falsification of company records",
    instructions:
      "You are given five (5) calendar days from receipt of this notice to submit a written explanation why no disciplinary action should be taken against you. You may attach supporting documents. Failure to respond within the period will be taken as a waiver of your right to be heard, and the case will be decided on the available records.",
  };

  return {
    schema: 1,
    rev: 1,
    companies: [demoCompany(daysAgo(60))],
    maintenance: {
      enabled: false,
      message: null,
      expectedEndAt: null,
      changedAt: null,
      changedByLabel: null,
    },
    users,
    cases: [c1, c2],
    docs: [
      {
        id: "d1",
        caseId: "c1",
        kind: "nte",
        version: 1,
        status: "approved",
        fields: nteFields,
        authorId: "u_hr",
        createdAt: daysAgo(8, 11),
        signature: null,
        approval: {
          byId: "u_paula",
          at: daysAgo(7, 14),
          decision: "approved",
          remarks: "Clear and complete.",
          signature: null,
        },
        aiAssisted: false,
      },
    ],
    logs: [
      {
        id: "l1",
        caseId: "c1",
        at: c1Filed,
        action: "Report filed",
        actorId: "u_ethan",
        audience: "reporter",
        publicLabel: "Report received",
      },
      {
        id: "l2",
        caseId: "c1",
        at: daysAgo(19, 9),
        action: "Report approved for investigation",
        actorId: "u_paula",
        audience: "reporter",
        publicLabel: "Reviewed and accepted",
      },
      {
        id: "l3",
        caseId: "c1",
        at: daysAgo(19, 10),
        action: "Assigned to Hannah Reyes",
        actorId: null,
        audience: "staff",
      },
      {
        id: "l4",
        caseId: "c1",
        at: daysAgo(8, 11),
        action: "NTE drafted and sent for approval",
        actorId: "u_hr",
        audience: "staff",
      },
      {
        id: "l5",
        caseId: "c1",
        at: daysAgo(7, 14),
        action: "NTE approved and issued",
        actorId: "u_paula",
        audience: "all",
        publicLabel: "Notice issued to the concerned employee",
      },
      {
        id: "l6",
        caseId: "c2",
        at: c2Filed,
        action: "Report filed",
        actorId: "u_mia",
        audience: "reporter",
        publicLabel: "Report received",
      },
      {
        id: "l7",
        caseId: "c2",
        at: c2Filed,
        action: "Assigned to Hannah Reyes",
        actorId: null,
        audience: "staff",
      },
    ],
    messages: [
      {
        id: "m1",
        caseId: "c1",
        channel: "private",
        senderId: "u_hr",
        body: "Thank you for the report. Could you send the gate pass records you compared?",
        createdAt: daysAgo(18, 10),
      },
      {
        id: "m2",
        caseId: "c1",
        channel: "private",
        senderId: "u_ethan",
        body: "Yes, uploading the scanned gate passes and the reconciliation sheet now.",
        createdAt: daysAgo(18, 11),
      },
      {
        id: "m3",
        caseId: "c1",
        channel: "group",
        senderId: "u_hr",
        body: "Hi Leo, this thread is for questions about the notice you received. Your explanation is due in five days.",
        createdAt: daysAgo(7, 15),
      },
    ],
    evidence: [],
    notifications: [
      {
        id: "n1",
        userId: "u_paula",
        caseId: "c2",
        title: "New report to review",
        body: "HEAR-26-M3TD (Harassment) is waiting for your decision.",
        createdAt: c2Filed,
        read: false,
      },
      {
        id: "n2",
        userId: "u_leo",
        caseId: "c1",
        title: "You received a Notice to Explain",
        body: "Read the notice for HEAR-26-7KQ4 and submit your explanation.",
        createdAt: daysAgo(7, 14),
        read: false,
      },
      {
        id: "n3",
        userId: "u_hr",
        caseId: "c2",
        title: "New report filed",
        body: "HEAR-26-M3TD was assigned to you and is awaiting approver review.",
        createdAt: c2Filed,
        read: false,
      },
    ],
    invitations: [],
    audit: [
      { id: "a1", at: daysAgo(60), actorId: "u_admin", action: "Workspace created with demo data" },
    ],
    activities: [],
    settings: { reporterNameVisibility: "hidden" },
    terms: seedTerms(daysAgo(60)),
    coc: seedCoc(daysAgo(60)),
    ref: R,
  };
}

/** Suggested terms, version 1, published with the demo workspace. */
export function seedTerms(publishedAt: string): TermsStore {
  return {
    current: {
      version: 1,
      sections: SUGGESTED_TERMS.map((s) => ({ ...s })),
      publishedAt,
      publishedById: null,
    },
    history: [],
  };
}

/** Demo Code of Conduct, published once by the seeded HR officer. */
export function seedCoc(publishedAt: string): CocStore {
  const parents: Record<string, string> = {
    "1": "Respect and dignity",
    "2": "Health and safety",
    "3": "Integrity",
    "4": "Conflicts of interest",
    "5": "Confidentiality",
    "6": "Attendance and conduct",
    "7": "Speaking up",
  };
  const sections: CocSection[] = [];
  for (const [n, title] of Object.entries(parents)) {
    sections.push({ id: `coc${n}`, number: n, title, content: "" });
    for (const s of CODE_OF_CONDUCT.filter((c) => c.section.split(".")[0] === n))
      sections.push({
        id: `coc${s.section.replace(".", "_")}`,
        number: s.section,
        title: s.title,
        content: s.text,
      });
  }
  return { versions: [{ version: 1, sections, publishedAt, publishedById: "u_hr" }], draft: null };
}
