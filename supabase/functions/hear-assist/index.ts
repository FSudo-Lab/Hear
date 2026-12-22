// Hear Assist backend (H-029). Answers case questions and drafts notices with a language
// model, Google Gemini first. The key and model names are Supabase secrets:
//   supabase secrets set GEMINI_API_KEY=... GEMINI_MODEL_FAST=... GEMINI_MODEL_DRAFT=...
// Groq is the fallback when its secrets are set too:
//   supabase secrets set GROQ_API_KEY=... GROQ_MODEL_FAST=... GROQ_MODEL_DRAFT=...
// Optional: AI_PROVIDERS (comma list in fallback order, default "gemini,groq"; "none" turns
// AI off).
// Without a key the function answers {fallback}, and the app uses its rule-based assistant.
// Deployed with --no-verify-jwt: every case read runs as the signed-in user, so the
// database's own rules decide what the model may see.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { GoogleGenAI } from "npm:@google/genai@3.12.0";
import { geminiProvider, type GeminiClient } from "../_shared/assist/gemini.ts";
import { groqProvider } from "../_shared/assist/groq.ts";
import { providersFrom } from "../_shared/assist/providers.ts";
import { runAssist } from "../_shared/assist/run.ts";
import {
  AssistError,
  type AiStatus,
  type AssistCase,
  type CocSectionLike,
  type EvidenceLike,
  type MessageLike,
} from "../_shared/assist/types.ts";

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

const env = (name: string) => Deno.env.get(name)?.trim() || undefined;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const sb = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: who } = await sb.auth.getUser();
  if (!who.user) return json({ error: "Sign in again to use Hear Assist." }, 401);
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const rpc = async <T>(fn: string, args: Record<string, unknown>, fallback: string) => {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw new AssistError(sentence(error.message) ? error.message : fallback);
    return data as T;
  };

  const providers = providersFrom(Deno.env.get("AI_PROVIDERS"), {
    gemini: () =>
      geminiProvider(
        {
          apiKey: env("GEMINI_API_KEY"),
          modelFast: env("GEMINI_MODEL_FAST"),
          modelDraft: env("GEMINI_MODEL_DRAFT"),
        },
        (apiKey) => new GoogleGenAI({ apiKey }) as unknown as GeminiClient,
      ),
    groq: () =>
      groqProvider(
        {
          apiKey: env("GROQ_API_KEY"),
          modelFast: env("GROQ_MODEL_FAST"),
          modelDraft: env("GROQ_MODEL_DRAFT"),
        },
        (url, init) => fetch(url, init),
      ),
  });

  try {
    const result = await runAssist(await req.json().catch(() => null), {
      getCase: (id) =>
        rpc<AssistCase>(
          "get_case",
          { p_case: id },
          "This case does not exist or you do not have access to it.",
        ),
      listMessages: async (id, channel) =>
        (await rpc<MessageLike[] | null>(
          "list_messages",
          { p_case: id, p_channel: channel },
          "Messages could not be loaded.",
        )) ?? [],
      listEvidence: async (id) =>
        (await rpc<EvidenceLike[] | null>(
          "list_evidence",
          { p_case: id },
          "Evidence could not be loaded.",
        )) ?? [],
      getCoc: async () =>
        (
          await rpc<{ sections: CocSectionLike[] } | null>(
            "get_coc",
            {},
            "The Code of Conduct could not be loaded.",
          )
        )?.sections ?? null,
      aiStatus: () => rpc<AiStatus>("ai_status", {}, "Sign in again to use Hear Assist."),
      async log(row) {
        const { error } = await admin.rpc("log_ai_request", {
          p_user: who.user!.id,
          p_case: row.caseId,
          p_task: row.task,
          p_provider: row.provider,
          p_model: row.model,
          p_fallback: row.fallbackUsed,
          p_in: row.inputTokens,
          p_out: row.outputTokens,
          p_status: row.status,
        });
        if (error) throw error;
      },
      providers,
    });
    return json(result, 200);
  } catch (e) {
    if (e instanceof AssistError) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: "Hear Assist couldn't answer this. Try again." }, 500);
  }
});
