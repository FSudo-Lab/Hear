import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DocumentSheet, buildNteSignatories } from "@/components/case/document-sheet";
import type { CaseView } from "@/lib/types";

function makeCaseView(overrides: Partial<CaseView> = {}): CaseView {
  return {
    id: "c_test",
    code: "HEAR-26-TEST",
    status: "nte_review",
    category: "Workplace conduct",
    subcategory: "Disrespect",
    severity: "medium",
    department: "Operations",
    accusedName: "Ethan Cruz",
    relation: "hr",
    incidentDate: "2026-12-01",
    createdAt: "2026-12-02T08:00:00.000Z",
    updatedAt: "2026-12-02T09:00:00.000Z",
    nteDueAt: "2026-12-07T08:00:00.000Z",
    needsMyAction: false,
    reporter: { id: "u_rep", name: "Mia Santos" },
    reporterNameVisibility: "hidden",
    policy: null,
    accused: {
      id: "u_acc",
      userCode: "EMP-002",
      name: "Ethan Cruz",
      role: "employee",
      department: "Operations",
      position: "Analyst",
    },
    involved: [],
    people: [
      { employeeId: "u_w1", name: "Witness One", role: "witness", roleOther: "" },
      { employeeId: "u_w2", name: "Witness Two", role: "witness", roleOther: "" },
      { employeeId: "u_w3", name: "Witness Three", role: "witness", roleOther: "" },
      { employeeId: "u_co", name: "Co Respondent", role: "co_respondent", roleOther: "" },
      { employeeId: "u_aff", name: "Ana Garcia", role: "affected", roleOther: "" },
      { employeeId: null, name: "External Observer", role: "other", roleOther: "Security Guard" },
    ],
    approver: {
      id: "u_app",
      userCode: "APR-001",
      name: "Paula Reyes",
      role: "employee",
      isApprover: true,
      approverNumber: 1,
      department: null,
      position: "VP Operations",
    },
    noApproverAvailable: false,
    assignedHr: {
      id: "u_hr",
      userCode: "HR-001",
      name: "Clara Lim",
      role: "hr",
      department: "HR",
      position: "HR Manager",
    },
    description: "Incident details.",
    source: "Direct report",
    location: "Makati HQ",
    incidentDateTo: null,
    explanationLapsed: false,
    resolutionSummary: null,
    participants: [],
    invites: [],
    permissions: {
      viewReporter: true,
      viewEvidence: true,
      uploadEvidence: true,
      viewPrivateChat: true,
      viewPartiesChat: false,
      viewGroupChat: true,
      postGroupChat: true,
      manageParticipants: true,
      decideReport: false,
      draftNte: true,
      decideDocument: false,
      submitExplanation: false,
      proceedWithoutExplanation: false,
      draftNod: false,
      useAssistant: true,
    },
    documents: [],
    log: [],
    version: 1,
    ...overrides,
  };
}

