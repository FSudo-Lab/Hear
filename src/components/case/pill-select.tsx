import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface PillSelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
}

/**
 * Custom popover select matching the Sort dropdown styling (`SortSelect`).
 */
export function PillSelect<T extends string>({
  id,
  value,
  options,
  onChange,
  selectedLabel,
  showFullOptionLabels = false,
  placeholder = "Choose…",
  ariaLabel,
  invalid,
  disabled = false,
  className,
  collisionBoundary,
}: {
  id?: string;
  value: T | "";
  options: readonly PillSelectOption<T>[];
  onChange: (value: T) => void;
  selectedLabel?: string | undefined;
  showFullOptionLabels?: boolean;
  placeholder?: string;
  ariaLabel: string;
  invalid?: boolean | undefined;
  disabled?: boolean;
  className?: string;
  collisionBoundary?: Element | null;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          className={cn(
            "flex h-9 shrink-0 cursor-pointer items-center justify-between gap-2 rounded-xl border border-input bg-card px-3 py-1.5 text-left text-xs outline-none transition-shadow focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/25 data-[state=open]:border-brand disabled:cursor-not-allowed disabled:opacity-60",
            invalid && "border-destructive",
            className,
          )}
        >
          <span className={cn("truncate font-medium", !current && "text-muted-foreground")}>
            {selectedLabel ?? current?.label ?? placeholder}
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align={showFullOptionLabels ? "start" : "end"}
        sticky="always"
        hideWhenDetached={!!collisionBoundary}
        updatePositionStrategy="always"
        {...(collisionBoundary ? { collisionBoundary } : {})}
        className={cn(
          "max-h-[min(var(--radix-popper-available-height),calc(100dvh-2rem))] w-[max(var(--radix-popover-trigger-width),10rem)] overflow-y-auto overscroll-contain rounded-2xl border-border bg-card p-1.5 shadow-lg",
          showFullOptionLabels && "w-[min(24rem,calc(100vw-2rem))]",
        )}
      >
        <div role="listbox" aria-label={ariaLabel} className="space-y-0.5">
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={opt.disabled}
                onClick={() => {
                  if (opt.disabled) return;
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm transition disabled:cursor-not-allowed disabled:opacity-50",
                  selected
                    ? "bg-info-soft font-semibold text-primary"
                    : "text-foreground hover:bg-secondary/60",
                  showFullOptionLabels && "items-start",
                )}
              >
                <Check
                  className={cn(
                    "h-4 w-4 shrink-0 text-primary",
                    selected ? "opacity-100" : "opacity-0",
                  )}
                />
                <span
                  className={showFullOptionLabels ? "whitespace-normal break-words" : "truncate"}
                >
                  {opt.label}
                </span>
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
