import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { DocumentSheet } from "@/components/case/document-sheet";
import {
  EFFECTIVE_UPON_RECEIPT,
  PAPER_SIZES,
  defaultFields,
  formatEffectivity,
  isValidEffectivity,
} from "@/lib/documents";
import type { CaseView } from "@/lib/types";

const baseCase: CaseView = {
  id: "c_nod",
  code: "HEAR-26-NOD1",
  status: "nod_review",
  category: "Misconduct",
  subcategory: "Attendance",
  severity: "low",
  department: "Operations",
  accusedName: "Leo Garcia",
  relation: "approver",
  incidentDate: "2026-12-01",
  createdAt: "2026-12-02T08:00:00.000Z",
  updatedAt: "2026-12-02T09:00:00.000Z",
  nteDueAt: null,
  needsMyAction: false,
  reporter: { id: "u_rep", name: "Ethan Cruz" },
  reporterNameVisibility: "hidden",
  accused: {
    id: "u_acc",
    userCode: "EMP-003",
    name: "Leo Garcia",
    role: "employee",
    department: "Operations",
    position: "Supervisor",
  },
  involved: [],
  people: [],
  approver: {
    id: "u_app",
    userCode: "APR-001",
    name: "Paula Lim",
    role: "employee",
    department: null,
    position: "Approver 1",
    isApprover: true,
    approverNumber: 1,
  },
  noApproverAvailable: false,
  assignedHr: {
    id: "u_hr",
    userCode: "HR-001",
    name: "Hannah Reyes",
    role: "hr",
    department: "HR",
    position: "HR Officer",
  },
  description: "Details.",
  source: "Direct report",
  location: "Makati",
  incidentDateTo: null,
  explanationLapsed: false,
  resolutionSummary: null,
  policy: null,
  participants: [],
  invites: [],
  permissions: {
    viewReporter: true,
    viewEvidence: true,
    uploadEvidence: false,
    viewPrivateChat: false,
    viewPartiesChat: false,
    viewGroupChat: true,
    postGroupChat: false,
    manageParticipants: false,
    decideReport: false,
    draftNte: false,
    decideDocument: false,
    submitExplanation: false,
    proceedWithoutExplanation: false,
    draftNod: false,
    useAssistant: false,
  },
  documents: [],
  log: [],
  version: 1,
};

function addDays(date: Date, days: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function isoDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getCalendarDayButton(date: Date) {
  const label = date.toLocaleDateString();
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-day]")).find(
    (element) => element.getAttribute("data-day") === label,
  );
  if (!button) throw new Error(`Calendar day ${label} was not rendered`);
  return button;
}

