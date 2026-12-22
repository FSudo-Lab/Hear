import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CircleAlert,
  CircleCheck,
  FileText,
  FileUp,
  ListOrdered,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Send,
  SortAsc,
  Trash2,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { PageHeader, Panel } from "@/components/app-shell";
import { ConfirmButton } from "@/components/confirm";
import { EmptyState, RowSkeleton } from "@/components/empty-state";
import { inputClass } from "@/components/form-bits";
import { UnsavedGuard } from "@/components/unsaved";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { fmtDateTime } from "@/lib/format";
import { sampleCocSections } from "@/lib/documents";
import { errorText, getApi, useHear, useSession } from "@/lib/hear";
import { cocIssues, nextChildNumber, nextTopNumber, renumberCoc, sortCoc } from "@/lib/coc";
import {
  COC_CONTENT_MAX,
  COC_FILE_TYPES,
  COC_MAX_MB,
  COC_TITLE_MAX,
  cocDepth,
  type CocDraft,
  type CocSection,
} from "@/lib/types";

export const Route = createFileRoute("/_app/policies/edit")({
  head: () => ({ meta: [{ title: "Edit Code of Conduct — Hear" }] }),
  component: EditorPage,
});

const ACCEPT = [".pdf", ".docx", ".png", ".jpg", ".jpeg", ...Object.keys(COC_FILE_TYPES)].join(",");
const newId = () => `sec_${crypto.randomUUID().slice(0, 8)}`;

function EditorPage() {
  const { session } = useSession();
  if (session && session.user.role !== "hr")
    return (
      <Panel>
        <EmptyState
          icon={CircleAlert}
          title="Only HR can edit the Code of Conduct."
          body="You can read the published version on the Code of Conduct page."
          action={
            <Button asChild className="rounded-xl">
              <Link to="/policies">Back to the Code of Conduct</Link>
            </Button>
          }
        />
      </Panel>
    );
  return <Editor />;
}

type SaveState = "idle" | "pending" | "saving" | "error";

