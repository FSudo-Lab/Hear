/**
 * Supabase backend for Hear (H-019: foundation and auth).
 *
 * Implements the HearApi contract on Supabase Auth and the tables in
 * supabase/migrations. This ticket covers sign-in, sign-up from invitations,
 * password reset and change, the signed-in user's profile and eSignature,
 * invitations, company settings, notifications and the Terms and Conditions. The other methods say
 * clearly that the feature is not on Supabase yet; each moves over in its own
 * ticket. Access rules live in the database (RLS), not here: this file only
 * shapes requests and turns errors into sentences people can act on.
 */
import type { AuthError, PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import type {
  AppNotification,
  CompanySettings,
  HearApi,
  Invitation,
  NotificationPrefs,
  Profile,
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
  "listPeople",
  "listApproverTags",
  "setApproverTag",
  "listApprovers",
  "listAccounts",
  "createApprover",
  "updateAccount",
  "updateCompanySettings",
  "getReferenceData",
  "saveRefItem",
  "setRefActive",
  "listAudit",
  "submitReport",
  "listCases",
  "getCase",
  "trackPublic",
  "decideReport",
  "saveDocument",
  "decideDocument",
  "proceedWithoutExplanation",
  "addParticipant",
  "removeParticipant",
  "listEvidence",
  "uploadEvidence",
  "openEvidence",
  "listMessages",
  "sendMessage",
  "getDashboard",
  "getRecentActivity",
  "listActivityLog",
  "getStats",
  "exportCsv",
  "getCodeOfConduct",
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

    async inviteUser({ name, email, role, departmentId }) {
      const { data, error } = await sb.rpc("invite_user", {
        p_name: name,
        p_email: email,
        p_role: role,
        p_department_id: departmentId,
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
