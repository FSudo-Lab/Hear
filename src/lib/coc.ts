/** Code of Conduct rules shared by the editor (live hints) and the backend (publish check). */
import { cocDepth, type CocSection } from "./types";

export const COC_NUMBER = /^\d{1,3}(\.\d{1,3}){0,3}$/;

const parentOf = (n: string) => n.split(".").slice(0, -1).join(".");

/** Compares "1.10" and "1.2" as numbers, not text. */
export function compareCocNumbers(a: string, b: string) {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? -1) - (y[i] ?? -1);
    if (d) return d;
  }
  return 0;
}

/** What is wrong with each section, by id. Empty when the draft can be published. */
export function cocIssues(sections: Pick<CocSection, "id" | "number" | "title" | "content">[]) {
  const issues = new Map<string, string>();
  const seen = new Set<string>();
  const add = (id: string, msg: string) => {
    if (!issues.has(id)) issues.set(id, msg);
  };
  sections.forEach((s, i) => {
    const n = s.number.trim();
    if (!n) add(s.id, "Add a section number.");
    else if (!COC_NUMBER.test(n)) add(s.id, "Use a number like 2 or 2.1.");
    else if (seen.has(n)) add(s.id, `Another section is already numbered ${n}.`);
    else {
      const parent = parentOf(n);
      if (parent) {
        // The nearest section above that is one level up must be this one's parent.
        let j = i - 1;
        while (j >= 0 && cocDepth(sections[j]!.number.trim()) >= cocDepth(n)) j--;
        if (j < 0 || sections[j]!.number.trim() !== parent)
          add(
            s.id,
            `Section ${n} must sit under section ${parent}. Add ${parent} or move this up.`,
          );
      }
    }
    seen.add(n);
    if (!s.title.trim()) add(s.id, "Add a title.");
    const hasChild = sections[i + 1]?.number.trim().startsWith(`${n}.`) ?? false;
    if (!s.content.trim() && !hasChild) add(s.id, "Add the section text.");
  });
  return issues;
}

export function cocPublishProblem(sections: Parameters<typeof cocIssues>[0]): string | null {
  if (!sections.length) return "Add at least one section before publishing.";
  const issues = cocIssues(sections);
  const first = sections.find((s) => issues.has(s.id));
  if (!first) return null;
  const label = first.number.trim() ? `Section ${first.number.trim()}` : "A section";
  return `${label}: ${issues.get(first.id)} ${issues.size > 1 ? `(${issues.size} sections need fixing.)` : ""}`.trim();
}

/** Keeps each section's depth and order, and rewrites numbers to 1, 1.1, 1.2, 2 … */
export function renumberCoc<T extends Pick<CocSection, "number">>(sections: T[]): T[] {
  const counters: number[] = [];
  return sections.map((s) => {
    const depth = Math.min(cocDepth(s.number.trim() || "1"), counters.length);
    counters.length = depth + 1;
    counters[depth] = (counters[depth] ?? 0) + 1;
    return { ...s, number: counters.join(".") };
  });
}

/** Orders sections by number, so each subsection follows its parent. */
export function sortCoc<T extends Pick<CocSection, "number">>(sections: T[]): T[] {
  return [...sections].sort((a, b) => compareCocNumbers(a.number.trim(), b.number.trim()));
}

/** The number a new subsection under `parent` should get. */
export function nextChildNumber(sections: Pick<CocSection, "number">[], parent: string) {
  const kids = sections
    .map((s) => s.number.trim())
    .filter((n) => parentOf(n) === parent)
    .map((n) => Number(n.split(".").pop()));
  return `${parent}.${(kids.length ? Math.max(...kids) : 0) + 1}`;
}

/** The number a new top-level section should get. */
export function nextTopNumber(sections: Pick<CocSection, "number">[]) {
  const tops = sections.map((s) => Number(s.number.trim().split(".")[0])).filter(Number.isFinite);
  return String((tops.length ? Math.max(...tops) : 0) + 1);
}
