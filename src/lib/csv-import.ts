/**
 * Reads a list of people to invite from a CSV file (Hear revisions #18).
 * Columns, in any order, matched by header: email (required), account type or role
 * ("Employee" or "HR"; Employee when blank) and department (a department's name).
 */
import type { RefItem, Role } from "./types";

export const MAX_IMPORT_ROWS = 200;

export interface ImportRow {
  line: number;
  email: string;
  role: Role;
  departmentId: string | null;
  /** Set when the row cannot be invited as written. */
  problem: string | null;
}

/** Splits CSV text into rows of cells. Handles quotes, doubled quotes and CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const norm = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, "");

export function readImport(
  text: string,
  departments: RefItem[],
  roles: Role[] = ["employee", "hr"],
): { rows: ImportRow[]; error: string | null } {
  const all = parseCsv(text);
  if (all.length === 0) return { rows: [], error: "The file is empty." };
  const head = all[0]!.map(norm);
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const iEmail = col("email", "workemail", "emailaddress");
  const iRole = col("accounttype", "role", "type");
  const iDep = col("department", "dept");
  if (iEmail < 0)
    return {
      rows: [],
      error:
        'Add a header row with an "Email" column (and optionally "Account type" and "Department").',
    };
  const body = all.slice(1);
  if (body.length === 0) return { rows: [], error: "The file has no people under the header row." };
  if (body.length > MAX_IMPORT_ROWS)
    return { rows: [], error: `Import up to ${MAX_IMPORT_ROWS} people at a time.` };
  const seen = new Set<string>();
  const rows = body.map((cells, i): ImportRow => {
    const email = (cells[iEmail] ?? "").trim().toLowerCase();
    const roleText = norm(iRole >= 0 ? (cells[iRole] ?? "") : "");
    const role: Role | null =
      roleText === "" || roleText === "employee"
        ? "employee"
        : roleText === "hr" || roleText === "hrofficer" || roleText === "humanresources"
          ? "hr"
          : null;
    const depText = iDep >= 0 ? (cells[iDep] ?? "").trim() : "";
    const dep = depText
      ? departments.find((d) => d.active && d.name.trim().toLowerCase() === depText.toLowerCase())
      : null;
    let problem: string | null = null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) problem = "Not a valid email address.";
    else if (seen.has(email)) problem = "This email is listed twice.";
    else if (!role || !roles.includes(role)) problem = 'Account type must be "Employee" or "HR".';
    else if (depText && !dep) problem = `No department named "${depText}".`;
    seen.add(email);
    return { line: i + 2, email, role: role ?? "employee", departmentId: dep?.id ?? null, problem };
  });
  return { rows, error: null };
}

export const IMPORT_TEMPLATE =
  "Email,Account type,Department\njuan.delacruz@company.com,Employee,\n";
