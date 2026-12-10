/**
 * Code of Conduct reader for the local backend (H-015.3).
 *
 * Stands in for the AI document reader until the backend phase. It reads the
 * text layer of PDF and DOCX files in the browser, finds numbered sections
 * (1, 1.1, 2 …) and flags the ones it is unsure about. Files without a text
 * layer (phone photos, scans) need real OCR, which only the backend AI can do;
 * the demo returns sample sections for those, all flagged for review.
 */
import { COC_FILE_TYPES, COC_MAX_MB, type CocSection } from "../types";

export class CocReadError extends Error {}

export type ReadSection = Omit<CocSection, "id">;
export interface ReadResult {
  kind: "PDF" | "DOCX" | "PNG" | "JPG";
  text: string;
  sections: ReadSection[];
  warnings: string[];
}

const EXT: Record<string, ReadResult["kind"]> = {
  pdf: "PDF",
  docx: "DOCX",
  png: "PNG",
  jpg: "JPG",
  jpeg: "JPG",
};

/** The file kind from its MIME type or extension, or null when not supported. */
export function cocFileKind(file: Pick<File, "name" | "type">): ReadResult["kind"] | null {
  const byMime = COC_FILE_TYPES[file.type];
  if (byMime) return byMime as ReadResult["kind"];
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return EXT[ext] ?? null;
}

export async function readCocFile(
  file: File,
  demoSections: () => ReadSection[],
): Promise<ReadResult> {
  const kind = cocFileKind(file);
  if (!kind)
    throw new CocReadError(
      `"${file.name}" is not a supported file. Upload a PDF, DOCX, PNG or JPG.`,
    );
  if (file.size === 0) throw new CocReadError(`"${file.name}" is empty.`);
  if (file.size > COC_MAX_MB * 1024 * 1024)
    throw new CocReadError(`"${file.name}" is over ${COC_MAX_MB} MB. Upload a smaller file.`);

  const bytes = await bytesOf(file);
  if (!matchesSignature(kind, bytes))
    throw new CocReadError(
      `"${file.name}" could not be read. It may be damaged, or it is not really a ${kind} file.`,
    );

  if (kind === "DOCX") {
    const xml = await zipEntry(bytes, "word/document.xml");
    if (xml === null)
      throw new CocReadError(
        `"${file.name}" could not be read. It does not look like a Word file.`,
      );
    const { lines, generated } = docxLines(xml);
    return finish(kind, lines, generated, "\n");
  }

  if (kind === "PDF") {
    const lines = await pdfLines(bytes);
    if (letters(lines.join(" ")) >= 40) return finish(kind, lines, new Set(), " ");
    // No text layer: a scanned PDF. Falls through to the OCR path.
  }

  return demoOcr(kind, demoSections());
}

// ---------- results ----------

function finish(
  kind: ReadResult["kind"],
  lines: string[],
  generated: Set<number>,
  wrapJoin: string,
): ReadResult {
  const clean = lines.map((l) => l.replace(/\s+/g, " ").trim());
  const text = clean.filter(Boolean).join("\n").slice(0, 200_000);
  if (letters(text) < 20)
    throw new CocReadError("No readable text was found in this file. Try a clearer copy.");
  const { sections, warnings } = toSections(clean, generated, wrapJoin);
  return { kind, text, sections, warnings };
}

function demoOcr(kind: ReadResult["kind"], sample: ReadSection[]): ReadResult {
  const reason =
    "Read from an image by the demo reader. Check every word against the original file.";
  return {
    kind,
    text: "",
    sections: sample.map((s) => ({ ...s, unsure: true, unsureReason: reason })),
    warnings: [
      kind === "PDF"
        ? "This PDF has no text layer (it looks scanned), so it needs OCR."
        : "Photos and scans need OCR.",
      "The demo cannot run OCR: the sections below are sample text, not your file. The AI reader is connected in the backend phase.",
    ],
  };
}

const HEAD =
  /^(?:(?:section|sec\.|article|art\.)\s+)?(\d{1,3}(?:\.\d{1,3}){0,3})(?:\.|\)|\s*[-–—:])?\s+(\S.*)$/i;

