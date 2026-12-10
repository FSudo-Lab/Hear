import { createFileRoute, Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { Check, ChevronLeft, ChevronRight, MapPin, Pencil, Plus, Search, X } from "lucide-react";
import { PageHeader, Panel } from "@/components/app-shell";
import { ConfirmationContent } from "@/components/confirm";
import { useRun } from "@/components/case/use-run";
import { inputClass } from "@/components/form-bits";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { getApi, useHear, useSession } from "@/lib/hear";
import type { Department, RefItem } from "@/lib/types";

/** Reached from Settings; kept as its own page so Settings stays short. */
export const Route = createFileRoute("/_app/settings_/locations")({
  head: () => ({ meta: [{ title: "Locations & Departments — Hear" }] }),
  component: LocationsPage,
});

/** HR only: the locations reporters pick from, each with the departments that exist there. */
function LocationsPage() {
  const { session } = useSession();
  const ref = useHear(["ref", "all"], (api) => api.getReferenceData(true));
  const locations = ref.data?.locations ?? [];
  const departments = ref.data?.departments ?? [];
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const { run } = useRun();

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

  const q = tidy(query).toLowerCase();
  // A location matches by its own name or by one of its departments; the latter opens it.
  const matches = locations
    .map((loc) => {
      const deps = departments.filter((d) => d.locationId === loc.id);
      const byName = !q || loc.name.toLowerCase().includes(q);
      const byDept = !!q && deps.some((d) => d.name.toLowerCase().includes(q));
      return { loc, deps, show: byName || byDept, openForSearch: byDept && !byName };
    })
    .filter((m) => m.show);

  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <>
      <Link
        to="/settings"
        className="-mb-2 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
      >
        <ChevronLeft className="h-4 w-4" />
        Settings
      </Link>
      <PageHeader
        title="Locations & Departments"
        description="Reporters choose a location first, then one of its departments. Turned-off items leave the forms but stay on old reports. Nothing is deleted."
      />
      <Panel>
        <div className="rounded-xl bg-muted p-3">
          <PlaceNameForm
            label="New location name"
            placeholder="New location, e.g. Makati head office"
            submitLabel="Add location"
            validate={(n) => placeNameError(n, locations, "location", false)}
            onSave={(name) =>
              run(() => getApi().saveRefItem("locations", { name }), `"${name}" added.`)
            }
          />
        </div>
        {locations.length > 0 && (
          <div className="relative mt-4">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search locations or departments"
              aria-label="Search locations or departments"
              className={cn(inputClass, "h-10 pl-9")}
            />
          </div>
        )}
        {ref.isLoading ? (
          <div className="mt-3 h-24 animate-pulse rounded-xl bg-muted" />
        ) : locations.length === 0 ? (
          <div className="mt-3 flex flex-col items-center rounded-xl border border-dashed border-border px-4 py-6 text-center">
            <MapPin className="h-5 w-5 text-primary" />
            <p className="mt-2 text-sm font-medium">No locations yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Reporters can&apos;t pick a location until you add one.
            </p>
          </div>
        ) : matches.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            No location or department matches &ldquo;{tidy(query)}&rdquo;.
          </p>
        ) : (
          <>
            <p className="mt-3 text-xs text-muted-foreground" aria-live="polite">
              {q
                ? `${matches.length} of ${locations.length} locations`
                : `${locations.length} ${locations.length === 1 ? "location" : "locations"}`}
            </p>
            <ul className="mt-2 space-y-2">
              {matches.map(({ loc, deps, openForSearch }) => (
                <LocationCard
                  key={loc.id}
                  loc={loc}
                  others={locations.filter((o) => o.id !== loc.id)}
                  departments={deps}
                  expanded={open.has(loc.id) || openForSearch}
                  onToggle={() => toggle(loc.id)}
                  highlight={q}
                />
              ))}
            </ul>
          </>
        )}
      </Panel>
    </>
  );
}

