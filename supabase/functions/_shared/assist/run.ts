/**
 * What the hear-assist Edge Function does (H-029), without Deno, so the app's tests can run
 * it. The case is loaded on the server as the signed-in user; nothing about the case is
 * taken from the browser. When AI cannot answer for a reason that is not the request's fault
 * (AI off, no provider key, the monthly limit, every provider down) the reply says so, and
 * the app answers with the rule-based assistant as before.
 */
import { caseMaterial, cocMaterial } from "./context.ts";
import {
  AllProvidersFailed,
  generateWithFallback,
  RequestError,
  SafetyBlock,
  type ChainOptions,
  type GenerateInput,
  type Provider,
} from "./providers.ts";
import { chatInput, draftNteInput, parseDraftNte } from "./tasks.ts";
import {
  AssistError,
  BLOCKED_TEXT,
  DRAFT_FAILED_TEXT,
  LIMIT_TEXT,
  NOT_ALLOWED_TEXT,
  type AiLogRow,
  type AiStatus,
  type AssistCase,
  type AssistResult,
  type AssistTask,
  type CocSectionLike,
  type EvidenceLike,
  type MessageLike,
} from "./types.ts";

export interface AssistDeps {
  /** All calls below run as the signed-in user (their JWT), so row-level rules apply. */
  getCase(caseId: string): Promise<AssistCase>;
  listMessages(caseId: string, channel: "group" | "private" | "parties"): Promise<MessageLike[]>;
  listEvidence(caseId: string): Promise<EvidenceLike[]>;
  /** The published Code of Conduct, or null when none is published. */
  getCoc(): Promise<CocSectionLike[] | null>;
  aiStatus(): Promise<AiStatus>;
  /** Writes one ai_requests row (service role). */
  log(row: AiLogRow): Promise<void>;
  providers: Provider[];
  now?: () => Date;
  chain?: ChainOptions;
}

const TASKS: readonly string[] = ["chat", "draft_nte"];

function parse(body: unknown): { task: AssistTask | "status"; caseId: string; prompt: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const task = b["task"] ?? "chat";
  if (task === "status") return { task, caseId: "", prompt: "" };
  if (typeof task !== "string" || !TASKS.includes(task))
    throw new AssistError("Hear Assist cannot do that yet.");
  const caseId = b["caseId"];
  const prompt = typeof b["prompt"] === "string" ? b["prompt"].trim() : "";
  if (typeof caseId !== "string" || !caseId) throw new AssistError("Open a case first.");
  if (task === "chat" && !prompt) throw new AssistError("Ask a question about this case.");
  if (prompt.length > 500) throw new AssistError("Keep your question under 500 characters.");
  return { task: task as AssistTask, caseId, prompt };
}

const usedPercent = (s: AiStatus) =>
  s.limit ? Math.min(100, Math.round((s.used / s.limit) * 100)) : null;

export async function runAssist(body: unknown, deps: AssistDeps): Promise<AssistResult> {
  const req = parse(body);
  const status = await deps.aiStatus();
  if (req.task === "status")
    return {
      kind: "status",
      enabled: status.enabled,
      available: status.enabled && deps.providers.length > 0,
      usedPercent: usedPercent(status),
    };

  const c = await deps.getCase(req.caseId);
  if (!c.permissions.useAssistant) throw new AssistError(NOT_ALLOWED_TEXT);
  if (req.task === "draft_nte" && !c.permissions.draftNte)
    throw new AssistError(
      "Only HR can draft the Notice to Explain while the case is under investigation.",
    );

  if (!status.enabled) return { kind: "fallback", reason: "off" };
  if (!deps.providers.length) return { kind: "fallback", reason: "no_provider" };
  if (status.limit != null && status.used >= status.limit)
    return { kind: "fallback", reason: "limit", notice: LIMIT_TEXT };

  const [group, priv, parties, evidence] = await Promise.all([
    c.permissions.viewGroupChat ? deps.listMessages(c.id, "group") : [],
    c.permissions.viewPrivateChat ? deps.listMessages(c.id, "private") : [],
    // The private chat between the reporter and the reported employee.
    c.permissions.viewPartiesChat ? deps.listMessages(c.id, "parties") : [],
    c.permissions.viewEvidence ? deps.listEvidence(c.id) : [],
  ]);
  const messages = [...priv, ...parties, ...group].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  const material = caseMaterial(c, messages, evidence);
  const today = (deps.now?.() ?? new Date()).toISOString().slice(0, 10);

  const used = { input: 0, output: 0 };
  let provider = "";
  let model = "";
  let fallbackUsed = false;
  const log = (s: AiLogRow["status"]) =>
    deps
      .log({
        caseId: c.id,
        task: req.task as AssistTask,
        provider: provider || "none",
        model,
        fallbackUsed,
        inputTokens: used.input,
        outputTokens: used.output,
        status: s,
      })
      .catch((e) => console.error("hear-assist: could not log the request", e));

  const call = async (input: GenerateInput) => {
    const r = await generateWithFallback(deps.providers, input, deps.chain);
    used.input += r.output.usage.input;
    used.output += r.output.usage.output;
    provider = r.output.provider;
    model = r.output.model;
    fallbackUsed ||= r.fallbackUsed;
    return r.output.text;
  };

  try {
    if (req.task === "chat") {
      const text = (await call(chatInput(c, material, req.prompt, today))).trim();
      if (!text) {
        await log("error");
        throw new AssistError("Hear Assist couldn't answer this. Try again.");
      }
      await log("ok");
      return { kind: "answer", text, provider };
    }

    // draft_nte (H-030): one retry when the JSON is not what was asked for.
    const sections = (await deps.getCoc()) ?? [];
    const input = draftNteInput(c, material, sections.length ? cocMaterial(sections) : null, today);
    for (let tries = 0; tries < 2; tries++) {
      const parsed = parseDraftNte(await call(input), c, sections);
      if (parsed) {
        await log("ok");
        return {
          kind: "answer",
          text: "I drafted the allegations, time of incident, policy and supporting evidence from the case details you can see. Check every line and fill in the bracketed parts before you submit.",
          draft: { kind: "nte", fields: parsed.fields },
          policySuggestions: parsed.suggestions,
          provider,
        };
      }
    }
    await log("error");
    throw new AssistError(DRAFT_FAILED_TEXT);
  } catch (e) {
    if (e instanceof AssistError) throw e;
    if (e instanceof SafetyBlock) {
      provider = e.provider;
      model = e.model;
      used.input += e.usage.input;
      used.output += e.usage.output;
      await log("blocked");
      throw new AssistError(BLOCKED_TEXT);
    }
    if (e instanceof RequestError) {
      provider = e.provider;
      await log("error");
      throw new AssistError(
        req.task === "chat" ? "Hear Assist couldn't answer this. Try again." : DRAFT_FAILED_TEXT,
      );
    }
    if (e instanceof AllProvidersFailed) {
      // Nobody answered: the app shows the rule-based answer, recorded as "rules".
      provider = "rules";
      model = "";
      fallbackUsed = true;
      await log("fallback");
      return { kind: "fallback", reason: "unavailable" };
    }
    throw e;
  }
}
