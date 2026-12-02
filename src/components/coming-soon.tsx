import { Hammer } from "lucide-react";
import { PageHeader, Panel } from "@/components/app-shell";

/** Placeholder for screens that arrive in a later module. */
export function ComingSoon({
  title,
  module,
  children,
}: {
  title: string;
  module: number;
  children?: React.ReactNode;
}) {
  return (
    <>
      <PageHeader title={title} />
      <Panel>
        <div className="flex flex-col items-center py-10 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-info-soft">
            <Hammer className="h-5 w-5" />
          </span>
          <p className="mt-3 font-semibold">Coming in Module {module}</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            {children ?? "This screen is part of a later module."}
          </p>
        </div>
      </Panel>
    </>
  );
}