describe("NTE Signatories", () => {
  it("renders one signature line per person across all present roles", () => {
    const caseView = makeCaseView();
    const hrSig = {
      name: "Clara Lim",
      image: "data:image/png;base64,iVBORw0KGgo=",
      signedAt: "2026-12-03T10:00:00.000Z",
    };
    const appSig = {
      name: "Paula Reyes",
      image: "data:image/png;base64,iVBORw0KGgo=",
      signedAt: "2026-12-04T11:00:00.000Z",
    };

    render(
      <DocumentSheet
        kind="nte"
        fields={{
          to: "Ethan Cruz",
          from: "Clara Lim",
          fromPosition: "HR Manager",
          date: "2026-12-03",
          caseCode: "HEAR-26-TEST",
          subject: "Notice to Explain",
          allegations: "Details",
          policy: "Section 1.1",
          instructions: "Reply within 5 days",
        }}
        signature={hrSig}
        approval={{
          byLabel: "Paula Reyes",
          at: "2026-12-04T11:00:00.000Z",
          decision: "approved",
          remarks: "",
          signature: appSig,
        }}
        caseView={caseView}
      />,
    );

    const footer = screen.getByText("Signatories").closest("footer")!;
    const signatories = within(footer);
    expect(signatories.getByText("Mia Santos")).toBeInTheDocument();
    expect(signatories.getByText("Ethan Cruz")).toBeInTheDocument();
    expect(signatories.getByText("Co Respondent")).toBeInTheDocument();
    expect(signatories.getByText("Witness One")).toBeInTheDocument();
    expect(signatories.getByText("Witness Two")).toBeInTheDocument();
    expect(signatories.getByText("Witness Three")).toBeInTheDocument();
    expect(signatories.getByText("Ana Garcia")).toBeInTheDocument();
    expect(signatories.getByText("Affected Person")).toBeInTheDocument();
    expect(signatories.getByText("External Observer")).toBeInTheDocument();
    expect(signatories.getByText("Security Guard")).toBeInTheDocument();
    expect(signatories.getByText("Clara Lim")).toBeInTheDocument();
    expect(signatories.getByText("Paula Reyes")).toBeInTheDocument();
    expect(signatories.getByAltText("Signature of Clara Lim")).toBeInTheDocument();
    expect(signatories.getByAltText("Signature of Paula Reyes")).toBeInTheDocument();
    expect(signatories.getByText("Date signed: December 3, 2026")).toBeInTheDocument();
    expect(signatories.getByText("Date signed: December 4, 2026")).toBeInTheDocument();
    expect(signatories.getAllByText("Date signed: ____________").length).toBe(8);
  });

  it("hides roles with no people in the case", () => {
    const caseView = makeCaseView({ people: [], involved: [] });
    const signatories = buildNteSignatories({
      caseView,
      fields: { from: "Clara Lim", fromPosition: "HR Manager" },
      signature: null,
      approval: null,
    });

    expect(signatories.map((s) => s.label)).toEqual([
      "Reporter",
      "Reported employee",
      "Issued by (HR)",
      "Approved by (Approver)",
    ]);
    expect(signatories.some((s) => s.label === "Witness")).toBe(false);
    expect(signatories.some((s) => s.label === "Other person involved")).toBe(false);
  });

  it("displays the approver's full name instead of 'You' when viewed by the approver", () => {
    const caseView = makeCaseView();
    const signatories = buildNteSignatories({
      caseView,
      fields: { from: "Clara Lim", fromPosition: "HR Manager" },
      signature: null,
      approval: {
        byLabel: "You",
        byName: "Paula Reyes",
        byPosition: "VP Operations",
        at: "2026-12-04T11:00:00.000Z",
        decision: "approved",
        remarks: "",
        signature: null,
      },
    });

    const approver = signatories.find((s) => s.label === "Approved by (Approver)");
    expect(approver?.name).toBe("Paula Reyes");
    expect(approver?.name).not.toBe("You");
    expect(approver?.role).toBe("VP Operations");
  });

  it("signs with the approver who decided the notice, not the one who decided the report (H-021)", () => {
    const signatories = buildNteSignatories({
      caseView: makeCaseView(),
      fields: { from: "Clara Lim", fromPosition: "HR Manager" },
      signature: null,
      approval: {
        byLabel: "Dante Villanueva",
        byName: "Dante Villanueva",
        byPosition: "Compliance Officer",
        at: "2026-12-04T11:00:00.000Z",
        decision: "approved",
        remarks: "",
        signature: null,
      },
    });
    const approver = signatories.find((s) => s.label === "Approved by (Approver)");
    expect(approver?.name).toBe("Dante Villanueva");
    expect(approver?.role).toBe("Compliance Officer");
  });

  it("leaves the approver line blank until an approver decides", () => {
    const signatories = buildNteSignatories({
      caseView: makeCaseView({ approver: null }),
      fields: { from: "Clara Lim", fromPosition: "HR Manager" },
      signature: null,
      approval: null,
    });
    const approver = signatories.find((s) => s.key === "approver");
    expect(approver?.name).toBe("");
    expect(approver?.muted).toBe(true);
  });
});
