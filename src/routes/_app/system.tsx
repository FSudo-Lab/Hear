import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { PageHeader, Panel } from "@/components/app-shell";
import { useMaintenanceStatus } from "@/lib/maintenance";
import { DatePicker } from "@/components/date-picker";
import { TimePicker } from "@/components/time-picker";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { errorText, getApi, useSession } from "@/lib/hear";

export const Route = createFileRoute("/_app/system")({
  head: () => ({ meta: [{ title: "System — Hear" }] }),
  component: SystemPage,
});

function localDateTime(value: string | null) {
  if (!value) return { date: "", time: "" };
  const date = new Date(value);
  return { date: format(date, "yyyy-MM-dd"), time: format(date, "HH:mm") };
}

function expectedEndIsPast(date: string, time: string) {
  return !!date && !!time && new Date(`${date}T${time}`).getTime() <= Date.now();
}

function SystemPage() {
  const { session } = useSession();
  const queryClient = useQueryClient();
  const maintenance = useMaintenanceStatus();
  const sessionId = session?.user.id;
  const [message, setMessage] = useState("");
  const [expectedEndDate, setExpectedEndDate] = useState("");
  const [expectedEndTime, setExpectedEndTime] = useState("");
  const [clock, setClock] = useState(() => new Date());
  const [initialized, setInitialized] = useState(false);
  const [confirmation, setConfirmation] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isAdmin = session?.user.role === "admin";
  const earliest = new Date(clock);
  earliest.setSeconds(0, 0);
  earliest.setMinutes(earliest.getMinutes() + 1);
  const earliestDate = format(earliest, "yyyy-MM-dd");
  const earliestTime = format(earliest, "HH:mm");

  useEffect(() => {
    if (!maintenance.data || initialized) return;
    setMessage(maintenance.data.message ?? "");
    const expectedEnd = localDateTime(maintenance.data.expectedEndAt);
    setExpectedEndDate(expectedEnd.date);
    setExpectedEndTime(expectedEnd.time);
    setInitialized(true);
  }, [maintenance.data, initialized]);

  useEffect(() => {
    const interval = window.setInterval(() => setClock(new Date()), 30_000);
    return () => window.clearInterval(interval);
  }, []);

  async function save() {
    if (confirmation === null) return;
    if (confirmation && !!expectedEndDate !== !!expectedEndTime) {
      setError("Choose both a date and a time for the expected end.");
      setConfirmation(null);
      return;
    }
    if (confirmation && expectedEndIsPast(expectedEndDate, expectedEndTime)) {
      setError("Choose a future date and time for the expected end.");
      setConfirmation(null);
      return;
    }
    if (!sessionId) {
      setError("Your session ended. Sign in again to continue.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await getApi().setMaintenance({
        enabled: confirmation,
        message,
        expectedEndAt:
          expectedEndDate && expectedEndTime
            ? new Date(`${expectedEndDate}T${expectedEndTime}`).toISOString()
            : null,
      });
      await queryClient.invalidateQueries({ queryKey: [sessionId, "maintenance"] });
      setConfirmation(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!isAdmin)
    return (
      <>
        <PageHeader title="System" />
        <Panel>
          <p className="text-sm text-muted-foreground">System Admin only.</p>
        </Panel>
      </>
    );

  const enabled = maintenance.data?.enabled === true;
  return (
    <>
      <PageHeader
        title="System"
        description="Manage Hear-wide system controls. Maintenance mode keeps the System Admin online."
      />
      <Panel>
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold">Maintenance mode</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
              When enabled, everyone except the System Admin is temporarily blocked from Hear.
              Sign-in remains available. The expected end time is informational; maintenance stays
              on until you turn it off.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-3 rounded-xl bg-secondary/60 px-4 py-3">
            <span className="text-sm font-medium">{enabled ? "On" : "Off"}</span>
            <Switch
              checked={enabled}
              disabled={maintenance.isLoading || busy}
              aria-label="Maintenance mode"
              onCheckedChange={(next) => {
                setError(null);
                if (next && !!expectedEndDate !== !!expectedEndTime) {
                  setError("Choose both a date and a time for the expected end.");
                  return;
                }
                if (next && expectedEndIsPast(expectedEndDate, expectedEndTime)) {
                  setError("Choose a future date and time for the expected end.");
                  return;
                }
                setConfirmation(next);
              }}
            />
          </div>
        </div>

        {maintenance.isLoading ? (
          <div className="mt-6 h-24 animate-pulse rounded-xl bg-muted" />
        ) : maintenance.error ? (
          <p role="alert" className="mt-5 text-sm text-destructive">
            {errorText(maintenance.error)}
          </p>
        ) : (
          <div className="mt-6 grid gap-5">
            <label className="grid gap-2 text-sm font-medium">
              Maintenance message{" "}
              <span className="font-normal text-muted-foreground">Optional</span>
              <Textarea
                value={message}
                maxLength={500}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Tell people what is happening."
                rows={3}
              />
            </label>
            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium">
                Expected end time{" "}
                <span className="font-normal text-muted-foreground">Optional</span>
              </legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
                  Date
                  <DatePicker
                    id="maintenance-end-date"
                    ariaLabel="Expected end date"
                    value={expectedEndDate}
                    min={earliestDate}
                    onChange={(value) => {
                      setExpectedEndDate(value);
                      setError(
                        value && expectedEndTime && expectedEndIsPast(value, expectedEndTime)
                          ? "Choose a future date and time for the expected end."
                          : null,
                      );
                    }}
                    className="font-normal text-foreground"
                  />
                </label>
                <label className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
                  Time
                  <TimePicker
                    id="maintenance-end-time"
                    ariaLabel="Expected end time"
                    value={expectedEndTime}
                    min={expectedEndDate === earliestDate ? earliestTime : undefined}
                    onChange={(value) => {
                      setExpectedEndTime(value);
                      setError(
                        value &&
                          expectedEndDate === earliestDate &&
                          expectedEndIsPast(expectedEndDate, value)
                          ? "Choose a future date and time for the expected end."
                          : null,
                      );
                    }}
                    className="font-normal text-foreground"
                  />
                </label>
              </div>
              <span className="text-xs font-normal text-muted-foreground">
                This is only an estimate. Maintenance will not end automatically.
              </span>
            </fieldset>
          </div>
        )}

        {error && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {error}
          </p>
        )}
      </Panel>

      <AlertDialog
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirmation(null);
        }}
      >
        <AlertDialogContent className="app-ui max-w-md rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmation ? "Turn on maintenance mode?" : "Turn off maintenance mode?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmation
                ? "Everyone except the System Admin will be sent to the maintenance notice and cannot use Hear until you turn it off."
                : "People will be able to use Hear again without signing in again."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              {busy ? "Saving..." : confirmation ? "Turn on maintenance" : "Turn off maintenance"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
