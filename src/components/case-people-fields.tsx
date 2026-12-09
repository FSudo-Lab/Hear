import { Plus, Trash2 } from "lucide-react";
import { Combobox, type ComboOption } from "@/components/combobox";
import { Field, inputClass } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { CASE_PERSON_ROLE_LABEL, type CasePerson } from "@/lib/types";

export type CasePersonDraft = Omit<CasePerson, "role"> & {
  key: string;
  role: CasePerson["role"] | "";
};

export function CasePeopleFields({
  value,
  onChange,
  options,
  showErrors,
}: {
  value: CasePersonDraft[];
  onChange: (people: CasePersonDraft[]) => void;
  options: ComboOption[];
  showErrors: boolean;
}) {
  const update = (key: string, patch: Partial<CasePersonDraft>) =>
    onChange(value.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  return (
    <section className="space-y-3" aria-labelledby="case-people-title">
      <div>
        <h3 id="case-people-title" className="text-sm font-semibold">
          People in this case <span className="font-normal text-muted-foreground">(optional)</span>
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Add witnesses, affected people, or others who took part. You can submit without adding
          anyone.
        </p>
      </div>
      {value.map((p, index) => (
        <div key={p.key} className="space-y-3 rounded-xl border border-border p-4">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold">Person {index + 1}</h4>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11 shrink-0"
              aria-label={`Remove person ${index + 1}`}
              onClick={() => onChange(value.filter((x) => x.key !== p.key))}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
          <Field
            label="Name *"
            htmlFor={`person-${p.key}`}
            error={showErrors && !p.name.trim() ? "Enter or choose a name." : null}
          >
            {p.employeeId === null ? (
              <div className="space-y-1">
                <input
                  id={`person-${p.key}`}
                  className={inputClass}
                  value={p.name}
                  placeholder="Enter the person's name"
                  aria-invalid={(showErrors && !p.name.trim()) || undefined}
                  onChange={(e) => update(p.key, { name: e.target.value })}
                />
                <Button
                  type="button"
                  variant="link"
                  className="min-h-11 px-0"
                  onClick={() => update(p.key, { employeeId: "", name: "" })}
                >
                  Choose from employee list
                </Button>
              </div>
            ) : (
              <Combobox
                id={`person-${p.key}`}
                value={p.employeeId}
                invalid={showErrors && !p.name.trim()}
                placeholder="Choose an employee"
                searchPlaceholder="Search name or employee ID…"
                options={options.filter(
                  (o) =>
                    !value.some((other) => other.key !== p.key && other.employeeId === o.value),
                )}
                onChange={(id) =>
                  update(p.key, {
                    employeeId: id,
                    name: options.find((o) => o.value === id)?.label ?? "",
                  })
                }
                footer={
                  <div className="border-t border-border p-2">
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-11 w-full justify-start text-primary"
                      onClick={() => update(p.key, { employeeId: null, name: "" })}
                    >
                      Not an employee? Enter a name
                    </Button>
                  </div>
                }
              />
            )}
          </Field>
          <Field
            label="Role in this case *"
            htmlFor={`role-${p.key}`}
            error={showErrors && !p.role ? "Choose their role." : null}
          >
            <Combobox
              id={`role-${p.key}`}
              value={p.role}
              placeholder="Choose a role"
              invalid={showErrors && !p.role}
              options={Object.entries(CASE_PERSON_ROLE_LABEL).map(([value, label]) => ({
                value,
                label,
              }))}
              onChange={(role) =>
                update(p.key, { role: role as CasePerson["role"], roleOther: "" })
              }
            />
          </Field>
          {p.role === "other" && (
            <Field
              label="Describe their role *"
              htmlFor={`role-other-${p.key}`}
              error={showErrors && !p.roleOther.trim() ? "Describe their role." : null}
            >
              <input
                id={`role-other-${p.key}`}
                className={inputClass}
                value={p.roleOther}
                placeholder="e.g. Supervisor on duty"
                aria-invalid={(showErrors && !p.roleOther.trim()) || undefined}
                onChange={(e) => update(p.key, { roleOther: e.target.value })}
              />
            </Field>
          )}
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        onClick={() =>
          onChange([
            ...value,
            { key: crypto.randomUUID(), employeeId: "", name: "", role: "", roleOther: "" },
          ])
        }
      >
        <Plus className="size-4" />
        Add person
      </Button>
    </section>
  );
}