/** Splits plain lines into numbered sections and marks the doubtful ones. */
export function toSections(lines: string[], generated = new Set<number>(), wrapJoin = "\n") {
  const sections: ReadSection[] = [];
  const reasons: string[][] = [];
  const preamble: string[] = [];
  let prev: number[] | null = null;
  let buf: string[] = [];

  const flush = () => {
    const cur = sections[sections.length - 1];
    if (!cur) return;
    cur.content = joinWrapped(buf, wrapJoin);
    buf = [];
  };

  lines.forEach((line, i) => {
    if (!line) {
      if (buf.length) buf.push("");
      return;
    }
    const m = HEAD.exec(line);
    const num = m ? m[1]!.split(".").map(Number) : null;
    const plausible = num && (prev ? successor(prev, num) : num.length === 1 || num[0]! <= 2);
    if (!m || !num || !plausible) {
      if (sections.length) buf.push(line);
      else preamble.push(line);
      return;
    }
    flush();
    const why: string[] = [];
    let title = m[2]!.trim();
    let first = "";
    if (title.length > 120) {
      const cut = title.search(/[.:;](\s|$)/);
      const at = cut > 0 && cut < 120 ? cut : 80;
      first = title.slice(at + 1).trim();
      title = title.slice(0, at).trim();
      why.push("The title and text were on one line. Check where the title ends.");
    }
    if (generated.has(i)) why.push("Numbered from the heading style. Check the number.");
    if (prev && gap(prev, num))
      why.push(
        `Numbering jumps from ${prev.join(".")} to ${num.join(".")}. A section may be missing.`,
      );
    if (garbled(title)) why.push("Some characters may have been misread.");
    sections.push({ number: num.join("."), title, content: "" });
    reasons.push(why);
    if (first) buf.push(first);
    prev = num;
  });
  flush();

  const warnings: string[] = [];
  if (!sections.length) {
    sections.push({
      number: "1",
      title: "Untitled section",
      content: joinWrapped(preamble, wrapJoin),
    });
    reasons.push(["No numbered sections were found. Split this text into sections."]);
  } else if (letters(preamble.join(" ")) >= 10) {
    warnings.push(
      "Text before the first numbered section (such as a cover page or introduction) was left out.",
    );
  }

  const seen = new Map<string, number>();
  sections.forEach((s, i) => {
    const hasChild = sections[i + 1]?.number.startsWith(`${s.number}.`) ?? false;
    if (!s.content && !hasChild) reasons[i]!.push("No text was found under this heading.");
    if (garbled(s.content)) reasons[i]!.push("Some characters may have been misread.");
    if (seen.has(s.number)) reasons[i]!.push("Another section has the same number.");
    seen.set(s.number, i);
    const why = [...new Set(reasons[i])];
    if (why.length) {
      s.unsure = true;
      s.unsureReason = why.join(" ");
    }
  });
  return { sections, warnings };
}

/** Whether `c` can follow `p`: its first child, its next sibling, or a later parent. Small gaps allowed. */
function successor(p: number[], c: number[]) {
  if (c.length === p.length + 1 && p.every((x, i) => x === c[i]) && c[c.length - 1]! <= 3)
    return true;
  if (c.length > p.length) return false;
  const k = c.length - 1;
  for (let i = 0; i < k; i++) if (c[i] !== p[i]) return false;
  return c[k]! > p[k]! && c[k]! <= p[k]! + 3;
}

function gap(p: number[], c: number[]) {
  if (c.length === p.length + 1) return c[c.length - 1] !== 1;
  return c[c.length - 1]! !== p[c.length - 1]! + 1;
}

function joinWrapped(lines: string[], wrapJoin: string) {
  let out = "";
  for (const l of lines) {
    if (!l) {
      out = out.trimEnd() + "\n";
      continue;
    }
    if (!out || out.endsWith("\n")) out += l;
    else out += /[.:;!?]$/.test(out) ? `\n${l}` : `${wrapJoin}${l}`;
  }
  return out.trim();
}

