import type { Department, RefItem } from "./types";

type Places = { locations: RefItem[]; departments: Department[] };

/** "Head office, Makati · Finance": tells apart departments that share a name across locations. */
export function deptLabel(ref: Places, d: Department): string {
  const loc = ref.locations.find((l) => l.id === d.locationId);
  return loc ? `${loc.name} · ${d.name}` : d.name;
}

/** A department shows on forms only while it and its location are both on. */
export function isDeptUsable(ref: Places, d: Department): boolean {
  return d.active && ref.locations.some((l) => l.id === d.locationId && l.active);
}

/** Departments grouped under their location, in the locations' order. Empty groups are dropped. */
export function groupDepartments(
  ref: Places,
  keep: (d: Department) => boolean = () => true,
): { location: RefItem; departments: Department[] }[] {
  return ref.locations
    .map((location) => ({
      location,
      departments: ref.departments.filter((d) => d.locationId === location.id && keep(d)),
    }))
    .filter((g) => g.departments.length > 0);
}
