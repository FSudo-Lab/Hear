import { deptLabel, groupDepartments, isDeptUsable } from "@/lib/departments";
import { useHear } from "@/lib/hear";
import { cn } from "@/lib/utils";
import { inputClass } from "@/components/form-bits";

/**
 * Department picker for profiles and accounts: grouped by location and labelled
 * "Location · Department" so same-named departments at different sites stay apart.
 * A turned-off department already saved on the person stays visible so it is not lost.
 */
export function DepartmentSelect({
  id,
  value,
  onChange,
  noneLabel = "None",
}: {
  id: string;
  value: string;
  onChange: (id: string) => void;
  noneLabel?: string;
}) {
  const ref = useHear(["ref", "all"], (api) => api.getReferenceData(true));
  const data = ref.data;
  const groups = data ? groupDepartments(data, (d) => d.id === value || isDeptUsable(data, d)) : [];
  return (
    <select
      id={id}
      className={cn(inputClass, "hear-select")}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{noneLabel}</option>
      {groups.map(({ location, departments }) => (
        <optgroup key={location.id} label={location.name}>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {deptLabel(data!, d)}
              {isDeptUsable(data!, d) ? "" : " (turned off)"}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/** Shows a department id as "Location · Department". */
export function DepartmentName({ id }: { id: string | null }) {
  const ref = useHear(["ref", "all"], (api) => api.getReferenceData(true));
  const d = id ? ref.data?.departments.find((x) => x.id === id) : undefined;
  return <>{d && ref.data ? deptLabel(ref.data, d) : "—"}</>;
}
