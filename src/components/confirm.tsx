import { type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Confirmation = {
  title: string;
  summary: ReactNode;
  details?: { label: string; value: ReactNode }[];
  confirmLabel: string;
  tone?: "default" | "danger";
  onConfirm: () => void | Promise<unknown>;
};

export function ConfirmationContent({
  title,
  summary,
  details,
  confirmLabel,
  tone = "default",
  onConfirm,
}: Confirmation) {
  return (
    <AlertDialogContent className="app-ui max-w-md rounded-2xl">
      <AlertDialogHeader className="text-left">
        <div className="flex items-start gap-3">
          <span
            className={cn(
              "flex size-10 shrink-0 items-center justify-center rounded-xl",
              tone === "danger"
                ? "bg-destructive/10 text-destructive"
                : "bg-info-soft text-primary",
            )}
          >
            <AlertTriangle className="size-5" />
          </span>
          <div className="min-w-0">
            <AlertDialogTitle className="text-base">{title}</AlertDialogTitle>
            <AlertDialogDescription className="mt-1 text-sm">{summary}</AlertDialogDescription>
          </div>
        </div>
      </AlertDialogHeader>
      {details && details.length > 0 && (
        <dl className="space-y-1.5 rounded-xl bg-secondary/60 p-3 text-sm">
          {details.map((d) => (
            <div key={d.label} className="flex gap-3">
              <dt className="w-24 shrink-0 text-muted-foreground">{d.label}</dt>
              <dd className="min-w-0 break-words font-medium">{d.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <AlertDialogFooter className="gap-2 sm:gap-0">
        <AlertDialogCancel className="rounded-xl">Go back</AlertDialogCancel>
        <AlertDialogAction
          className={cn(
            "rounded-xl",
            tone === "danger" &&
              "bg-destructive text-destructive-foreground hover:bg-destructive/90",
          )}
          onClick={() => void onConfirm()}
        >
          {confirmLabel}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  );
}

export function ConfirmButton({
  title,
  summary,
  details,
  confirmLabel,
  tone = "default",
  onConfirm,
  children,
  ...button
}: Omit<ButtonProps, "onClick"> & Confirmation) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" {...button}>
          {children}
        </Button>
      </AlertDialogTrigger>
      <ConfirmationContent
        title={title}
        summary={summary}
        {...(details ? { details } : {})}
        confirmLabel={confirmLabel}
        tone={tone}
        onConfirm={onConfirm}
      />
    </AlertDialog>
  );
}
