import { useEffect, useRef, useState } from "react";
import { FileText, Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { DocumentEditor } from "@/components/case/document-editor";
import { cn } from "@/lib/utils";
import { errorText, getApi } from "@/lib/hear";
import { DOC_LABEL, type AssistReply, type CaseView, type DocKind } from "@/lib/types";

type Turn = {
  id: number;
  who: "me" | "assist";
  text: string;
  draft?: AssistReply["draft"];
  error?: boolean;
};

/**
 * Hear Assist: answers from what this user may already see on the case, and drafts
 * notices for a person to review. Nothing is sent or issued automatically.
 */
export function AssistPanel({
  c,
  open,
  onOpenChange,
}: {
  c: CaseView;
  open: boolean;
  onOpenChange: (o: boolean) => void;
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
  const chips = [
    { label: "Summarize this case", prompt: "Summarize this case" },
    { label: "What should I do next?", prompt: "What should I do next?" },
    { label: "Deadline", prompt: "When is the deadline?" },
    { label: "Timeline", prompt: "Show the timeline" },
    ...(staff ? [{ label: "Risks and gaps", prompt: "Any risks or insights?" }] : []),
    ...(p.draftNte ? [{ label: "Draft the NTE", prompt: "Draft the NTE" }] : []),
    ...(p.draftNod ? [{ label: "Draft the NOD", prompt: "Draft the NOD" }] : []),
    ...(p.submitExplanation
      ? [{ label: "Help me write my explanation", prompt: "Draft my explanation" }]
      : []),
  ];

  async function ask(prompt: string) {
    const q = prompt.trim();
    if (!q || busy) return;
    setText("");
    setTurns((t) => [...t, { id: ++seq.current, who: "me", text: q }]);
    setBusy(true);
    try {
      const r = await getApi().assist(c.id, q);
      setTurns((t) => [
        ...t,
        { id: ++seq.current, who: "assist", text: r.text, ...(r.draft ? { draft: r.draft } : {}) },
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
              Uses only what you can already see on {c.code}. Suggestions can be wrong — check them
              before you act.
            </SheetDescription>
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
                  <p className="whitespace-pre-wrap break-words">{t.text}</p>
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
            <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
              {chips.map((ch) => (
                <button
                  key={ch.label}
                  type="button"
                  disabled={busy}
                  onClick={() => void ask(ch.prompt)}
                  className="shrink-0 rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold text-secondary-foreground transition hover:bg-accent disabled:opacity-50"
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
