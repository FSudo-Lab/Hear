import { ConfirmationContent } from "@/components/confirm";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  Lock,
  Link2,
  Plus,
  Paperclip,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { PageHeader, Panel } from "@/components/app-shell";
import { Combobox, type ComboOption } from "@/components/combobox";
import { Field, FormError, inputClass } from "@/components/form-bits";
import { CasePeopleFields, type CasePersonDraft } from "@/components/case-people-fields";
import { DatePicker } from "@/components/date-picker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DraftStatus, UnsavedGuard, useDraft } from "@/components/unsaved";
import { PrivacyNote } from "@/components/privacy-note";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { errorText, getApi, useHear, useSession } from "@/lib/hear";
import { sendReportedNoticeEmail } from "@/lib/invite-email";
import { normalizeEvidenceUrl } from "@/lib/evidence";
import { groupDepartments } from "@/lib/departments";
import {
  DESCRIPTION_MAX,
  DESCRIPTION_MIN,
  EVIDENCE_TYPES,
  MAX_EVIDENCE_BYTES,
  MAX_EVIDENCE_MB,
  MAX_EVIDENCE_LINKS,
  policyLabel,
  type PersonRef,
  type CasePerson,
  type ReportInput,
  type ReporterNameVisibility,
} from "@/lib/types";

export const Route = createFileRoute("/_app/report")({
  head: () => ({ meta: [{ title: "File a report — Hear" }] }),
  component: ReportPage,
});

const MAX_FILES = 5;
/** Same "today" the server checks against, so the picker and the rule agree. */
const todayIso = () => new Date().toISOString().slice(0, 10);

type Form = {
  accusedId: string;
  people: CasePersonDraft[];
  categoryId: string;
  categoryOther: string;
  subcategory: string;
  subcategoryOther: string;
  sourceId: string;
  sourceOther: string;
  incidentDateFrom: string;
  incidentDateTo: string;
  multiDay: boolean;
  locationId: string;
  departmentId: string;
  departmentOther: string;
  description: string;
  approverId: string;
  evidenceLinks: string[];
  /** Published Code of Conduct section id, "none" for not sure, "" before choosing. */
  policySectionId: string;
};
const EMPTY: Form = {
  accusedId: "",
  people: [],
  categoryId: "",
  categoryOther: "",
  subcategory: "",
  subcategoryOther: "",
  sourceId: "",
  sourceOther: "",
  incidentDateFrom: "",
  incidentDateTo: "",
  multiDay: false,
  locationId: "",
  departmentId: "",
  departmentOther: "",
  description: "",
  approverId: "",
  evidenceLinks: [],
  policySectionId: "",
  termsAck: false,
};
type Errors = Partial<Record<keyof Form | "files", string>>;

const personOption = (p: PersonRef): ComboOption => ({
  value: p.id,
  label: p.name,
  detail: `${p.userCode} · ${p.position}${p.department ? `, ${p.department}` : ""}`,
  keywords: p.userCode,
});

function validate(f: Form, files: File[]): Errors {
  const e: Errors = {};
  const today = todayIso();
  if (!f.accusedId) e.accusedId = "Choose the person you are reporting.";
  if (!f.categoryId) e.categoryId = "Choose a category.";
  else if (f.categoryId === "other" && f.categoryOther.trim().length < 3)
    e.categoryOther = "Describe the category (at least 3 characters).";
  if (f.categoryId && f.categoryId !== "other" && !f.subcategory)
    e.subcategory = "Choose a subcategory.";
  if (f.subcategory === "Other" && f.subcategoryOther.trim().length < 3)
    e.subcategoryOther = "Describe the subcategory (at least 3 characters).";
  if (!f.sourceId) e.sourceId = "Tell us how you know about this.";
  else if (f.sourceId === "other") {
    if (f.sourceOther.trim().length < 3)
      e.sourceOther = "Describe how you know about this (at least 3 characters).";
    else if (f.sourceOther.trim().length > 300) e.sourceOther = "Keep it under 300 characters.";
  }
  if (
    f.people.some((p) => !p.name.trim() || !p.role || (p.role === "other" && !p.roleOther.trim()))
  )
    e.people = "Complete each person's name and role, or remove the entry.";
  if (!f.incidentDateFrom) e.incidentDateFrom = "Enter the date it happened.";
  else if (f.incidentDateFrom > today) e.incidentDateFrom = "The date cannot be in the future.";
  if (f.multiDay) {
    if (!f.incidentDateTo) e.incidentDateTo = "Enter the last date.";
    else if (f.incidentDateTo > today) e.incidentDateTo = "The date cannot be in the future.";
    else if (f.incidentDateFrom && f.incidentDateTo < f.incidentDateFrom)
      e.incidentDateTo = "The last date must be on or after the first date.";
  }
  if (!f.locationId) e.locationId = "Choose where it happened.";
  if (!f.departmentId) e.departmentId = "Choose the department.";
  else if (f.departmentId === "other" && f.departmentOther.trim().length < 2)
    e.departmentOther = "Enter the department name.";
  const len = f.description.trim().length;
  if (len < DESCRIPTION_MIN)
    e.description = `Write at least ${DESCRIPTION_MIN} characters (${DESCRIPTION_MIN - len} more).`;
  else if (len > DESCRIPTION_MAX) e.description = `Keep it under ${DESCRIPTION_MAX} characters.`;
  if (!f.approverId) e.approverId = "Choose an approver.";
  if (!f.termsAck)
    e.termsAck =
      "Confirm this report is true to the best of your knowledge and agree to the Terms and Conditions.";
  if (files.length > MAX_FILES) e.files = `Attach up to ${MAX_FILES} files.`;
  if (f.evidenceLinks.length > MAX_EVIDENCE_LINKS)
    e.evidenceLinks = `Attach up to ${MAX_EVIDENCE_LINKS} evidence links.`;
  else if (f.evidenceLinks.some((link) => link.trim() && !normalizeEvidenceUrl(link)))
    e.evidenceLinks = "Enter a valid link starting with https:// or http://.";
  return e;
}

