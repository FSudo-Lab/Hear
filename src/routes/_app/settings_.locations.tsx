import { createFileRoute, Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Check, ChevronLeft, Pencil, Plus, X } from "lucide-react";
import { PageHeader, Panel } from "@/components/app-shell";
import { useRun } from "@/components/case/use-run";
import { inputClass } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { getApi, useHear, useSession } from "@/lib/hear";
import type { RefItem } from "@/lib/types";

/** Reached from Settings; kept as its own page so Settings stays short. */
export const Route = createFileRoute("/_app/settings_/locations")({
  head: () => ({ meta: [{ title: "Locations & Departments — Hear" }] }),
  component: LocationsPage,
});

/** HR only: the locations reporters pick from, and the independent department list. */
function LocationsPage() {
  const { session } = useSession();
  if (session!.user.role !== "hr")
    return (
      <>
        <PageHeader title="Locations & Departments" />
        <Panel>
          <p className="text-sm text-muted-foreground">
            Only HR can manage locations and departments.
          </p>
        </Panel>
      </>
    );

  return (
    <>
      <Link to="/settings" className="inline-flex items-center text-sm text-primary">
        <ChevronLeft className="size-4" />
        Settings
      </Link>
      <PageHeader title="Locations & Departments" />
      <PlaceList kind="locations" />
      <PlaceList kind="departments" />
    </>
  );
}

function PlaceList({ kind }: { kind: "locations" | "departments" }) {
  const ref = useHear(["ref", "all"], (api) => api.getReferenceData(true));
  const items = ref.data?.[kind] ?? [];
  const [query, setQuery] = useState("");
  const { run } = useRun();
  const noun = kind === "locations" ? "location" : "department";
  const filtered = items.filter((item) =>
    item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Panel title={kind === "locations" ? "Locations" : "Departments"}>
      <PlaceNameForm
        label={`New ${noun} name`}
        placeholder={`New ${noun} name`}
        submitLabel={`Add ${noun}`}
        validate={(name) => placeNameError(name, items, noun)}
        onSave={(name) => run(() => getApi().saveRefItem(kind, { name }), "Added.")}
      />
      {items.length > 0 && (
        <input
          type="search"
          className={cn(inputClass, "mt-3")}
          aria-label={`Search ${kind}`}
          placeholder={`Search ${kind}`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {ref.isError ? (
        <p>Could not load {kind}.</p>
      ) : ref.isLoading ? (
        <p>Loading?</p>
      ) : items.length === 0 ? (
        <p>No {kind} yet</p>
      ) : filtered.length === 0 ? (
        <p>No matches.</p>
      ) : (
        <ul className="divide-y">
          {filtered.map((item) => (
            <PlaceRow
              key={item.id}
              item={item}
              kind={kind}
              others={items.filter((other) => other.id !== item.id)}
              highlight={query.trim()}
            />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  const i = query ? text.toLowerCase().indexOf(query) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-sm bg-info-soft px-0.5 text-foreground">
        {text.slice(i, i + query.length)}
      </mark>
      {text.slice(i + query.length)}
    </>
  );
}

const tidy = (name: string) => name.trim().replace(/\s+/g, " ");

/**
 * Why a location or department name cannot be saved, or null when it can. Turned-off names remain reserved.
 */
function placeNameError(
  name: string,
  peers: RefItem[],
  what: "location" | "department",
): string | null {
  const clean = tidy(name);
  if (!clean) return `Enter a ${what} name.`;
  const same = peers.find((p) => p.name.toLowerCase() === clean.toLowerCase());
  return same ? `"${same.name}" already exists.` : null;
}

/** One-line name field used to add or rename a location or department. */
function PlaceNameForm({
  initial = "",
  label,
  placeholder,
  submitLabel,
  validate,
  onSave,
  onCancel,
}: {
  initial?: string;
  label: string;
  placeholder?: string;
  submitLabel: string;
  validate: (name: string) => string | null;
  onSave: (name: string) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(initial);
  const [touched, setTouched] = useState(initial !== "");
  const [saving, setSaving] = useState(false);
  const error = validate(name);
  const errorId = useId();
  return (
    <form
      noValidate
      className="flex-1"
      onSubmit={async (e) => {
        e.preventDefault();
        setTouched(true);
        if (error || saving) return;
        if (tidy(name) === initial) return onCancel?.();
        setSaving(true);
        const ok = await onSave(tidy(name));
        setSaving(false);
        if (ok) {
          setName(initial);
          setTouched(false);
        }
      }}
    >
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          autoFocus={!!onCancel}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setTouched(true);
          }}
          onKeyDown={(e) => e.key === "Escape" && onCancel?.()}
          placeholder={placeholder}
          aria-label={label}
          aria-invalid={touched && !!error}
          aria-describedby={touched && error ? errorId : undefined}
          maxLength={60}
          className={cn(inputClass, "h-10 flex-1", touched && error && "border-destructive")}
        />
        <div className="flex gap-2">
          <Button type="submit" size="sm" className="h-10 flex-1 rounded-xl" disabled={saving}>
            {onCancel ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {submitLabel}
          </Button>
          {onCancel && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-10 rounded-xl"
              onClick={onCancel}
            >
              <X className="h-4 w-4" />
              Cancel
            </Button>
          )}
        </div>
      </div>
      {touched && error && (
        <p id={errorId} role="alert" className="mt-1.5 text-xs font-medium text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

function OffBadge() {
  return (
    <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground">
      Off
    </span>
  );
}

function PlaceRow({
  item,
  kind,
  others,
  highlight,
}: {
  item: RefItem;
  kind: "locations" | "departments";
  others: RefItem[];
  highlight: string;
}) {
  const [renaming, setRenaming] = useState(false);
  const { run, busy } = useRun();
  return (
    <li className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center">
      {renaming ? (
        <PlaceNameForm
          initial={item.name}
          label={`New name for ${item.name}`}
          submitLabel="Save"
          validate={(n) =>
            placeNameError(n, others, kind === "locations" ? "location" : "department")
          }
          onSave={async (name) => {
            const ok = await run(
              () => getApi().saveRefItem(kind, { id: item.id, name }),
              "Renamed.",
            );
            if (ok) setRenaming(false);
            return ok;
          }}
          onCancel={() => setRenaming(false)}
        />
      ) : (
        <p
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 pl-6 text-sm",
            !item.active && "opacity-60",
          )}
        >
          <span className="truncate">
            <Highlight text={item.name} query={highlight} />
          </span>
          {!item.active && <OffBadge />}
        </p>
      )}
      {!renaming && (
        <div className="flex items-center gap-2 pl-6 sm:pl-0">
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            aria-label={`Rename ${item.name}`}
            onClick={() => setRenaming(true)}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Switch
              checked={item.active}
              disabled={busy}
              onCheckedChange={(on) =>
                void run(
                  () => getApi().setRefActive(kind, item.id, on),
                  on ? `"${item.name}" turned on.` : `"${item.name}" turned off.`,
                )
              }
              aria-label={`${item.name} shown on forms`}
            />
            <span className="w-6">{item.active ? "On" : "Off"}</span>
          </label>
        </div>
      )}
    </li>
  );
}
