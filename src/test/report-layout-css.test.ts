// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "@tailwindcss/node";
import { describe, expect, it } from "vitest";

// H-027: the One page layout is only a set of "onepage:" classes on the report form. If the
// variant goes missing from the stylesheet, Tailwind quietly drops those classes and both
// layouts look the same (QA, Dec 21). Build the real stylesheet and check the classes exist.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const css = readFileSync(resolve(root, "src/styles.css"), "utf8");
const form = readFileSync(resolve(root, "src/routes/_app/report.tsx"), "utf8");

async function build(candidates: string[]) {
  const compiler = await compile(css, { base: resolve(root, "src"), onDependency: () => {} });
  return compiler.build(candidates);
}

describe("One page report layout styles (H-027)", () => {
  it("turns the form into three columns on laptop screens when One page is chosen", async () => {
    const out = await build([
      "onepage:grid",
      "onepage:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)]",
    ]);
    expect(out).toMatch(/data-report-layout="onepage"/);
    expect(out).toMatch(/80rem/);
    expect(out).toMatch(/display:\s*grid/);
    expect(out).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1\.4fr\)/);
  });

  it("builds every onepage: class the report form uses", async () => {
    const used = [...new Set(form.match(/onepage:[^\s"'`]+/g) ?? [])];
    expect(used.length).toBeGreaterThan(10);
    const empty = await build([]);
    const missing: string[] = [];
    for (const c of used) if ((await build([c])) === empty) missing.push(c);
    expect(missing).toEqual([]);
  });
});
