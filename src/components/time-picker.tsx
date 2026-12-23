import { useEffect, useState } from "react";
import { Clock3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { inputClass } from "@/components/form-bits";
import { cn } from "@/lib/utils";

type Period = "AM" | "PM";

type TimeParts = {
  hour: string;
  minute: string;
  period: Period;
};

function parseTime(value: string): TimeParts {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return { hour: "12", minute: "00", period: "AM" };
  const hour24 = Number(match[1]);
  return {
    hour: String(hour24 % 12 || 12).padStart(2, "0"),
    minute: match[2]!,
    period: hour24 < 12 ? "AM" : "PM",
  };
}

function to24Hour(hour: string, minute: string, period: Period) {
  const hour24 = (Number(hour) % 12) + (period === "PM" ? 12 : 0);
  return `${String(hour24).padStart(2, "0")}:${minute}`;
}

function TimePartSelect({
  label,
  value,
  options,
  onChange,
  disabledValues,
  triggerClassName,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  disabledValues?: Set<string>;
  triggerClassName?: string;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        aria-label={label}
        className={cn(
          "h-11 rounded-xl border-input bg-card px-2.5 text-sm text-foreground shadow-none focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/25 data-[state=open]:border-brand [&>svg]:text-muted-foreground [&>svg]:opacity-100",
          triggerClassName,
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent
        position="popper"
        align="end"
        sideOffset={4}
        collisionPadding={16}
        className="w-24 min-w-24 max-h-56 rounded-2xl border-border bg-card p-1.5 shadow-lg"
        style={{ maxHeight: "12rem" }}
      >
        {options.map((option) => (
          <SelectItem
            key={option}
            value={option}
            disabled={disabledValues?.has(option)}
            className="rounded-xl py-1.5 pl-8 pr-2 data-[state=checked]:bg-info-soft data-[state=checked]:font-semibold data-[state=checked]:text-primary [&>span:first-child]:left-2 [&>span:first-child]:right-auto"
          >
            {option}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function TimePartInput({
  label,
  value,
  options,
  onChange,
  disabledValues,
  min,
  max,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  disabledValues?: Set<string>;
  min: number;
  max: number;
}) {
  const [draft, setDraft] = useState(value);

  useEffect(() => setDraft(value), [value]);

  const sanitize = (next: string) => {
    const digits = next.replace(/\D/g, "").slice(0, 2);
    if (digits && (Number(digits) < min || Number(digits) > max)) return draft;
    return digits;
  };

  return (
    <div className="relative">
      <input
        aria-label={label}
        inputMode="numeric"
        pattern="[0-9]*"
        value={draft}
        onChange={(event) => setDraft(sanitize(event.target.value))}
        onBlur={() => {
          if (!draft) {
            setDraft(value);
            return;
          }
          onChange(draft.padStart(2, "0"));
        }}
        className={cn(inputClass, "pr-10 text-center tabular-nums")}
      />
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger
          aria-label={`Choose ${label.toLowerCase()}`}
          className="absolute inset-y-0 right-0 h-11 w-10 rounded-r-xl border-0 border-l border-input bg-transparent px-2 shadow-none focus-visible:ring-0 [&>svg]:size-4 [&>svg]:text-muted-foreground [&>svg]:opacity-100"
        />
        <SelectContent
          position="popper"
          align="end"
          sideOffset={4}
          collisionPadding={16}
          className="w-24 min-w-24 max-h-56 rounded-2xl border-border bg-card p-1.5 shadow-lg"
          style={{ maxHeight: "12rem" }}
        >
          {options.map((option) => (
            <SelectItem
              key={option}
              value={option}
              disabled={disabledValues?.has(option)}
              className="rounded-xl py-1.5 pl-8 pr-2 data-[state=checked]:bg-info-soft data-[state=checked]:font-semibold data-[state=checked]:text-primary [&>span:first-child]:left-2 [&>span:first-child]:right-auto"
            >
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function TimePicker({
  id,
  value,
  onChange,
  min,
  ariaLabel,
  className,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  ariaLabel: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const parts = parseTime(value || min || "");
  const minParts = parseTime(min || "");
  const minHour24 = (Number(minParts.hour) % 12) + (minParts.period === "PM" ? 12 : 0);
  const disabledHours = new Set(
    Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0")).filter(
      (hour) =>
        !!min &&
        `${String((Number(hour) % 12) + (parts.period === "PM" ? 12 : 0)).padStart(2, "0")}:${parts.minute}` <
          min,
    ),
  );
  const disabledMinutes = new Set(
    Array.from({ length: 60 }, (_, minute) => String(minute).padStart(2, "0")).filter(
      (minute) =>
        !!min &&
        (Number(parts.hour) % 12) + (parts.period === "PM" ? 12 : 0) === minHour24 &&
        Number(minute) < Number(minParts.minute),
    ),
  );
  const disabledPeriods = new Set<Period>(min && minHour24 >= 12 ? ["AM"] : []);
  const update = (next: Partial<TimeParts>) => {
    const nextParts = {
      hour: next.hour ?? parts.hour,
      minute: next.minute ?? parts.minute,
      period: next.period ?? parts.period,
    };
    onChange(to24Hour(nextParts.hour, nextParts.minute, nextParts.period));
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          aria-label={ariaLabel}
          className={cn(
            inputClass,
            "flex cursor-pointer items-center justify-between gap-2 text-left data-[state=open]:border-brand",
            className,
          )}
        >
          <span className={value ? "font-medium" : "text-muted-foreground/80"}>
            {value ? `${Number(parts.hour)}:${parts.minute} ${parts.period}` : "Select a time"}
          </span>
          <Clock3 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3">
        <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
          <label className="grid gap-1.5 text-xs text-muted-foreground">
            Hour
            <TimePartInput
              label="Hour"
              value={parts.hour}
              options={Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0"))}
              disabledValues={disabledHours}
              min={1}
              max={12}
              onChange={(hour) => update({ hour })}
            />
          </label>
          <label className="grid gap-1.5 text-xs text-muted-foreground">
            Minute
            <TimePartInput
              label="Minute"
              value={parts.minute}
              options={Array.from({ length: 60 }, (_, minute) => String(minute).padStart(2, "0"))}
              disabledValues={disabledMinutes}
              min={0}
              max={59}
              onChange={(minute) => update({ minute })}
            />
          </label>
          <label className="grid gap-1.5 text-xs text-muted-foreground">
            Period
            <TimePartSelect
              label="AM or PM"
              value={parts.period}
              options={["AM", "PM"]}
              disabledValues={disabledPeriods}
              triggerClassName="w-20"
              onChange={(period) => update({ period: period === "PM" ? "PM" : "AM" })}
            />
          </label>
        </div>
        <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 text-primary"
            disabled={!value}
            onClick={() => onChange("")}
          >
            Clear
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 text-primary"
            onClick={() => setOpen(false)}
          >
            Done
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