const letters = (s: string) => (s.match(/[A-Za-z]/g) ?? []).length;
function garbled(s: string) {
  if (s.length < 8) return /[�]/.test(s);
  const odd = (s.match(/[^\p{L}\p{N}\s.,;:!?'"()[\]\-–—/&%$#@*+=_’“”‘…•]/gu) ?? []).length;
  return /�/.test(s) || odd / s.length > 0.1;
}

// ---------- bytes ----------

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") return new Uint8Array(await blob.arrayBuffer());
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => reject(new CocReadError("The file could not be opened."));
    r.readAsArrayBuffer(blob);
  });
}

function matchesSignature(kind: ReadResult["kind"], b: Uint8Array) {
  const starts = (...sig: number[]) => sig.every((x, i) => b[i] === x);
  if (kind === "PDF") return latin1(b.subarray(0, 1024)).includes("%PDF-");
  if (kind === "DOCX") return starts(0x50, 0x4b, 0x03, 0x04);
  if (kind === "PNG") return starts(0x89, 0x50, 0x4e, 0x47);
  return starts(0xff, 0xd8, 0xff);
}

const latin1 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
};

/** Inflates zlib ("deflate") or raw deflate data; keeps what was read if the stream is cut short. */
async function inflate(data: Uint8Array, format: "deflate" | "deflate-raw") {
  if (typeof DecompressionStream === "undefined") return null;
  const ds = new DecompressionStream(format);
  const writer = ds.writable.getWriter();
  writer.write(data as unknown as BufferSource).catch(() => {});
  writer.close().catch(() => {});
  const reader = ds.readable.getReader();
  const parts: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
    }
  } catch {
    if (!parts.length) return null;
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---------- DOCX ----------

async function zipEntry(b: Uint8Array, name: string): Promise<string | null> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--)
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) return null;
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  for (let n = 0; n < count && p + 46 <= b.length; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) return null;
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extra = v.getUint16(p + 30, true);
    const comment = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const entry = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    if (entry === name) {
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const data = b.subarray(start, start + size);
      const raw = method === 0 ? data : method === 8 ? await inflate(data, "deflate-raw") : null;
      return raw ? new TextDecoder().decode(raw) : null;
    }
    p += 46 + nameLen + extra + comment;
  }
  return null;
}

const entities = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** One line per paragraph. Headings numbered only by Word's list style get their number written in. */
export function docxLines(xml: string) {
  const lines: string[] = [];
  const generated = new Set<number>();
  const counters: number[] = [];
  const body = xml.replace(/<w:del\b[\s\S]*?<\/w:del>/g, "");
  for (const p of body.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? []) {
    const text = entities(
      (p.match(/<w:t[^>]*>[^<]*<\/w:t>|<w:tab\/>|<w:br\/>/g) ?? [])
        .map((t) => (t.startsWith("<w:t") ? t.replace(/<[^>]+>/g, "") : " "))
        .join(""),
    ).trim();
    const style = /<w:pStyle w:val="([^"]+)"/.exec(p)?.[1] ?? "";
    const level = /^heading\s?(\d)$/i.exec(style)?.[1];
    if (text && level && !/^\d/.test(text)) {
      const d = Number(level) - 1;
      counters.length = d + 1;
      for (let i = 0; i < d; i++) counters[i] ??= 1;
      counters[d] = (counters[d] ?? 0) + 1;
      generated.add(lines.length);
      lines.push(`${counters.join(".")} ${text}`);
    } else {
      if (text && level) {
        const m = /^(\d+(?:\.\d+)*)/.exec(text);
        if (m) counters.splice(0, counters.length, ...m[1]!.split(".").map(Number));
      }
      lines.push(text);
    }
  }
  return { lines, generated };
}

// ---------- PDF ----------

async function pdfLines(b: Uint8Array): Promise<string[]> {
  const s = latin1(b);
  const out: string[] = [];
  let at = 0;
  for (;;) {
    const k = s.indexOf("stream", at);
    if (k < 0) break;
    at = k + 6;
    if (s.slice(k - 3, k) === "end") continue;
    const dict = s.slice(Math.max(0, s.lastIndexOf("obj", k)), k);
    let start = k + 6;
    if (s[start] === "\r") start++;
    if (s[start] === "\n") start++;
    const end = s.indexOf("endstream", start);
    if (end < 0) break;
    at = end + 9;
    if (/\/Subtype\s*\/Image|\/Type\s*\/XRef|\/Type\s*\/ObjStm|\/Length1/.test(dict)) continue;
    let data: Uint8Array | null = b.subarray(start, end);
    if (/\/FlateDecode/.test(dict)) data = await inflate(data, "deflate");
    else if (/\/Filter/.test(dict)) continue;
    if (!data) continue;
    const content = latin1(data);
    if (!/\b(Tj|TJ)\b/.test(content)) continue;
    out.push(...pdfText(content));
  }
  return out;
}

