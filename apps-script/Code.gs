/**
 * Hear email web app — sends HTML mail through the Gmail account that owns this script.
 * MailApp runs as that account, so recipients see its Gmail name and profile picture
 * instead of a third-party SMTP relay address.
 *
 * Deploy:
 * 1. script.google.com → New project → paste this file as Code.gs.
 * 2. Deploy → New deployment → Type: Web app.
 * 3. Execute as: Me
 * 4. Who has access: Anyone
 * 5. Store the Web app URL (/macros/s/.../exec) as the APPS_SCRIPT_WEB_APP_URL secret of the
 *    Supabase project (see "App emails" in supabase/README.md). Never commit it.
 * 6. Authorize the script the first time (Review permissions → allow sending email).
 *
 * The URL is a secret. "Anyone" means anyone who has it can send mail as you.
 * Consumer Gmail is limited to about 100 MailApp recipients per day.
 */

var MAX_SUBJECT = 200;
var MAX_HTML = 200000;
var MAX_NAME = 80;

function doGet() {
  return json_({ status: "ok", message: "Email service is active" });
}

function doPost(e) {
  try {
    var data = parseBody_(e);
    var email = clean_(data.email);
    var subject = clean_(data.subject);
    var htmlContent = typeof data.htmlContent === "string" ? data.htmlContent.trim() : "";
    var senderName = clean_(data.senderName) || "Hear";

    if (!email || !isEmail_(email)) {
      return json_({ status: "error", message: "A valid email is required." });
    }
    if (!subject) {
      return json_({ status: "error", message: "A subject is required." });
    }
    if (subject.length > MAX_SUBJECT) {
      return json_({ status: "error", message: "The subject is too long." });
    }
    if (!htmlContent) {
      return json_({ status: "error", message: "HTML content is required." });
    }
    if (htmlContent.length > MAX_HTML) {
      return json_({ status: "error", message: "The HTML content is too long." });
    }
    if (senderName.length > MAX_NAME) {
      return json_({ status: "error", message: "The sender name is too long." });
    }

    MailApp.sendEmail({
      to: email,
      subject: subject,
      htmlBody: htmlContent,
      body: plainText_(htmlContent),
      name: senderName,
    });

    return json_({ status: "success", message: "Email sent." });
  } catch (err) {
    return json_({
      status: "error",
      message: err && err.message ? String(err.message) : "The email could not be sent.",
    });
  }
}

function parseBody_(e) {
  var raw = e && e.postData && e.postData.contents;
  if (!raw) return {};
  try {
    var parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (err) {
    throw new Error("The request body must be JSON.");
  }
}

function json_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function clean_(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isEmail_(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

function plainText_(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}
