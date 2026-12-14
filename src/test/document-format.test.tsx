import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DocumentSheet } from "@/components/case/document-sheet";
import { PAPER_SIZES, defaultFields, formatEffectivity } from "@/lib/documents";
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

  it("formats NOD effectivity values cleanly", () => {
    expect(formatEffectivity("Effective immediately")).toBe("Effective immediately");
    expect(formatEffectivity("Effective on 2026-12-15")).toBe("Effective on December 15, 2026");
    expect(formatEffectivity("Effective on ")).toBe("");
    expect(formatEffectivity("")).toBe("");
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
  });
});
