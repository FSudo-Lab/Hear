// @vitest-environment node
// Hear's own emails, as the send-email Edge Function builds and sends them.
import { describe, expect, it } from "vitest";
import {
  accountInviteMessage,
  caseInviteMessage,
  reportedNoticeMessage,
} from "../../supabase/functions/_shared/messages.ts";
import { sendHearEmail, type SendEmailDeps } from "../../supabase/functions/_shared/send-email.ts";

describe("email messages", () => {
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
});

const SCRIPT = "https://script.google.com/macros/s/TESTDEPLOYMENT/exec";

function deps(over: Partial<SendEmailDeps> = {}) {
  const posts: { url: string; body: Record<string, string> }[] = [];
  const lookups: [string, string][] = [];
  const d: SendEmailDeps = {
    async lookup(kind, ref) {
      lookups.push([kind, ref]);
      if (kind === "account")
        return { to: "nina@fsudolab.com", name: "Nina HR", role: "hr", invitedBy: "Alex Admin" };
      if (kind === "case")
        return {
          to: "mia@demo.com",
          name: "Mia Santos",
          role: "witness",
          invitedBy: "Hannah Reyes",
          code: "HEAR-26-7KQ4",
          caseId: "c1",
          token: ref,
        };
      return { to: "leo@demo.com", name: "Leo Garcia", code: "HEAR-26-7KQ4" };
    },
    scriptUrl: SCRIPT,
    appUrl: "https://hear.fsudolab.com/",
    senderName: "Hear",
    fetch: (async (url: string, init?: RequestInit) => {
      posts.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ status: "success" }));
    }) as typeof fetch,
    ...over,
  };
  return { d, posts, lookups };
}

describe("send-email Edge Function", () => {
  it("sends to the person the database names, not to an address from the browser", async () => {
    const { d, posts, lookups } = deps();
    await sendHearEmail(
      {
        kind: "account",
        email: "nina@fsudolab.com",
        temporaryPassword: "Hear-ABC234",
        to: "x@evil.test",
      },
      d,
    );
    expect(lookups).toEqual([["account", "nina@fsudolab.com"]]);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.url).toBe(SCRIPT);
    expect(posts[0]!.body["email"]).toBe("nina@fsudolab.com");
    expect(posts[0]!.body["htmlContent"]).toContain("Hear-ABC234");
    expect(posts[0]!.body["htmlContent"]).toContain('href="https://hear.fsudolab.com/signin"');
    expect(posts[0]!.body["senderName"]).toBe("Hear");
  });

  it("links a case invitation to the live site", async () => {
    const { d, posts } = deps();
    await sendHearEmail({ kind: "case", token: "ABCDEFGHJK" }, d);
    expect(posts[0]!.body["email"]).toBe("mia@demo.com");
    expect(posts[0]!.body["htmlContent"]).toContain(
      "https://hear.fsudolab.com/cases/c1?invite=ABCDEFGHJK",
    );
  });

  it("sends the reported notice by case code", async () => {
    const { d, posts, lookups } = deps();
    await sendHearEmail({ kind: "reported", code: "HEAR-26-7KQ4" }, d);
    expect(lookups).toEqual([["reported", "HEAR-26-7KQ4"]]);
    expect(posts[0]!.body["email"]).toBe("leo@demo.com");
  });

  it("refuses an unknown request or a temporary password Hear did not make", async () => {
    const { d, posts } = deps();
    await expect(sendHearEmail({ kind: "anything" }, d)).rejects.toThrow(
      "This email cannot be sent.",
    );
    await expect(
      sendHearEmail(
        { kind: "account", email: "nina@fsudolab.com", temporaryPassword: "<b>hi</b>" },
        d,
      ),
    ).rejects.toThrow("This email cannot be sent.");
    expect(posts).toHaveLength(0);
  });

  it("passes on the database's refusal and sends nothing", async () => {
    const { d, posts } = deps({
      lookup: async () => {
        throw new Error("Only HR can invite people to a case.");
      },
    });
    await expect(sendHearEmail({ kind: "case", token: "ABCDEFGHJK" }, d)).rejects.toThrow(
      "Only HR can invite people to a case.",
    );
    expect(posts).toHaveLength(0);
  });

  it("says email is not set up when the Apps Script secret is missing", async () => {
    const { d, posts } = deps({ scriptUrl: undefined });
    await expect(sendHearEmail({ kind: "reported", code: "HEAR-26-7KQ4" }, d)).rejects.toThrow(
      "Hear email is not set up yet. Contact your System Admin.",
    );
    expect(posts).toHaveLength(0);
  });

  it("reports an Apps Script failure", async () => {
    const { d } = deps({
      fetch: (async () =>
        new Response(
          JSON.stringify({ status: "error", message: "Quota exceeded." }),
        )) as typeof fetch,
    });
    await expect(sendHearEmail({ kind: "reported", code: "HEAR-26-7KQ4" }, d)).rejects.toThrow(
      "The email could not be sent. Quota exceeded.",
    );
  });
});

