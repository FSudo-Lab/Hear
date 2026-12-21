import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorText } from "@/lib/hear";

/** Runs a case action, shows the result as a toast and refreshes everything on screen. */
export function useRun() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<unknown>, success?: string) {
    setBusy(true);
    try {
      await fn();
      await qc.invalidateQueries();
      if (success) toast.success(success);
      return true;
    } catch (e) {
      toast.error(errorText(e));
      // Someone else may have acted first (e.g. another approver decided): show the latest state.
      void qc.invalidateQueries();
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy };
}
