import { describe, expect, it } from "vitest";
import { parseCsv, readImport } from "@/lib/csv-import";

const deps = [
  { id: "d1", name: "Finance", active: true },
  { id: "d2", name: "Old", active: false },
];

describe("CSV import (Hear revisions #18)", () => {
  it("parses quotes, commas and CRLF", () => {
    expect(parseCsv('a,"b, c","say ""hi"""\r\n1,2,3\r\n')).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["1", "2", "3"],
    ]);
  });

  it("reads people and flags rows it cannot invite", () => {
    const { rows, error } = readImport(
      "Email,Account type,Department\nA@x.com,Employee,finance\nb@x.com,HR,\nbad,Employee,\na@x.com,,\nc@x.com,Boss,\nd@x.com,,Old\n",
      deps,
    );
    expect(error).toBeNull();
    expect(rows.map((r) => [r.email, r.role, r.departmentId, r.problem])).toEqual([
      ["a@x.com", "employee", "d1", null],
      ["b@x.com", "hr", null, null],
      ["bad", "employee", null, "Not a valid email address."],
      ["a@x.com", "employee", null, "This email is listed twice."],
      ["c@x.com", "employee", null, 'Account type must be "Employee" or "HR".'],
      ["d@x.com", "employee", null, 'No department named "Old".'],
    ]);
  });

  it("needs an email column", () => {
    expect(readImport("Name\nJuan\n", deps).error).toMatch(/Email/);
  });
});
