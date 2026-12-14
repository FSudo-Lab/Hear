import { useHear } from "@/lib/hear";
import { cn } from "@/lib/utils";
import { inputClass } from "@/components/form-bits";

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
  return (
    <select
      id={id}
      className={cn(inputClass, "hear-select")}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{noneLabel}</option>
      {data?.departments
        .filter((d) => d.active || d.id === value)
        .map((d) => (
          <option key={d.id} value={d.id} disabled={!d.active}>
            {d.name}
            {d.active ? "" : " (turned off)"}
          </option>
        ))}
    </select>
  );
}

export function DepartmentName({ id }: { id: string | null }) {
  const ref = useHear(["ref", "all"], (api) => api.getReferenceData(true));
  const d = id ? ref.data?.departments.find((x) => x.id === id) : undefined;
  return <>{d?.name ?? "—"}</>;
}
