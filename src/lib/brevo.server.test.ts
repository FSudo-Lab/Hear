import { describe, expect, it } from "vitest";
import {
  accountInviteMessage,
  appsScriptUrl,
  caseInviteMessage,
  emailOrigin,
  readEnvFile,
  reportedNoticeMessage,
  sendAccountInvite,
} from "./brevo.server";

describe("Brevo env file", () => {
  it("reads the key and ignores comments", () => {
    const env = readEnvFile(`
# comment
BREVO_API_KEY=xkeysib-test
BREVO_SENDER_EMAIL="hear.fsudolab@gmail.com"
`);
    expect(env["BREVO_API_KEY"]).toBe("xkeysib-test");
    expect(env["BREVO_SENDER_EMAIL"]).toBe("hear.fsudolab@gmail.com");
  });

  it("builds an account invite with the email and a temporary password", () => {
    const message = accountInviteMessage({
      to: "new@fsudolab.com",
      name: "Nina HR",
      role: "hr",
      invitedBy: "Alex Admin",
      temporaryPassword: "Hear-ABC234",
      origin: "http://localhost:8080",
    });
    expect(message.subject).toBe("You're invited to Hear");
    expect(message.text).toContain("Alex Admin");
    expect(message.text).toContain("HR");
    expect(message.text).toContain("new@fsudolab.com");
    expect(message.text).toContain("Hear-ABC234");
    expect(message.link).toBe("http://localhost:8080/signin");
    expect(message.html).not.toContain("signup?invite");
    expect(message.html).not.toContain("allegation");
    expect(message.html).not.toContain("api-key");
  });

  it("builds a case invite with only the inviter, code, and role", () => {
    const message = caseInviteMessage({
      to: "mia@demo.com",
      name: "Mia Santos",
      role: "witness",
      invitedBy: "Hannah Reyes",
      code: "HEAR-26-7KQ4",
      caseId: "c1",
      token: "ABCDEFGHJK",
      origin: "http://localhost:8080",
    });
    expect(message.subject).toBe("You've been invited to a case: HEAR-26-7KQ4");
    expect(message.text).toContain("Hannah Reyes");
    expect(message.text).toContain("Mia Santos");
    expect(message.text).toContain("Witness");
    expect(message.text).toContain("does not describe the report");
    expect(message.text).toContain("you don't have access to this case");
    expect(message.html).toContain("View case");
    expect(message.link).toBe("http://localhost:8080/cases/c1?invite=ABCDEFGHJK");
    expect(message.html).not.toContain("allegation");
    expect(message.html).not.toContain("Leo");
  });

  it("tells the reported person they were named, without the report", () => {
    const message = reportedNoticeMessage({
      to: "leo@demo.com",
      name: "Leo Garcia",
      code: "HEAR-26-7KQ4",
      origin: "http://localhost:8080",
    });
    expect(message.subject).toBe("You have been named in a workplace report: HEAR-26-7KQ4");
    expect(message.text).toContain("you have been named in a workplace report");
    expect(message.text).toContain("Notice to Explain");
    expect(message.text).toContain("does not describe what was reported");
    expect(message.html).not.toContain("allegation");
    expect(message.html).not.toContain("Ethan");
  });

  it("links emails to the live site, never to a developer's localhost or a preview", () => {
    expect(emailOrigin("http://localhost:8080/report", true)).toBe("https://hear.fsudolab.com");
    expect(emailOrigin("https://hear-git-x.vercel.app/report", true)).toBe(
      "https://hear.fsudolab.com",
    );
    // The demo backend and other Supabase projects have their own accounts and cases.
    expect(emailOrigin("http://localhost:8080/report", false)).toBe("http://localhost:8080");
  });

  it("escapes names in the email and keeps the sign-in link", () => {
    const { html } = reportedNoticeMessage({
      to: "leo@demo.com",
      name: '<img src=x onerror="a">',
      code: "HEAR-26-7KQ4",
      origin: "https://hear.fsudolab.com",
    });
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).toContain('href="https://hear.fsudolab.com/signin"');
  });

  it("posts the invitation to the Apps Script web app", async () => {
    const previous = process.env["APPS_SCRIPT_WEB_APP_URL"];
    process.env["APPS_SCRIPT_WEB_APP_URL"] =
      "https://script.google.com/macros/s/TESTDEPLOYMENT/exec";
    process.env["BREVO_SENDER_NAME"] = "Hear";
    let called = "";
    let header = "";
    let body = "";
    const fetchImpl: typeof fetch = async (url, init) => {
      called = String(url);
      header = new Headers(init?.headers).get("api-key") ?? "";
      body = String(init?.body ?? "");
      return new Response(JSON.stringify({ status: "success", message: "Email sent." }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    try {
      await sendAccountInvite(
        {
          to: "new@fsudolab.com",
          name: "Nina HR",
          role: "hr",
          invitedBy: "Alex Admin",
          temporaryPassword: "Hear-ABC234",
          origin: "http://localhost:8080",
        },
        fetchImpl,
      );
      expect(appsScriptUrl()).toBe("https://script.google.com/macros/s/TESTDEPLOYMENT/exec");
    } finally {
      if (previous == null) delete process.env["APPS_SCRIPT_WEB_APP_URL"];
      else process.env["APPS_SCRIPT_WEB_APP_URL"] = previous;
    }
    expect(called).toBe("https://script.google.com/macros/s/TESTDEPLOYMENT/exec");
    expect(header).toBe("");
    expect(body).toContain("new@fsudolab.com");
    expect(body).toContain("Hear-ABC234");
    expect(body).toContain("\"senderName\":\"Hear\"");
    expect(body).not.toContain("api.brevo.com");
  });
});
