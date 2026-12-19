import { useBlocker } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, CloudUpload } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/**
 * Warns before leaving a page with unsaved changes: an in-app dialog for links
 * inside Hear, and the browser's own prompt for reloads and closing the tab.
 */
export function UnsavedGuard({ when, message }: { when: boolean; message?: string }) {
  const blocker = useBlocker({
    shouldBlockFn: () => when,
    enableBeforeUnload: () => when,
    withResolver: true,
  });
  return (
    <AlertDialog open={blocker.status === "blocked"}>
      <AlertDialogContent className="app-ui max-w-md rounded-2xl">
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle className="text-base">Leave without finishing?</AlertDialogTitle>
          <AlertDialogDescription>
            {message ??
              "Your changes are not submitted yet. A draft is kept on this device, so you can come back to it."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:gap-0">
          <AlertDialogCancel className="rounded-xl" onClick={() => blocker.reset?.()}>
            Stay on this page
          </AlertDialogCancel>
          <AlertDialogAction className="rounded-xl" onClick={() => blocker.proceed?.()}>
            Leave
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * Keeps a draft of a form in this browser. Restores it once on mount (through
 * `onRestore`) and saves changes a moment after typing stops. Returns when it was
 * last saved, for a small "Draft saved" line.
 */
export function useDraft<T>(
  key: string,
  value: T,
  { isEmpty, onRestore }: { isEmpty: (v: T) => boolean; onRestore: (v: T) => void },
) {
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const restored = useRef(false);
  const storageKey = `hear:draft:${key}`;
  /** The save still waiting for typing to stop, so leaving the page does not lose it. */
  const pending = useRef<(() => void) | null>(null);
  const opened = useRef(false);

  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { at: string; value: T };
      if (!isEmpty(parsed.value)) {
        onRestore(parsed.value);
        setSavedAt(new Date(parsed.at));
      }
    } catch {
      /* a broken draft is simply ignored */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  useEffect(() => {
    if (!restored.current) return;
    // The blank form shown first is not a change: saving it could wipe the stored draft.
    if (!opened.current) {
      opened.current = true;
      return;
    }
    const save = () => {
      pending.current = null;
      try {
        if (isEmpty(value)) {
          localStorage.removeItem(storageKey);
          setSavedAt(null);
        } else {
          const at = new Date();
          localStorage.setItem(storageKey, JSON.stringify({ at: at.toISOString(), value }));
          setSavedAt(at);
        }
      } catch {
        /* storage full or blocked: drafts are a convenience only */
      }
    };
    pending.current = save;
    const t = window.setTimeout(() => pending.current?.(), 800);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey, value]);

  useEffect(() => () => pending.current?.(), []);

  const clear = () => {
    pending.current = null;
    try {
      localStorage.removeItem(storageKey);
    } catch {
      /* ignore */
    }
    setSavedAt(null);
  };
  return { savedAt, clear };
}

/** "Draft saved 10:42 AM" indicator. */
export function DraftStatus({ savedAt, dirty }: { savedAt: Date | null; dirty?: boolean }) {
  if (!savedAt && !dirty) return null;
  return (
    <span
      className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"
      aria-live="polite"
    >
      {savedAt ? (
        <>
          <CheckCircle2 className="size-3.5 text-success" />
          Draft saved{" "}
          {savedAt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
        </>
      ) : (
        <>
          <CloudUpload className="size-3.5" />
          Saving draft…
        </>
      )}
    </span>
  );
}
