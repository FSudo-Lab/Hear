import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Check, Pencil, Plus, X } from "lucide-react";
import { PageHeader, Panel } from "@/components/app-shell";
import { useRun } from "@/components/case/use-run";
import { inputClass } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { getApi, useHear, useSession } from "@/lib/hear";
import type { Category, RefItem, RefKind } from "@/lib/types";

export const Route = createFileRoute("/_app/options")({
  head: () => ({ meta: [{ title: "Report options — Hear" }] }),
  component: OptionsPage,
});

const KINDS: { kind: RefKind; label: string; hint: string }[] = [
  {
    kind: "categories",
    label: "Categories",
    hint: "What a report is about, with its subcategories. Reporters can also choose “Other”.",
  },
  {
    kind: "departments",
    label: "Departments",
    hint: "Where the incident happened and where people work.",
  },
  { kind: "locations", label: "Locations", hint: "Sites and offices reporters can pick from." },
  {
    kind: "sources",
    label: "How it is known",
    hint: "Answers to “How do you know about this?” on the report form.",
  },
  { kind: "positions", label: "Positions", hint: "Job titles used in profiles and on notices." },
];

function OptionsPage() {
  const { session } = useSession();
  const [kind, setKind] = useState<RefKind>("categories");
  const ref = useHear(["ref", "all"], (api) => api.getReferenceData(true));
  if (session!.user.role !== "admin")
    return (
      <>
        <PageHeader title="Report options" />
        <Panel>
          <p className="text-sm text-muted-foreground">
            Only the System Admin can change report options.
          </p>
        </Panel>
      </>
    );
  const meta = KINDS.find((k) => k.kind === kind)!;
  const items = (ref.data?.[kind] ?? []) as (RefItem | Category)[];

  return (
    <>
      <PageHeader
        title="Report options"
        description="Turned-off items disappear from forms but stay on old cases, so nothing is ever deleted."
      />
      <div
        data-tour-feature="options"
        role="tablist"
        className="no-scrollbar -mx-4 flex gap-1 overflow-x-auto px-4"
      >
        {KINDS.map((k) => (
          <Button
            key={k.kind}
            role="tab"
            aria-selected={kind === k.kind}
            size="sm"
            variant={kind === k.kind ? "default" : "secondary"}
            className="shrink-0 rounded-xl"
            onClick={() => setKind(k.kind)}
          >
            {k.label}
          </Button>
        ))}
      </div>
      <Panel title={meta.label}>
        <p className="-mt-2 mb-3 text-sm text-muted-foreground">{meta.hint}</p>
        <AddItem kind={kind} />
        {ref.isLoading ? (
          <div className="mt-3 h-24 animate-pulse rounded-xl bg-muted" />
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {items.map((it) => (
              <ItemRow key={it.id} kind={kind} item={it} />
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

function AddItem({ kind }: { kind: RefKind }) {
  const [name, setName] = useState("");
  const [subs, setSubs] = useState("");
  const { run, busy } = useRun();
  return (
    <form
      className="flex flex-col gap-2 rounded-xl bg-muted p-3 sm:flex-row"
      onSubmit={async (e) => {
        e.preventDefault();
        const subcategories = subs
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (
          await run(
            () =>
              getApi().saveRefItem(kind, {
                name,
                ...(kind === "categories" ? { subcategories } : {}),
              }),
            `"${name.trim()}" added.`,
          )
        ) {
          setName("");
          setSubs("");
        }
      }}
    >
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="New item name"
        aria-label="New item name"
        maxLength={60}
        className={cn(inputClass, "h-10 flex-1")}
      />
      {kind === "categories" && (
        <input
          value={subs}
          onChange={(e) => setSubs(e.target.value)}
          placeholder="Subcategories, separated by commas"
          aria-label="Subcategories"
          className={cn(inputClass, "h-10 flex-[1.4]")}
        />
      )}
      <Button type="submit" className="h-10 rounded-xl" disabled={busy || name.trim().length < 2}>
        <Plus className="h-4 w-4" />
        Add
      </Button>
    </form>
  );
}

function ItemRow({ kind, item }: { kind: RefKind; item: RefItem | Category }) {
  const isCat = "subcategories" in item;
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(item.name);
  const [subs, setSubs] = useState(isCat ? item.subcategories.join(", ") : "");
  const { run, busy } = useRun();

  async function save() {
    const subcategories = subs
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (
      await run(
        () =>
          getApi().saveRefItem(kind, { id: item.id, name, ...(isCat ? { subcategories } : {}) }),
        "Saved.",
      )
    )
      setEdit(false);
  }

  return (
    <li
      className={cn(
        "flex flex-col gap-2 py-3 sm:flex-row sm:items-center",
        !item.active && "opacity-60",
      )}
    >
      {edit ? (
        <div className="flex flex-1 flex-col gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Name"
            maxLength={60}
            className={cn(inputClass, "h-10")}
          />
          {isCat && (
            <input
              value={subs}
              onChange={(e) => setSubs(e.target.value)}
              aria-label="Subcategories, separated by commas"
              className={cn(inputClass, "h-10")}
            />
          )}
        </div>
      ) : (
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {item.name}
            {!item.active && (
              <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-semibold text-muted-foreground">
                Off
              </span>
            )}
          </p>
          {isCat && (
            <p className="mt-1 flex flex-wrap gap-1">
              {item.subcategories.map((s) => (
                <span
                  key={s}
                  className="rounded-md bg-secondary px-1.5 py-0.5 text-xs text-secondary-foreground"
                >
                  {s}
                </span>
              ))}
              <span className="rounded-md border border-dashed border-border px-1.5 py-0.5 text-xs text-muted-foreground">
                Other
              </span>
            </p>
          )}
        </div>
      )}
      <div className="flex items-center gap-2">
        {edit ? (
          <>
            <Button size="sm" className="rounded-xl" disabled={busy} onClick={() => void save()}>
              <Check className="h-4 w-4" />
              Save
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="rounded-xl"
              onClick={() => {
                setEdit(false);
                setName(item.name);
              }}
            >
              <X className="h-4 w-4" />
              Cancel
            </Button>
          </>
        ) : (
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            aria-label={`Edit ${item.name}`}
            onClick={() => setEdit(true)}
          >
            <Pencil className="h-4 w-4" />
          </Button>
        )}
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Switch
            checked={item.active}
            disabled={busy}
            onCheckedChange={(v) =>
              void run(
                () => getApi().setRefActive(kind, item.id, v),
                v ? `"${item.name}" turned on.` : `"${item.name}" turned off.`,
              )
            }
            aria-label={`${item.name} shown on forms`}
          />
          <span className="w-6">{item.active ? "On" : "Off"}</span>
        </label>
      </div>
    </li>
  );
}