function Editor() {
  const qc = useQueryClient();
  const draftQ = useHear(["coc-draft"], (api) => api.getCocDraft());
  const [draft, setDraft] = useState<CocDraft | null>(null);
  const [sections, setSections] = useState<CocSection[]>([]);
  const [save, setSave] = useState<SaveState>("idle");
  const [showIssues, setShowIssues] = useState(false);
  const [busy, setBusy] = useState<null | "import" | "publish" | "discard">(null);
  const [importing, setImporting] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [showOriginal, setShowOriginal] = useState(true);
  const [mobileView, setMobileView] = useState<"sections" | "original">("sections");
  const fileRef = useRef<HTMLInputElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(sections);
  latest.current = sections;

  // Load the server draft once; later changes come back from our own calls.
  useEffect(() => {
    if (draftQ.data && !draft) {
      setDraft(draftQ.data);
      setSections(draftQ.data.sections);
    }
  }, [draftQ.data, draft]);

  const flush = async () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    setSave("saving");
    try {
      const d = await getApi().saveCocDraft(latest.current);
      setDraft(d);
      setSave("idle");
      return d;
    } catch (e) {
      setSave("error");
      toast.error(errorText(e));
      throw e;
    }
  };

  /** Every edit goes through here: it updates the list and saves the draft a moment later. */
  const change = (next: CocSection[]) => {
    setSections(next);
    setSave("pending");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void flush().catch(() => {}), 800);
  };
  useEffect(() => () => void (saveTimer.current && clearTimeout(saveTimer.current)), []);

  const issues = useMemo(() => cocIssues(sections), [sections]);
  const unsureCount = sections.filter((s) => s.unsure).length;
  const dirty = (draft?.dirty ?? false) || save !== "idle";

  const update = (id: string, patch: Partial<CocSection>) =>
    change(sections.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  /** A section together with everything numbered under it. */
  const blockOf = (i: number) => {
    const d = cocDepth(sections[i]!.number);
    let end = i + 1;
    while (end < sections.length && cocDepth(sections[end]!.number) > d) end++;
    return end;
  };

  const move = (i: number, dir: -1 | 1) => {
    const next = [...sections];
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j]!, next[i]!];
    change(next);
    requestAnimationFrame(() =>
      document.getElementById(`move-${dir < 0 ? "up" : "down"}-${sections[i]!.id}`)?.focus(),
    );
  };

  const addTop = () => {
    const s: CocSection = { id: newId(), number: nextTopNumber(sections), title: "", content: "" };
    change([...sections, s]);
    requestAnimationFrame(() => document.getElementById(`title-${s.id}`)?.focus());
  };

  const addChild = (i: number) => {
    const parent = sections[i]!;
    const s: CocSection = {
      id: newId(),
      number: nextChildNumber(sections, parent.number.trim()),
      title: "",
      content: "",
    };
    const at = blockOf(i);
    change([...sections.slice(0, at), s, ...sections.slice(at)]);
    requestAnimationFrame(() => document.getElementById(`title-${s.id}`)?.focus());
  };

  const remove = (i: number) => {
    const before = sections;
    const gone = sections[i]!;
    change(sections.filter((_, k) => k !== i));
    toast(`Deleted section ${gone.number || "(no number)"}`, {
      action: { label: "Undo", onClick: () => change(before) },
    });
  };

  const pick = () => {
    setImportError(null);
    fileRef.current?.click();
  };

  const onFile = async (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    setImportError(null);
    setBusy("import");
    setImporting(file.name);
    try {
      if (saveTimer.current) await flush();
      const d = await getApi().importCocFile(file);
      setDraft(d);
      setSections(d.sections);
      setSave("idle");
      setShowIssues(false);
      setShowOriginal(true);
      setMobileView("sections");
      const unsure = d.sections.filter((s) => s.unsure).length;
      toast.success(
        `Found ${d.sections.length} section${d.sections.length === 1 ? "" : "s"}` +
          (unsure ? `. ${unsure} need${unsure === 1 ? "s" : ""} checking.` : "."),
      );
    } catch (e) {
      setImportError(errorText(e));
    } finally {
      setBusy(null);
      setImporting(null);
    }
  };

  const publish = async () => {
    setShowIssues(true);
    if (issues.size) {
      toast.error("Fix the highlighted sections before publishing.");
      return;
    }
    setBusy("publish");
    try {
      await flush();
      const v = await getApi().publishCoc();
      const d = await getApi().getCocDraft();
      setDraft(d);
      setSections(d.sections);
      setShowIssues(false);
      await qc.invalidateQueries();
      toast.success(`Version ${v.version} is live. Employees now see it.`);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const discard = async () => {
    setBusy("discard");
    try {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = null;
      const d = await getApi().discardCocDraft();
      setDraft(d);
      setSections(d.sections);
      setSave("idle");
      setShowIssues(false);
      toast.success("Draft discarded.");
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  if (draftQ.isPending || !draft)
    return draftQ.isError ? (
      <Panel>
        <p className="py-6 text-sm text-destructive">{errorText(draftQ.error)}</p>
      </Panel>
    ) : (
      <Panel>
        <RowSkeleton rows={4} />
      </Panel>
    );

  const source = draft.source;
  const sideBySide = !!source && showOriginal;

  const status =
    save === "saving"
      ? "Saving draft…"
      : save === "pending"
        ? "Unsaved changes"
        : save === "error"
          ? "Draft not saved"
          : draft.dirty
            ? `Draft saved ${draft.updatedAt ? fmtDateTime(draft.updatedAt) : ""}`
            : draft.basedOnVersion
              ? `No changes since version ${draft.basedOnVersion}`
              : "Nothing published yet";

  return (
    <>
      <UnsavedGuard
        when={save === "pending" || save === "saving"}
        message="Your last change is still being saved. Wait a moment, then leave."
      />
      <input
        ref={fileRef}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => void onFile(e.target.files?.[0])}
      />
      <Link
        to="/policies"
        className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        Code of Conduct
      </Link>
      <PageHeader
        title="Edit Code of Conduct"
        description={
          <>
            Drafts are only visible to HR. Employees see the new version after you publish.{" "}
            <span
              role="status"
              className={cn(
                "font-medium",
                save === "error" ? "text-destructive" : "text-foreground",
              )}
            >
              {status}
            </span>
          </>
        }
        actions={
          <>
            <Button
              variant="secondary"
              className="h-10 rounded-xl"
              disabled={busy !== null}
              onClick={pick}
            >
              <FileUp className="h-4 w-4" />
              Upload document
            </Button>
            {draft.dirty && (
              <ConfirmButton
                variant="secondary"
                className="h-10 rounded-xl"
                disabled={busy !== null}
                title="Discard this draft?"
                summary={
                  draft.basedOnVersion
                    ? `Your changes are deleted and the editor goes back to version ${draft.basedOnVersion}.`
                    : "Your changes are deleted and the editor is emptied."
                }
                confirmLabel="Discard draft"
                tone="danger"
                onConfirm={discard}
              >
                <Undo2 className="h-4 w-4" />
                Discard
              </ConfirmButton>
            )}
            <ConfirmButton
              className="h-10 rounded-xl"
              disabled={busy !== null || !draft.dirty || sections.length === 0}
              title={`Publish version ${(draft.basedOnVersion ?? 0) + 1}?`}
              summary={
                <>
                  It replaces the current Code of Conduct for everyone right away. Reports already
                  filed keep the section they were filed under.
                  {unsureCount > 0 && (
                    <strong className="mt-2 block text-warn">
                      {unsureCount} section{unsureCount === 1 ? " is" : "s are"} still marked for
                      checking.
                    </strong>
                  )}
                </>
              }
              details={[
                { label: "Sections", value: sections.length },
                { label: "Visible to", value: "Everyone in the workspace" },
              ]}
              confirmLabel="Publish"
              onConfirm={publish}
            >
              {busy === "publish" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              Publish
            </ConfirmButton>
          </>
        }
      />

      {importing && (
        <Panel className="border border-brand/30">
          <div role="status" className="flex items-center gap-3">
            <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" />
            <div className="min-w-0">
              <p className="font-semibold">Reading {importing}…</p>
              <p className="text-sm text-muted-foreground">
                Finding the numbered sections, titles and text. This can take a moment for long or
                scanned documents.
              </p>
            </div>
          </div>
        </Panel>
      )}

      {importError && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 p-4 text-sm"
        >
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-destructive">The file could not be used</p>
            <p className="mt-0.5">{importError}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Supported: PDF, DOCX, PNG or JPG, up to {COC_MAX_MB} MB.
            </p>
          </div>
          <Button size="sm" variant="secondary" className="rounded-xl" onClick={pick}>
            Try another file
          </Button>
        </div>
      )}

      {source && (
        <div className="rounded-2xl border border-warn/30 bg-warn-soft/60 p-4 text-sm">
          <div className="flex flex-wrap items-start gap-3">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                Filled from “{source.fileName}”. Check it against the original before publishing.
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                {unsureCount > 0 && (
                  <li>
                    {unsureCount} section{unsureCount === 1 ? " is" : "s are"} highlighted where the
                    reader was unsure.
                  </li>
                )}
                {source.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
            <Button
              size="sm"
              variant="secondary"
              className="hidden rounded-xl lg:inline-flex"
              onClick={() => setShowOriginal((v) => !v)}
            >
              {showOriginal ? (
                <PanelLeftClose className="h-4 w-4" />
              ) : (
                <PanelLeftOpen className="h-4 w-4" />
              )}
              {showOriginal ? "Hide original" : "Show original"}
            </Button>
          </div>
        </div>
      )}

      {source && (
        <div role="tablist" className="flex gap-1 lg:hidden">
          {(["sections", "original"] as const).map((v) => (
            <Button
              key={v}
              role="tab"
              aria-selected={mobileView === v}
              size="sm"
              variant={mobileView === v ? "default" : "secondary"}
              className="rounded-xl"
              onClick={() => setMobileView(v)}
            >
              {v === "sections" ? "Sections" : "Original file"}
            </Button>
          ))}
        </div>
      )}

      <div className={cn("grid min-w-0 gap-5", sideBySide && "lg:grid-cols-2")}>
        {source && (
          <div
            className={cn(
              "min-w-0",
              mobileView !== "original" && "hidden",
              showOriginal ? "lg:block" : "lg:hidden",
            )}
          >
            <OriginalViewer source={source} />
          </div>
        )}

        <div
          className={cn(
            "min-w-0 space-y-3",
            source && mobileView !== "sections" && "hidden lg:block",
          )}
        >
          <Panel className="p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" className="rounded-xl" onClick={addTop}>
                <Plus className="h-4 w-4" />
                Add section
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="rounded-xl"
                disabled={sections.length < 2}
                onClick={() => change(sortCoc(sections))}
                title="Put sections in number order, each subsection under its parent"
              >
                <SortAsc className="h-4 w-4" />
                Sort by number
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="rounded-xl"
                disabled={sections.length === 0}
                onClick={() => change(renumberCoc(sections))}
                title="Rewrite the numbers in the current order: 1, 1.1, 1.2, 2…"
              >
                <ListOrdered className="h-4 w-4" />
                Renumber
              </Button>
              <span className="ml-auto text-xs text-muted-foreground">
                {sections.length} section{sections.length === 1 ? "" : "s"}
                {showIssues && issues.size > 0 && (
                  <span className="ml-2 font-semibold text-destructive">{issues.size} to fix</span>
                )}
              </span>
            </div>
          </Panel>

          {sections.length === 0 ? (
            <Panel>
              <EmptyState
                title="No sections yet"
                body="Add the first section, upload your existing Code of Conduct and let the reader fill the editor, or start from a sample and change it to fit your company."
                action={
                  <>
                    <Button className="rounded-xl" onClick={addTop}>
                      <Plus className="h-4 w-4" />
                      Add section
                    </Button>
                    <Button variant="secondary" className="rounded-xl" onClick={pick}>
                      <FileUp className="h-4 w-4" />
                      Upload document
                    </Button>
                    <Button
                      variant="secondary"
                      className="rounded-xl"
                      onClick={() => {
                        change(sampleCocSections());
                        toast.success("Sample added. Check each section, then publish.");
                      }}
                    >
                      <FileText className="h-4 w-4" />
                      Start from a sample
                    </Button>
                  </>
                }
              />
            </Panel>
          ) : (
            <ol className="space-y-3">
              {sections.map((s, i) => (
                <SectionCard
                  key={s.id}
                  s={s}
                  index={i}
                  count={sections.length}
                  issue={showIssues ? (issues.get(s.id) ?? null) : null}
                  onChange={(patch) => update(s.id, patch)}
                  onMove={(dir) => move(i, dir)}
                  onAddChild={() => addChild(i)}
                  onRemove={() => remove(i)}
                />
              ))}
            </ol>
          )}
          {sections.length > 0 && (
            <Button variant="secondary" className="w-full rounded-xl" onClick={addTop}>
              <Plus className="h-4 w-4" />
              Add section
            </Button>
          )}
          {dirty && <p className="sr-only">You have unpublished changes.</p>}
        </div>
      </div>
    </>
  );
}

function SectionCard({
  s,
  index,
  count,
  issue,
  onChange,
  onMove,
  onAddChild,
  onRemove,
}: {
  s: CocSection;
  index: number;
  count: number;
  issue: string | null;
  onChange: (patch: Partial<CocSection>) => void;
  onMove: (dir: -1 | 1) => void;
  onAddChild: () => void;
  onRemove: () => void;
}) {
  const depth = Math.min(cocDepth(s.number.trim() || "1"), 3);
  const label = s.number.trim() ? `section ${s.number.trim()}` : `section ${index + 1}`;
  return (
    <li
      className={cn(
        "card-soft min-w-0 border p-3 sm:p-4",
        s.unsure ? "border-warn/60 bg-warn-soft/40" : "border-transparent",
        issue && "border-destructive/60",
        depth === 1 && "sm:ml-6",
        depth === 2 && "sm:ml-12",
        depth >= 3 && "sm:ml-16",
      )}
    >
      {s.unsure && (
        <div className="mb-3 flex flex-wrap items-start gap-2 rounded-xl bg-warn-soft p-2.5 text-xs">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />
          <p className="min-w-0 flex-1">
            <span className="font-semibold">Check this section. </span>
            {s.unsureReason ?? "The reader was not sure it read this correctly."}
          </p>
          <Button
            size="sm"
            variant="secondary"
            className="h-7 rounded-lg px-2 text-xs"
            onClick={() => onChange({ unsure: false, unsureReason: "" })}
          >
            <CircleCheck className="h-3.5 w-3.5" />
            Mark as checked
          </Button>
        </div>
      )}
      <div className="grid min-w-0 grid-cols-[5.5rem_minmax(0,1fr)] gap-2 sm:grid-cols-[6.5rem_minmax(0,1fr)] sm:gap-3">
        <div className="space-y-1">
          <label htmlFor={`num-${s.id}`} className="block text-xs font-semibold">
            Number
          </label>
          <input
            id={`num-${s.id}`}
            value={s.number}
            onChange={(e) => onChange({ number: e.target.value.replace(/[^\d.]/g, "") })}
            inputMode="decimal"
            maxLength={15}
            placeholder="1.1"
            className={cn(inputClass, "tabular-nums")}
          />
        </div>
        <div className="min-w-0 space-y-1">
          <label htmlFor={`title-${s.id}`} className="block text-xs font-semibold">
            Title
          </label>
          <input
            id={`title-${s.id}`}
            value={s.title}
            onChange={(e) => onChange({ title: e.target.value })}
            maxLength={COC_TITLE_MAX}
            placeholder="e.g. Attendance and Punctuality"
            className={inputClass}
          />
        </div>
      </div>
      <div className="mt-2 space-y-1">
        <label htmlFor={`content-${s.id}`} className="block text-xs font-semibold">
          Content
          {depth === 0 && (
            <span className="font-normal text-muted-foreground">
              {" "}
              (optional when it has subsections)
            </span>
          )}
        </label>
        <textarea
          id={`content-${s.id}`}
          value={s.content}
          onChange={(e) => onChange({ content: e.target.value })}
          maxLength={COC_CONTENT_MAX}
          rows={s.content.length > 300 ? 6 : 3}
          placeholder="Type or paste the section text."
          className={cn(inputClass, "h-auto min-h-[88px] resize-y py-2.5 leading-6")}
        />
      </div>
      {issue && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-destructive">
          <CircleAlert className="size-3.5 shrink-0" />
          {issue}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-1">
        <Button
          id={`move-up-${s.id}`}
          size="icon"
          variant="ghost"
          className="size-9 rounded-lg"
          disabled={index === 0}
          onClick={() => onMove(-1)}
          aria-label={`Move ${label} up`}
          title="Move up"
        >
          <ArrowUp className="h-4 w-4" />
        </Button>
        <Button
          id={`move-down-${s.id}`}
          size="icon"
          variant="ghost"
          className="size-9 rounded-lg"
          disabled={index === count - 1}
          onClick={() => onMove(1)}
          aria-label={`Move ${label} down`}
          title="Move down"
        >
          <ArrowDown className="h-4 w-4" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="rounded-lg"
          disabled={!s.number.trim() || depth >= 3}
          onClick={onAddChild}
        >
          <Plus className="h-4 w-4" />
          Add subsection
        </Button>
        <ConfirmButton
          size="sm"
          variant="ghost"
          className="ml-auto rounded-lg text-destructive hover:bg-destructive/10 hover:text-destructive"
          aria-label={`Delete ${label}`}
          title={`Delete ${depth > 0 ? "sub" : ""}section ${s.number.trim() || index + 1}?`}
          summary="It is removed from this draft along with its text. Its subsections, if any, are kept."
          details={[
            { label: "Number", value: s.number.trim() || "(no number)" },
            { label: "Title", value: s.title.trim() || "(no title)" },
          ]}
          confirmLabel="Delete"
          tone="danger"
          onConfirm={onRemove}
        >
          <Trash2 className="h-4 w-4" />
          Delete
        </ConfirmButton>
      </div>
    </li>
  );
}

/** The uploaded file next to the editor: the PDF or image itself, or the text read from a DOCX. */
function OriginalViewer({ source }: { source: NonNullable<CocDraft["source"]> }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const previewable = source.mime === "application/pdf" || source.mime.startsWith("image/");

  useEffect(() => {
    if (!previewable) return;
    let alive = true;
    let made: string | null = null;
    getApi()
      .openCocSource()
      .then((u) => {
        made = u;
        if (alive) setUrl(u);
        else URL.revokeObjectURL(u);
      })
      .catch((e: unknown) => alive && setError(errorText(e)));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [previewable, source.importedAt]);

  return (
    <Panel
      className="lg:sticky lg:top-0"
      title={<span className="block truncate">Original: {source.fileName}</span>}
    >
      <div className="h-[60vh] min-h-[320px] overflow-auto rounded-xl bg-muted lg:h-[calc(100dvh-16rem)]">
        {error ? (
          <p className="p-4 text-sm text-destructive">{error}</p>
        ) : previewable ? (
          !url ? (
            <div className="flex h-full items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
            </div>
          ) : source.mime.startsWith("image/") ? (
            <img src={url} alt={`Original page of ${source.fileName}`} className="w-full" />
          ) : (
            <iframe src={url} title={`Original ${source.fileName}`} className="h-full w-full" />
          )
        ) : (
          <div className="p-4">
            <p className="mb-2 text-xs text-muted-foreground">
              Word files cannot be shown in the browser. This is the text read from the file.
            </p>
            <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-6">
              {source.text || "No text was read from this file."}
            </pre>
          </div>
        )}
      </div>
    </Panel>
  );
}
