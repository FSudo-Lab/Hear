/**
 * Browser helper for the Hear Apps Script mail web app.
 * Paste the deployed /exec URL below. Keep that URL private.
 *
 * POST as text/plain so the browser does not send a CORS preflight.
 * Apps Script doPost reads the raw JSON body.
 */

export const APPS_SCRIPT_WEB_APP_URL = "https://script.google.com/macros/s/AKfycbyzUaLsT6ACptqVNr7yprS4gJjOTiwQvYsj7bJVikdXt_BvyQcjT03HO1ZwbQgMQ-vOPg/exec";

/**
 * @param {{ email: string, subject: string, htmlContent: string, senderName?: string }} input
 * @returns {Promise<{ status: "success" | "error", message: string }>}
 */
export async function sendEmailNotification({ email, subject, htmlContent, senderName }) {
  if (!APPS_SCRIPT_WEB_APP_URL || APPS_SCRIPT_WEB_APP_URL.includes("REPLACE_WITH_DEPLOYMENT_ID")) {
    throw new Error("Set APPS_SCRIPT_WEB_APP_URL to the deployed Apps Script web app URL.");
  }

  const response = await fetch(APPS_SCRIPT_WEB_APP_URL, {
    method: "POST",
    redirect: "follow",
    headers: {
      "Content-Type": "text/plain;charset=utf-8",
    },
    body: JSON.stringify({
      email,
      subject,
      htmlContent,
      senderName: senderName || "Hear",
    }),
  });

  const raw = await response.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("The email service did not return JSON.");
  }
  if (!response.ok || data.status !== "success") {
    throw new Error(data.message || "The email could not be sent.");
  }
  return data;
}

/**
 * Wraps inner HTML in a simple email layout. logoUrl is optional.
 * @param {{ title: string, bodyHtml: string, logoUrl?: string }} input
 */
export function wrapHtmlEmail({ title, bodyHtml, logoUrl }) {
  const logo = logoUrl
    ? `<img src="${escapeAttr(logoUrl)}" alt="" width="40" height="40" style="display:block;border:0;border-radius:8px;" />`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeText(title)}</title>
</head>
<body style="margin:0;padding:0;background:#f4f7fb;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f7fb;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;padding:28px 24px;font-family:Arial,Helvetica,sans-serif;color:#14233a;">
          <tr>
            <td>
              <table role="presentation" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="padding-right:12px;vertical-align:middle;">${logo}</td>
                  <td style="vertical-align:middle;font-size:18px;font-weight:700;">Hear</td>
                </tr>
              </table>
              <h1 style="margin:20px 0 12px;font-size:22px;line-height:1.3;">${escapeText(title)}</h1>
              <div style="font-size:15px;line-height:1.6;color:#24344d;">${bodyHtml}</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function escapeText(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeAttr(value) {
  return escapeText(value).replaceAll('"', "&quot;");
}
