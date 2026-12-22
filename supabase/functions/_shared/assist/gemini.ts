/**
 * Google Gemini adapter (H-029). The Edge Function passes in a client made with Google's Gen
 * AI SDK (`new GoogleGenAI({ apiKey })` from `npm:@google/genai`); tests pass a fake one.
 * Model names come only from the GEMINI_MODEL_FAST and GEMINI_MODEL_DRAFT secrets.
 */
import {
  ProviderError,
  RequestError,
  SafetyBlock,
  type GenerateInput,
  type GenerateOutput,
  type Provider,
} from "./providers.ts";

/** The part of the SDK's GoogleGenAI client this adapter uses. */
export interface GeminiClient {
  models: {
    generateContent(params: {
      model: string;
      contents: { role: string; parts: { text: string }[] }[];
      config: Record<string, unknown>;
    }): Promise<GeminiResponse>;
  };
}

export interface GeminiResponse {
  readonly text?: string | undefined;
  candidates?: { finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}

// Case text describes harassment, violence or threats as a matter of course. Block only
// content the model rates high risk, so ordinary HR material goes through (H-029).
const SAFETY_SETTINGS = [
  "HARM_CATEGORY_HARASSMENT",
  "HARM_CATEGORY_HATE_SPEECH",
  "HARM_CATEGORY_SEXUALLY_EXPLICIT",
  "HARM_CATEGORY_DANGEROUS_CONTENT",
].map((category) => ({ category, threshold: "BLOCK_ONLY_HIGH" }));

const BLOCKED_FINISH = new Set(["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"]);

export interface GeminiSettings {
  apiKey?: string | undefined;
  modelFast?: string | undefined;
  modelDraft?: string | undefined;
}

/** Null when the key or a model name is missing: the provider is skipped. */
export function geminiProvider(
  settings: GeminiSettings,
  makeClient: (apiKey: string) => GeminiClient,
): Provider | null {
  const apiKey = settings.apiKey?.trim();
  const fast = settings.modelFast?.trim();
  const draft = settings.modelDraft?.trim();
  if (!apiKey) return null;
  if (!fast || !draft) {
    console.warn("hear-assist: GEMINI_MODEL_FAST and GEMINI_MODEL_DRAFT must both be set.");
    return null;
  }
  const client = makeClient(apiKey);
  return {
    name: "gemini",
    async generate(input: GenerateInput, signal: AbortSignal): Promise<GenerateOutput> {
      const model = input.tier === "draft" ? draft : fast;
      let res: GeminiResponse;
      try {
        res = await client.models.generateContent({
          model,
          contents: [{ role: "user", parts: [{ text: input.prompt }] }],
          config: {
            systemInstruction: input.system,
            maxOutputTokens: input.maxTokens,
            safetySettings: SAFETY_SETTINGS,
            abortSignal: signal,
            ...(input.schema
              ? { responseMimeType: "application/json", responseJsonSchema: input.schema }
              : {}),
          },
        });
      } catch (e) {
        const status =
          typeof (e as { status?: unknown }).status === "number"
            ? (e as { status: number }).status
            : null;
        // 400: the request itself is wrong; another provider would not help.
        if (status === 400) throw new RequestError((e as Error).message, "gemini");
        throw new ProviderError((e as Error).message || "Gemini failed", status);
      }
      const usage = {
        input: res.usageMetadata?.promptTokenCount ?? 0,
        output:
          (res.usageMetadata?.candidatesTokenCount ?? 0) +
          (res.usageMetadata?.thoughtsTokenCount ?? 0),
      };
      const finish = res.candidates?.[0]?.finishReason ?? "";
      if (res.promptFeedback?.blockReason || BLOCKED_FINISH.has(finish))
        throw new SafetyBlock("gemini", model, usage);
      return { text: res.text ?? "", usage, provider: "gemini", model };
    },
  };
}
