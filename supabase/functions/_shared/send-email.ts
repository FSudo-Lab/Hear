/**
 * What the send-email Edge Function does, without Deno, so the app's tests can run it.
 * The browser names the email (which account, invitation or case); who it goes to comes
 * from email_to_send() in the database, called as the signed-in user, which also decides
 * whether that user may send it.
 */
import {
  accountInviteMessage,
  caseInviteMessage,
  reportedNoticeMessage,
  type CaseInviteRole,
  type Role,
} from "./messages.ts";

export type EmailRequest =
  | { kind: "account"; email: string; temporaryPassword: string }
  | { kind: "case"; token: string }
  | { kind: "reported"; code: string };

export interface SendEmailDeps {
  /** email_to_send(kind, ref) as the signed-in user. Throws with the database's message. */
  lookup(kind: EmailRequest["kind"], ref: string): Promise<Record<string, unknown>>;
  /** The Apps Script web app URL (a Supabase secret). Used when Brevo is not set up. */
  scriptUrl: string | undefined;
  /** Brevo (Supabase secrets BREVO_API_KEY, BREVO_SENDER_EMAIL, BREVO_SENDER_NAME). */
  brevo?: { apiKey: string; senderEmail: string; senderName?: string };
  /** Where links in the email point: the live site. */
  appUrl: string;
  senderName: string;
  fetch: typeof fetch;
}

/** A message the person sending the email can act on. */
export class EmailError extends Error {}

const TEMP_PASSWORD = /^Hear-[A-Za-z0-9]{6}$/;
const str = (v: unknown) => (typeof v === "string" ? v : "");

function parse(body: unknown): EmailRequest {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b["kind"] === "account" && str(b["email"]) && TEMP_PASSWORD.test(str(b["temporaryPassword"])))
    return {
      kind: "account",
      email: str(b["email"]),
      temporaryPassword: str(b["temporaryPassword"]),
    };
  if (b["kind"] === "case" && str(b["token"])) return { kind: "case", token: str(b["token"]) };
  if (b["kind"] === "reported" && str(b["code"])) return { kind: "reported", code: str(b["code"]) };
  throw new EmailError("This email cannot be sent.");
}

export function scriptUrlOk(url: string | undefined): url is string {
  return !!url && url.startsWith("https://script.google.com/macros/s/") && url.endsWith("/exec");
}

export const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

function brevoOk(b: SendEmailDeps["brevo"]): b is NonNullable<SendEmailDeps["brevo"]> {
  return !!b && !!b.apiKey.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.senderEmail.trim());
}

export async function sendHearEmail(body: unknown, deps: SendEmailDeps): Promise<void> {
  const req = parse(body);
  const brevo = brevoOk(deps.brevo) ? deps.brevo : null;
  if (!brevo && !scriptUrlOk(deps.scriptUrl))
    throw new EmailError("Hear email is not set up yet. Contact your System Admin.");
  const origin = deps.appUrl.replace(/\/+$/, "");

  let message: { subject: string; html: string };
  let to: string;
  let toName = "";
  if (req.kind === "account") {
    const d = await deps.lookup("account", req.email);
    to = str(d["to"]);
    toName = str(d["name"]);
    message = accountInviteMessage({
      to,
      name: str(d["name"]),
      role: str(d["role"]) as Role,
      invitedBy: str(d["invitedBy"]),
      temporaryPassword: req.temporaryPassword,
      origin,
    });
  } else if (req.kind === "case") {
    const d = await deps.lookup("case", req.token);
    to = str(d["to"]);
    toName = str(d["name"]);
    message = caseInviteMessage({
      to,
      name: str(d["name"]),
      role: str(d["role"]) as CaseInviteRole,
      invitedBy: str(d["invitedBy"]),
      code: str(d["code"]),
      caseId: str(d["caseId"]),
      token: str(d["token"]),
      origin,
    });
  } else {
    const d = await deps.lookup("reported", req.code);
    to = str(d["to"]);
    toName = str(d["name"]);
    message = reportedNoticeMessage({ to, name: str(d["name"]), code: str(d["code"]), origin });
  }

  if (brevo) {
    const response = await deps.fetch(BREVO_URL, {
      method: "POST",
      headers: {
        "api-key": brevo.apiKey.trim(),
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        sender: { email: brevo.senderEmail.trim(), name: brevo.senderName || deps.senderName },
        to: [toName ? { email: to, name: toName } : { email: to }],
        subject: message.subject,
        htmlContent: message.html,
      }),
    });
    if (response.ok) return;
    let detail = "";
    try {
      const result = (await response.json()) as { message?: string };
      detail = result.message ? ` ${result.message}` : "";
    } catch {
      detail = "";
    }
    // Keep email working while Brevo is being set up: Apps Script sends it instead.
    if (!scriptUrlOk(deps.scriptUrl)) throw new EmailError(`The email could not be sent.${detail}`);
    console.warn(
      `Brevo refused the email (${response.status}).${detail} Sent through Apps Script.`,
    );
  }

  const response = await deps.fetch(deps.scriptUrl!, {
    method: "POST",
    redirect: "follow",
    headers: { "content-type": "text/plain;charset=utf-8" },
    body: JSON.stringify({
      email: to,
      subject: message.subject,
      htmlContent: message.html,
      senderName: deps.senderName,
    }),
  });
  let detail = "";
  try {
    const result = (await response.json()) as { status?: string; message?: string };
    if (result.status === "success") return;
    detail = result.message ? ` ${result.message}` : "";
  } catch {
    detail = "";
  }
  throw new EmailError(`The email could not be sent.${detail}`);
}
