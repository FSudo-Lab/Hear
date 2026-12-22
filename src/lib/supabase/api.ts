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
 * written explanation and proceeding after the explanation deadline, and finally everything
 * else: people in a case and case invitations, the case chat, evidence files (private Storage
 * bucket), statistics and the CSV export, HR's activity log, company settings, Code of Conduct
 * editing and imports, Hear Assist, and accounts created with a temporary password (H-016).
 * Access rules live in the database (RLS and SQL functions), not here: this file only
 * shapes requests and turns errors into sentences people can act on.
 */
import type { AuthError, PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { EmailConfirmationNeeded } from "@/lib/errors";
import { normalizeEvidenceUrl } from "../evidence";
import { cocPublishProblem } from "../coc";
import { isValidEffectivity } from "../documents";
import { assistReply } from "../mock/assist";
import { CocReadError, readCocFile } from "../mock/coc-reader";
import { listenForChanges } from "./realtime";
import {
  EVIDENCE_TYPES,
  MAX_EVIDENCE_BYTES,
  MAX_EVIDENCE_MB,
  MAX_CHAT_FILE_MB,
  STATUS_LABEL,
  type ActivityLogEntry,
  type CaseInvitePreview,
  type CaseInviteResult,
  type CocDraft,
  type CocSection,
  type Evidence,
  type Message,
  type PendingCaseInvite,
  type Stats,
} from "../types";
import type {
  AiStatus,
  AssistReply,
  PolicySuggestion,
  ChatAttachment,
  CompanyListing,
  CaseDocument,
  AppNotification,
  AuditEntry,
  CaseFilters,
  CaseSummary,
  CaseView,
  CocVersion,
  Company,
  CompanySettings,
  DashboardCounts,
  HearApi,
  Invitation,
  LogEntry,
  MaintenanceStatus,
  NotificationPrefs,
  ReportLayout,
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
  company_id: string;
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
  /** H-027. Missing until the migration has run. */
  report_layout?: ReportLayout;
  terms_accepted_version: number | null;
  terms_accepted_at: string | null;
  /** H-016: set on accounts created with a temporary password until the person picks their own. */
  must_change_password?: boolean;
}

interface TermsRow {
  version: number;
  sections: TermsSection[];
  published_at: string;
  published_by_label: string;
}

interface MaintenanceRow {
  enabled: boolean;
  message: string | null;
  expected_end_at: string | null;
  changed_at: string | null;
  changed_by_label: string | null;
}

const toMaintenance = (m: MaintenanceRow): MaintenanceStatus => ({
  enabled: m.enabled,
  message: m.message,
  expectedEndAt: m.expected_end_at,
  changedAt: m.changed_at,
  changedByLabel: m.changed_by_label,
});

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
  companyId: p.company_id,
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
  mustChangePassword: !!p.must_change_password,
  notificationPrefs: p.notification_prefs,
  reportLayout: p.report_layout ?? "onepage",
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

/** Signed links to private files stay valid this long (seconds). */
const SIGNED_URL_SECONDS = 300;

/** Checks files before anything is uploaded, with the same messages as demo mode. */
function checkEvidenceFiles(files: File[]) {
  need(files.length <= 5, "Attach up to 5 files at a time.");
  for (const f of files) {
    need(
      EVIDENCE_TYPES.some((t) => f.type.startsWith(t)),
      `"${f.name}" is not supported. Attach images, videos, audio or PDF files.`,
    );
    need(f.size <= MAX_EVIDENCE_BYTES, `"${f.name}" is larger than ${MAX_EVIDENCE_MB} MB.`);
  }
}

/** A storage-safe object name that still shows the original file name. */
const objectName = (folder: string, file: File) =>
  `${folder}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]+/g, "_").slice(-80) || "file"}`;

/** Drafts may be unfinished; this only fixes the shape. The database checks sizes again. */
function cleanCocSections(input: CocSection[]): CocSection[] {
  need(Array.isArray(input), "The draft could not be saved.");
  const ids = new Set<string>();
  return input.map((s) => {
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    let id = /^[\w-]{1,40}$/.test(str(s?.id)) ? s.id : "";
    if (!id || ids.has(id)) id = `sec_${crypto.randomUUID().slice(0, 8)}`;
    ids.add(id);
    return {
      id,
      number: str(s?.number).slice(0, 20),
      title: str(s?.title),
      content: str(s?.content),
      ...(s?.unsure ? { unsure: true, unsureReason: str(s.unsureReason).slice(0, 500) } : {}),
    };
  });
}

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

  async function readMaintenance(): Promise<MaintenanceStatus> {
    const { data, error } = await sb
      .from("site_maintenance")
      .select("enabled, message, expected_end_at, changed_at, changed_by_label")
      .eq("id", true)
      .single();
    if (error) friendly(error, "Maintenance status could not be loaded. Try again.");
    return toMaintenance(data as MaintenanceRow);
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
      if ((await readMaintenance()).enabled) return null;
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

  /** Stored files live under the company's own folder (H-028.2). */
  async function companyFolder(): Promise<string> {
    const p = await profileRow(await userId());
    return p?.company_id ?? fail("Your session ended. Sign in again to continue.");
  }

  /** Uploads one file to a private bucket and returns its object name. */
  async function upload(bucket: string, folder: string, file: File): Promise<string> {
    const path = objectName(folder, file);
    const { error } = await sb.storage
      .from(bucket)
      .upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false });
    if (error)
      friendly(
        error as unknown as PostgrestError,
        `"${file.name}" could not be uploaded. Try again.`,
      );
    return path;
  }

  async function signedUrl(bucket: string, path: string, fallback: string): Promise<string> {
    const { data, error } = await sb.storage.from(bucket).createSignedUrl(path, SIGNED_URL_SECONDS);
    if (error || !data?.signedUrl) friendly(error as unknown as PostgrestError, fallback);
    return data!.signedUrl;
  }

  /** Puts files in the case's evidence folder, then lists them on the case. */
  async function attachEvidence(caseId: string, files: File[], withReport: boolean) {
    const meta = [];
    const folder = files.length ? `${await companyFolder()}/${caseId}` : caseId;
    for (const f of files) {
      const path = await upload("evidence", folder, f);
      meta.push({ path, name: f.name, mime: f.type, size: f.size });
    }
    const { error } = await sb.rpc("add_evidence_files", {
      p_case: caseId,
      p_files: meta,
      p_with_report: withReport,
    });
    if (error) friendly(error, "The files could not be attached. Try again.");
  }

  /** The rule-based answer, from what this user may see of the case (H-029 fallback). */
  async function rulesReply(caseId: string, prompt: string): Promise<AssistReply> {
    const v = await api.getCase(caseId);
    need(
      v.permissions.useAssistant,
      "Hear Assist is available to HR, approvers and employees replying to a notice.",
    );
    const priv = v.permissions.viewPrivateChat ? await api.listMessages(caseId, "private") : [];
    const parties = v.permissions.viewPartiesChat ? await api.listMessages(caseId, "parties") : [];
    const group = v.permissions.viewGroupChat ? await api.listMessages(caseId, "group") : [];
    const me = await profileRow(await userId());
    return assistReply(
      v,
      [...priv, ...parties, ...group],
      prompt,
      { name: me?.name ?? "", position: me?.position ?? "" },
      Date.now(),
    );
  }

  type AssistCall =
    { ok: true; data: Record<string, unknown> } | { ok: false; refused: string | null };

  /** Calls hear-assist. A 400 carries a message for the person; anything else means fall back. */
  async function invokeAssist(body: Record<string, unknown>): Promise<AssistCall> {
    try {
      const { data, error } = await sb.functions.invoke("hear-assist", { body });
      if (!error) return { ok: true, data: (data ?? {}) as Record<string, unknown> };
      const context = (error as { context?: Response }).context;
      if (context?.status === 400) {
        const msg = ((await context.json().catch(() => null)) as { error?: string } | null)?.error;
        return { ok: false, refused: msg || "Hear Assist couldn't answer this. Try again." };
      }
      if (context?.status === 401)
        return { ok: false, refused: "Sign in again to use Hear Assist." };
      return { ok: false, refused: null };
    } catch {
      return { ok: false, refused: null };
    }
  }

  const api: HearApi = {
    getMaintenance: readMaintenance,

    async setMaintenance(input) {
      need((await myRole()) === "admin", "Only the System Admin can manage maintenance mode.");
      need(
        !input.message || input.message.trim().length <= 500,
        "Keep the maintenance message to 500 characters or fewer.",
      );
      if (input.enabled && input.expectedEndAt)
        need(
          Date.parse(input.expectedEndAt) > Date.now(),
          "Choose a future date and time for the expected end.",
        );
      const { data, error } = await sb.rpc("set_site_maintenance", {
        p_enabled: input.enabled,
        p_message: input.message?.trim() || null,
        p_expected_end_at: input.expectedEndAt ?? null,
      });
      if (error) friendly(error, "Maintenance mode could not be changed. Try again.");
      return toMaintenance(data as MaintenanceRow);
    },

    getSession: loadSession,

    async signIn(email, password) {
      const em = email.trim().toLowerCase();
      need(em && password, "Enter your email and password.");
      const { data, error } = await sb.auth.signInWithPassword({ email: em, password });
      if (error || !data.session) friendly(error, "Sign-in failed. Try again.");
      const p = await profileRow(data.session!.user.id);
      if (!p && (await readMaintenance()).enabled)
        fail("Hear is under maintenance. Your session will be available when maintenance ends.");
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
      need(inviteToken, "Ask your HR team for an invitation."); // invite-only (H-028.1)
      const inv = await api.getInvitation(inviteToken!);
      need(inv, "This invitation link is invalid or was already used.");
      need(inv!.email === em, "Use the email address the invitation was sent to.");
      const { data, error } = await sb.auth.signUp({
        email: em,
        password,
        options: {
          data: {
            name: name.trim(),
            accept_terms: true,
            invite_token: inviteToken,
          },
          emailRedirectTo: `${origin}/signin`,
        },
      });
      if (error) {
        if (/database error/i.test(error.message)) {
          // A concurrent signup can consume the invitation after the first check.
          if (!(await api.getInvitation(inviteToken!)))
            fail("This invitation link is invalid or was already used.");
          fail("Hear could not save your account. Contact your System Admin for help.");
        }
        if (/error sending confirmation email/i.test(error.message))
          fail("Hear could not send the confirmation email. Contact your System Admin for help.");
        if (error.code === "signup_disabled" || error.code === "email_provider_disabled")
          fail("Email sign-up is disabled. Contact your System Admin for help.");
        friendly(
          error,
          "Reopen your HR invitation and try again. If this continues, contact your System Admin.",
        );
      }
      // With email confirmation on, Supabase hides existing emails behind a user with no identities.
      if (data.user && data.user.identities?.length === 0)
        fail("An account with this email already exists. Sign in instead.");
      if (!data.session) throw new EmailConfirmationNeeded(em);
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

    async completeTemporaryPassword(next) {
      const { error } = await sb.rpc("complete_temporary_password", { p_new: next });
      if (error) friendly(error, "Your new password could not be saved. Try again.");
      return (await loadSession()) ?? fail("Your session ended. Sign in again to continue.");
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
      if (patch.reportLayout) row["report_layout"] = patch.reportLayout;
      const { data, error } = await sb
        .from("profiles")
        .update(row)
        .eq("id", id)
        .select("*")
        .single();
      if (error) friendly(error, "Your profile could not be saved. Try again.");
      const prefsOnly = !!patch.notificationPrefs && Object.keys(row).length === 1;
      // Switching the report form layout is a view choice, not activity worth listing (H-027).
      const layoutOnly = !!patch.reportLayout && Object.keys(row).length === 1;
      if (!layoutOnly)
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
      // H-016: the account is created at once with a temporary password, which the screen
      // emails to the person. They choose their own password at first sign-in.
      const { data, error } = await sb.rpc("create_account", {
        p_name: name,
        p_email: email,
        p_role: role,
        p_department_id: departmentId,
        p_give_approver: giveApprover,
      });
      if (error && /department|invalid input syntax for type uuid/i.test(error.message ?? ""))
        fail("That department is not one of your company's departments. Pick another one.");
      if (error) friendly(error, "The account could not be created. Try again.");
      const made = data as { profile: ProfileRow; tempPassword: string };
      return { profile: toProfile(made.profile, false), tempPassword: made.tempPassword };
    },

    async sendEmail(input) {
      // The send-email Edge Function holds the mail settings, so no clone needs them (H-028.1).
      const { error } = await sb.functions.invoke("send-email", { body: input });
      if (!error) return;
      let msg = "";
      try {
        const context = (error as { context?: Response }).context;
        msg = ((await context?.json()) as { error?: string } | undefined)?.error ?? "";
      } catch {
        msg = "";
      }
      fail(msg || "The email could not be sent. Check your connection and try again.");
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
      checkEvidenceFiles(files);
      const links = (input.evidenceLinks ?? []).map(
        (l) =>
          normalizeEvidenceUrl(l) ??
          fail("Enter a valid evidence link starting with https:// or http://."),
      );
      const { data, error } = await sb.rpc("submit_report", {
        p: { ...input, evidenceLinks: links },
      });
      if (error) friendly(error, "Your report could not be filed. Try again.");
      const filed = data as { id: string; code: string; reported: { name: string; email: string } };
      if (files.length) {
        try {
          await attachEvidence(filed.id, files, true);
        } catch {
          // The report itself is filed: say so, so it is not filed twice.
          fail(
            `Your report ${filed.code} was filed, but the files could not be uploaded. Open it under My cases and attach them there.`,
          );
        }
      }
      return filed;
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
      const view = data as CaseView;
      // Case invitations (H-016) are listed for HR only.
      if (view.relation !== "hr") return { ...view, invites: [] };
      const inv = await sb.rpc("list_case_invites", { p_case: id });
      if (inv.error) friendly(inv.error, "This case could not be loaded. Try again.");
      return { ...view, invites: (inv.data ?? []) as CaseView["invites"] };
    },

    // ---------- people in a case and case invitations ----------
    async addParticipant(caseId, userId) {
      const { error } = await sb.rpc("add_participant", { p_case: caseId, p_user: userId });
      if (error) friendly(error, "That person could not be added. Try again.");
    },

    async removeParticipant(caseId, userId) {
      const { error } = await sb.rpc("remove_participant", { p_case: caseId, p_user: userId });
      if (error) friendly(error, "That person could not be removed. Try again.");
    },

    async inviteToCase(caseId, input): Promise<CaseInviteResult> {
      const { data, error } = await sb.rpc("invite_to_case", {
        p_case: caseId,
        p_user: input.userId ?? null,
        p_email: input.email ?? null,
        p_role: input.role,
      });
      if (error) friendly(error, "The invitation could not be created. Try again.");
      return data as CaseInviteResult;
    },

    async removeCaseInvite(inviteId) {
      const { error } = await sb.rpc("remove_case_invite", { p_invite: inviteId });
      if (error) friendly(error, "The invitation could not be removed. Try again.");
    },

    async getCaseInvite(token): Promise<CaseInvitePreview> {
      const { data, error } = await sb.rpc("get_case_invite", { p_token: token });
      if (error) friendly(error, "This invitation could not be loaded. Try again.");
      return data as CaseInvitePreview;
    },

    async myPendingCaseInvites(): Promise<PendingCaseInvite[]> {
      const { data, error } = await sb.rpc("my_pending_case_invites");
      if (error) friendly(error, "Case invitations could not be loaded. Try again.");
      return (data ?? []) as PendingCaseInvite[];
    },

    async acceptCaseInvite(token) {
      const { data, error } = await sb.rpc("accept_case_invite", { p_token: token });
      if (error) friendly(error, "The invitation could not be accepted. Try again.");
      return data as { caseId: string };
    },

    // ---------- evidence ----------
    async listEvidence(caseId): Promise<Evidence[]> {
      const { data, error } = await sb.rpc("list_evidence", { p_case: caseId });
      if (error) friendly(error, "Evidence could not be loaded. Try again.");
      return (data ?? []) as Evidence[];
    },

    async uploadEvidence(caseId, files) {
      need(files.length > 0, "Choose at least one file.");
      checkEvidenceFiles(files);
      await attachEvidence(caseId, files, false);
    },

    async openEvidence(evidenceId) {
      const { data, error } = await sb.rpc("open_evidence", { p_evidence: evidenceId });
      if (error) friendly(error, "This file could not be opened. Try again.");
      const where = data as { url: string | null; path: string | null };
      if (where.url)
        return normalizeEvidenceUrl(where.url) ?? fail("This evidence link is invalid.");
      return signedUrl("evidence", where.path!, "This file could not be opened. Try again.");
    },

    // ---------- chat ----------
    async listMessages(caseId, ch): Promise<Message[]> {
      const { data, error } = await sb.rpc("list_messages", { p_case: caseId, p_channel: ch });
      if (error) friendly(error, "Messages could not be loaded. Try again.");
      return (data ?? []) as Message[];
    },

    async sendMessage(caseId, ch, body, file) {
      let attachment: ChatAttachment | null = null;
      if (file) {
        need(
          /^(image\/|video\/|audio\/|application\/pdf)/.test(file.type),
          "Send pictures, videos, audio or PDF files.",
        );
        need(
          file.size <= MAX_CHAT_FILE_MB * 1024 * 1024,
          `Files sent in the chat must be ${MAX_CHAT_FILE_MB} MB or smaller.`,
        );
        const path = await upload("chat-files", `${caseId}/${ch}`, file);
        attachment = { path, name: file.name || "file", mime: file.type, size: file.size };
      }
      const { error } = await sb.rpc("send_message", {
        p_case: caseId,
        p_channel: ch,
        p_body: body,
        p_attachment: attachment,
      });
      if (error) friendly(error, "Your message could not be sent. Try again.");
    },

    async openChatFile(_caseId, attachment) {
      return signedUrl("chat-files", attachment.path, "This file could not be opened. Try again.");
    },

    // ---------- companies (FSudo's System Admin) ----------
    async listCompanies() {
      const { data, error } = await sb.rpc("list_companies");
      if (error) friendly(error, "Companies could not be loaded. Try again.");
      return (data ?? []) as CompanyListing[];
    },

    async createCompany({ name, hrEmail, hrName = "" }) {
      const { data, error } = await sb.rpc("create_company", {
        p_company: name,
        p_hr_email: hrEmail,
        p_hr_name: hrName,
      });
      if (error) friendly(error, "The company could not be added. Try again.");
      return data as { companyId: string; email: string; tempPassword: string };
    },

    // ---------- Hear Assist: the same assistant as demo mode, fed only what this user may see ----------
    async assist(caseId, prompt, task = "chat") {
      // H-029: the hear-assist Edge Function answers with a language model. It says when to use
      // the rules instead (AI off, no key, the monthly limit, every provider down); so does a
      // function that is not deployed yet. A refusal (a safety block, a bad draft) is shown.
      const r = await invokeAssist({ task, caseId, prompt });
      if (r.ok && r.data["kind"] === "answer")
        return {
          text: String(r.data["text"] ?? ""),
          ...(r.data["draft"]
            ? { draft: r.data["draft"] as NonNullable<AssistReply["draft"]> }
            : {}),
          ...(Array.isArray(r.data["policySuggestions"])
            ? { policySuggestions: r.data["policySuggestions"] as PolicySuggestion[] }
            : {}),
          source: "ai",
        };
      if (!r.ok && r.refused) fail(r.refused);
      const rules = await rulesReply(caseId, task === "draft_nte" ? "draft the NTE" : prompt);
      const notice = r.ok && r.data["reason"] === "limit" ? r.data["notice"] : null;
      return {
        ...rules,
        ...(typeof notice === "string"
          ? { notice: `${notice}, so this answer comes from Hear's built-in rules.` }
          : {}),
        source: "rules",
      };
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
      // Same rule as demo mode (H-023); drafts may still be unfinished.
      if (submit && kind === "nod")
        need(
          isValidEffectivity(fields["effectivity"], fields["penalty"]),
          "Choose a valid effectivity before submitting.",
        );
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

    async listActivityLog(filter = "all"): Promise<ActivityLogEntry[]> {
      const { data, error } = await sb.rpc("list_activity_log", { p_filter: filter });
      if (error) friendly(error, "The activity log could not be loaded. Try again.");
      return (data ?? []) as ActivityLogEntry[];
    },

    async getStats({ from, to, categoryId }): Promise<Stats> {
      const { data, error } = await sb.rpc("get_stats", {
        p_from: from || null,
        p_to: to || null,
        p_category: categoryId || null,
      });
      if (error) friendly(error, "Statistics could not be loaded. Try again.");
      const s = data as Stats;
      return {
        ...s,
        byStatus: s.byStatus.map((x) => ({
          label: STATUS_LABEL[x.label as keyof typeof STATUS_LABEL] ?? x.label,
          value: x.value,
        })),
        byMonth: s.byMonth.map((x) => ({
          label: new Date(x.label + "-01T00:00:00").toLocaleDateString("en-PH", { month: "short" }),
          value: x.value,
        })),
      };
    },

    async exportCsv(f) {
      const role = await myRole();
      need(role === "hr" || role === "admin", "Only HR and the System Admin can export case data.");
      const ids = role === "hr" ? (await api.listCases(f)).map((c) => c.id) : [];
      const { data, error } = await sb.rpc("export_case_rows", { p_ids: ids });
      if (error) friendly(error, "The export could not be made. Try again.");
      type Row = Record<string, string | number | null>;
      const rows = (data ?? []) as Row[];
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
        ...(role === "hr" ? ["Reported person", "Assigned HR"] : []),
      ];
      const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const lines = rows.map((r) =>
        [
          r["code"],
          STATUS_LABEL[r["status"] as keyof typeof STATUS_LABEL] ?? r["status"],
          r["category"],
          r["subcategory"],
          r["severity"],
          r["department"],
          r["location"],
          r["incidentDate"],
          r["filed"],
          r["lastUpdate"],
          r["approverNumber"],
          ...(role === "hr" ? [r["reportedPerson"], r["assignedHr"]] : []),
        ]
          .map(esc)
          .join(","),
      );
      // Reporter identity is never exported, for any role.
      return [head.map(esc).join(","), ...lines].join("\n");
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

    async getMyCompany(): Promise<Company> {
      // Row-level security returns only the signed-in person's own company.
      const { data, error } = await sb
        .from("companies")
        .select("id, name, code, logo_url, status, created_at")
        .maybeSingle();
      if (error) friendly(error, "Your company could not be loaded. Try again.");
      const c =
        (data as {
          id: string;
          name: string;
          code: string;
          logo_url: string | null;
          status: Company["status"];
          created_at: string;
        } | null) ?? fail("Your company could not be loaded. Try again.");
      return {
        id: c.id,
        name: c.name,
        code: c.code,
        logoUrl: c.logo_url,
        status: c.status,
        createdAt: c.created_at,
      };
    },

    async getCompanySettings(): Promise<CompanySettings> {
      const { data, error } = await sb
        .from("company_settings")
        .select("reporter_name_visibility, ai_enabled, ai_monthly_token_limit")
        .maybeSingle();
      if (error) friendly(error, "Company settings could not be loaded. Try again.");
      const row = data as {
        reporter_name_visibility: "hidden" | "shown";
        ai_enabled?: boolean;
        ai_monthly_token_limit?: number | null;
      } | null;
      return {
        reporterNameVisibility: row?.reporter_name_visibility ?? "hidden",
        aiEnabled: row?.ai_enabled ?? true,
        aiMonthlyTokenLimit: row?.ai_monthly_token_limit ?? null,
      };
    },

    async updateCompanySettings(patch): Promise<CompanySettings> {
      const { data, error } = await sb.rpc("update_company_settings", {
        p_visibility: patch.reporterNameVisibility ?? null,
      });
      if (error) friendly(error, "Company settings could not be saved. Try again.");
      void data;
      return api.getCompanySettings();
    },

    // H-029: the AI switch and monthly limit, System Admin only.
    async updateAiSettings(enabled, monthlyTokenLimit): Promise<CompanySettings> {
      const { data, error } = await sb.rpc("update_ai_settings", {
        p_enabled: enabled,
        p_limit: monthlyTokenLimit,
      });
      if (error) friendly(error, "The AI assistant settings could not be saved. Try again.");
      const saved = data as { enabled: boolean; limit: number | null };
      return {
        ...(await api.getCompanySettings()),
        aiEnabled: saved.enabled,
        aiMonthlyTokenLimit: saved.limit,
      };
    },

    async getAiStatus(): Promise<AiStatus> {
      const r = await invokeAssist({ task: "status" });
      if (r.ok && r.data["kind"] === "status")
        return {
          enabled: !!r.data["enabled"],
          available: !!r.data["available"],
          usedPercent: typeof r.data["usedPercent"] === "number" ? r.data["usedPercent"] : null,
        };
      // The function is not deployed or cannot be reached: Hear Assist answers from the rules.
      return { enabled: true, available: false, usedPercent: null };
    },

    // ---------- Code of Conduct editing (HR) ----------
    async getCocDraft(): Promise<CocDraft> {
      const { data, error } = await sb.rpc("get_coc_draft");
      if (error) friendly(error, "The draft could not be loaded. Try again.");
      return data as CocDraft;
    },

    async saveCocDraft(sections): Promise<CocDraft> {
      const { data, error } = await sb.rpc("save_coc_draft", {
        p_sections: cleanCocSections(sections),
      });
      if (error) friendly(error, "The draft could not be saved. Try again.");
      return data as CocDraft;
    },

    async discardCocDraft(): Promise<CocDraft> {
      const { data, error } = await sb.rpc("discard_coc_draft");
      if (error) friendly(error, "The draft could not be discarded. Try again.");
      return data as CocDraft;
    },

    async publishCoc(): Promise<CocVersion> {
      const draft = await api.getCocDraft();
      need(draft.dirty, "Nothing to publish. Make a change to the draft first.");
      const problem = cocPublishProblem(
        draft.sections.map((s) => ({
          ...s,
          number: s.number.trim(),
          title: s.title.trim(),
          content: s.content.trim(),
        })),
      );
      need(!problem, problem ?? "");
      const { data, error } = await sb.rpc("publish_coc");
      if (error) friendly(error, "The Code of Conduct could not be published. Try again.");
      return data as CocVersion;
    },

    async importCocFile(file): Promise<CocDraft> {
      need((await myRole()) === "hr", "Only HR can edit and publish the Code of Conduct.");
      let read;
      try {
        read = await readCocFile(file);
      } catch (e) {
        if (e instanceof CocReadError) fail(e.message);
        fail(`"${file.name}" could not be read. Try another copy of the file.`);
      }
      const path = await upload("coc-sources", await companyFolder(), file);
      const { data, error } = await sb.rpc("save_coc_import", {
        p_sections: cleanCocSections(read!.sections.map((s) => ({ ...s, id: "" }))),
        p_source: {
          path,
          fileName: file.name,
          mime: file.type || "application/octet-stream",
          size: file.size,
          text: read!.text,
          warnings: read!.warnings,
        },
      });
      if (error) friendly(error, "The file could not be imported. Try again.");
      return data as CocDraft;
    },

    async openCocSource() {
      const { data, error } = await sb.rpc("coc_source_path");
      if (error) friendly(error, "The original file could not be opened. Try again.");
      return signedUrl(
        "coc-sources",
        data as string,
        "The original file could not be opened. Try again.",
      );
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
      let me: string | undefined;
      // Supabase runs auth callbacks while holding its lock: call back afterwards.
      const { data } = sb.auth.onAuthStateChange((event, session) => {
        me = session?.user.id;
        if (event !== "INITIAL_SESSION") setTimeout(() => cb("session"), 0);
      });
      // Other people's changes, as they happen (Realtime; see ./realtime.ts).
      const stopLive = listenForChanges(sb, () => me, cb);
      return () => {
        data.subscription.unsubscribe();
        stopLive();
      };
    },
  };
  return api;
}

function defaultOrigin() {
  return typeof window !== "undefined" ? window.location.origin : "";
}
