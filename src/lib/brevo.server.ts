import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CASE_INVITE_ROLE_LABEL, ROLE_LABEL, type CaseInviteRole, type Role } from "./types";

export interface BrevoConfig {
  apiKey: string;
  senderEmail: string;
  senderName: string;
}

export interface AccountInviteMail {
  to: string;
  name: string;
  role: Role;
  invitedBy: string;
  temporaryPassword: string;
  origin: string;
}

const KEYS = ["BREVO_API_KEY", "BREVO_SENDER_EMAIL", "BREVO_SENDER_NAME"] as const;

/** Reads the gitignored .env without exposing it to the browser bundle. */
export function readEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export function brevoConfig(): BrevoConfig {
  let file: Record<string, string> = {};
  try {
    file = readEnvFile(readFileSync(resolve(process.cwd(), ".env"), "utf8"));
  } catch {
    file = {};
  }
  const pick = (key: (typeof KEYS)[number], fallback = "") =>
    (process.env[key] || file[key] || fallback).trim();
  const apiKey = pick("BREVO_API_KEY");
  if (!apiKey) {
    throw new Error(
      "Email is not configured. Paste the Brevo API key into the .env file and restart the dev server.",
    );
  }
  return {
    apiKey,
    senderEmail: pick("BREVO_SENDER_EMAIL", "hear.fsudolab@gmail.com"),
    senderName: pick("BREVO_SENDER_NAME", "Hear"),
  };
}

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export function accountInviteMessage(input: AccountInviteMail) {
  const role = ROLE_LABEL[input.role];
  const link = `${input.origin}/signin`;
  const subject = "You're invited to Hear";
  const text = `${input.invitedBy} created your Hear account as ${role}.
Email: ${input.to}
Temporary password: ${input.temporaryPassword}
Sign in at ${link} and choose a new password.`;
  const html = `<p>${escapeHtml(input.invitedBy)} created your Hear account as <strong>${escapeHtml(role)}</strong>.</p>
<p>Email: ${escapeHtml(input.to)}<br>Temporary password: <strong>${escapeHtml(input.temporaryPassword)}</strong></p>
<p><a href="${escapeHtml(link)}">Sign in</a> and choose a new password. This password works once, until you replace it.</p>`;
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
  const html = `<p>${escapeHtml(input.name)}, ${escapeHtml(input.invitedBy)} invited you to take part in a workplace case in Hear.</p>
<p>Case code: <strong>${escapeHtml(input.code)}</strong><br>Your role: <strong>${escapeHtml(role)}</strong></p>
<p>Hear will ask you to join this case as ${escapeHtml(role)}. This email does not describe the report, and it does not mean a decision has been made. Sign in with <strong>${escapeHtml(input.to)}</strong>, the email address this invitation was sent to. After you sign in, you will see the invitation and can join the case.</p>
<p>If you sign in with a different Hear account, Hear will tell you that you don't have access to this case. Sign out and use ${escapeHtml(input.to)} instead.</p>
<p>Please don't forward this email.</p>
<p><a href="${escapeHtml(link)}">View case</a></p>`;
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
  const html = `<p>${escapeHtml(input.name)}, you have been named in a workplace report filed through Hear.</p>
<p>Case code: <strong>${escapeHtml(input.code)}</strong></p>
<p>This email is only a notice. It does not mean a decision has been made, and it does not describe what was reported. HR will review the report. If they need your account of what happened, they will send you a Notice to Explain in Hear. You do not need to reply to this email.</p>
<p>Please wait for HR before discussing this with other employees. The case will appear in your Hear account after a Notice to Explain is issued.</p>
<p><a href="${escapeHtml(link)}">Sign in to Hear</a></p>`;
  return { subject, html, text, link };
}

function envFile(): Record<string, string> {
  try {
    return readEnvFile(readFileSync(resolve(process.cwd(), ".env"), "utf8"));
  } catch {
    return {};
  }
}

/** The deployed Apps Script web app. Mail leaves from that Gmail account. */
export function appsScriptUrl(): string {
  const file = envFile();
  const url = (process.env["APPS_SCRIPT_WEB_APP_URL"] || file["APPS_SCRIPT_WEB_APP_URL"] || "").trim();
  if (!url.startsWith("https://script.google.com/macros/s/") || !url.endsWith("/exec")) {
    throw new Error(
      "Email is not configured. Paste the Apps Script web app URL into APPS_SCRIPT_WEB_APP_URL in the .env file.",
    );
  }
  return url;
}

function senderName(): string {
  const file = envFile();
  return (process.env["BREVO_SENDER_NAME"] || file["BREVO_SENDER_NAME"] || "Hear").trim() || "Hear";
}

async function sendThroughGmail(
  input: { to: string; subject: string; html: string },
  fetchImpl: typeof fetch,
) {
  const response = await fetchImpl(appsScriptUrl(), {
    method: "POST",
    redirect: "follow",
    headers: { "content-type": "text/plain;charset=utf-8" },
    body: JSON.stringify({
      email: input.to,
      subject: input.subject,
      htmlContent: input.html,
      senderName: senderName(),
    }),
  });
  let detail = "";
  try {
    const body = (await response.json()) as { status?: string; message?: string };
    if (body.status === "success") return;
    detail = body.message ? ` ${body.message}` : "";
  } catch {
    detail = "";
  }
  throw new Error(`The invitation email could not be sent.${detail}`);
}

export async function sendCaseInvite(input: CaseInviteMail, fetchImpl: typeof fetch = fetch) {
  const message = caseInviteMessage(input);
  await sendThroughGmail({ to: input.to, subject: message.subject, html: message.html }, fetchImpl);
}

export async function sendReportedNotice(input: ReportedNoticeMail, fetchImpl: typeof fetch = fetch) {
  const message = reportedNoticeMessage(input);
  await sendThroughGmail({ to: input.to, subject: message.subject, html: message.html }, fetchImpl);
}

export async function sendAccountInvite(input: AccountInviteMail, fetchImpl: typeof fetch = fetch) {
  const message = accountInviteMessage(input);
  await sendThroughGmail({ to: input.to, subject: message.subject, html: message.html }, fetchImpl);
}
