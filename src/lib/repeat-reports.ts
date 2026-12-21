import type { CaseSummary } from "./types";

/**
 * People named in more than one report, most reported first (Hear revisions #20).
 * Rejected reports don't count.
 */
export function repeatReported(cases: CaseSummary[], min = 2) {
  const counts = new Map<string, { name: string; reports: number; open: number }>();
  for (const c of cases) {
    if (!c.accusedName || c.status === "rejected") continue;
    const row = counts.get(c.accusedName) ?? { name: c.accusedName, reports: 0, open: 0 };
    row.reports += 1;
    if (c.status !== "closed") row.open += 1;
    counts.set(c.accusedName, row);
  }
  return [...counts.values()]
    .filter((r) => r.reports >= min)
    .sort((a, b) => b.reports - a.reports || a.name.localeCompare(b.name));
}