/** Pulls text out of a PDF content stream, starting a new line when the text moves down. */
export function pdfText(c: string): string[] {
  const lines: string[] = [];
  let line = "";
  const stack: (string | number | (string | number)[])[] = [];
  let arr: (string | number)[] | null = null;
  let y: number | null = null;
  const newline = () => {
    if (line.trim()) lines.push(line.trim());
    line = "";
  };
  const moveTo = (ny: number) => {
    if (y !== null && Math.abs(ny - y) > 1) newline();
    y = ny;
  };
  let i = 0;
  while (i < c.length) {
    const ch = c[i]!;
    if (ch === "(") {
      let depth = 1;
      let str = "";
      i++;
      while (i < c.length && depth > 0) {
        const x = c[i]!;
        if (x === "\\") {
          const n = c[i + 1]!;
          const map: Record<string, string> = { n: "\n", r: "", t: " ", b: "", f: "" };
          if (/[0-7]/.test(n)) {
            const oct = /^[0-7]{1,3}/.exec(c.slice(i + 1))![0];
            str += String.fromCharCode(parseInt(oct, 8));
            i += 1 + oct.length;
            continue;
          }
          str += map[n] ?? (n === "\r" || n === "\n" ? "" : n);
          i += 2;
          continue;
        }
        if (x === "(") depth++;
        if (x === ")" && --depth === 0) break;
        str += x;
        i++;
      }
      i++;
      (arr ?? stack).push(str);
      continue;
    }
    if (ch === "<" && c[i + 1] !== "<") {
      const end = c.indexOf(">", i);
      const hex = c.slice(i + 1, end).replace(/\s/g, "");
      let str = "";
      for (let h = 0; h < hex.length; h += 2)
        str += String.fromCharCode(parseInt(hex.slice(h, h + 2).padEnd(2, "0"), 16));
      (arr ?? stack).push(str);
      i = end + 1;
      continue;
    }
    if (ch === "[") {
      arr = [];
      i++;
      continue;
    }
    if (ch === "]") {
      if (arr) stack.push(arr);
      arr = null;
      i++;
      continue;
    }
    if (ch === "%") {
      while (i < c.length && c[i] !== "\n" && c[i] !== "\r") i++;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const m = /^[^\s()<>[\]/%]+|^\/[^\s()<>[\]/%]*/.exec(c.slice(i, i + 64));
    const tok = m ? m[0] : ch;
    i += tok.length || 1;
    if (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(tok)) {
      (arr ?? stack).push(Number(tok));
      continue;
    }
    if (tok.startsWith("/")) {
      stack.length = 0;
      continue;
    }
    const nums = stack.filter((x): x is number => typeof x === "number");
    switch (tok) {
      case "Tj":
      case "'":
      case '"': {
        if (tok !== "Tj") newline();
        const s = stack.filter((x): x is string => typeof x === "string").pop();
        if (s) line += s;
        break;
      }
      case "TJ": {
        const a = stack.find((x): x is (string | number)[] => Array.isArray(x)) ?? [];
        for (const part of a)
          if (typeof part === "string") line += part;
          else if (part < -200 && !line.endsWith(" ")) line += " ";
        break;
      }
      case "Td":
      case "TD":
        if (nums.length >= 2) moveTo((y ?? 0) + nums[nums.length - 1]!);
        if (
          nums.length >= 2 &&
          nums[nums.length - 1] === 0 &&
          nums[nums.length - 2]! > 0 &&
          line &&
          !line.endsWith(" ")
        )
          line += " ";
        break;
      case "Tm":
        if (nums.length >= 6) moveTo(nums[nums.length - 1]!);
        break;
      case "T*":
        newline();
        break;
      case "ET":
        if (line && !line.endsWith(" ")) line += " ";
        break;
    }
    stack.length = 0;
  }
  newline();
  return lines;
}
