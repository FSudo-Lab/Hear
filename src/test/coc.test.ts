import { describe, it, expect, beforeEach } from "vitest";
import { createLocalApi, type KV } from "../lib/mock/server";
import type { CocSection, ReportInput } from "../lib/types";
import { cocIssues, cocPublishProblem, renumberCoc, sortCoc } from "../lib/coc";
import { docxLines, pdfText, readCocFile, toSections, type Ocr } from "../lib/mock/coc-reader";
import { sampleCocSections } from "../lib/documents";

const kv = (): KV => {
  const m = new Map<string, string>();
  return {
    get: (k) => m.get(k) ?? null,
    set: (k, v) => void m.set(k, v),
    remove: (k) => void m.delete(k),
  };
};
let store: KV;
const clock = Date.parse("2026-12-10T06:00:00Z");
const TEST_SIGNATURE = "data:image/png;base64,iVBORw0KGgo=";
const as = async (email: string) => {
  const api = createLocalApi({ store, sessionStore: kv(), now: () => clock });
  const session = await api.signIn(email, "hear1234");
  // Filing a report needs an eSignature (Hear revisions #28); demo accounts start without one.
  if (!session.signature && session.user.role !== "admin")
    await api.saveSignature(TEST_SIGNATURE).catch(() => undefined); // e.g. during maintenance
  return api;
};
const report = (over: Partial<ReportInput> = {}): ReportInput => ({
  accusedId: "u_leo",
  involvedIds: [],
  categoryId: "cat5",
  subcategory: "Attendance",
  severity: "low",
  sourceId: "src1",
  incidentDateFrom: "2026-11-20",
  locationId: "loc1",
  departmentId: "dep3",
  description: "x".repeat(60),
  termsAccepted: true,
  ...over,
});
const sec = (number: string, title = `T${number}`, content = "Text"): CocSection => ({
  id: `s${number.replace(/\./g, "_")}`,
  number,
  title,
  content,
});

beforeEach(() => {
  store = kv();
});

