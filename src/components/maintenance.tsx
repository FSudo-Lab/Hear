import { HearLogo, HearMark } from "@/components/brand/logo";
import type { MaintenanceStatus } from "@/lib/types";

export function MaintenanceNotice({ status }: { status: MaintenanceStatus }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-5 py-10">
      <section className="w-full max-w-xl rounded-3xl border border-border bg-card p-6 text-center shadow-[var(--shadow-card)] sm:p-10">
        <HearLogo className="mx-auto h-9 sm:h-10" />
        <div className="mx-auto mt-10 flex size-16 items-center justify-center rounded-2xl bg-brand/10">
          <HearMark className="size-10" />
        </div>
        <h1 className="mt-6 text-2xl font-semibold tracking-tight sm:text-3xl">
          Hear is under maintenance
        </h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-muted-foreground sm:text-base">
          {status.message || "We're working on Hear right now. Please check back soon."}
        </p>
        {status.expectedEndAt && (
          <p className="mt-6 rounded-xl bg-secondary/70 px-4 py-3 text-sm">
            <span className="font-medium">Expected end:</span>{" "}
            {new Date(status.expectedEndAt).toLocaleString()}
          </p>
        )}
      </section>
    </main>
  );
}
