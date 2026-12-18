import { useEffect, useRef, useState } from "react";
import { format, parseISO } from "date-fns";
import { CalendarDays } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { inputClass } from "@/components/form-bits";
import { cn } from "@/lib/utils";

export function DatePicker({
  id,
  value,
  onChange,
  min,
  max,
  invalid,
  ariaLabel,
  className,
  collisionBoundary,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  min?: string | undefined;
  max?: string | undefined;
  invalid?: boolean;
  ariaLabel?: string;
  className?: string;
  collisionBoundary?: Element | null;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closedByScroll = useRef(false);
  useEffect(() => {
    if (!open || !triggerRef.current) return;

    if (typeof IntersectionObserver === "undefined") return;
    const trigger = triggerRef.current;
    const scrollContainer = trigger.closest("#app-main");
    const label = trigger.labels?.[0] ?? trigger;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => !entry.isIntersecting)) {
          closedByScroll.current = true;
          setOpen(false);
        }
      },
      { root: scrollContainer },
    );
    observer.observe(label);
    observer.observe(trigger);
    return () => observer.disconnect();
  }, [open]);
  const selected = value ? parseISO(value) : undefined;
  const today = format(new Date(), "yyyy-MM-dd");
  const choose = (date: Date | undefined) => {
    onChange(date ? format(date, "yyyy-MM-dd") : "");
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          id={id}
          type="button"
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          className={cn(
            inputClass,
            "flex items-center justify-between gap-2 text-left cursor-pointer data-[state=open]:border-brand",
            className,
            invalid && "border-destructive",
          )}
        >
          <span className={selected ? "font-medium" : "text-muted-foreground/80"}>
            {selected ? format(selected, "MMM d, yyyy") : "Select a date"}
          </span>
          <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionBoundary={
          collisionBoundary !== undefined
            ? collisionBoundary
            : (triggerRef.current?.closest("#app-main") ?? null)
        }
        hideWhenDetached
        onCloseAutoFocus={(event) => {
          if (closedByScroll.current) {
            event.preventDefault();
            triggerRef.current?.focus({ preventScroll: true });
            closedByScroll.current = false;
          }
        }}
        className="w-auto overflow-auto p-0 max-h-[var(--radix-popover-content-available-height)]"
      >
        <Calendar
          mode="single"
          autoFocus
          selected={selected}
          defaultMonth={selected ?? (max ? parseISO(max) : new Date())}
          onSelect={choose}
          captionLayout="dropdown"
          startMonth={min ? parseISO(min) : new Date(1900, 0)}
          {...(max ? { endMonth: parseISO(max) } : {})}
          disabled={[
            ...(min ? [{ before: parseISO(min) }] : []),
            ...(max ? [{ after: parseISO(max) }] : []),
          ]}
          className="bg-popover [--cell-size:2.5rem]"
        />
        <div className="flex items-center justify-between border-t border-border p-2">
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 text-primary"
            onClick={() => choose(undefined)}
          >
            Clear
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 text-primary"
            disabled={!!((min && today < min) || (max && today > max))}
            onClick={() => choose(parseISO(today))}
          >
            Today
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
