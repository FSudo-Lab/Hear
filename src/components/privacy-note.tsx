import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import { cn } from "@/lib/utils";

/** Small "who can see this" hint with a lock, used next to sensitive details. */
export function PrivacyNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn("flex items-start gap-1.5 text-xs text-muted-foreground", className)}>
      <Lock className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden />
      <span>{children}</span>
    </p>
  );
}
