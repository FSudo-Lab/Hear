import type { TermsSection } from "./types";

/** Shown above the terms so readers know this is not the client's final legal text. */
export const TERMS_DRAFT_NOTE =
  "Suggested draft for the company to confirm. Replace this text with the version from the company's legal team before using Hear for real reports.";

/**
 * Starting text only. The client (or their legal team) supplies the final wording.
 * HR or a System Admin can replace it in Settings and publish a new version.
 */
export const SUGGESTED_TERMS: TermsSection[] = [
  {
    id: "purpose",
    title: "Purpose of Hear and who may use it",
    body: "Hear is a workplace tool for reporting concerns and following them through a documented process. Only people with an account from this company may use it. Do not use Hear for emergencies or for matters that belong to the police or another authority.",
  },
  {
    id: "good-faith",
    title: "Reporting in good faith",
    body: "File a report only when you believe it is true. Knowingly filing a false report, or leaving out facts to mislead the people reviewing it, may lead to action under company policy. You do not need to be certain of every detail. Say what you know and what you are unsure about.",
  },
  {
    id: "confidentiality",
    title: "Confidentiality and your identity",
    body: 'Hear is confidential, not anonymous. HR and the approver assigned to your report can see your name. Whether the employee you report can see your name depends on the company\'s reporter-name setting at the time you file. That choice is saved on the case and does not change if the company setting changes later. When the setting is Hidden, the reported employee sees "Confidential reporter". When it is Shown, they see your full name.',
  },
  {
    id: "retaliation",
    title: "No retaliation",
    body: "The company does not allow retaliation against someone for filing a report in good faith, for taking part in a review, or for refusing to join in retaliation. If you believe you are being treated unfairly because of a report, tell HR.",
  },
  {
    id: "privacy",
    title: "Data privacy",
    body: "Hear handles personal information under the Data Privacy Act of 2012 (Republic Act No. 10173). A report may include your name, the names of the people involved, what happened, dates, location, evidence files, and messages on the case. HR, the assigned approver, and people HR adds to the case can see what they need for the review. The reported employee does not see the reporter's name when the case was filed under Hidden. Case records stay for as long as the company needs them for the review, for its records, and to meet legal duties, then are kept or removed under the company's retention practice. This demo keeps data in the browser only and is not for real reports.",
  },
  {
    id: "ai",
    title: "AI assistant",
    body: "When the company's AI assistant is on, Hear Assist may send the case details the person using it can already see to Google Gemini, on a paid tier that does not use them to train its models, to answer questions and draft notices. Only token counts are kept, not the questions or answers. A person reviews every AI suggestion and decides; Hear Assist never submits, approves or decides anything. The System Admin can turn the AI assistant off.",
  },
  {
    id: "use",
    title: "Acceptable use",
    body: "Upload evidence that is relevant to the report and that you are allowed to share. Do not upload malware, unrelated personal data, or files you know are illegal. In case chat, stay on the case, do not harass anyone, and do not share the case outside the people Hear already shows it to.",
  },
  {
    id: "changes",
    title: "Changes to these terms",
    body: "HR or a System Admin may update these terms and publish a new version. The next time you sign in after a new version is published, Hear asks you to read and accept it before you continue. The version you accepted, and when you accepted it, is kept on your account. Each report also records the version in effect when you submitted it.",
  },
];