describe("Document format, paper size, and NOD effectivity", () => {
  it("uses the employee profile for notice position and leaves employment status blank", () => {
    const nteFields = defaultFields("nte", baseCase, {
      name: "Hannah Reyes",
      position: "HR Officer",
    });
    const nodFields = defaultFields("nod", baseCase, {
      name: "Hannah Reyes",
      position: "HR Officer",
    });

    expect(nteFields["toPosition"]).toBe("Supervisor");
    expect(nteFields["timeOfIncident"]).toBe("");
    expect(nteFields["supportingEvidence"]).toBe("");
    expect(nteFields["allegations"]).toBe("");
    expect(nteFields["specificFacts"]).toBe("");
    expect(nodFields["toPosition"]).toBe("Supervisor");
    expect(nodFields["employmentStatus"]).toBe("");

    const { container, rerender } = render(
      <DocumentSheet
        kind="nte"
        fields={{ toPosition: "Position from old draft" }}
        caseView={baseCase}
        editable
      />,
    );
    expect(screen.getByText("Position").nextElementSibling).toHaveTextContent("Supervisor");
    expect(container.querySelector('[data-placeholder="Click to add position"]')).toBeNull();
    expect(screen.queryByText("Position from old draft")).not.toBeInTheDocument();

    rerender(
      <DocumentSheet
        kind="nod"
        fields={{ toPosition: "Position from old draft" }}
        caseView={baseCase}
        editable
      />,
    );
    expect(screen.getByText("Position").nextElementSibling).toHaveTextContent("Supervisor");
    expect(container.querySelector('[data-placeholder="Click to add position"]')).toBeNull();
    expect(screen.queryByText("Position from old draft")).not.toBeInTheDocument();
  });

  it("includes the NTE purpose, incident time, allegations table, and response sections", () => {
    const { container } = render(
      <DocumentSheet
        kind="nte"
        fields={{ timeOfIncident: "", supportingEvidence: "" }}
        caseView={baseCase}
      />,
    );

    expect(screen.getByText("Statement of Purpose")).toBeInTheDocument();
    expect(screen.getByText("Detailed Description of the Incident")).toBeInTheDocument();
    expect(screen.getByText("Time of Incident")).toBeInTheDocument();
    expect(screen.getAllByText("Not specified")).toHaveLength(3);
    expect(screen.getByText("Alleged violation")).toBeInTheDocument();
    expect(screen.getByText("Specific facts and details")).toBeInTheDocument();
    expect(
      screen.getByText("Incident Narrative — Background, Sequence, and Context").nextElementSibling,
    ).toHaveTextContent("Not specified");
    const factsCell = screen
      .getByText("Specific facts and details")
      .closest("table")
      ?.querySelector("tbody tr td:nth-child(2)");
    expect(factsCell).toHaveTextContent("Not specified");
    expect(screen.getByText("Supporting Evidence on Record")).toBeInTheDocument();
    expect(screen.getByText("Notice of Possible Disciplinary Action")).toBeInTheDocument();
    expect(screen.getByText("Opportunity to Be Heard")).toBeInTheDocument();
    expect(screen.getByText("Closing Statement")).toBeInTheDocument();
    expect(container.querySelector(".doc-inline-placeholder")).not.toBeNull();
  });

  it("keeps the NTE incident narrative and specific facts independent", () => {
    function ControlledNte() {
      const [fields, setFields] = useState({
        allegations: "Overall incident narrative",
        specificFacts: "Specific act details",
      });
      return (
        <DocumentSheet
          kind="nte"
          fields={fields}
          caseView={baseCase}
          editable
          onFieldChange={(key, value) => setFields((current) => ({ ...current, [key]: value }))}
        />
      );
    }

    render(<ControlledNte />);
    const narrative = document.querySelector<HTMLElement>(
      '[data-placeholder="Click to add allegations"]',
    )!;
    const specificFacts = document.querySelector<HTMLElement>(
      '[data-placeholder="Describe the specific acts alleged"]',
    )!;

    expect(narrative).toHaveTextContent("Overall incident narrative");
    expect(specificFacts).toHaveTextContent("Specific act details");

    Object.defineProperty(narrative, "innerText", {
      configurable: true,
      get: () => narrative.textContent ?? "",
    });
    narrative.textContent = "Updated incident narrative";
    fireEvent.input(narrative);

    expect(narrative).toHaveTextContent("Updated incident narrative");
    expect(specificFacts).toHaveTextContent("Specific act details");
  });

  it("keeps a space left at the end, so the cursor does not jump to the start", () => {
    function ControlledNte() {
      const [fields, setFields] = useState<Record<string, string>>({ subject: "Late" });
      return (
        <DocumentSheet
          kind="nte"
          fields={fields}
          caseView={baseCase}
          editable
          onFieldChange={(key, value) => setFields((current) => ({ ...current, [key]: value }))}
        />
      );
    }

    render(<ControlledNte />);
    const subject = document.querySelector<HTMLElement>(
      '[data-placeholder="Click to add subject"]',
    )!;
    let writes = 0;
    Object.defineProperty(subject, "innerText", {
      configurable: true,
      get: () => subject.textContent ?? "",
      set: (v: string) => {
        writes += 1;
        subject.textContent = v;
      },
    });
    subject.textContent = "Late x";
    fireEvent.input(subject);
    // Backspace over the last word leaves a space at the end.
    subject.textContent = "Late ";
    fireEvent.input(subject);

    // Writing the text back would move the cursor to the start of the field.
    expect(writes).toBe(0);
    expect(subject.textContent).toBe("Late ");
  });

  it("preserves specific facts from older NTE drafts", () => {
    render(
      <DocumentSheet
        kind="nte"
        fields={{ allegations: "Previously shared NTE details" }}
        caseView={baseCase}
      />,
    );

    const factsCell = screen
      .getByText("Specific facts and details")
      .closest("table")
      ?.querySelector("tbody tr td:nth-child(2)");
    expect(factsCell).toHaveTextContent("Previously shared NTE details");
  });

  it("prints Not specified when NOD findings are empty", () => {
    const { rerender } = render(
      <DocumentSheet kind="nod" fields={{ findings: "" }} caseView={baseCase} editable />,
    );

    let findings = screen.getByText("Findings & Investigation Results").closest("section");
    expect(findings?.querySelector('[data-print-empty="Not specified"]')).not.toBeNull();

    rerender(<DocumentSheet kind="nod" fields={{ findings: "" }} caseView={baseCase} />);
    findings = screen.getByText("Findings & Investigation Results").closest("section");
    expect(findings).toHaveTextContent("Not specified");
  });

  it("renders editable fields in one document page with required and internal states", () => {
    let changedKey = "";
    let changedValue = "";
    const { container } = render(
      <DocumentSheet
        kind="nte"
        fields={{
          to: "",
          toPosition: "",
          date: "",
          caseCode: "HEAR-26-NTE1",
          subject: "",
          allegations: "",
          policy: "",
          instructions: "",
        }}
        caseView={baseCase}
        editable
        tried
        requiredKeys={["to", "date", "subject", "allegations", "policy", "instructions"]}
        onFieldChange={(key, value) => {
          changedKey = key;
          changedValue = value;
        }}
      />,
    );

    expect(container.querySelectorAll("article")).toHaveLength(1);
    expect(container.querySelector('[data-placeholder="Click to add recipient"]')).not.toBeNull();
    expect(container.querySelector("[aria-invalid='true']")).toBeInTheDocument();
    expect(container.querySelectorAll('[data-print-empty="Not specified"]')).toHaveLength(2);

    const editableTo = container.querySelector('[data-placeholder="Click to add recipient"]');
    expect(editableTo).not.toBeNull();
    editableTo!.dispatchEvent(new InputEvent("input", { bubbles: true, data: "Leo Garcia" }));
    expect(changedKey).toBe("to");
  });

  it("keeps the caret in place when an editable document field updates", () => {
    function ControlledDocument() {
      const [fields, setFields] = useState({ employmentStatus: "HEO" });
      return (
        <DocumentSheet
          kind="nod"
          fields={fields}
          caseView={baseCase}
          editable
          onFieldChange={(key, value) => setFields((current) => ({ ...current, [key]: value }))}
        />
      );
    }

    render(<ControlledDocument />);
    const editor = document.querySelector<HTMLElement>(
      '[data-placeholder="Click to add employment status"]',
    )!;
    expect(editor).toHaveClass("block", "w-full");
    Object.defineProperty(editor, "innerText", {
      configurable: true,
      get: () => editor.textContent ?? "",
    });
    editor.textContent = "HELO";

    const range = document.createRange();
    range.setStart(editor.firstChild!, 2);
    range.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.input(editor);

    expect(editor.textContent).toBe("HELO");
    expect(window.getSelection()?.anchorOffset).toBe(2);
  });

  it("uses the approved NTE policy as the NOD violation when no case snapshot exists", () => {
    const c: CaseView = {
      ...baseCase,
      documents: [
        {
          id: "nte-1",
          caseId: baseCase.id,
          kind: "nte",
          version: 1,
          status: "approved",
          fields: {
            policy: "Code of Conduct, Section 3.1 — Honesty and company records",
          },
          authorLabel: "HR",
          createdAt: "2026-12-10T00:00:00.000Z",
          signature: null,
          approval: null,
          aiAssisted: false,
        },
      ],
    };

    const fields = defaultFields("nod", c, { name: "Hannah Reyes", position: "HR Officer" });
    expect(JSON.parse(fields["violations"]!)).toEqual([
      { article: "3.1", description: "Honesty and company records" },
    ]);
  });

  it("keeps a newly added blank NOD violation row visible while editing", () => {
    let updatedViolations: Array<{ article: string; description: string }> = [];
    const initialViolations = [{ article: "4.1", description: "Conflicts of interest" }];
    const onViolationsChange = (next: typeof initialViolations) => {
      updatedViolations = next;
    };
    const renderSheet = (violations: typeof initialViolations) => (
      <DocumentSheet
        kind="nod"
        fields={{ violations: JSON.stringify(violations) }}
        caseView={baseCase}
        editable
        onViolationsChange={onViolationsChange}
      />
    );

    const { rerender } = render(renderSheet(initialViolations));
    fireEvent.click(screen.getByRole("button", { name: "+ Add violation" }));

    expect(updatedViolations).toHaveLength(2);
    rerender(renderSheet(updatedViolations));

    expect(screen.getByRole("button", { name: "Violation 2 code or section" })).toBeVisible();
    expect(screen.getAllByPlaceholderText("Click to add violation description")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Remove violation 2" }));

    expect(updatedViolations).toHaveLength(1);
    rerender(renderSheet(updatedViolations));
    expect(screen.queryByRole("button", { name: "Violation 2 code or section" })).toBeNull();
    expect(screen.getAllByPlaceholderText("Click to add violation description")).toHaveLength(1);
  });

  it("prevents selecting a Code of Conduct violation already used in another row", () => {
    const violations = [
      { article: "4.1", description: "Conflicts of interest" },
      { article: "", description: "" },
    ];
    const onViolationsChange = vi.fn();

    render(
      <DocumentSheet
        kind="nod"
        fields={{ violations: JSON.stringify(violations) }}
        caseView={baseCase}
        editable
        violationOptions={[
          {
            value: "4.1",
            label: "4.1 — Conflicts of interest",
            description: "Conflicts of interest",
          },
          { value: "4.2", label: "4.2 — Gifts", description: "Gifts" },
        ]}
        onViolationsChange={onViolationsChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Violation 2 code or section" }));

    const duplicateOption = screen.getByRole("option", {
      name: "4.1 — Conflicts of interest",
    });
    expect(duplicateOption).toBeDisabled();
    expect(screen.getByRole("option", { name: "4.2 — Gifts" })).toBeEnabled();
    fireEvent.click(duplicateOption);
    expect(onViolationsChange).not.toHaveBeenCalled();
  });

  it("keeps NOD dropdowns open when the editor scrolls", () => {
    const popoverBoundary = document.createElement("div");

    render(
      <DocumentSheet
        kind="nod"
        fields={{ penalty: "" }}
        caseView={baseCase}
        editable
        popoverBoundary={popoverBoundary}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Decision or penalty" }));
    const option = screen.getByRole("option", { name: "No violation found — case dismissed" });
    expect(option).toBeVisible();

    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100 });
    fireEvent(popoverBoundary, wheel);
    expect(wheel.defaultPrevented).toBe(false);
    fireEvent.scroll(popoverBoundary);
    expect(option).toBeVisible();
  });

  it("shows only the section number in NOD while keeping titles in the option list", () => {
    render(
      <DocumentSheet
        kind="nod"
        fields={{
          violations: JSON.stringify([
            { article: "5.1", description: "Confidentiality and data privacy" },
          ]),
        }}
        caseView={baseCase}
        editable
        violationOptions={[
          {
            value: "5.1",
            label: "5.1 — Confidentiality and data privacy",
            description: "Confidentiality and data privacy",
          },
        ]}
      />,
    );

    const section = screen.getByRole("button", { name: "Violation 1 code or section" });
    expect(section).toHaveTextContent("5.1");
    expect(section).not.toHaveTextContent("Confidentiality and data privacy");
    expect(screen.getByPlaceholderText("Click to add violation description")).toHaveValue(
      "Confidentiality and data privacy",
    );

    fireEvent.click(section);
    const option = screen.getByRole("option", {
      name: "5.1 — Confidentiality and data privacy",
    });
    expect(option).toBeVisible();
    expect(option).toHaveClass("items-start");
    expect(option.querySelector("span")).toHaveClass("whitespace-normal");
  });

  it("formats NOD effectivity values cleanly", () => {
    expect(formatEffectivity("Effective immediately")).toBe("Effective immediately");
    expect(formatEffectivity("Effective on 2026-12-15")).toBe("Effective on December 15, 2026");
    expect(formatEffectivity("Effective on ")).toBe("");
    expect(formatEffectivity("")).toBe("");
    expect(formatEffectivity(EFFECTIVE_UPON_RECEIPT)).toBe(EFFECTIVE_UPON_RECEIPT);
    expect(formatEffectivity("Effective from 2026-12-15 to 2026-12-19", "1-day suspension")).toBe(
      "Effective December 15 to December 19, 2026",
    );
    expect(formatEffectivity("Effective from 2026-12-30 to 2027-01-03", "1-day suspension")).toBe(
      "Effective December 30, 2026 to January 3, 2027",
    );
    expect(formatEffectivity("Effective from 2026-12-15 to 2026-12-19", "Written warning")).toBe(
      "",
    );

    expect(isValidEffectivity("Effective immediately")).toBe(true);
    expect(isValidEffectivity(EFFECTIVE_UPON_RECEIPT)).toBe(true);
    expect(isValidEffectivity("Effective on 2026-12-15")).toBe(true);
    expect(isValidEffectivity("Effective on 2026-02-30")).toBe(false);
    expect(isValidEffectivity("Effective from 2026-12-15 to 2026-12-19", "1-day suspension")).toBe(
      true,
    );
    expect(isValidEffectivity("Effective from 2026-12-19 to 2026-12-15", "1-day suspension")).toBe(
      false,
    );
    expect(isValidEffectivity("Effective from 2026-12-15 to 2026-12-19", "Written warning")).toBe(
      false,
    );
  });

  it("shows a suspension date range only for suspension decisions", () => {
    let changedValue = "";
    const renderSheet = (penalty: string, effectivity = "") => (
      <DocumentSheet
        kind="nod"
        fields={{ penalty, effectivity }}
        caseView={baseCase}
        editable
        onFieldChange={(_key, value) => {
          changedValue = value;
        }}
      />
    );

    const { rerender } = render(renderSheet("Written warning"));
    fireEvent.click(screen.getByRole("button", { name: "Effectivity" }));
    expect(
      screen.getByRole("option", { name: "Effective upon receipt of this notice" }),
    ).toBeVisible();
    expect(screen.queryByRole("option", { name: "For suspension: a date range" })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "Effective upon receipt of this notice" }));
    expect(changedValue).toBe(EFFECTIVE_UPON_RECEIPT);

    rerender(renderSheet("1-day suspension", "Effective from  to "));
    fireEvent.click(screen.getByRole("button", { name: "Effectivity" }));
    fireEvent.click(screen.getByRole("option", { name: "For suspension: a date range" }));
    expect(screen.getByRole("button", { name: "Suspension start date" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Suspension end date" })).toBeInTheDocument();

    const startDate = addDays(new Date(), 1);
    fireEvent.click(screen.getByRole("button", { name: "Suspension start date" }));
    fireEvent.click(getCalendarDayButton(startDate));
    expect(changedValue).toBe(`Effective from ${isoDate(startDate)} to `);

    const endDate = addDays(startDate, 1);
    rerender(renderSheet("1-day suspension", `Effective from ${isoDate(startDate)} to `));
    fireEvent.click(screen.getByRole("button", { name: "Suspension end date" }));
    expect(getCalendarDayButton(new Date())).toBeDisabled();
    fireEvent.click(getCalendarDayButton(endDate));
    expect(changedValue).toBe(`Effective from ${isoDate(startDate)} to ${isoDate(endDate)}`);

    const range = `Effective from ${isoDate(startDate)} to ${isoDate(endDate)}`;
    rerender(renderSheet("1-day suspension", range));
    expect(screen.getAllByText(formatEffectivity(range, "1-day suspension"))).toHaveLength(2);
  });

  it("disables past dates for specific effectivity", () => {
    let changedValue = "";
    render(
      <DocumentSheet
        kind="nod"
        fields={{ penalty: "Written warning", effectivity: "Effective on " }}
        caseView={baseCase}
        editable
        onFieldChange={(_key, value) => {
          changedValue = value;
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Effectivity date" }));

    expect(getCalendarDayButton(addDays(new Date(), -1))).toBeDisabled();
    fireEvent.click(getCalendarDayButton(new Date()));
    expect(changedValue).toBe(`Effective on ${isoDate(new Date())}`);
  });

  it("marks missing effectivity as invalid after a submit attempt", () => {
    render(
      <DocumentSheet
        kind="nod"
        fields={{ penalty: "Written warning", effectivity: "" }}
        caseView={baseCase}
        editable
        tried
        requiredKeys={["effectivity"]}
      />,
    );

    const effectivity = screen.getByRole("button", { name: "Effectivity" });
    expect(effectivity).toHaveAttribute("aria-invalid", "true");
    expect(effectivity).toHaveClass("doc-required-empty");
  });

  it("renders NOD with selected paper size, effectivity text, and approver full name", () => {
    const { container, rerender } = render(
      <DocumentSheet
        kind="nod"
        fields={{
          to: "Leo Garcia",
          from: "Hannah Reyes",
          fromPosition: "HR Officer",
          date: "2026-12-10",
          caseCode: "HEAR-26-NOD1",
          subject: "Notice of Decision",
          employmentStatus: "Regular",
          purpose: "This notice communicates the decision after review.",
          violations: JSON.stringify([
            { article: "4.2", description: "Approval control exception" },
          ]),
          findings: "Found liable.",
          penalty: "1-day suspension",
          effectivity: "Effective immediately",
        }}
        approval={{
          byLabel: "You",
          byName: "Paula Lim",
          at: "2026-12-10T10:00:00.000Z",
          decision: "approved",
          remarks: "",
          signature: null,
        }}
        caseView={baseCase}
      />,
    );

    const article = container.querySelector("article")!;
    expect(article.style.maxWidth).toBe(`${PAPER_SIZES.a4.widthPx}px`);
    expect(article.style.minHeight).toBe(`${PAPER_SIZES.a4.minHeightPx}px`);
    expect(screen.getByText("Effective immediately")).toBeInTheDocument();
    expect(screen.getByText("Paula Lim")).toBeInTheDocument();
    expect(screen.getByText("Statement of Purpose")).toBeInTheDocument();
    expect(
      screen.getByText("This notice communicates the decision after review."),
    ).toBeInTheDocument();
    expect(screen.getByText("Code of Conduct Violations")).toBeInTheDocument();
    expect(screen.getByText("Approval control exception")).toBeInTheDocument();
    expect(screen.getByText("Employment Status")).toBeInTheDocument();
    expect(screen.getByText("Regular")).toBeInTheDocument();
    expect(screen.queryByText("Case no.")).not.toBeInTheDocument();
    expect(screen.queryByText("You")).not.toBeInTheDocument();

    rerender(
      <DocumentSheet
        kind="nod"
        paperSize="legal"
        fields={{
          to: "Leo Garcia",
          from: "Hannah Reyes",
          fromPosition: "HR Officer",
          date: "2026-12-10",
          caseCode: "HEAR-26-NOD1",
          subject: "Notice of Decision",
          employmentStatus: "Contract",
          findings: "Found liable.",
          penalty: "1-day suspension",
          effectivity: "Effective on 2026-12-20",
        }}
        caseView={baseCase}
      />,
    );

    expect(article.style.maxWidth).toBe(`${PAPER_SIZES.legal.widthPx}px`);
    expect(article.style.minHeight).toBe(`${PAPER_SIZES.legal.minHeightPx}px`);
    expect(screen.getByText("Effective on December 20, 2026")).toBeInTheDocument();

    rerender(
      <DocumentSheet
        kind="nod"
        paperSize="legal"
        fields={{
          penalty: "1-day suspension",
          effectivity: "Effective from 2026-12-15 to 2026-12-19",
        }}
        caseView={baseCase}
      />,
    );
    expect(screen.getByText("Effective December 15 to December 19, 2026")).toBeInTheDocument();
  });
});
