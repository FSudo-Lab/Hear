/**
 * Groq adapter, the second provider in the fallback chain (H-029). Groq serves open models
 * through an OpenAI-compatible HTTP API, so this adapter needs no SDK: the Edge Function
 * passes in `fetch`, tests pass a fake one. Model names come only from the GROQ_MODEL_FAST
 * and GROQ_MODEL_DRAFT secrets.
 */
import {
  ProviderError,
  RequestError,
  SafetyBlock,
  type GenerateInput,
  type GenerateOutput,
  type Provider,
} from "./providers.ts";

const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface GroqSettings {
  apiKey?: string | undefined;
  modelFast?: string | undefined;
  modelDraft?: string | undefined;
}

interface GroqReply {
  choices?: { message?: { content?: string | null }; finish_reason?: string }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string; code?: string };
}

/** Null when the key or a model name is missing: the provider is skipped. */
export function groqProvider(settings: GroqSettings, fetchFn: FetchLike): Provider | null {
  const apiKey = settings.apiKey?.trim();
  const fast = settings.modelFast?.trim();
  const draft = settings.modelDraft?.trim();
  if (!apiKey) return null;
  if (!fast || !draft) {
    console.warn("hear-assist: GROQ_MODEL_FAST and GROQ_MODEL_DRAFT must both be set.");
    return null;
  }
  return {
    name: "groq",
    async generate(input: GenerateInput, signal: AbortSignal): Promise<GenerateOutput> {
      const model = input.tier === "draft" ? draft : fast;
      // JSON mode works on every Groq model, unlike strict schemas, so the schema the
      // answer must follow goes into the system message.
      const system = input.schema
        ? `${input.system}\n\nAnswer with one JSON object that follows this JSON Schema:\n${JSON.stringify(input.schema)}`
        : input.system;
      let res: Response;
      try {
        res = await fetchFn(ENDPOINT, {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: system },
              { role: "user", content: input.prompt },
            ],
            max_completion_tokens: input.maxTokens,
            ...(input.schema ? { response_format: { type: "json_object" } } : {}),
          }),
          signal,
        });
      } catch (e) {
        throw new ProviderError((e as Error).message || "Groq could not be reached", null);
      }
      const reply = (await res.json().catch(() => ({}))) as GroqReply;
      if (!res.ok) {
        const message = reply.error?.message || `Groq answered ${res.status}`;
        // 400 means the request is wrong, except when the model's JSON failed to validate.
        if (res.status === 400 && reply.error?.code !== "json_validate_failed")
          throw new RequestError(message, "groq");
        throw new ProviderError(message, res.status === 400 ? null : res.status);
      }
      const usage = {
        input: reply.usage?.prompt_tokens ?? 0,
        output: reply.usage?.completion_tokens ?? 0,
      };
      const choice = reply.choices?.[0];
      if (choice?.finish_reason === "content_filter") throw new SafetyBlock("groq", model, usage);
      return { text: choice?.message?.content ?? "", usage, provider: "groq", model };
    },
  };
}
