/**
 * The one interface features use to talk to a language model, and the fallback chain
 * (H-029). Features never call a provider SDK directly. A provider that is down (timeout,
 * 429, 5xx, a bad key, a network error) hands over to the next one in AI_PROVIDERS; a
 * problem with the request itself (a safety block, invalid input) does not.
 */

export interface GenerateInput {
  system: string;
  prompt: string;
  /** JSON Schema of the expected answer: the provider returns JSON text. */
  schema?: Record<string, unknown>;
  maxTokens: number;
  /** "fast" for chat and summaries, "draft" for documents and checks. */
  tier: "fast" | "draft";
}

export interface GenerateOutput {
  text: string;
  usage: { input: number; output: number };
  provider: string;
  model: string;
}

export interface Provider {
  name: string;
  generate(input: GenerateInput, signal: AbortSignal): Promise<GenerateOutput>;
}

/** The provider is unavailable: try again (retryable) or move to the next provider. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
  }
  get retryable() {
    return this.status === 429 || this.status === 503;
  }
}

/** The model refused the content. Not a reason to try another provider. */
export class SafetyBlock extends Error {
  constructor(
    readonly provider: string,
    readonly model: string,
    readonly usage: { input: number; output: number } = { input: 0, output: 0 },
  ) {
    super("blocked");
  }
}

/** The request itself was rejected (bad input). Not a reason to try another provider. */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly provider: string,
  ) {
    super(message);
  }
}

/** Every provider in the chain failed. */
export class AllProvidersFailed extends Error {}

/**
 * Providers named in AI_PROVIDERS, in order. Unset means "gemini,groq"; empty or "none"
 * means rule-based answers only. A provider whose factory returns null (no key) is skipped.
 */
export function providersFrom(
  setting: string | undefined,
  factories: Record<string, () => Provider | null>,
): Provider[] {
  const names = (setting ?? "gemini,groq")
    .split(",")
    .map((n) => n.trim().toLowerCase())
    .filter((n) => n && n !== "none");
  const out: Provider[] = [];
  for (const n of names) {
    const p = factories[n]?.() ?? null;
    if (p) out.push(p);
  }
  return out;
}

export interface ChainOptions {
  timeoutMs?: number;
  /** Waits before the one retry on 429 / 503. */
  sleep?: (ms: number) => Promise<void>;
}

async function attempt(p: Provider, input: GenerateInput, timeoutMs: number) {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort();
      reject(new ProviderError(`${p.name} timed out`, null));
    }, timeoutMs);
  });
  try {
    return await Promise.race([p.generate(input, ctrl.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Calls the providers in order. Returns the first answer and whether a fallback was used. */
export async function generateWithFallback(
  providers: Provider[],
  input: GenerateInput,
  opts: ChainOptions = {},
): Promise<{ output: GenerateOutput; fallbackUsed: boolean }> {
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (const [i, p] of providers.entries()) {
    for (let tries = 0; tries < 2; tries++) {
      try {
        return { output: await attempt(p, input, timeoutMs), fallbackUsed: i > 0 };
      } catch (e) {
        if (e instanceof SafetyBlock || e instanceof RequestError) throw e;
        const retry = e instanceof ProviderError && e.retryable && tries === 0;
        if (!retry) {
          console.warn(`hear-assist: ${p.name} failed: ${(e as Error).message}`);
          break;
        }
        await sleep(1000);
      }
    }
  }
  throw new AllProvidersFailed("No AI provider answered.");
}