describe("send-email through Brevo (call of Dec 21)", () => {
  const BREVO = {
    apiKey: "test-brevo-key",
    senderEmail: "no-reply@fsudolab.com",
    senderName: "Hear",
  };
  const brevoDeps = (status = 201, body: unknown = { messageId: "<m1@brevo>" }) => {
    const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] =
      [];
    const { d } = deps({
      brevo: BREVO,
      fetch: (async (url: string, init?: RequestInit) => {
        calls.push({
          url: String(url),
          headers: init?.headers as Record<string, string>,
          body: JSON.parse(String(init?.body)),
        });
        return new Response(JSON.stringify(body), { status });
      }) as typeof fetch,
    });
    return { d, calls };
  };

  it("sends through Brevo when it is set up, even without Apps Script", async () => {
    const { d, calls } = brevoDeps();
    await sendHearEmail({ kind: "reported", code: "HEAR-26-7KQ4" }, { ...d, scriptUrl: undefined });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(calls[0]!.headers["api-key"]).toBe("test-brevo-key");
    expect(calls[0]!.body["sender"]).toEqual({ email: "no-reply@fsudolab.com", name: "Hear" });
    expect(calls[0]!.body["to"]).toEqual([{ email: "leo@demo.com", name: "Leo Garcia" }]);
    expect(calls[0]!.body["subject"]).toBe(
      "You have been named in a workplace report: HEAR-26-7KQ4",
    );
    expect(String(calls[0]!.body["htmlContent"])).toContain("Notice to Explain");
  });

  it("reports what Brevo refused when there is no Apps Script to fall back to", async () => {
    const { d } = brevoDeps(400, { code: "invalid_parameter", message: "sender is not valid" });
    await expect(
      sendHearEmail({ kind: "reported", code: "HEAR-26-7KQ4" }, { ...d, scriptUrl: undefined }),
    ).rejects.toThrow("The email could not be sent. sender is not valid");
  });

  it("falls back to Apps Script when Brevo refuses", async () => {
    const urls: string[] = [];
    const { d } = deps({
      brevo: BREVO,
      fetch: (async (url: string) => {
        urls.push(String(url));
        if (String(url).includes("brevo"))
          return new Response(JSON.stringify({ message: "sender is not valid" }), { status: 400 });
        return new Response(JSON.stringify({ status: "success" }));
      }) as typeof fetch,
    });
    await sendHearEmail({ kind: "reported", code: "HEAR-26-7KQ4" }, d);
    expect(urls).toEqual(["https://api.brevo.com/v3/smtp/email", SCRIPT]);
  });

  it("ignores a Brevo setting without a sender", async () => {
    const { d, posts } = deps({ brevo: { apiKey: "test-brevo-key", senderEmail: "" } });
    await sendHearEmail({ kind: "reported", code: "HEAR-26-7KQ4" }, d);
    expect(posts[0]!.url).toBe(SCRIPT);
  });
});