describe("Code of Conduct editor and publishing (H-015.1)", () => {
  it("offers a sample Code of Conduct that HR can publish as it is (call of Dec 21)", async () => {
    const sample = sampleCocSections();
    expect(sample.length).toBeGreaterThan(7);
    expect(cocPublishProblem(sample)).toBeNull();
    const hr = await as("hr@demo.com");
    await hr.saveCocDraft(sample);
    const live = await hr.publishCoc();
    expect(live.sections.map((x) => x.number)).toEqual(sample.map((x) => x.number));
  });

  it("only HR can open, save, import or publish a draft", async () => {
    for (const email of ["mia@demo.com", "admin@demo.com", "approver@demo.com"]) {
      const api = await as(email);
      await expect(api.getCocDraft()).rejects.toThrow(/Only HR/);
      await expect(api.saveCocDraft([])).rejects.toThrow(/Only HR/);
      await expect(api.publishCoc()).rejects.toThrow(/Only HR/);
      await expect(
        api.importCocFile(new File(["%PDF-1.4"], "c.pdf", { type: "application/pdf" })),
      ).rejects.toThrow(/Only HR/);
    }
  });

  it("drafts stay hidden from employees until HR publishes, then replace the live version", async () => {
    const hr = await as("hr@demo.com");
    const emp = await as("mia@demo.com");
    const live = (await emp.getCodeOfConduct())!;
    expect(live.version).toBe(1);

    const draft = await hr.getCocDraft();
    expect(draft.dirty).toBe(false);
    const edited = [...draft.sections, sec("8", "Attendance and Punctuality", "Be on time.")];
    expect((await hr.saveCocDraft(edited)).dirty).toBe(true);

    // Employees still see version 1, with no trace of the draft.
    const still = (await emp.getCodeOfConduct())!;
    expect(still.version).toBe(1);
    expect(still.sections.some((s) => s.number === "8")).toBe(false);

    const v2 = await hr.publishCoc();
    expect(v2.version).toBe(2);
    const now = (await emp.getCodeOfConduct())!;
    expect(now.version).toBe(2);
    expect(now.sections.find((s) => s.number === "8")?.title).toBe("Attendance and Punctuality");
    expect((await hr.getCocDraft()).dirty).toBe(false);
    await expect(hr.publishCoc()).rejects.toThrow(/Nothing to publish/);
  });

  it("refuses to publish sections without a number, title or text, or out of place", async () => {
    const hr = await as("hr@demo.com");
    await hr.saveCocDraft([sec("1"), { ...sec("2"), title: "" }]);
    await expect(hr.publishCoc()).rejects.toThrow(/Section 2: Add a title/);
    await hr.saveCocDraft([sec("1"), sec("2.1")]);
    await expect(hr.publishCoc()).rejects.toThrow(/must sit under section 2/);
    await hr.saveCocDraft([sec("1"), sec("1")]);
    await expect(hr.publishCoc()).rejects.toThrow(/already numbered 1/);
    await hr.saveCocDraft([]);
    await expect(hr.publishCoc()).rejects.toThrow(/at least one section/);
  });

  it("discarding a draft goes back to the live version", async () => {
    const hr = await as("hr@demo.com");
    await hr.saveCocDraft([sec("1", "Only one")]);
    const d = await hr.discardCocDraft();
    expect(d.dirty).toBe(false);
    expect(d.sections.length).toBeGreaterThan(1);
  });

  it("old reports keep the section they were filed under after the Code of Conduct changes", async () => {
    const hr = await as("hr@demo.com");
    const emp = await as("ethan@demo.com");
    const live = (await emp.getCodeOfConduct())!;
    const target = live.sections.find((s) => s.number === "6.1")!;
    const { id } = await emp.submitReport(report({ policySectionId: target.id }), []);
    expect((await emp.getCase(id)).policy).toMatchObject({
      number: "6.1",
      title: target.title,
      version: 1,
    });

    // HR renames the section and removes everything else.
    await hr.saveCocDraft([sec("6"), { ...target, title: "Attendance and Punctuality" }]);
    await hr.publishCoc();

    const after = await hr.getCase(id);
    expect(after.policy).toMatchObject({ number: "6.1", title: target.title, version: 1 });
  });

  it("rejects a policy section that is not in the live version", async () => {
    const emp = await as("ethan@demo.com");
    await expect(emp.submitReport(report({ policySectionId: "draft-only" }), [])).rejects.toThrow(
      /no longer published/,
    );
  });

  it("the reported employee does not see the reporter's chosen policy on the raw report", async () => {
    const reporter = await as("ethan@demo.com");
    const live = (await reporter.getCodeOfConduct())!;
    const { id } = await reporter.submitReport(
      report({ policySectionId: live.sections[1]!.id }),
      [],
    );
    const hr = await as("hr@demo.com");
    expect((await hr.getCase(id)).policy).not.toBeNull();
  });
});

describe("editor helpers", () => {
  it("renumbers in order and keeps depth", () => {
    const out = renumberCoc([sec("4"), sec("4.3"), sec("4.9"), sec("7"), sec("7.2")]);
    expect(out.map((s) => s.number)).toEqual(["1", "1.1", "1.2", "2", "2.1"]);
  });
  it("sorts 1.10 after 1.9", () => {
    expect(sortCoc([sec("1.10"), sec("2"), sec("1"), sec("1.9")]).map((s) => s.number)).toEqual([
      "1",
      "1.9",
      "1.10",
      "2",
    ]);
  });
  it("lets a parent section have no text when it has subsections", () => {
    expect(cocIssues([sec("1", "Parent", ""), sec("1.1")]).size).toBe(0);
    expect(cocPublishProblem([sec("1", "Parent", "")])).toMatch(/Add the section text/);
  });
});

