// Sends Hear's own emails through Brevo when it is set up (Supabase secrets):
//   supabase secrets set BREVO_API_KEY=... BREVO_SENDER_EMAIL=... BREVO_SENDER_NAME=Hear
// and otherwise through the Apps Script web app:
//   supabase secrets set APPS_SCRIPT_WEB_APP_URL=https://script.google.com/macros/s/.../exec
// Optional: HEAR_APP_URL (links in emails, default the live site) and HEAR_SENDER_NAME.
// Deployed with --no-verify-jwt: email_to_send() checks the signed-in user itself.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { EmailError, sendHearEmail } from "../_shared/send-email.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "content-type": "application/json" },
  });

// Messages raised by Hear's SQL functions read as sentences already.
const sentence = (msg: string) =>
  /^[A-Z][^\n]{8,200}\.$/.test(msg) && !/violates|syntax/i.test(msg);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    await sendHearEmail(await req.json().catch(() => null), {
      async lookup(kind, ref) {
        const { data, error } = await sb.rpc("email_to_send", { p_kind: kind, p_ref: ref });
        if (error)
          throw new EmailError(
            sentence(error.message) ? error.message : "Sign in again to send this email.",
          );
        return data as Record<string, unknown>;
      },
      scriptUrl: Deno.env.get("APPS_SCRIPT_WEB_APP_URL")?.trim(),
      brevo: {
        apiKey: Deno.env.get("BREVO_API_KEY") ?? "",
        senderEmail: Deno.env.get("BREVO_SENDER_EMAIL") ?? "",
        senderName: Deno.env.get("BREVO_SENDER_NAME") || undefined,
      },
      appUrl: Deno.env.get("HEAR_APP_URL") || "https://hear.fsudolab.com",
      senderName: Deno.env.get("HEAR_SENDER_NAME") || "Hear",
      fetch,
    });
    return json({ sent: true }, 200);
  } catch (e) {
    if (e instanceof EmailError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "The email could not be sent. Try again." }, 500);
  }
});
