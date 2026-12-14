import type { CaseFilters, CaseStatus, Relation } from "./types";

/** URL filters for the case list, so dashboard cards and shared links can deep-link into it. */
export type CaseSort = NonNullable<CaseFilters["sort"]>;
export type CaseSearch = {
  status?: CaseStatus | "open" | "all";
  relation?: Relation | "all";
  action?: boolean;
  q?: string;
  categoryId?: string;
  departmentId?: string;
  sort?: CaseSort;
};

const STATUSES = [
  "open",
  "all",
  "pending_approval",
  "rejected",
  "investigation",
  "nte_review",
  "nte_issued",
  "explanation_received",
  "nod_review",
  "closed",
];
const RELATIONS = ["all", "reporter", "accused", "hr", "approver", "participant"];
const SORTS = ["newest", "oldest", "updated", "severity"];
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 80) : undefined);

export function validateCaseSearch(s: Record<string, unknown>): CaseSearch {
  const out: CaseSearch = {};
  const status = str(s["status"]);
  if (status && STATUSES.includes(status)) out.status = status as CaseSearch["status"] & string;
  const rel = str(s["relation"]);
  if (rel && RELATIONS.includes(rel)) out.relation = rel as Relation | "all";
  if (s["action"] === true || s["action"] === "true" || s["action"] === 1) out.action = true;
  const q = str(s["q"]);
  if (q) out.q = q;
  const cat = str(s["categoryId"]);
  if (cat) out.categoryId = cat;
  const dep = str(s["departmentId"]);
  if (dep) out.departmentId = dep;
  const sort = str(s["sort"]);
  if (sort && SORTS.includes(sort)) out.sort = sort as CaseSort;
  return out;
}

export type AccountSearch = {
  role?: "admin" | "hr" | "employee" | "approvers";
  tab?: "accounts" | "invitations";
  q?: string;
};
export function validateAccountSearch(s: Record<string, unknown>): AccountSearch {
  const out: AccountSearch = {};
  if (typeof s["role"] === "string" && ["admin", "hr", "employee", "approvers"].includes(s["role"]))
    out.role = s["role"] as AccountSearch["role"] & string;
  if (s["tab"] === "invitations" || s["tab"] === "accounts") out.tab = s["tab"];
  if (typeof s["q"] === "string" && s["q"].trim()) out.q = s["q"].trim().slice(0, 100);
  return out;
}