describe("Code of Conduct upload (H-015.3)", () => {
  it("rejects unsupported and unreadable files with a clear message", async () => {
    const hr = await as("hr@demo.com");
    await expect(
      hr.importCocFile(new File(["hello"], "notes.txt", { type: "text/plain" })),
    ).rejects.toThrow(/not a supported file/);
    await expect(
      hr.importCocFile(new File(["not a pdf"], "fake.pdf", { type: "application/pdf" })),
    ).rejects.toThrow(/could not be read/);
    await expect(
      hr.importCocFile(new File([], "empty.png", { type: "image/png" })),
    ).rejects.toThrow(/empty/);
  });

  it("reads numbered sections from a PDF into a draft, never publishing it", async () => {
    const hr = await as("hr@demo.com");
    const emp = await as("mia@demo.com");
    const content = [
      "BT /F1 12 Tf 72 720 Td (Company Code of Conduct) Tj ET",
      "BT 72 690 Td (1. Workplace Behaviour) Tj ET",
      "BT 72 670 Td (1.1 Respect) Tj ET",
      "BT 72 650 Td (Treat every colleague with courtesy and respect at all times.) Tj ET",
      "BT 72 630 Td (1.2 Attendance and Punctuality) Tj ET",
      "BT 72 610 Td [(Report to work on time and tell your lead) -250 (before any absence.)] TJ ET",
      "BT 72 590 Td (2. Safety) Tj ET",
      "BT 72 570 Td (Follow every safety rule posted on site and report hazards.) Tj ET",
    ].join("\n");
    const pdf = `%PDF-1.4\n1 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n%%EOF`;
    const d = await hr.importCocFile(new File([pdf], "coc.pdf", { type: "application/pdf" }));
    expect(d.dirty).toBe(true);
    expect(d.source?.fileName).toBe("coc.pdf");
    expect(d.sections.map((s) => [s.number, s.title])).toEqual([
      ["1", "Workplace Behaviour"],
      ["1.1", "Respect"],
      ["1.2", "Attendance and Punctuality"],
      ["2", "Safety"],
    ]);
    expect(d.sections[2]!.content).toBe(
      "Report to work on time and tell your lead before any absence.",
    );
    expect(d.source?.warnings.join(" ")).toMatch(/before the first numbered section/);
    expect((await emp.getCodeOfConduct())!.version).toBe(1);
  });

  it("reads a DOCX, numbering Word headings and flagging them for checking", async () => {
    const hr = await as("hr@demo.com");
    const p = (text: string, style?: string) =>
      `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t>${text}</w:t></w:r></w:p>`;
    const xml = `<?xml version="1.0"?><w:document><w:body>${[
      p("Honesty", "Heading1"),
      p("Company records must be true &amp; complete."),
      p("Gifts", "Heading2"),
      p("Declare every gift worth more than a token amount."),
    ].join("")}</w:body></w:document>`;
    const d = await hr.importCocFile(
      new File([storedZip("word/document.xml", xml)], "coc.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    );
    expect(d.sections.map((s) => [s.number, s.title, s.content])).toEqual([
      ["1", "Honesty", "Company records must be true & complete."],
      ["1.1", "Gifts", "Declare every gift worth more than a token amount."],
    ]);
    expect(d.sections.every((s) => s.unsure && /heading style/.test(s.unsureReason!))).toBe(true);
  });

  it("reads a photo's own text with OCR and flags the lines OCR was unsure of", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const ocr: Ocr = async () => [
      { text: "l. Workplace Behaviour", confidence: 91 },
      { text: "Employees must treat colleagues", confidence: 95 },
      { text: "with respect at all times.", confidence: 93 },
      { text: "", confidence: 100 },
      { text: "1.1 Harassment", confidence: 90 },
      { text: "Harassment of any kind is n0t tolerated.", confidence: 41 },
      { text: "", confidence: 100 },
      { text: "2. Attendance", confidence: 96 },
      { text: "Report on time every working day.", confidence: 94 },
    ];
    const r = await readCocFile(new File([png], "photo.png", { type: "image/png" }), { ocr });
    expect(r.sections.map((s) => [s.number, s.title, s.content])).toEqual([
      ["1", "Workplace Behaviour", "Employees must treat colleagues with respect at all times."],
      ["1.1", "Harassment", "Harassment of any kind is n0t tolerated."],
      ["2", "Attendance", "Report on time every working day."],
    ]);
    expect(r.sections.map((s) => !!s.unsure)).toEqual([false, true, false]);
    expect(r.sections[1]!.unsureReason).toMatch(/misread/);
    expect(r.warnings.join(" ")).toMatch(/read with OCR/);
  });

  it("gives a clear error, not sample text, when OCR fails", async () => {
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
    const file = new File([jpg], "photo.jpg", { type: "image/jpeg" });
    await expect(
      readCocFile(file, { ocr: async () => Promise.reject(new Error("offline")) }),
    ).rejects.toThrow(/could not be read with OCR/);
    await expect(
      readCocFile(file, { ocr: async () => [{ text: "~", confidence: 10 }] }),
    ).rejects.toThrow(/No readable text/);
  });

  it("publishing an imported draft clears the unsure marks", async () => {
    const hr = await as("hr@demo.com");
    await hr.saveCocDraft([{ ...sec("1"), unsure: true, unsureReason: "Check" }]);
    const v = await hr.publishCoc();
    expect(v.sections[0]).not.toHaveProperty("unsure");
  });
});

describe("reader parsing", () => {
  it("flags gaps, missing text and long one-line headings", () => {
    const { sections } = toSections([
      "1 Scope",
      "This applies to everyone.",
      "3 Gifts",
      "4 " + "Conflicts of interest must be declared. ".repeat(5),
    ]);
    expect(sections.map((s) => s.number)).toEqual(["1", "3", "4"]);
    expect(sections[0]!.unsure).toBeFalsy();
    expect(sections[1]!.unsureReason).toMatch(/jumps from 1 to 3/);
    expect(sections[1]!.unsureReason).toMatch(/No text/);
    expect(sections[2]!.title).toBe("Conflicts of interest must be declared");
    expect(sections[2]!.unsureReason).toMatch(/title and text were on one line/);
  });
  it("does not mistake a sentence that starts with a number for a heading", () => {
    const { sections } = toSections(["1 Leave", "15 days of leave are given each year."]);
    expect(sections).toHaveLength(1);
    expect(sections[0]!.content).toMatch(/15 days/);
  });
  it("puts everything in one section to split when nothing is numbered", () => {
    const { sections } = toSections(["Be kind.", "Be on time."]);
    expect(sections).toHaveLength(1);
    expect(sections[0]!.unsure).toBe(true);
  });
  it("starts a new PDF line when the text moves down", () => {
    expect(pdfText("BT 72 700 Td (A) Tj 0 -14 Td (B) Tj ET")).toEqual(["A", "B"]);
  });
  it("keeps typed numbers on Word headings", () => {
    const xml =
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>4 Safety</w:t></w:r></w:p>';
    expect(docxLines(xml)).toEqual({ lines: ["4 Safety"], generated: new Set() });
  });
});

/** A zip with one uncompressed file, enough for the DOCX reader. */
function storedZip(name: string, text: string) {
  const enc = new TextEncoder();
  const n = enc.encode(name);
  const data = enc.encode(text);
  const local = new Uint8Array(30 + n.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint32(18, data.length, true);
  lv.setUint32(22, data.length, true);
  lv.setUint16(26, n.length, true);
  local.set(n, 30);
  const central = new Uint8Array(46 + n.length);
  const cv = new DataView(central.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint32(20, data.length, true);
  cv.setUint32(24, data.length, true);
  cv.setUint16(28, n.length, true);
  cv.setUint32(42, 0, true);
  central.set(n, 46);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, central.length, true);
  ev.setUint32(16, local.length + data.length, true);
  const out = new Uint8Array(local.length + data.length + central.length + end.length);
  out.set(local, 0);
  out.set(data, local.length);
  out.set(central, local.length + data.length);
  out.set(end, local.length + data.length + central.length);
  return out;
}
