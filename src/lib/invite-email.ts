import { createServerFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";
import type { CaseInviteRole, Role } from "./types";

const ROLES: Role[] = ["hr", "employee", "approver"];
const CASE_ROLES: CaseInviteRole[] = ["witness", "approver", "involved"];

export interface AccountInviteInput {
  to: string;
  name: string;
  role: Role;
  invitedBy: string;
  temporaryPassword: string;
}

export interface CaseInviteInput {
  to: string;
  name: string;
  role: CaseInviteRole;
  invitedBy: string;
  code: string;
  caseId: string;
  token: string;
}

function cleanPerson(input: { to: string; name: string; invitedBy: string }) {
  const to = input.to?.trim().toLowerCase() ?? "";
  const name = input.name?.trim() ?? "";
  const invitedBy = input.invitedBy?.trim() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new Error("Enter a valid email address.");
  if (name.length < 2 || name.length > 120) throw new Error("Enter the person's name.");
  if (invitedBy.length < 2 || invitedBy.length > 120) throw new Error("Enter who sent the invitation.");
  return { to, name, invitedBy };
}

function clean(input: AccountInviteInput): AccountInviteInput {
  const person = cleanPerson(input);
  const temporaryPassword = input.temporaryPassword?.trim() ?? "";
  if (temporaryPassword.length < 8 || temporaryPassword.length > 64) {
    throw new Error("The temporary password is not valid.");
  }
  if (!ROLES.includes(input.role)) throw new Error("Choose a role for the invitation.");
  return { ...person, role: input.role, temporaryPassword };
}

function cleanCase(input: CaseInviteInput): CaseInviteInput {
  const person = cleanPerson(input);
  const token = input.token?.trim() ?? "";
  const code = input.code?.trim() ?? "";
  const caseId = input.caseId?.trim() ?? "";
  if (!/^[A-HJ-NP-Z2-9]{10,40}$/.test(token)) throw new Error("This invitation link is not valid.");
  if (!CASE_ROLES.includes(input.role)) throw new Error("Choose a role for the invitation.");
  if (!/^HEAR-[A-Z0-9-]{4,24}$/.test(code)) throw new Error("This case invitation is not valid.");
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(caseId)) throw new Error("This case invitation is not valid.");
  return { ...person, role: input.role, code, caseId, token };
}

export interface ReportedNoticeInput {
  to: string;
  name: string;
  code: string;
}

function cleanReported(input: ReportedNoticeInput): ReportedNoticeInput {
  const to = input.to?.trim().toLowerCase() ?? "";
  const name = input.name?.trim() ?? "";
  const code = input.code?.trim() ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new Error("Enter a valid email address.");
  if (name.length < 2 || name.length > 120) throw new Error("Enter the person's name.");
  if (!/^HEAR-[A-Z0-9-]{4,24}$/.test(code)) throw new Error("This case notice is not valid.");
  return { to, name, code };
}

/** Sends the account-invitation email. The Brevo key stays in this server function. */
export const sendAccountInviteEmail = createServerFn({ method: "POST" })
  .validator((input: AccountInviteInput) => clean(input))
  .handler(async ({ data }) => {
    const { emailOrigin, sendAccountInvite } = await import("./brevo.server");
    const origin = emailOrigin(getRequestUrl());
    await sendAccountInvite({ ...data, origin });
    return { sent: true };
  });

/** Sends a case invitation. The link is built here so the client cannot choose the URL. */
export const sendCaseInviteEmail = createServerFn({ method: "POST" })
  .validator((input: CaseInviteInput) => cleanCase(input))
  .handler(async ({ data }) => {
    const { emailOrigin, sendCaseInvite } = await import("./brevo.server");
    const origin = emailOrigin(getRequestUrl());
    await sendCaseInvite({ ...data, origin });
    return { sent: true };
  });

/** Tells the reported person that a report was filed. The wording is fixed on the server. */
export const sendReportedNoticeEmail = createServerFn({ method: "POST" })
  .validator((input: ReportedNoticeInput) => cleanReported(input))
  .handler(async ({ data }) => {
    const { emailOrigin, sendReportedNotice } = await import("./brevo.server");
    const origin = emailOrigin(getRequestUrl());
    await sendReportedNotice({ ...data, origin });
    return { sent: true };
  });
