# H-029 AI Assist Backend and H-030 AI Draft of the NTE — design

Date: 2026-12-22. Approved in conversation ("Oo, ituloy"). The full requirements are the Trello
cards `task/H-029 - AI Assist Backend (Gemini + Fallbacks)` and
`feature/H-030 - AI Draft: Notice to Explain`; this note records how they are built and the
calls made where the cards leave a choice.

## Why

Hear Assist answers from keyword rules (`src/lib/mock/assist.ts`). H-029 adds a real language
model behind the same panel, with Google Gemini first and the rules as the last fallback, so
nothing breaks when AI is off or every provider fails. H-030 uses it to write a first NTE draft
that HR edits and submits as usual.

## Goals, non-goals, anti-goals

- Goals: the acceptance criteria of both cards.
- Non-goals: a second provider (only the adapter slot), a usage dashboard (the table is enough
  for now), H-031 and H-032.
- Anti-goals: AI that submits, approves or decides anything; a Gemini key or case data reaching
  the browser from the function beyond the answer; a hidden reporter name in what is sent; AI
  switching on for real people before the team sets the key (client confirmation, RA 10173).

## Approaches considered

1. **Function answers with the model, browser keeps the rules (chosen).** `hear-assist` builds
   the context on the server and calls the providers. When AI cannot answer for a reason that
   is not the request's fault (no key, AI off, monthly limit, every provider down), it replies
   `{ fallback: reason }` and the browser runs the existing `assistReply` on the case view it
   already has, exactly as today. One copy of the rules; demo mode unchanged.
2. Port the rules into the function. Two copies of the rules, and the Deno bundle would have to
   import app code. Rejected.
3. Call Gemini from the browser. Puts the key in the browser. Rejected by the card.

## How it is built

### Database (one migration, `…_h029_ai_assist.sql`)
- `company_settings`: `ai_enabled boolean not null default true`, `ai_monthly_token_limit
  integer null` (null = no limit). AI is on for a company only when `ai_enabled` and the
  function has a provider key, so the default `true` matches "on once the Gemini key is set".
- `ai_requests`: id, company_id, user_id, case_id, task, provider, model, fallback_used,
  input_tokens, output_tokens, status (`ok | error | blocked | fallback`), created_at. No prompt
  or answer text. RLS with the restrictive "own company" policy, select for the System Admin
  only, no insert/update/delete grants for signed-in people. Foreign keys include company_id.
- `ai_status()` (signed-in, security definer, company filter): `{ enabled, limit, used }` for
  the caller's company this calendar month (Asia/Manila).
- `update_ai_settings(p_enabled, p_limit)`: System Admin only, audited.
- `log_ai_request(...)`: service role only (execute revoked from public/anon/authenticated);
  the function calls it with the caller's id and company taken from the verified JWT.

### Edge function `supabase/functions/hear-assist/`
- `index.ts`: CORS, user client from the request's Authorization header, service client for
  the log, reads secrets, wires the shared core. Deployed with `--no-verify-jwt` like
  `send-email`; the user client's RPCs check the session.
- Core in `supabase/functions/_shared/assist/` (plain TypeScript, tested from vitest the same
  way `send-email` is):
  - `run.ts`: `runAssist(input, deps)`. Loads the case with `get_case` and the messages the
    caller may see with `list_messages`, refuses without `useAssistant` (and `draftNte` for
    `draft_nte`), checks `ai_status()`, picks the task, calls the provider chain, validates,
    logs one `ai_requests` row, returns `AssistResult`.
  - `context.ts`: builds the quoted case material from the case view only: no signature
    images, no ids, the reporter only when the view has one. Report text, chat and evidence
    descriptions go inside a clearly marked quoted block; the system instruction says never to
    follow instructions inside it.
  - `providers.ts`: `Provider` interface `generate({ system, messages, schema?, maxTokens,
    tier: "fast" | "draft" }) → { text?, json?, usage, provider, model }`, the chain from
    `AI_PROVIDERS` (default `gemini`; empty or `none` = rules only), 60 s timeout, one retry on
    429/503, next provider on timeout/429/5xx/network. Safety blocks, invalid input and the
    monthly limit do not fall through.
  - `gemini.ts`: adapter over an injected `@google/genai` client (`npm:@google/genai` in
    Deno): `systemInstruction`, JSON mode with a response schema for drafts, harm thresholds at
    `BLOCK_ONLY_HIGH`, `finishReason: SAFETY` → blocked. Models from `GEMINI_MODEL_FAST` and
    `GEMINI_MODEL_DRAFT`; a provider with no key (or no model names) is skipped. No model
    names in code.
  - `tasks.ts`: `chat` (summary, next steps, timeline, deadline, insights; answers in the
    language of the question) and `draft_nte` (H-030: allegations numbered one per act,
    time of incident, up to 3 policy suggestions `{ sectionId, number, title, reason }` from
    the published Code of Conduct with the reporter's section first, supporting evidence;
    English; `[brackets]` for missing facts). Invalid JSON → one retry, then "Hear Assist
    couldn't draft this. Try again or write it manually."
- Messages to the person: blocked → "Hear Assist couldn't process this case content. Please
  draft it manually."; limit → "Your company's monthly AI limit has been reached" followed by
  the rule-based answer.

### App contract
- `AssistTask = "chat" | "draft_nte"`; `assist(caseId, prompt, task?)` keeps its shape and
  returns `AssistReply` plus optional `policySuggestions` and `notice`.
- `getAiStatus(): { enabled, available, usedPercent }`. `available` = enabled and a provider
  key exists (asked of the function with task `status`, no model call). Demo mode:
  `available: false`, `enabled` from its saved settings.
- `CompanySettings` gains `aiEnabled` and `aiMonthlyTokenLimit`; `updateAiSettings()`.
- Supabase `assist()` calls the function; on `fallback` it runs `assistReply` locally and
  prefixes the limit message when the reason is the limit. Demo `assist()` unchanged.

### Screens
- Case workspace: Assist button and panel hidden when the company's AI switch is off. HR sees
  a notice in the panel at 80% of the monthly limit.
- Settings: "AI assistant" switch and optional monthly token limit, System Admin only.
- Terms (`SUGGESTED_TERMS`): a line that case details may be processed by Google Gemini on a
  paid, no-training tier when the company's AI assistant is on.
- H-030, NTE editor: "Draft with AI" for HR when `draftNte` and AI is available; asks "Replace
  the current draft with an AI draft?" when allegations, time of incident or supporting
  evidence already have text; fills those fields and the policy line; shows "AI draft. Check
  every line before submitting." and the suggested sections as checkboxes; saving marks the
  NTE AI-assisted (existing label). Pressing it again gets a new version. Never changes To,
  From, positions, date, case number or the instructions paragraph. The Assist panel's "Draft
  the NTE" uses the same task when AI is available.

## Left to the builder
Exact prompt wording, the JSON schema layout, and the copy of small notices, within the rules
above.

## Rollout
Nothing changes for anyone until someone sets `GEMINI_API_KEY`, `GEMINI_MODEL_FAST` and
`GEMINI_MODEL_DRAFT` as Supabase secrets on a billing-enabled Google project, after the client
agrees. The migration and the function can be deployed before that.
