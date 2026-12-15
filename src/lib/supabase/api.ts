/**
 * Supabase backend for Hear (H-019: foundation and auth).
 *
 * Implements the HearApi contract on Supabase Auth and the tables in
 * supabase/migrations. This ticket covers sign-in, sign-up from invitations,
 * password reset and change, the signed-in user's profile and eSignature,
 * invitations, company settings, notifications and the Terms and Conditions. H-020 adds the
 * account list and edits, the Approver privilege, the approver picker, reference lists (read
 * only) and the System Admin's audit log. H-019.2 adds reports: filing, listing, opening,
 * and deciding them, the dashboard and recent activity, the people picker, the
 * published Code of Conduct (read only) and editing the report options, then the
 * notices: drafting and sending the NTE and NOD, approving or returning them, the
 * written explanation and proceeding after the explanation deadline. The other methods say
 * clearly that the feature is not on Supabase yet; each moves over in its own
 * ticket. Access rules live in the database (RLS), not here: this file only
 * shapes requests and turns errors into sentences people can act on.
 */
import type { AuthError, PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { normalizeEvidenceUrl } from "../evidence";
import type {
  CaseDocument,
  AppNotification,
  AuditEntry,
  CaseFilters,
  CaseSummary,
  CaseView,
  CocVersion,
  CompanySettings,
  DashboardCounts,
  HearApi,
  Invitation,
  LogEntry,
  NotificationPrefs,
  PersonRef,
  Profile,
  ReferenceData,
  Role,
  Session,
  TermsSection,
  TermsVersion,
} from "../types";

/** A message the screens can show as is. */
export class SupabaseApiError extends Error {}

const fail = (msg: string): never => {
  throw new SupabaseApiError(msg);
};
const need = (cond: unknown, msg: string) => {
  if (!cond) fail(msg);
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;
const SIGNATURE_ERROR = "Please upload a PNG or JPG image under 2 MB.";

export function isValidSignatureDataUrl(dataUrl: string) {
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return false;
  const b64 = m[2]!;
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  const bytes = (b64.length * 3) / 4 - pad;
  return bytes > 0 && bytes <= MAX_SIGNATURE_BYTES;
}

interface ProfileRow {
  id: string;
  user_code: string;
  name: string;
  email: string;
  role: Role;
  department_id: string | null;
  position: string;
  approver_number: number | null;
  approver_tagged: boolean;
  active: boolean;
  created_at: string;
  notification_prefs: NotificationPrefs;
  terms_accepted_version: number | null;
  terms_accepted_at: string | null;
}

interface TermsRow {
  version: number;
  sections: TermsSection[];
  published_at: string;
  published_by_label: string;
}

const toTerms = (t: TermsRow): TermsVersion => ({
  version: t.version,
  sections: t.sections,
  publishedAt: t.published_at,
  publishedByLabel: t.published_by_label,
});

interface InvitationRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  give_approver?: boolean;
  token: string;
  created_at: string;
  accepted_at: string | null;
}

export const toProfile = (p: ProfileRow, hasSignature: boolean): Profile => ({
  id: p.id,
  userCode: p.user_code,
  name: p.name,
  email: p.email,
  role: p.role,
  departmentId: p.department_id,
  position: p.position,
  // The Approver privilege (H-020); System Admin accounts never hold it.
  isApprover: p.role !== "admin" && !!p.approver_tagged,
  approverNumber: p.approver_number,
  active: p.active,
  createdAt: p.created_at,
  hasSignature,
  notificationPrefs: p.notification_prefs,
  termsAcceptance:
    p.terms_accepted_version != null && p.terms_accepted_at
      ? { version: p.terms_accepted_version, acceptedAt: p.terms_accepted_at }
      : null,
});

const toInvitation = (i: InvitationRow, invitedByLabel: string): Invitation => ({
  id: i.id,
  email: i.email,
  name: i.name,
  role: i.role,
  giveApprover: !!i.give_approver,
  token: i.token,
  invitedByLabel,
  createdAt: i.created_at,
  acceptedAt: i.accepted_at,
});

/** Turns Supabase errors into sentences. Database `raise exception` messages are already written for people. */
export function friendly(
  e: AuthError | PostgrestError | null | undefined,
  fallback: string,
): never {
  const msg = e?.message ?? "";
  if (/invalid login credentials/i.test(msg))
    fail("That email and password do not match an account.");
  if (/email not confirmed/i.test(msg))
    fail("Confirm your email first. Open the link we sent you, then sign in.");
  if (/user already registered|already been registered/i.test(msg))
    fail("An account with this email already exists. Sign in instead.");
  if (/rate limit|too many requests|security purposes/i.test(msg))
    fail("Too many attempts. Wait a minute, then try again.");
  if (/password should be|weak password/i.test(msg))
    fail("Choose a stronger password: at least 8 characters.");
  if (/failed to fetch|network/i.test(msg))
    fail("Hear cannot reach the server. Check your connection and try again.");
  if (/jwt|session.*(missing|expired)|not authenticated/i.test(msg))
    fail("Your session ended. Sign in again to continue.");
  // Messages raised by our own SQL functions and triggers read as sentences already.
  if (msg && /^[A-Z][^\n]{8,200}\.$/.test(msg) && !/database error|violates|syntax/i.test(msg))
    fail(msg);
  return fail(fallback);
}

/** The methods each later ticket moves to Supabase; until then they say so. */
const LATER = [
  "updateCompanySettings",
  "addParticipant",
  "removeParticipant",
  "listEvidence",
  "uploadEvidence",
  "openEvidence",
  "listMessages",
  "sendMessage",
  "listActivityLog",
  "getStats",
  "exportCsv",
  "getCocDraft",
  "saveCocDraft",
  "discardCocDraft",
  "publishCoc",
  "importCocFile",
  "openCocSource",
  "assist",
] as const satisfies readonly (keyof HearApi)[];

type Later = (typeof LATER)[number];

export const NOT_YET =
  "This part of Hear is not connected to Supabase yet. It still runs on the demo backend.";

interface RefRow {
  id: string;
  name: string;
  active: boolean;
}

/** A profile as a person card; `department` is the joined department name. */
const toRef = (
  p: Pick<ProfileRow, "id" | "user_code" | "name" | "role" | "position" | "approver_number"> & {
    approver_tagged?: boolean;
  },
  department: string | null,
): PersonRef => ({
  id: p.id,
  userCode: p.user_code,
  name: p.name,
  role: p.role,
  department,
  position: p.position,
  isApprover: p.role !== "admin" && !!p.approver_tagged,
  approverNumber: p.approver_number,
});

/** Keeps search text from changing the meaning of a PostgREST filter. */
const searchTerm = (q: string | undefined) => (q ?? "").replace(/[%*"\\(),]/g, " ").trim();

const OPEN_STATUSES = new Set([
  "pending_approval",
  "investigation",
  "nte_review",
  "nte_issued",
  "explanation_received",
  "nod_review",
]);
const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 } as const;

/** A case summary row from list_cases(), with the ids the filters need. */
type CaseRow = CaseSummary & { categoryId: string; departmentId: string };

export function createSupabaseApi(sb: SupabaseClient, origin = defaultOrigin()): HearApi {
  async function userId(): Promise<string> {
    const { data } = await sb.auth.getSession();
    const id = data.session?.user.id;
    return id ?? fail("Your session ended. Sign in again to continue.");
  }

  async function profileRow(id: string): Promise<ProfileRow | null> {
    const { data, error } = await sb.from("profiles").select("*").eq("id", id).maybeSingle();
    if (error) friendly(error, "Your account could not be loaded. Try again.");
    return (data as ProfileRow | null) ?? null;
  }

  async function signatureOf(id: string): Promise<string | null> {
    const { data, error } = await sb
      .from("profile_signatures")
      .select("data_url")
      .eq("user_id", id)
      .maybeSingle();
    if (error) friendly(error, "Your eSignature could not be loaded. Try again.");
    return (data as { data_url: string } | null)?.data_url ?? null;
  }

  async function loadSession(): Promise<Session | null> {
    const { data } = await sb.auth.getSession();
    const id = data.session?.user.id;
    if (!id) return null;
    const p = await profileRow(id);
    if (!p || !p.active) {
      await sb.auth.signOut();
      return null;
    }
    const signature = await signatureOf(id);
    return { user: toProfile(p, !!signature), signature };
  }

  async function activity(action: string) {
    // Personal activity is a record, not part of the action: never fail the action over it.
    await sb.rpc("record_activity", { p_action: action });
  }

  async function myRole(): Promise<Role | null> {
    return (await profileRow(await userId()))?.role ?? null;
  }

  async function myName(): Promise<string> {
    const p = await profileRow(await userId());
    return p?.name ?? "—";
  }

  const later = Object.fromEntries(
    LATER.map((m) => [m, () => Promise.reject(new SupabaseApiError(NOT_YET))]),
  ) as unknown as Pick<HearApi, Later>;

  const api: HearApi = {
    ...later,

    getSession: loadSession,

    async signIn(email, password) {
      const em = email.trim().toLowerCase();
      need(em && password, "Enter your email and password.");
      const { data, error } = await sb.auth.signInWithPassword({ email: em, password });
      if (error || !data.session) friendly(error, "Sign-in failed. Try again.");
      const p = await profileRow(data.session!.user.id);
      if (!p || !p.active) {
        await sb.auth.signOut();
        fail(
          p
            ? "This account is deactivated. Contact your HR or System Admin."
            : "This account is not set up in Hear yet. Contact your HR or System Admin.",
        );
      }
      const signature = await signatureOf(p!.id);
      return { user: toProfile(p!, !!signature), signature };
    },

    async signUp({ name, email, password, inviteToken, acceptTerms }) {
      const em = email.trim().toLowerCase();
      need(
        acceptTerms === true,
        "Read and agree to the Terms and Conditions before creating an account.",
      );
      need(name.trim().length >= 2, "Enter your full name.");
      need(EMAIL.test(em), "Enter a valid work email.");
      need(password.length >= 8, "Use at least 8 characters for your password.");
      if (inviteToken) {
        const inv = await api.getInvitation(inviteToken);
        need(inv, "This invitation link is invalid or was already used.");
        need(inv!.email === em, "Use the email address the invitation was sent to.");
      }
      const { data, error } = await sb.auth.signUp({
        email: em,
        password,
        options: {
          data: {
            name: name.trim(),
            accept_terms: true,
            ...(inviteToken ? { invite_token: inviteToken } : {}),
          },
          emailRedirectTo: `${origin}/signin`,
        },
      });
      if (error) {
        if (/database error/i.test(error.message) && inviteToken)
          fail("This invitation link is invalid or was already used.");
        friendly(error, "Your account could not be created. Try again.");
      }
      // With email confirmation on, Supabase hides existing emails behind a user with no identities.
      if (data.user && data.user.identities?.length === 0)
        fail("An account with this email already exists. Sign in instead.");
      if (!data.session)
        fail(
          `Almost done: we sent a confirmation link to ${em}. Open it, then sign in with your new password.`,
        );
      return (await loadSession()) ?? fail("Your account was created. Sign in to continue.");
    },

    async signOut() {
      await sb.auth.signOut();
    },

    async getInvitation(token) {
      const { data, error } = await sb.rpc("get_invitation", { p_token: token });
      if (error) friendly(error, "This invitation could not be checked. Try again.");
      const row = (data as (InvitationRow & { invited_by_label: string })[] | null)?.[0];
      return row ? toInvitation(row, row.invited_by_label) : null;
    },

    async requestPasswordReset(email) {
      const em = email.trim().toLowerCase();
      need(EMAIL.test(em), "Enter a valid work email.");
      const { error } = await sb.auth.resetPasswordForEmail(em, {
        // ?token= keeps the reset page's link check happy; Supabase adds its own code.
        redirectTo: `${origin}/reset-password?token=email`,
      });
      if (error) friendly(error, "The reset email could not be sent. Try again.");
      // Real emails carry the link; nothing is shown on screen (unlike demo mode).
      return { resetToken: null };
    },

    async resetPassword(_token, password) {
      need(password.length >= 8, "Use at least 8 characters for your password.");
      let { data } = await sb.auth.getSession();
      if (!data.session && typeof window !== "undefined") {
        const code = new URL(window.location.href).searchParams.get("code");
        if (code) {
          await sb.auth.exchangeCodeForSession(code);
          ({ data } = await sb.auth.getSession());
        }
      }
      need(data.session, "This reset link has expired. Request a new one.");
      const { error } = await sb.auth.updateUser({ password });
      if (error) friendly(error, "Your password could not be changed. Try again.");
      await activity("Reset account password");
      // Sign in again with the new password, as in demo mode.
      await sb.auth.signOut();
    },

    async changePassword(current, next) {
      const { data } = await sb.auth.getSession();
      const email =
        data.session?.user.email ?? fail("Your session ended. Sign in again to continue.");
      const check = await sb.auth.signInWithPassword({ email, password: current });
      if (check.error) fail("Your current password is incorrect.");
      need(next.length >= 8, "Use at least 8 characters for your new password.");
      const { error } = await sb.auth.updateUser({ password: next });
      if (error) friendly(error, "Your password could not be changed. Try again.");
      await activity("Changed account password");
    },

    async updateProfile(patch) {
      const id = await userId();
      const row: Record<string, unknown> = {};
      if (patch.name !== undefined) {
        need(patch.name.trim().length >= 2, "Enter your full name.");
        row["name"] = patch.name.trim();
      }
      if (patch.position !== undefined) row["position"] = patch.position;
      if (patch.departmentId !== undefined) row["department_id"] = patch.departmentId;
      if (patch.notificationPrefs) {
        const cur = await profileRow(id);
        row["notification_prefs"] = { ...cur?.notification_prefs, ...patch.notificationPrefs };
      }
      const { data, error } = await sb
        .from("profiles")
        .update(row)
        .eq("id", id)
        .select("*")
        .single();
      if (error) friendly(error, "Your profile could not be saved. Try again.");
      const prefsOnly = !!patch.notificationPrefs && Object.keys(row).length === 1;
      await activity(prefsOnly ? "Updated notification preferences" : "Updated profile details");
      return toProfile(data as ProfileRow, !!(await signatureOf(id)));
    },

    async saveSignature(dataUrl) {
      const id = await userId();
      need(!dataUrl || isValidSignatureDataUrl(dataUrl), SIGNATURE_ERROR);
      const { error } = dataUrl
        ? await sb
            .from("profile_signatures")
            .upsert({ user_id: id, data_url: dataUrl, updated_at: new Date().toISOString() })
        : await sb.from("profile_signatures").delete().eq("user_id", id);
      if (error) friendly(error, "Your eSignature could not be saved. Try again.");
      await activity(dataUrl ? "Updated eSignature" : "Removed eSignature");
    },

    async inviteUser({ name, email, role, departmentId, giveApprover = false }) {
      const { data, error } = await sb.rpc("invite_user", {
        p_name: name,
        p_email: email,
        p_role: role,
        p_department_id: departmentId,
        p_give_approver: giveApprover,
      });
      if (error) friendly(error, "The invitation could not be created. Try again.");
      return toInvitation(data as InvitationRow, await myName());
    },

    async listInvitations() {
      const { data, error } = await sb
        .from("invitations")
        .select("*, inviter:profiles!invitations_invited_by_fkey(name)")
        .order("created_at", { ascending: false });
      if (error) friendly(error, "Invitations could not be loaded. Try again.");
      return ((data ?? []) as (InvitationRow & { inviter: { name: string } | null })[]).map((i) =>
        toInvitation(i, i.inviter?.name ?? "—"),
      );
    },

    async listAccounts(q) {
      const role = await myRole();
      need(role === "admin" || role === "hr", "Only System Admin and HR can view accounts.");
      const size = q.pageSize ?? 8;
      const page = Math.max(1, q.page ?? 1);
      let query = sb.from("profiles").select("*", { count: "exact" });
      const term = searchTerm(q.q);
      if (term)
        query = query.or(
          `name.ilike."%${term}%",email.ilike."%${term}%",user_code.ilike."%${term}%"`,
        );
      if (q.role && q.role !== "all") query = query.eq("role", q.role);
      if (q.approversOnly) query = query.eq("approver_tagged", true).neq("role", "admin");
      if (q.status === "active") query = query.eq("active", true);
      if (q.status === "inactive") query = query.eq("active", false);
      query =
        q.sort === "newest"
          ? query.order("created_at", { ascending: false })
          : q.sort === "role"
            ? query.order("role").order("name")
            : query.order("name");
      const { data, count, error } = await query.range((page - 1) * size, page * size - 1);
      if (error) friendly(error, "Accounts could not be loaded. Try again.");
      return {
        rows: ((data ?? []) as ProfileRow[]).map((p) => toProfile(p, false)),
        total: count ?? 0,
      };
    },

    async updateAccount(id, patch) {
      const me = await userId();
      need(!(patch.active === false && id === me), "You cannot deactivate your own account.");
      const row: Partial<Pick<ProfileRow, "name" | "position" | "department_id" | "active">> = {};
      if (patch.name !== undefined) {
        need(patch.name.trim().length >= 2, "Enter a name of at least 2 characters.");
        row.name = patch.name.trim();
      }
      if (patch.position !== undefined) row.position = patch.position;
      if (patch.departmentId !== undefined) row.department_id = patch.departmentId;
      if (patch.active !== undefined) row.active = patch.active;
      const { data, error } = await sb.from("profiles").update(row).eq("id", id).select("*");
      if (error) friendly(error, "The account could not be saved. Try again.");
      const saved = (data as ProfileRow[] | null)?.[0];
      return saved ? toProfile(saved, false) : fail("You cannot edit this account.");
    },

    async listApprovers() {
      const { data, error } = await sb.rpc("list_approvers");
      if (error) friendly(error, "Approvers could not be loaded. Try again.");
      return ((data ?? []) as (ProfileRow & { department: string | null })[]).map((p) =>
        toRef({ ...p, approver_tagged: true }, p.department),
      );
    },

    async listApproverPrivileges() {
      need((await myRole()) === "hr", "Only HR can change the Approver privilege.");
      const { data, error } = await sb
        .from("profiles")
        .select("*, department:departments(name)")
        .eq("active", true)
        .neq("role", "admin")
        .order("name");
      if (error) friendly(error, "Approvers could not be loaded. Try again.");
      return ((data ?? []) as (ProfileRow & { department: { name: string } | null })[]).map(
        (p) => ({
          person: toRef(p, p.department?.name ?? null),
          isApprover: !!p.approver_tagged,
        }),
      );
    },

    async countPendingApprovals(id) {
      const { data, error } = await sb.rpc("count_pending_approvals", { p_user: id });
      if (error) friendly(error, "Waiting approvals could not be counted. Try again.");
      return Number(data ?? 0);
    },

    async setApproverPrivilege(id, on) {
      const { error } = await sb.rpc("set_approver_privilege", { p_user: id, p_on: on });
      if (error) friendly(error, "The Approver privilege could not be changed. Try again.");
    },

    async getReferenceData(includeInactive = false): Promise<ReferenceData> {
      const read = async <T>(table: string) => {
        const { data, error } = await sb.from(table).select("*").order("name");
        if (error) friendly(error, "Lists could not be loaded. Try again.");
        return (data ?? []) as T[];
      };
      const [cats, deps, locs, srcs, poss] = await Promise.all([
        read<RefRow & { subcategories: string[] }>("categories"),
        read<RefRow>("departments"),
        read<RefRow>("locations"),
        read<RefRow>("sources"),
        read<RefRow>("positions"),
      ]);
      const keep = <T extends { active: boolean }>(xs: T[]) =>
        includeInactive ? xs : xs.filter((x) => x.active);
      const plain = (x: RefRow) => ({ id: x.id, name: x.name, active: x.active });
      // Departments stand on their own since H-012.3; they no longer belong to a location.
      return {
        categories: keep(cats).map((c) => ({ ...plain(c), subcategories: c.subcategories })),
        departments: keep(deps).map(plain),
        locations: keep(locs).map(plain),
        sources: keep(srcs).map(plain),
        positions: keep(poss).map(plain),
      };
    },

    async saveRefItem(kind, item) {
      const { error } = await sb.rpc("save_ref_item", {
        p_kind: kind,
        p_id: item.id ?? null,
        p_name: item.name,
        p_subcategories: kind === "categories" ? (item.subcategories ?? null) : null,
      });
      if (error) friendly(error, "The list could not be saved. Try again.");
    },

    async setRefActive(kind, id, active) {
      const { error } = await sb.rpc("set_ref_active", {
        p_kind: kind,
        p_id: id,
        p_active: active,
      });
      if (error) friendly(error, "The list could not be saved. Try again.");
    },

    async listPeople(): Promise<PersonRef[]> {
      const { data, error } = await sb.rpc("list_people");
      if (error) friendly(error, "People could not be loaded. Try again.");
      return (data ?? []) as PersonRef[];
    },

    async getCodeOfConduct(): Promise<CocVersion | null> {
      const { data, error } = await sb.rpc("get_coc");
      if (error) friendly(error, "The Code of Conduct could not be loaded. Try again.");
      return (data as CocVersion | null) ?? null;
    },

    // ---------- reports (H-019.2) ----------
    async submitReport(input, files) {
      // Evidence files move to Supabase Storage in a later slice; links already work.
      need(
        files.length === 0,
        "Attaching files is not connected to Supabase yet. Remove the files and add them as links instead.",
      );
      const links = (input.evidenceLinks ?? []).map(
        (l) =>
          normalizeEvidenceUrl(l) ??
          fail("Enter a valid evidence link starting with https:// or http://."),
      );
      const { data, error } = await sb.rpc("submit_report", {
        p: { ...input, evidenceLinks: links },
      });
      if (error) friendly(error, "Your report could not be filed. Try again.");
      return data as { id: string; code: string; reported: { name: string; email: string } };
    },

    async listCases(f: CaseFilters): Promise<CaseSummary[]> {
      const { data, error } = await sb.rpc("list_cases");
      if (error) friendly(error, "Cases could not be loaded. Try again.");
      const q = (f.q ?? "").trim().toLowerCase();
      const rows = ((data ?? []) as CaseRow[]).filter(
        (s) =>
          (!q ||
            [s.code, s.category, s.subcategory, s.department, s.accusedName ?? ""].some((x) =>
              x.toLowerCase().includes(q),
            )) &&
          (!f.status ||
            f.status === "all" ||
            (f.status === "open" ? OPEN_STATUSES.has(s.status) : s.status === f.status)) &&
          (!f.relation || f.relation === "all" || s.relation === f.relation) &&
          (!f.categoryId || s.categoryId === f.categoryId) &&
          (!f.departmentId || s.departmentId === f.departmentId),
      );
      const sort = f.sort ?? "updated";
      rows.sort((a, b) =>
        sort === "newest"
          ? b.createdAt.localeCompare(a.createdAt)
          : sort === "oldest"
            ? a.createdAt.localeCompare(b.createdAt)
            : sort === "severity"
              ? SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
              : b.updatedAt.localeCompare(a.updatedAt),
      );
      return rows.map(({ categoryId: _c, departmentId: _d, ...summary }) => summary);
    },

    async getCase(id): Promise<CaseView> {
      const { data, error } = await sb.rpc("get_case", { p_case: id });
      if (error) friendly(error, "This case does not exist or you do not have access to it.");
      return data as CaseView;
    },

    async decideReport(caseId, approve, remarks) {
      const { error } = await sb.rpc("decide_report", {
        p_case: caseId,
        p_approve: approve,
        p_remarks: remarks,
      });
      if (error) friendly(error, "The decision could not be saved. Try again.");
    },

    async saveDocument(caseId, kind, fields, { submit, signature, aiAssisted }) {
      const { data, error } = await sb.rpc("save_document", {
        p_case: caseId,
        p_kind: kind,
        p_fields: fields,
        p_submit: !!submit,
        p_signature: !!signature,
        p_ai_assisted: !!aiAssisted,
      });
      if (error) friendly(error, "The document could not be saved. Try again.");
      return data as CaseDocument;
    },

    async decideDocument(docId, approve, remarks, sign) {
      const { error } = await sb.rpc("decide_document", {
        p_doc: docId,
        p_approve: approve,
        p_remarks: remarks,
        p_sign: !!sign,
      });
      if (error) friendly(error, "The decision could not be saved. Try again.");
    },

    async proceedWithoutExplanation(caseId) {
      const { error } = await sb.rpc("proceed_without_explanation", { p_case: caseId });
      if (error) friendly(error, "The case could not be moved on. Try again.");
    },

    async getDashboard(): Promise<DashboardCounts> {
      const { data, error } = await sb.rpc("get_dashboard");
      if (error) friendly(error, "The dashboard could not be loaded. Try again.");
      return data as DashboardCounts;
    },

    async getRecentActivity(): Promise<LogEntry[]> {
      const { data, error } = await sb.rpc("get_recent_activity");
      if (error) friendly(error, "Recent activity could not be loaded. Try again.");
      return (data ?? []) as LogEntry[];
    },

    async listAudit(): Promise<AuditEntry[]> {
      need((await myRole()) === "admin", "Only the System Admin can view the audit log.");
      const { data, error } = await sb
        .from("audit_log")
        .select("id, at, action, actor:profiles!audit_log_actor_id_fkey(name)")
        .eq("personal", false)
        .order("at", { ascending: false })
        .limit(200);
      if (error) friendly(error, "The audit log could not be loaded. Try again.");
      return (
        (data ?? []) as unknown as {
          id: string;
          at: string;
          action: string;
          actor: { name: string } | null;
        }[]
      ).map((a) => ({
        id: a.id,
        at: a.at,
        action: a.action,
        actorLabel: a.actor?.name ?? "System",
      }));
    },

    async getTerms() {
      const { data, error } = await sb.rpc("get_terms");
      if (error) friendly(error, "The Terms and Conditions could not be loaded. Try again.");
      const row = (data as TermsRow[] | null)?.[0];
      return row ? toTerms(row) : fail("The Terms and Conditions are not published yet.");
    },

    async acceptTerms() {
      const { error } = await sb.rpc("accept_terms");
      if (error) friendly(error, "Your acceptance could not be saved. Try again.");
      return (await loadSession()) ?? fail("Sign in to accept the Terms and Conditions.");
    },

    async publishTerms(sections) {
      const { data, error } = await sb.rpc("publish_terms", { p_sections: sections });
      if (error) friendly(error, "The Terms and Conditions could not be published. Try again.");
      const row = (data as TermsRow[] | null)?.[0];
      return row
        ? toTerms(row)
        : fail("The Terms and Conditions could not be published. Try again.");
    },

    async getCompanySettings(): Promise<CompanySettings> {
      const { data, error } = await sb
        .from("company_settings")
        .select("reporter_name_visibility")
        .maybeSingle();
      if (error) friendly(error, "Company settings could not be loaded. Try again.");
      return {
        reporterNameVisibility:
          (data as { reporter_name_visibility: "hidden" | "shown" } | null)
            ?.reporter_name_visibility ?? "hidden",
      };
    },

    async listNotifications(): Promise<AppNotification[]> {
      const { data, error } = await sb
        .from("notifications")
        .select("id, case_id, title, body, created_at, read")
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) friendly(error, "Notifications could not be loaded. Try again.");
      return (
        (data ?? []) as {
          id: string;
          case_id: string | null;
          title: string;
          body: string;
          created_at: string;
          read: boolean;
        }[]
      ).map((n) => ({
        id: n.id,
        caseId: n.case_id,
        title: n.title,
        body: n.body,
        createdAt: n.created_at,
        read: n.read,
      }));
    },

    async markNotificationsRead(id) {
      let q = sb.from("notifications").update({ read: true }).eq("read", false);
      if (id) q = q.eq("id", id);
      const { error } = await q;
      if (error) friendly(error, "Notifications could not be updated. Try again.");
    },

    subscribe(cb) {
      // Supabase runs auth callbacks while holding its lock: call back afterwards.
      const { data } = sb.auth.onAuthStateChange((event) => {
        if (event !== "INITIAL_SESSION") setTimeout(cb, 0);
      });
      return () => data.subscription.unsubscribe();
    },
  };
  return api;
}

function defaultOrigin() {
  return typeof window !== "undefined" ? window.location.origin : "";
}