function LocationCard({
  loc,
  others,
  departments,
  expanded,
  onToggle,
  highlight,
}: {
  loc: RefItem;
  others: RefItem[];
  departments: Department[];
  expanded: boolean;
  onToggle: () => void;
  highlight: string;
}) {
  const [renaming, setRenaming] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const { run, busy } = useRun();
  const shown = departments.filter((d) => d.active).length;
  const panelId = useId();

  function setActive(active: boolean) {
    void run(
      () => getApi().setRefActive("locations", loc.id, active),
      active ? `"${loc.name}" turned on.` : `"${loc.name}" turned off.`,
    );
  }

  return (
    <li className={cn("rounded-xl border border-border bg-card", !loc.active && "bg-muted/40")}>
      <AlertDialog open={confirmOff} onOpenChange={setConfirmOff}>
        <ConfirmationContent
          title={`Turn off "${loc.name}"?`}
          summary={`It and its ${departments.length === 1 ? "department" : `${departments.length} departments`} will no longer appear on the report form or other pickers. Reports that already use them keep them. You can turn it back on any time.`}
          confirmLabel="Turn off location"
          tone="danger"
          onConfirm={() => setActive(false)}
        />
      </AlertDialog>
      <div className="flex flex-col gap-2 p-2 sm:flex-row sm:items-center">
        {renaming ? (
          <div className="flex-1 p-1">
            <PlaceNameForm
              initial={loc.name}
              label={`New name for ${loc.name}`}
              submitLabel="Save"
              validate={(n) => placeNameError(n, others, "location", true)}
              onSave={async (name) => {
                const ok = await run(
                  () => getApi().saveRefItem("locations", { id: loc.id, name }),
                  "Location renamed.",
                );
                if (ok) setRenaming(false);
                return ok;
              }}
              onCancel={() => setRenaming(false)}
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-controls={panelId}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left transition hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand/25"
          >
            <ChevronRight
              className={cn(
                "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
                expanded && "rotate-90",
              )}
            />
            <MapPin className="h-4 w-4 shrink-0 text-primary" />
            <span className={cn("truncate font-semibold", !loc.active && "opacity-60")}>
              <Highlight text={loc.name} query={highlight} />
            </span>
            {!loc.active && <OffBadge />}
            <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground">
              {shown} {shown === 1 ? "department" : "departments"}
            </span>
          </button>
        )}
        {!renaming && (
          <div className="flex items-center gap-2 pl-8 sm:pl-0">
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              aria-label={`Rename ${loc.name}`}
              onClick={() => setRenaming(true)}
            >
              <Pencil className="h-4 w-4" />
            </Button>
            <label className="flex items-center gap-2 pr-1 text-xs text-muted-foreground">
              <Switch
                checked={loc.active}
                disabled={busy}
                onCheckedChange={(on) => (on ? setActive(true) : setConfirmOff(true))}
                aria-label={`${loc.name} shown on forms`}
              />
              <span className="w-6">{loc.active ? "On" : "Off"}</span>
            </label>
          </div>
        )}
      </div>
      {expanded && (
        <div id={panelId} className="border-t border-border px-3 pb-3">
          {!loc.active && (
            <p className="pt-3 text-xs text-muted-foreground">
              This location is off, so none of its departments appear on forms.
            </p>
          )}
          {departments.length === 0 ? (
            !adding && (
              <div className="flex flex-col items-start gap-2 pt-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-muted-foreground">No departments yet</p>
                <Button
                  size="sm"
                  variant="secondary"
                  className="rounded-xl"
                  onClick={() => setAdding(true)}
                >
                  <Plus className="h-4 w-4" />
                  Add department
                </Button>
              </div>
            )
          ) : (
            <ul className="divide-y divide-border">
              {departments.map((d) => (
                <DepartmentRow
                  key={d.id}
                  dep={d}
                  others={departments.filter((o) => o.id !== d.id)}
                  highlight={highlight}
                />
              ))}
            </ul>
          )}
          {adding ? (
            <div className="pt-3">
              <PlaceNameForm
                label={`New department at ${loc.name}`}
                placeholder="Department name, e.g. Finance"
                submitLabel="Add"
                validate={(n) => placeNameError(n, departments, "department", false)}
                onSave={async (name) => {
                  const ok = await run(
                    () => getApi().saveRefItem("departments", { name, locationId: loc.id }),
                    `"${name}" added to ${loc.name}.`,
                  );
                  if (ok) setAdding(false);
                  return ok;
                }}
                onCancel={() => setAdding(false)}
              />
            </div>
          ) : (
            departments.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                className="mt-1 rounded-xl text-primary"
                onClick={() => setAdding(true)}
              >
                <Plus className="h-4 w-4" />
                Add department
              </Button>
            )
          )}
        </div>
      )}
    </li>
  );
}

/** Marks the part of a name that matches the search. */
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
 * Why a location or department name cannot be saved, or null when it can. When adding, a
 * turned-off item with the same name is fine: the server turns it back on.
 */
function placeNameError(
  name: string,
  peers: RefItem[],
  what: "location" | "department",
  renaming: boolean,
): string | null {
  const clean = tidy(name);
  if (!clean) return `Enter a ${what} name.`;
  const same = peers.find((p) => p.name.toLowerCase() === clean.toLowerCase());
  if (!same || (!renaming && !same.active)) return null;
  const where = what === "department" ? " at this location" : "";
  return same.active
    ? `"${clean}" already exists${where}.`
    : `"${same.name}" already exists${where} but is turned off.`;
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

function DepartmentRow({
  dep,
  others,
  highlight,
}: {
  dep: Department;
  others: Department[];
  highlight: string;
}) {
  const [renaming, setRenaming] = useState(false);
  const { run, busy } = useRun();
  return (
    <li className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center">
      {renaming ? (
        <PlaceNameForm
          initial={dep.name}
          label={`New name for ${dep.name}`}
          submitLabel="Save"
          validate={(n) => placeNameError(n, others, "department", true)}
          onSave={async (name) => {
            const ok = await run(
              () => getApi().saveRefItem("departments", { id: dep.id, name }),
              "Department renamed.",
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
            !dep.active && "opacity-60",
          )}
        >
          <span className="truncate">
            <Highlight text={dep.name} query={highlight} />
          </span>
          {!dep.active && <OffBadge />}
        </p>
      )}
      {!renaming && (
        <div className="flex items-center gap-2 pl-6 sm:pl-0">
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            aria-label={`Rename ${dep.name}`}
            onClick={() => setRenaming(true)}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Switch
              checked={dep.active}
              disabled={busy}
              onCheckedChange={(on) =>
                void run(
                  () => getApi().setRefActive("departments", dep.id, on),
                  on ? `"${dep.name}" turned on.` : `"${dep.name}" turned off.`,
                )
              }
              aria-label={`${dep.name} shown on forms`}
            />
            <span className="w-6">{dep.active ? "On" : "Off"}</span>
          </label>
        </div>
      )}
    </li>
  );
}