const fileIcon = (t: string) =>
  t.startsWith("image/")
    ? FileImage
    : t.startsWith("video/")
      ? FileVideo
      : t.startsWith("audio/")
        ? FileAudio
        : FileText;
const fileSize = (n: number) =>
  n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toFixed(1)} MB`;

function Section({
  n,
  title,
  children,
  hint,
}: {
  n: number;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-5 border-t border-border pt-6">
      <div className="flex items-start gap-3">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-info-soft text-xs font-bold text-primary">
          {n}
        </span>
        <div>
          <h2 className="font-semibold leading-7">{title}</h2>
          {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

function ReportPage() {
  const { session } = useSession();
  const qc = useQueryClient();
  const me = session!.user;
  const people = useHear(["people"], (api) => api.listPeople());
  const approvers = useHear(["approvers"], (api) => api.listApprovers());
  const refData = useHear(["ref"], (api) => api.getReferenceData());
  const companySettings = useHear(["company-settings"], (api) => api.getCompanySettings());
  const coc = useHear(["coc"], (api) => api.getCodeOfConduct());
  const reporterVisibility: ReporterNameVisibility =
    companySettings.data?.reporterNameVisibility ?? "hidden";
  const visibilityNotice =
    reporterVisibility === "shown"
      ? "Your name will be visible to the employee you report."
      : "Your name will be kept confidential from the employee you report.";
  const [f, setF] = useState<Form>(EMPTY);
  const [files, setFiles] = useState<File[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{
    id: string;
    code: string;
    trackingToken: string;
    reporterNameVisibility: ReporterNameVisibility;
    reportedName: string;
    noticeError: string | null;
  } | null>(null);
  const [drag, setDrag] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (done) return;
    const main = document.getElementById("app-main");
    const form = formRef.current;
    if (!main || !form) return;
    const origin = new WeakMap<HTMLSelectElement, number>();
    const onFocus = (event: FocusEvent) => {
      const el = event.target;
      if (el instanceof HTMLSelectElement) origin.set(el, el.getBoundingClientRect().top);
    };
    const onScroll = () => {
      const el = document.activeElement;
      if (!(el instanceof HTMLSelectElement) || !form.contains(el)) return;
      const start = origin.get(el);
      const top = el.getBoundingClientRect().top;
      if (start === undefined) {
        origin.set(el, top);
        return;
      }
      if (Math.abs(top - start) > 12) {
        el.blur();
        origin.delete(el);
      }
    };
    form.addEventListener("focusin", onFocus);
    main.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      form.removeEventListener("focusin", onFocus);
      main.removeEventListener("scroll", onScroll);
    };
  }, [done]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setF((s) => ({ ...s, [k]: v }));
    if (errors[k])
      setErrors((e) => {
        const n = { ...e };
        delete n[k];
        return n;
      });
  };

  const ref = refData.data;
  const category = ref?.categories.find((c) => c.id === f.categoryId);
  const personOpts = useMemo(
    () => (people.data ?? []).filter((p) => p.role !== "admin").map(personOption),
    [people.data],
  );
  const involvedOpts = personOpts.filter((o) => o.value !== f.accusedId);
  const categoryOpts: ComboOption[] = [
    ...(ref?.categories ?? []).map((c) => ({
      value: c.id,
      label: c.name,
      detail: c.subcategories.join(", "),
      keywords: c.subcategories.join(" "),
    })),
    { value: "other", label: "Other", detail: "Not in the list — describe it" },
  ];
  // Only the live version: drafts never reach the report form.
  const policyOpts: ComboOption[] = [
    { value: "none", label: "I'm not sure", detail: "HR will match it to the right section" },
    ...(coc.data?.sections ?? []).map((s) => ({
      value: s.id,
      label: policyLabel(s),
      ...(s.content ? { detail: s.content.slice(0, 90) } : {}),
      keywords: s.content.slice(0, 300),
    })),
  ];
  const policyValid = !!coc.data?.sections.some((s) => s.id === f.policySectionId);
  // Departments follow the location: only that site's departments, or every site's
  // (grouped) when the reporter cannot remember where it happened. "Other" is always last.
  const unknownLocation = f.locationId === "unknown";
  const deptOpts: ComboOption[] =
    !ref || !f.locationId
      ? []
      : [
          ...(unknownLocation
            ? groupDepartments(ref).flatMap(({ location, departments }) =>
                departments.map((d) => ({
                  value: d.id,
                  label: d.name,
                  group: location.name,
                  keywords: location.name,
                })),
              )
            : ref.departments
                .filter((d) => d.locationId === f.locationId)
                .map((d) => ({ value: d.id, label: d.name }))),
          { value: "other", label: "Other", detail: "Not in the list — type its name" },
        ];
  const locationHasNoDepts = !!ref && !!f.locationId && !unknownLocation && deptOpts.length === 1;
  const staleDept =
    !!ref &&
    !!f.departmentId &&
    f.departmentId !== "other" &&
    !deptOpts.some((o) => o.value === f.departmentId);
  // A restored draft may point at a department that was turned off or moved since.
  useEffect(() => {
    if (staleDept) setF((s) => ({ ...s, departmentId: "" }));
  }, [staleDept]);
  const pickLocation = (v: string) => {
    if (v !== f.locationId) setF((s) => ({ ...s, departmentId: "", departmentOther: "" }));
    set("locationId", v);
  };
  const conflicted = new Set([
    me.id,
    f.accusedId,
    ...f.people.flatMap((p) => (p.employeeId ? [p.employeeId] : [])),
  ]);
  const descLen = f.description.trim().length;

  // Draft kept in this browser while the report is being written; cleared on submit.
  const isBlank = (v: Form) => JSON.stringify(v) === JSON.stringify(EMPTY);
  const draft = useDraft(`report:${me.id}`, f, {
    isEmpty: isBlank,
    onRestore: (v) => {
      const legacyIds = (v as Form & { involvedIds?: string[] }).involvedIds ?? [];
      const restoredPeople =
        v.people ??
        legacyIds.map((id) => ({
          key: crypto.randomUUID(),
          employeeId: id,
          name: people.data?.find((p) => p.id === id)?.name ?? "",
          role: "" as const,
          roleOther: "",
        }));
      // Require a fresh category choice instead of preselecting it from a saved draft.
      setF({
        ...EMPTY,
        ...v,
        people: restoredPeople,
        categoryId: "",
        subcategory: "",
        subcategoryOther: "",
        termsAck: false,
      });
      toast("Your draft was restored. Choose a category to continue.", {
        action: { label: "Start over", onClick: () => setF(EMPTY) },
      });
    },
  });
  const dirty = !done && (!isBlank(f) || files.length > 0);

  if (me.role === "admin")
    return (
      <>
        <PageHeader title="File a report" />
        <div className="rounded-2xl border border-border bg-card p-6 text-sm">
          System Admin accounts cannot file reports. Sign in with your personal employee account.
        </div>
      </>
    );

  function addFiles(list: FileList | null) {
    if (!list) return;
    const incoming = Array.from(list);
    const bad = incoming.find((x) => !EVIDENCE_TYPES.some((t) => x.type.startsWith(t)));
    const big = incoming.find((x) => x.size > MAX_EVIDENCE_BYTES);
    const next = [
      ...files,
      ...incoming.filter(
        (x) =>
          x !== bad &&
          x !== big &&
          EVIDENCE_TYPES.some((t) => x.type.startsWith(t)) &&
          x.size <= MAX_EVIDENCE_BYTES,
      ),
    ].slice(0, MAX_FILES);
    setFiles(next);
    setErrors((e) => {
      const n = { ...e };
      if (bad) n.files = `"${bad.name}" is not supported. Use images, videos, audio or PDF.`;
      else if (big) n.files = `"${big.name}" is larger than ${MAX_EVIDENCE_MB} MB.`;
      else if (files.length + incoming.length > MAX_FILES)
        n.files = `Only ${MAX_FILES} files can be attached. Extra files were left out.`;
      else delete n.files;
      return n;
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setServerError(null);
    const errs = validate(f, files);
    if (
      f.approverId &&
      (conflicted.has(f.approverId) || !approvers.data?.some((a) => a.id === f.approverId))
    ) {
      errs.approverId = "Choose an eligible approver.";
    }
    setErrors(errs);
    if (Object.keys(errs).length) {
      requestAnimationFrame(() =>
        formRef.current
          ?.querySelector<HTMLElement>("[aria-invalid=true], [data-invalid=true]")
          ?.scrollIntoView({ behavior: "smooth", block: "center" }),
      );
      return;
    }
    setConfirmSubmit(true);
  }

  async function sendReport() {
    const input: ReportInput = {
      accusedId: f.accusedId,
      involvedIds: f.people.flatMap((p) => (p.employeeId ? [p.employeeId] : [])),
      people: f.people.map(({ employeeId, name, role, roleOther }) => ({
        employeeId,
        name: name.trim(),
        role: role as CasePerson["role"],
        roleOther: roleOther.trim(),
      })),

      categoryId: f.categoryId,
      subcategory: f.categoryId === "other" ? "Other" : f.subcategory,
      severity: "low", // Required by the mock API; reporters no longer choose severity.
      sourceId: f.sourceId,
      ...(f.sourceId === "other" ? { sourceOther: f.sourceOther.trim() } : {}),
      incidentDateFrom: f.incidentDateFrom,
      locationId: f.locationId,
      departmentId: f.departmentId,
      description: f.description.trim(),
      approverId: f.approverId,
      ...(policyValid ? { policySectionId: f.policySectionId } : {}),
      evidenceLinks: f.evidenceLinks.filter((link) => link.trim()).map((link) => link.trim()),
      termsAccepted: true,
      ...(f.categoryId === "other" ? { categoryOther: f.categoryOther.trim() } : {}),
      ...(f.subcategory === "Other" ? { subcategoryOther: f.subcategoryOther.trim() } : {}),
      ...(f.multiDay && f.incidentDateTo ? { incidentDateTo: f.incidentDateTo } : {}),
      ...(f.departmentId === "other" ? { departmentOther: f.departmentOther.trim() } : {}),
    };
    setBusy(true);
    try {
      const submittedVisibility = reporterVisibility;
      const r = await getApi().submitReport(input, files);
      let noticeError: string | null = null;
      try {
        await sendReportedNoticeEmail({
          data: { to: r.reported.email, name: r.reported.name, code: r.code },
        });
      } catch (err) {
        noticeError = errorText(err);
      }
      draft.clear();
      await qc.invalidateQueries();
      setDone({
        ...r,
        reporterNameVisibility: submittedVisibility,
        reportedName: r.reported.name,
        noticeError,
      });
      window.scrollTo({ top: 0 });
    } catch (err) {
      setServerError(errorText(err));
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setBusy(false);
    }
  }

  if (done)
    return (
      <Confirmation
        result={done}
        onAnother={() => {
          setDone(null);
          setF(EMPTY);
          setFiles([]);
          setErrors({});
        }}
      />
    );

  return (
    <>
      <PageHeader
        title="File a report"
        description="Tell HR what happened. Fields marked * are required."
      />
      <AlertDialog open={confirmSubmit} onOpenChange={setConfirmSubmit}>
        <ConfirmationContent
          title="Submit this report?"
          summary={`Your selected approver will receive the report for review. ${visibilityNotice}`}
          confirmLabel="Submit report"
          onConfirm={sendReport}
        />
      </AlertDialog>
      <UnsavedGuard when={dirty && !busy} />
      <Panel>
        <form ref={formRef} onSubmit={submit} noValidate className="space-y-6">
          <div
            data-tour-feature="report"
            className="flex items-start gap-3 rounded-xl bg-accent/50 p-4 text-sm"
          >
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <p>
              <span className="font-semibold">
                {reporterVisibility === "shown"
                  ? "Reporter Visibility Notice."
                  : "Confidentiality Notice."}
              </span>{" "}
              <span className="text-muted-foreground">
                {visibilityNotice} HR and your approver will also see your name.
              </span>
            </p>
          </div>
          <FormError>{serverError}</FormError>

          <Section n={1} title="Who is involved">
            <Field
              label="Reported Person *"
              htmlFor="accused"
              error={errors.accusedId ?? null}
              hint="Search by name or employee ID. The ID tells apart people with the same name."
            >
              <Combobox
                id="accused"
                value={f.accusedId}
                invalid={!!errors.accusedId}
                options={personOpts}
                placeholder={people.isLoading ? "Loading people…" : "Choose a person"}
                searchPlaceholder="Search name or ID…"
                onChange={(v) => {
                  set("accusedId", v);
                  setF((s) => ({
                    ...s,
                    accusedId: v,
                    people: s.people.filter((p) => p.employeeId !== v),
                    approverId: s.approverId === v ? "" : s.approverId,
                  }));
                }}
              />
            </Field>
            <CasePeopleFields
              value={f.people}
              options={involvedOpts}
              showErrors={!!errors.people}
              onChange={(people) => {
                set("people", people);
                setF((s) => ({
                  ...s,
                  people,
                  approverId: people.some((p) => p.employeeId === s.approverId) ? "" : s.approverId,
                }));
              }}
            />
            {errors.people && (
              <p data-invalid className="text-xs text-destructive">
                {errors.people}
              </p>
            )}
          </Section>

          <Section n={2} title="What happened">
            <div className="grid min-w-0 gap-5 sm:grid-cols-2 [&>*]:min-w-0">
              <Field label="Category *" htmlFor="category" error={errors.categoryId ?? null}>
                <Combobox
                  id="category"
                  invalid={!!errors.categoryId}
                  value={f.categoryId}
                  options={categoryOpts}
                  placeholder="Choose a Category"
                  searchPlaceholder="Search categories…"
                  onChange={(v) => {
                    set("categoryId", v);
                    set("subcategory", "");
                    set("subcategoryOther", "");
                  }}
                />
              </Field>
              {f.categoryId === "other" ? (
                <Field
                  label="Describe the category *"
                  htmlFor="catOther"
                  error={errors.categoryOther ?? null}
                >
                  <input
                    id="catOther"
                    className={cn(inputClass, errors.categoryOther && "border-destructive")}
                    aria-invalid={!!errors.categoryOther || undefined}
                    value={f.categoryOther}
                    onChange={(e) => set("categoryOther", e.target.value)}
                    placeholder="e.g. Misuse of company vehicle"
                    maxLength={80}
                  />
                </Field>
              ) : (
                <Field label="Subcategory *" htmlFor="sub" error={errors.subcategory ?? null}>
                  <Combobox
                    id="sub"
                    disabled={!category}
                    invalid={!!errors.subcategory}
                    value={f.subcategory}
                    onChange={(v) => set("subcategory", v)}
                    placeholder={category ? "Choose a subcategory" : "Choose a category first"}
                    searchPlaceholder="Search subcategories…"
                    options={
                      category
                        ? [
                            ...category.subcategories.map((s) => ({ value: s, label: s })),
                            { value: "Other", label: "Other" },
                          ]
                        : []
                    }
                  />
                </Field>
              )}
            </div>
            {f.subcategory === "Other" && (
              <Field
                label="Describe the subcategory *"
                htmlFor="subOther"
                error={errors.subcategoryOther ?? null}
              >
                <input
                  id="subOther"
                  className={cn(inputClass, errors.subcategoryOther && "border-destructive")}
                  aria-invalid={!!errors.subcategoryOther || undefined}
                  value={f.subcategoryOther}
                  onChange={(e) => set("subcategoryOther", e.target.value)}
                  maxLength={80}
                />
              </Field>
            )}

            <Field
              label="Policy concerned"
              htmlFor="policy"
              hint={
                coc.data
                  ? "The Code of Conduct section this goes against, if you know it."
                  : "No Code of Conduct is published yet. HR will match the policy."
              }
            >
              <Combobox
                id="policy"
                disabled={!coc.data}
                value={policyValid || f.policySectionId === "none" ? f.policySectionId : ""}
                onChange={(v) => set("policySectionId", v)}
                placeholder={
                  coc.isPending ? "Loading the Code of Conduct…" : "Choose a section (optional)"
                }
                searchPlaceholder="Search by number, title or words…"
                empty="No section matches."
                options={policyOpts}
              />
            </Field>

            <Field
              label="How do you know about this? *"
              htmlFor="source"
              error={errors.sourceId ?? null}
            >
              <Combobox
                id="source"
                invalid={!!errors.sourceId}
                value={f.sourceId}
                onChange={(v) => set("sourceId", v)}
                placeholder="Choose one"
                searchPlaceholder="Search sources…"
                options={[
                  ...(ref?.sources ?? []).map((s) => ({ value: s.id, label: s.name })),
                  { value: "other", label: "Other" },
                ]}
              />
            </Field>
            {f.sourceId === "other" && (
              <Field
                label="Please specify how you know about this *"
                htmlFor="sourceOther"
                error={errors.sourceOther ?? null}
              >
                <input
                  id="sourceOther"
                  className={cn(inputClass, errors.sourceOther && "border-destructive")}
                  aria-invalid={!!errors.sourceOther || undefined}
                  value={f.sourceOther}
                  onChange={(e) => set("sourceOther", e.target.value)}
                  maxLength={300}
                />
              </Field>
            )}
          </Section>

          <Section n={3} title="When and where">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field
                label={f.multiDay ? "First date *" : "Date it happened *"}
                htmlFor="from"
                error={errors.incidentDateFrom ?? null}
              >
                <DatePicker
                  id="from"
                  max={todayIso()}
                  invalid={!!errors.incidentDateFrom}
                  value={f.incidentDateFrom}
                  onChange={(value) => set("incidentDateFrom", value)}
                />
              </Field>
              {f.multiDay && (
                <Field label="Last date *" htmlFor="to" error={errors.incidentDateTo ?? null}>
                  <DatePicker
                    id="to"
                    min={f.incidentDateFrom || undefined}
                    max={todayIso()}
                    invalid={!!errors.incidentDateTo}
                    value={f.incidentDateTo}
                    onChange={(value) => set("incidentDateTo", value)}
                  />
                </Field>
              )}
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-[var(--primary)]"
                checked={f.multiDay}
                onChange={(e) =>
                  setF((s) => ({ ...s, multiDay: e.target.checked, incidentDateTo: "" }))
                }
              />
              It happened over more than one day
            </label>
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Location *" htmlFor="loc" error={errors.locationId ?? null}>
                {ref && ref.locations.length === 0 ? (
                  <p
                    id="loc"
                    role="status"
                    className="rounded-xl border border-dashed border-border bg-muted px-3 py-2.5 text-sm text-muted-foreground"
                  >
                    No locations available. Ask HR to add one in Settings.
                  </p>
                ) : (
                  <Combobox
                    id="loc"
                    invalid={!!errors.locationId}
                    value={f.locationId === "unknown" ? "" : f.locationId}
                    disabled={f.locationId === "unknown"}
                    onChange={pickLocation}
                    placeholder="Choose a location"
                    searchPlaceholder="Search locations…"
                    options={(ref?.locations ?? []).map((s) => ({ value: s.id, label: s.name }))}
                  />
                )}
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-normal">
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--primary)]"
                    checked={f.locationId === "unknown"}
                    onChange={(e) => pickLocation(e.target.checked ? "unknown" : "")}
                  />
                  I don&apos;t remember the location
                </label>
              </Field>
              <Field
                label="Department where it happened *"
                htmlFor="dep"
                error={errors.departmentId ?? null}
                hint={
                  !f.locationId
                    ? "Choose a location first."
                    : locationHasNoDepts
                      ? "No departments set up for this location yet."
                      : null
                }
              >
                <Combobox
                  id="dep"
                  invalid={!!errors.departmentId}
                  value={f.departmentId}
                  disabled={!f.locationId}
                  onChange={(v) => set("departmentId", v)}
                  placeholder={f.locationId ? "Choose a department" : "Choose a location first"}
                  searchPlaceholder="Search departments…"
                  options={deptOpts}
                />
              </Field>
            </div>
            {f.departmentId === "other" && (
              <Field
                label="Department name *"
                htmlFor="depOther"
                error={errors.departmentOther ?? null}
              >
                <input
                  id="depOther"
                  className={cn(inputClass, errors.departmentOther && "border-destructive")}
                  aria-invalid={!!errors.departmentOther || undefined}
                  value={f.departmentOther}
                  onChange={(e) => set("departmentOther", e.target.value)}
                  maxLength={60}
                />
              </Field>
            )}
          </Section>

          <Section
            n={4}
            title="Describe what happened"
            hint="Stick to facts: what you saw or heard, when, and who was there."
          >
            <div className="space-y-1.5">
              <label htmlFor="desc" className="sr-only">
                Description *
              </label>
              <textarea
                id="desc"
                rows={8}
                maxLength={DESCRIPTION_MAX + 200}
                value={f.description}
                onChange={(e) => set("description", e.target.value)}
                aria-invalid={!!errors.description || undefined}
                aria-describedby={cn("desc-count desc-minimum", errors.description && "desc-error")}
                className={cn(
                  inputClass,
                  "h-auto min-h-[180px] resize-y py-2.5 leading-6",
                  errors.description && "border-destructive",
                )}
                placeholder="On [date], at [place], I saw…"
              />
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 text-xs">
                <span id="desc-minimum" className="text-muted-foreground">
                  Minimum of {DESCRIPTION_MIN} characters.
                </span>
                <span
                  id="desc-count"
                  className={cn(
                    "shrink-0 tabular-nums",
                    descLen > DESCRIPTION_MAX
                      ? "font-bold text-destructive"
                      : descLen < DESCRIPTION_MIN
                        ? "text-muted-foreground"
                        : "font-semibold text-success",
                  )}
                >
                  {descLen} {descLen === 1 ? "character" : "characters"}
                </span>
              </div>
              {errors.description && (
                <p id="desc-error" className="text-xs font-medium text-destructive">
                  {errors.description}
                </p>
              )}
              <PrivacyNote>
                {reporterVisibility === "shown"
                  ? "HR and your approver read this. The person you report does not see your raw words — they receive a formal Notice to Explain from HR — though your name will be visible to them."
                  : "HR and your approver read this. The person you report does not see your words or your name — they receive a formal Notice to Explain from HR."}
              </PrivacyNote>
            </div>
          </Section>

          <Section
            n={5}
            title="Evidence"
            hint={`Optional. Photos, videos, audio or PDF — up to ${MAX_FILES} files, ${MAX_EVIDENCE_MB} MB each. You can also attach up to ${MAX_EVIDENCE_LINKS} links.`}
          >
            <PrivacyNote>
              Only HR and the people assigned to the case can open your files. Each view is checked.
            </PrivacyNote>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                addFiles(e.dataTransfer.files);
              }}
              className={cn(
                "flex flex-col items-center rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors",
                drag ? "border-brand bg-secondary" : "border-input bg-muted/60",
              )}
              data-invalid={!!errors.files || undefined}
            >
              <Upload className="size-6 text-primary" />
              <p className="mt-2 text-sm font-semibold">Drag files here or</p>
              <Button
                type="button"
                variant="outline"
                className="mt-2"
                onClick={() => fileInput.current?.click()}
                disabled={files.length >= MAX_FILES}
              >
                <Paperclip />
                Choose files
              </Button>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                accept="image/*,video/*,audio/*,application/pdf"
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </div>
            {errors.files && <p className="text-xs font-medium text-destructive">{errors.files}</p>}
            {files.length > 0 && (
              <ul className="space-y-2">
                {files.map((file, i) => {
                  const Icon = fileIcon(file.type);
                  return (
                    <li
                      key={`${file.name}-${i}`}
                      className="flex items-center gap-3 rounded-lg border border-border px-3 py-2"
                    >
                      <Icon className="size-5 shrink-0 text-primary" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{file.name}</span>
                        <span className="text-xs text-muted-foreground">{fileSize(file.size)}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setFiles((s) => s.filter((_, j) => j !== i))}
                        aria-label={`Remove ${file.name}`}
                        className="flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="space-y-3 rounded-xl border border-border p-4">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <Link2 className="size-4 text-primary" />
                  Evidence links
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Add a Google Drive, OneDrive, Dropbox, or other shared link. Make sure HR and your
                  approver have access.
                </p>
              </div>
              {f.evidenceLinks.map((link, i) => {
                const invalid = !!link.trim() && !normalizeEvidenceUrl(link);
                return (
                  <div key={i} className="flex items-end gap-2">
                    <div className="min-w-0 flex-1">
                      <Field label={`Evidence link ${i + 1}`} htmlFor={`evidence-link-${i}`}>
                        <input
                          id={`evidence-link-${i}`}
                          type="url"
                          value={link}
                          maxLength={2048}
                          placeholder="https://drive.google.com/…"
                          className={cn(
                            inputClass,
                            errors.evidenceLinks && invalid && "border-destructive",
                          )}
                          aria-invalid={(!!errors.evidenceLinks && invalid) || undefined}
                          aria-describedby={
                            errors.evidenceLinks ? "evidence-links-error" : undefined
                          }
                          onChange={(e) =>
                            set(
                              "evidenceLinks",
                              f.evidenceLinks.map((v, j) => (j === i ? e.target.value : v)),
                            )
                          }
                        />
                      </Field>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-11 shrink-0"
                      aria-label={`Remove evidence link ${i + 1}`}
                      onClick={() =>
                        set(
                          "evidenceLinks",
                          f.evidenceLinks.filter((_, j) => j !== i),
                        )
                      }
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                );
              })}
              {errors.evidenceLinks && (
                <p
                  id="evidence-links-error"
                  data-invalid
                  className="text-xs font-medium text-destructive"
                >
                  {errors.evidenceLinks}
                </p>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={f.evidenceLinks.length >= MAX_EVIDENCE_LINKS}
                onClick={() => set("evidenceLinks", [...f.evidenceLinks, ""])}
              >
                <Plus className="size-4" />
                Add link
              </Button>
            </div>
          </Section>

          <Section
            n={6}
            title="Choose an approver *"
            hint="The approver checks your report before the investigation starts. People named in the report cannot be the approver."
          >
            <PrivacyNote>
              The approver sees your report and your name while reviewing it.
            </PrivacyNote>
            {approvers.data?.length === 0 && (
              <p role="status">No approvers available. Ask HR to assign one in Settings.</p>
            )}
            <Field label="Approver *" htmlFor="approver" error={errors.approverId ?? null}>
              <Combobox
                id="approver"
                disabled={approvers.data?.length === 0}
                value={f.approverId}
                invalid={!!errors.approverId}
                placeholder={approvers.isLoading ? "Loading approvers…" : "Choose an approver"}
                searchPlaceholder="Search approver name or number…"
                empty="No matching approvers."
                onChange={(v) => set("approverId", v)}
                options={(approvers.data ?? []).map((a) => ({
                  value: a.id,
                  label: `Approver ${a.approverNumber} — ${a.name}`,
                  detail: [
                    [a.position, a.department].filter(Boolean).join(", "),
                    conflicted.has(a.id) ? "Named in this report" : "",
                  ]
                    .filter(Boolean)
                    .join(" · "),
                  keywords: a.userCode,
                  disabled: conflicted.has(a.id),
                }))}
              />
            </Field>
          </Section>

          <div className="space-y-2 border-t border-border pt-6">
            <label className="flex items-start gap-3 text-sm">
              <Checkbox
                id="terms-ack"
                checked={f.termsAck}
                onCheckedChange={(v) => set("termsAck", v === true)}
                aria-invalid={!!errors.termsAck}
                className="mt-0.5"
              />
              <span>
                I confirm this report is true to the best of my knowledge and I agree to the{" "}
                <Link to="/terms" className="font-semibold text-primary hover:underline">
                  Terms and Conditions
                </Link>
              </span>
            </label>
            {errors.termsAck && (
              <p id="terms-ack-error" data-invalid className="text-xs font-medium text-destructive">
                {errors.termsAck}
              </p>
            )}
          </div>

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <p className="text-xs font-medium text-foreground">{visibilityNotice}</p>
              <p className="text-xs text-muted-foreground">
                You'll get a case code and a tracking key to follow your report.
              </p>
              <DraftStatus savedAt={draft.savedAt} dirty={dirty} />
            </div>
            <Button type="submit" disabled={busy || !f.termsAck} className="h-11 rounded-xl px-6">
              {busy ? "Submitting…" : "Submit report"}
              <Send />
            </Button>
          </div>
        </form>
      </Panel>
    </>
  );
}

function CopyButton({
  text,
  label,
  caption = "Copy",
}: {
  text: string;
  label: string;
  caption?: string;
}) {
  const [ok, setOk] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-9"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          /* clipboard blocked: the text is still on screen */
        }
        setOk(true);
        setTimeout(() => setOk(false), 1600);
      }}
      aria-label={`Copy ${label}`}
    >
      {ok ? (
        <>
          <Check />
          Copied
        </>
      ) : (
        <>
          <Copy />
          {caption}
        </>
      )}
    </Button>
  );
}

function Confirmation({
  result,
  onAnother,
}: {
  result: {
    id: string;
    code: string;
    trackingToken: string;
    reporterNameVisibility: ReporterNameVisibility;
    reportedName: string;
    noticeError: string | null;
  };
  onAnother: () => void;
}) {
  return (
    <div className="mx-auto max-w-xl">
      <div className="card-soft p-5 text-center sm:p-8">
        <CheckCircle2 className="mx-auto size-12 text-success" />
        <h1 className="mt-4 text-2xl font-semibold">Report submitted</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Thank you for speaking up. Save these two codes — you need both to check the status
          without signing in.
        </p>
        <dl className="mt-6 space-y-3 text-left">
          {[
            { k: "Case code", v: result.code },
            { k: "Tracking key", v: result.trackingToken },
          ].map((r) => (
            <div
              key={r.k}
              className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted px-4 py-3"
            >
              <div>
                <dt className="text-xs font-semibold text-muted-foreground">{r.k}</dt>
                <dd className="font-mono text-xl font-bold tracking-wide">{r.v}</dd>
              </div>
              <CopyButton text={r.v} label={r.k} />
            </div>
          ))}
        </dl>
        <div className="mt-3">
          <CopyButton
            text={`Hear case code: ${result.code}\nTracking key: ${result.trackingToken}`}
            label="both codes"
            caption="Copy both codes"
          />
        </div>
        <p className="mt-5 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <Lock className="size-3.5" />
          {result.reporterNameVisibility === "shown"
            ? "Your name will be visible to the employee you report."
            : "Your name will be kept confidential from the employee you report."}
        </p>
        <p className="mt-3 text-sm text-muted-foreground">
          {result.noticeError
            ? `The report was saved, but the email to ${result.reportedName} could not be sent. ${result.noticeError}`
            : `${result.reportedName} was emailed that a report was filed. The email does not include what you wrote or your name.`}
        </p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Button asChild className="h-11">
            <Link to="/cases/$caseId" params={{ caseId: result.id }}>
              Open the case
              <ArrowRight />
            </Link>
          </Button>
          <Button variant="outline" className="h-11" onClick={onAnother}>
            File another report
          </Button>
        </div>
      </div>
    </div>
  );
}
