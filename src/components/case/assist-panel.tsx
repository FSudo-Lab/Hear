import { useEffect, useRef, useState } from "react";
import { FileText, Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { DocumentEditor } from "@/components/case/document-editor";
import { cn } from "@/lib/utils";
import { errorText, getApi } from "@/lib/hear";
import {
  DOC_LABEL,
  type AiStatus,
  type AssistReply,
  type AssistTask,
  type CaseView,
  type DocKind,
} from "@/lib/types";

type Turn = {
  id: number;
  who: "me" | "assist";
  text: string;
  draft?: AssistReply["draft"];
  notice?: string;
  ai?: boolean;
  error?: boolean;
};

/** HR is told when the company has used this share of its monthly AI limit (H-029). */
const LIMIT_WARNING_PERCENT = 80;

/**
 * Hear Assist: answers from what this user may already see on the case, and drafts
 * notices for a person to review. Nothing is sent or issued automatically.
 */
export function AssistPanel({
  c,
  open,
  onOpenChange,
  ai,
}: {
  c: CaseView;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** H-029: whether answers come from the AI model; unknown while loading. */
  ai?: AiStatus | undefined;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ kind: DocKind; fields: Record<string, string> } | null>(
    null,
  );
  const end = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [turns.length, busy]);

  const p = c.permissions;
  const canDraft = (k: DocKind) =>
    k === "nte" ? p.draftNte : k === "nod" ? p.draftNod : p.submitExplanation;
  const staff = c.relation === "hr" || c.relation === "approver";
  const chips: { label: string; prompt: string; task?: AssistTask }[] = [
    { label: "Summarize this case", prompt: "Summarize this case" },
    { label: "What should I do next?", prompt: "What should I do next?" },
    { label: "Deadline", prompt: "When is the deadline?" },
    { label: "Timeline", prompt: "Show the timeline" },
    ...(staff ? [{ label: "Risks and gaps", prompt: "Any risks or insights?" }] : []),
    // H-030: with AI available, the chip asks the model for the NTE draft.
    ...(p.draftNte
      ? [
          {
            label: "Draft the NTE",
            prompt: "Draft the NTE",
            ...(ai?.available ? { task: "draft_nte" as const } : {}),
          },
        ]
      : []),
    ...(p.draftNod ? [{ label: "Draft the NOD", prompt: "Draft the NOD" }] : []),
    ...(p.submitExplanation
      ? [{ label: "Help me write my explanation", prompt: "Draft my explanation" }]
      : []),
  ];

  async function ask(prompt: string, task?: AssistTask) {
    const q = prompt.trim();
    if (!q || busy) return;
    setText("");
    setTurns((t) => [...t, { id: ++seq.current, who: "me", text: q }]);
    setBusy(true);
    try {
      const r = await getApi().assist(c.id, q, task);
      setTurns((t) => [
        ...t,
        {
          id: ++seq.current,
          who: "assist",
          text: r.text,
          ...(r.draft ? { draft: r.draft } : {}),
          ...(r.notice ? { notice: r.notice } : {}),
          ...(r.source === "ai" ? { ai: true } : {}),
        },
      ]);
    } catch (e) {
      setTurns((t) => [
        ...t,
        { id: ++seq.current, who: "assist", text: errorText(e), error: true },
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="right" className="app-ui flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
            <SheetTitle className="flex items-center gap-2 text-base">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-info-soft">
                <Sparkles className="h-4 w-4 text-primary" />
              </span>
              Hear Assist
            </SheetTitle>
            <SheetDescription className="mt-1 text-xs">
              Uses only what you can already see on {c.code}.
              {ai?.available ? " Answers are written by AI (Google Gemini)." : ""} Suggestions can
              be wrong — check them before you act.
            </SheetDescription>
            {c.relation === "hr" &&
              ai?.usedPercent != null &&
              ai.usedPercent >= LIMIT_WARNING_PERCENT && (
                <p className="mt-2 rounded-lg bg-warn-soft px-3 py-2 text-xs text-foreground">
                  {ai.usedPercent >= 100
                    ? "Your company has reached this month's AI limit. Hear Assist answers from its built-in rules until next month."
                    : `Your company has used ${ai.usedPercent}% of this month's AI limit.`}
                </p>
              )}
          </div>

          <div
            className="no-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto bg-muted/60 p-4"
            aria-live="polite"
          >
            {turns.length === 0 && (
              <div className="rounded-xl bg-card p-4 text-sm">
                <p className="font-semibold">How can I help with this case?</p>
                <p className="mt-1 text-muted-foreground">
                  Pick a suggestion or type a question. You can write in English or Filipino.
                </p>
              </div>
            )}
            {turns.map((t) => (
              <div
                key={t.id}
                className={cn("flex flex-col", t.who === "me" ? "items-end" : "items-start")}
              >
                <div
                  className={cn(
                    "max-w-[90%] rounded-2xl px-3 py-2 text-sm leading-6",
                    t.who === "me"
                      ? "rounded-br-md bg-primary text-primary-foreground"
                      : t.error
                        ? "rounded-bl-md bg-destructive/10 text-destructive"
                        : "rounded-bl-md bg-card",
                  )}
                >
                  {t.notice && (
                    <p className="mb-1.5 text-xs font-semibold text-muted-foreground">{t.notice}</p>
                  )}
                  <p className="whitespace-pre-wrap break-words">{t.text}</p>
                  {t.ai && (
                    <p className="mt-1.5 text-[11px] text-muted-foreground">
                      Written by AI. Check it before you use it.
                    </p>
                  )}
                  {t.draft &&
                    (canDraft(t.draft.kind) ? (
                      <Button
                        size="sm"
                        className="mt-2 rounded-xl"
                        onClick={() => {
                          setEditing(t.draft!);
                          onOpenChange(false);
                        }}
                      >
                        <FileText className="h-4 w-4" />
                        Review in editor
                      </Button>
                    ) : (
                      <p className="mt-2 text-xs text-muted-foreground">
                        You can't draft a {DOC_LABEL[t.draft.kind]} at this stage.
                      </p>
                    ))}
                </div>
              </div>
            ))}
            {busy && (
              <div
                className="flex items-center gap-1 px-2 text-muted-foreground"
                aria-label="Hear Assist is thinking"
              >
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className="size-1.5 animate-bounce rounded-full bg-current"
                    style={{ animationDelay: `${i * 120}ms` }}
                  />
                ))}
              </div>
            )}
            <div ref={end} />
          </div>

          <div className="shrink-0 space-y-2 border-t border-border bg-card p-3">
            <div className="flex flex-wrap gap-1.5">
              {chips.map((ch) => (
                <button
                  key={ch.label}
                  type="button"
                  disabled={busy}
                  onClick={() => void ask(ch.prompt, ch.task)}
                  className="min-h-11 rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold text-secondary-foreground transition hover:bg-accent disabled:opacity-50 sm:min-h-0"
                >
                  {ch.label}
                </button>
              ))}
            </div>
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void ask(text);
              }}
            >
              <label htmlFor="assist-input" className="sr-only">
                Ask Hear Assist
              </label>
              <textarea
                id="assist-input"
                rows={1}
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={500}
                placeholder="Ask about this case…"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void ask(text);
                  }
                }}
                className="max-h-24 min-h-11 flex-1 resize-none rounded-xl border border-input bg-card px-3 py-2.5 text-sm outline-none focus:border-brand focus:ring-3 focus:ring-brand/25"
              />
              <Button
                type="submit"
                size="icon"
                disabled={busy || !text.trim()}
                className="h-11 w-11 shrink-0 rounded-xl"
                aria-label="Ask"
              >
                <Send className="h-4 w-4" />
              </Button>
            </form>
          </div>
        </SheetContent>
      </Sheet>
      {editing && (
        <DocumentEditor
          c={c}
          kind={editing.kind}
          open
          onOpenChange={(o) => !o && setEditing(null)}
          initialFields={editing.fields}
          aiAssisted
        />
      )}
    </>
  );
}
