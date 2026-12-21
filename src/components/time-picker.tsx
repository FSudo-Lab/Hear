import { Clock3 } from "lucide-react";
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

type TimeParts = {
  hour: string;
  minute: string;
  period: "AM" | "PM";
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

function to24Hour(hour: string, minute: string, period: "AM" | "PM") {
  const hour12 = Number(hour) % 12;
  const hour24 = hour12 + (period === "PM" ? 12 : 0);
  return `${String(hour24).padStart(2, "0")}:${minute}`;
}

function TimePartSelect({
  label,
  value,
  options,
  onChange,
  triggerClassName,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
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
        align="start"
        className="w-[var(--radix-select-trigger-width)] min-w-[var(--radix-select-trigger-width)] max-h-56 rounded-2xl border-border bg-card p-1.5 shadow-lg [&>div:first-child>svg]:translate-x-[0.6875rem] [&>div:last-child>svg]:translate-x-[0.6875rem]"
      >
        {options.map((option) => (
          <SelectItem
            key={option}
            value={option}
            className="rounded-xl py-1.5 pl-8 pr-2 data-[state=checked]:bg-info-soft data-[state=checked]:font-semibold data-[state=checked]:text-primary [&>span:first-child]:left-2 [&>span:first-child]:right-auto"
          >
            {option}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function TimePicker({
  id,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
}) {
  const parts = parseTime(value);
  const update = (next: Partial<TimeParts>) => {
    onChange(
      to24Hour(next.hour ?? parts.hour, next.minute ?? parts.minute, next.period ?? parts.period),
    );
  };

  return (
    <Popover>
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
            <TimePartSelect
              label="Hour"
              value={parts.hour}
              options={Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0"))}
              onChange={(hour) => update({ hour })}
            />
          </label>
          <label className="grid gap-1.5 text-xs text-muted-foreground">
            Minute
            <TimePartSelect
              label="Minute"
              value={parts.minute}
              options={Array.from({ length: 60 }, (_, minute) => String(minute).padStart(2, "0"))}
              onChange={(minute) => update({ minute })}
            />
          </label>
          <label className="grid gap-1.5 text-xs text-muted-foreground">
            Period
            <TimePartSelect
              label="AM or PM"
              value={parts.period}
              options={["AM", "PM"]}
              onChange={(period) => update({ period: period === "PM" ? "PM" : "AM" })}
              triggerClassName="w-[5.5rem]"
            />
          </label>
        </div>
      </PopoverContent>
    </Popover>
  );
}
