import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type ComboOption = {
  value: string;
  label: string;
  detail?: string;
  keywords?: string;
  disabled?: boolean;
  /** Options sharing a group are listed under that heading, in first-seen order. */
  group?: string;
};

function byGroup(options: ComboOption[]) {
  const groups = new Map<string, ComboOption[]>();
  for (const o of options) {
    const k = o.group ?? "";
    groups.set(k, [...(groups.get(k) ?? []), o]);
  }
  return [...groups];
}

/**
 * The menu is portaled, so it stays on screen while the page moves and can cover the header.
 * Close it once its field has scrolled away. Scrolling inside the menu itself does not count.
 */
function useCloseOnScrollAway(open: boolean, setOpen: (open: boolean) => void) {
  const anchorRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const anchor = anchorRef.current;
    if (!anchor) return;
    const origin = anchor.getBoundingClientRect().top;
    const onScroll = (event: Event) => {
      const node = event.target;
      if (node instanceof Element && node.closest("[data-radix-popper-content-wrapper]")) return;
      if (Math.abs(anchor.getBoundingClientRect().top - origin) > 12) setOpen(false);
    };
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, [open, setOpen]);
  return anchorRef;
}

const triggerClass =
  "flex min-h-11 min-w-0 w-full items-center gap-2 rounded-xl border border-input bg-card px-3 py-2 text-left text-sm outline-none transition-shadow focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/25 data-[state=open]:border-brand disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground";

function OptionRow({ o, selected }: { o: ComboOption; selected: boolean }) {
  return (
    <>
      <Check
        className={cn("size-4 shrink-0 text-primary", selected ? "opacity-100" : "opacity-0")}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{o.label}</span>
        {o.detail && (
          <span className="block truncate text-xs text-muted-foreground">{o.detail}</span>
        )}
      </span>
    </>
  );
}

/** Searchable single-choice list. */
export function Combobox({
  id,
  value,
  onChange,
  options,
  placeholder,
  searchPlaceholder,
  empty = "No match.",
  invalid,
  disabled = false,
  footer,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  options: ComboOption[];
  placeholder: string;
  searchPlaceholder?: string;
  empty?: string;
  invalid?: boolean;
  disabled?: boolean;
  footer?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const anchorRef = useCloseOnScrollAway(open, setOpen);
  const sel = options.find((o) => o.value === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          ref={anchorRef}
          id={id}
          type="button"
          role="combobox"
          disabled={disabled}
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          className={cn(triggerClass, invalid && "border-destructive")}
        >
          {sel ? (
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{sel.label}</span>
              {sel.detail && (
                <span className="block truncate text-xs text-muted-foreground">{sel.detail}</span>
              )}
            </span>
          ) : (
            <span className="flex-1 text-muted-foreground/80">{placeholder}</span>
          )}
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[var(--radix-popover-trigger-width)] min-w-[min(16rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] p-0"
      >
        <Command
          filter={(v, search, kw) =>
            `${v} ${kw?.join(" ") ?? ""}`.toLowerCase().includes(search.toLowerCase()) ? 1 : 0
          }
        >
          <CommandInput placeholder={searchPlaceholder ?? "Search…"} className="h-11" />
          <CommandList>
            <CommandEmpty>{empty}</CommandEmpty>
            {byGroup(options).map(([group, items]) => (
              <CommandGroup key={group} {...(group ? { heading: group } : {})}>
                {items.map((o) => (
                  <CommandItem
                    key={o.value}
                    value={o.value}
                    keywords={[o.label, o.detail ?? "", o.keywords ?? "", o.group ?? ""]}
                    disabled={o.disabled ?? false}
                    onSelect={() => {
                      onChange(o.value);
                      setOpen(false);
                    }}
                    className="gap-2 py-2"
                  >
                    <OptionRow o={o} selected={o.value === value} />
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
          {footer}
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Searchable multi-choice list shown as removable chips. */
export function MultiCombobox({
  id,
  values,
  onChange,
  options,
  placeholder,
  searchPlaceholder,
}: {
  id?: string;
  values: string[];
  onChange: (v: string[]) => void;
  options: ComboOption[];
  placeholder: string;
  searchPlaceholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const anchorRef = useCloseOnScrollAway(open, setOpen);
  const toggle = (v: string) =>
    onChange(values.includes(v) ? values.filter((x) => x !== v) : [...values, v]);
  const chosen = values
    .map((v) => options.find((o) => o.value === v))
    .filter((o): o is ComboOption => !!o);
  return (
    <div className="space-y-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            ref={anchorRef}
            id={id}
            type="button"
            role="combobox"
            aria-expanded={open}
            className={triggerClass}
          >
            <span className="flex-1 text-muted-foreground/80">
              {chosen.length ? `${chosen.length} selected — add more` : placeholder}
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-[var(--radix-popover-trigger-width)] min-w-[min(16rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] p-0"
        >
          <Command
            filter={(v, search, kw) =>
              `${v} ${kw?.join(" ") ?? ""}`.toLowerCase().includes(search.toLowerCase()) ? 1 : 0
            }
          >
            <CommandInput placeholder={searchPlaceholder ?? "Search…"} className="h-11" />
            <CommandList>
              <CommandEmpty>No match.</CommandEmpty>
              <CommandGroup>
                {options.map((o) => (
                  <CommandItem
                    key={o.value}
                    value={o.value}
                    keywords={[o.label, o.detail ?? ""]}
                    disabled={o.disabled ?? false}
                    onSelect={() => toggle(o.value)}
                    className="gap-2 py-2"
                  >
                    <OptionRow o={o} selected={values.includes(o.value)} />
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {chosen.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {chosen.map((o) => (
            <li
              key={o.value}
              className="inline-flex items-center gap-1 rounded-full bg-secondary py-1 pl-3 pr-1 text-xs font-semibold text-secondary-foreground"
            >
              {o.label}
              <button
                type="button"
                onClick={() => toggle(o.value)}
                aria-label={`Remove ${o.label}`}
                className="flex size-5 items-center justify-center rounded-full hover:bg-card"
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
