/**
 * The emails Hear sends itself: account invitations, case invitations and the notice to a
 * reported employee. Shared by the send-email Edge Function and the app's tests, so it
 * imports nothing from the app (Deno needs the .ts extensions).
 */
import { hearEmailHtml } from "./email-layout.ts";

export type Role = "admin" | "hr" | "employee";
export type CaseInviteRole = "witness" | "approver" | "involved";

export const ROLE_LABEL: Record<Role, string> = {
  admin: "System Admin",
  hr: "HR",
  employee: "Employee",
};

export const CASE_INVITE_ROLE_LABEL: Record<CaseInviteRole, string> = {
  witness: "Witness",
  approver: "Approver",
  involved: "Person involved",
};

export interface AccountInviteMail {
  to: string;
  name: string;
  role: Role;
  invitedBy: string;
  temporaryPassword: string;
  origin: string;
}

export function accountInviteMessage(input: AccountInviteMail) {
  const role = ROLE_LABEL[input.role];
  const link = `${input.origin}/signin`;
  const subject = "You're invited to Hear";
  const text = `${input.invitedBy} created your Hear account as ${role}.
Email: ${input.to}
Temporary password: ${input.temporaryPassword}
Sign in at ${link} and choose a new password.`;
  const html = hearEmailHtml({
    title: "Welcome to Hear",
    intro: `${input.invitedBy} created your Hear account as ${role}.`,
    details: [
      { label: "Email", value: input.to },
      { label: "Temporary password", value: input.temporaryPassword },
    ],
    paragraphs: ["Sign in and choose a new password. This one works only until you replace it."],
    button: { label: "Sign in to Hear", href: link },
  });
  return { subject, html, text, link };
}
export interface CaseInviteMail {
  to: string;
  name: string;
  role: CaseInviteRole;
  invitedBy: string;
  code: string;
  caseId: string;
  token: string;
  origin: string;
}
export function caseInviteMessage(input: CaseInviteMail) {
  const role = CASE_INVITE_ROLE_LABEL[input.role];
  const link = `${input.origin}/cases/${input.caseId}?invite=${input.token}`;
  const subject = `You've been invited to a case: ${input.code}`;
  const text = `${input.name}, ${input.invitedBy} invited you to take part in a workplace case in Hear.

Case code: ${input.code}
Your role: ${role}

Hear will ask you to join this case as ${role}. This email does not describe the report, and it does not mean a decision has been made. Sign in with ${input.to}, the email address this invitation was sent to. After you sign in, you will see the invitation and can join the case.

If you sign in with a different Hear account, Hear will tell you that you don't have access to this case. Sign out and use ${input.to} instead.

Please don't forward this email. Open the invitation here: ${link}`;
  const html = hearEmailHtml({
    title: "You're invited to a case",
    intro: `${input.name}, ${input.invitedBy} invited you to take part in a workplace case in Hear.`,
    details: [
      { label: "Case code", value: input.code },
      { label: "Your role", value: role },
      { label: "Sign in with", value: input.to },
    ],
    paragraphs: [
      `Hear will ask you to join this case as ${role}. This email does not describe the report, and it does not mean a decision has been made.`,
      "After you sign in, you will see the invitation and can join the case.",
    ],
    button: { label: "View case", href: link },
    note: `If you sign in with a different Hear account, Hear will tell you that you don't have access to this case. Sign out and use ${input.to} instead. Please don't forward this email.`,
  });
  return { subject, html, text, link };
}
export interface ReportedNoticeMail {
  to: string;
  name: string;
  code: string;
  origin: string;
}
export function reportedNoticeMessage(input: ReportedNoticeMail) {
  const link = `${input.origin}/signin`;
  const subject = `You have been named in a workplace report: ${input.code}`;
  const text = `${input.name}, you have been named in a workplace report filed through Hear.

Case code: ${input.code}

This email is only a notice. It does not mean a decision has been made, and it does not describe what was reported. HR will review the report. If they need your account of what happened, they will send you a Notice to Explain in Hear. You do not need to reply to this email.

Please wait for HR before discussing this with other employees. The case will appear in your Hear account after a Notice to Explain is issued. Sign in at ${link}.`;
  const html = hearEmailHtml({
    title: "You have been named in a report",
    intro: `${input.name}, you have been named in a workplace report filed through Hear.`,
    details: [{ label: "Case code", value: input.code }],
    paragraphs: [
      "This email is only a notice. It does not mean a decision has been made, and it does not describe what was reported.",
      "HR will review the report. If they need your account of what happened, they will send you a Notice to Explain in Hear. The case will appear in your Hear account after that.",
    ],
    button: { label: "Sign in to Hear", href: link },
    note: "Please wait for HR before discussing this with other employees. You do not need to reply to this email.",
  });
  return { subject, html, text, link };
}
