import { ConfirmationContent } from "@/components/confirm";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Columns3,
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
  Rows3,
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { DraftStatus, UnsavedGuard, useDraft } from "@/components/unsaved";
import { PrivacyNote } from "@/components/privacy-note";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { errorText, getApi, useHear, useSession } from "@/lib/hear";
import { normalizeEvidenceUrl } from "@/lib/evidence";
import {
  DESCRIPTION_MAX,
  DESCRIPTION_MIN,
  EVIDENCE_TYPES,
  MAX_EVIDENCE_BYTES,
  MAX_EVIDENCE_MB,
  MAX_EVIDENCE_LINKS,
  type PersonRef,
  type CasePerson,
  type ReportInput,
  type ReporterNameVisibility,
  type ReportLayout,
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
  /** "I don't remember the date" (Hear revisions #21). */
  dateUnknown: boolean;
  locationId: string;
  departmentId: string;
  departmentOther: string;
  description: string;
  evidenceLinks: string[];
  /** The reporter confirms the report is true and agrees to the Terms. */
  termsAck: boolean;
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
  dateUnknown: false,
  locationId: "",
  departmentId: "",
  departmentOther: "",
  description: "",
  evidenceLinks: [],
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
  if (f.dateUnknown) {
    // The filing date is kept, marked as not remembered.
  } else if (!f.incidentDateFrom)
    e.incidentDateFrom = 'Enter the date it happened, or tick "I don\'t remember the date".';
  else if (f.incidentDateFrom > today) e.incidentDateFrom = "The date cannot be in the future.";
  if (f.multiDay && !f.dateUnknown) {
    if (!f.incidentDateTo) e.incidentDateTo = "Enter the last date.";
    else if (f.incidentDateTo > today) e.incidentDateTo = "The date cannot be in the future.";
    else if (f.incidentDateFrom && f.incidentDateTo < f.incidentDateFrom)
      e.incidentDateTo = "The last date must be on or after the first date.";
  }
  if (!f.locationId) e.locationId = "Choose where it happened.";
  // Someone who can't remember where it happened may not know the department either (#3).
  if (!f.departmentId) {
    if (f.locationId !== "unknown") e.departmentId = "Choose the department.";
  } else if (f.departmentId === "other" && f.departmentOther.trim().length < 2)
    e.departmentOther = "Enter the department name.";
  const len = f.description.trim().length;
  if (len < DESCRIPTION_MIN)
    e.description = `Write at least ${DESCRIPTION_MIN} characters (${DESCRIPTION_MIN - len} more).`;
  else if (len > DESCRIPTION_MAX) e.description = `Keep it under ${DESCRIPTION_MAX} characters.`;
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
  className,
}: {
  n: number;
  title: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        className,
        "space-y-5 border-t border-border pt-6 first:border-t-0 first:pt-0 onepage:space-y-3 onepage:border-t-0 onepage:pt-0",
      )}
    >
      <div className="flex items-start gap-3">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-info-soft text-xs font-bold text-primary onepage:size-6">
          {n}
        </span>
        <div>
          <h2 className="font-semibold leading-7 onepage:leading-6">{title}</h2>
          {hint && <p className="text-sm text-muted-foreground onepage:text-xs">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

const LAYOUTS = [
  { value: "scroll", label: "Scroll", Icon: Rows3 },
  { value: "onepage", label: "One page", Icon: Columns3 },
] as const;

/** Scroll | One page (H-027). Switches at once; the choice is then saved to the account. */
function useReportLayout() {
  const { session, refresh } = useSession();
  const [chosen, setChosen] = useState<ReportLayout | null>(null);
  const layout = chosen ?? session!.user.reportLayout;
  async function choose(next: ReportLayout) {
    if (next === layout) return;
    setChosen(next);
    try {
      await getApi().updateProfile({ reportLayout: next });
      await refresh();
    } catch {
      toast.error("Your layout choice could not be saved, so it applies to this visit only.");
    }
  }
  return { layout, choose };
}

function LayoutToggle({
  value,
  onChange,
}: {
  value: ReportLayout;
  onChange: (layout: ReportLayout) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      // Clicking the current option sends "": one layout is always on.
      onValueChange={(v) => v && onChange(v as ReportLayout)}
      aria-label="Form layout"
      className="rounded-xl border border-border bg-card p-1"
    >
      {LAYOUTS.map(({ value: v, label, Icon }) => (
        <ToggleGroupItem
          key={v}
          value={v}
          className="px-3 data-[state=on]:bg-info-soft data-[state=on]:text-primary"
        >
          <Icon aria-hidden />
          {label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function ReportPage() {
  const { session } = useSession();
  const { layout, choose } = useReportLayout();
  const qc = useQueryClient();
  const me = session!.user;
  const people = useHear(["people"], (api) => api.listPeople());
  const refData = useHear(["ref"], (api) => api.getReferenceData());
  const companySettings = useHear(["company-settings"], (api) => api.getCompanySettings());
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
  const deptOpts: ComboOption[] = [
    ...(ref?.departments ?? []).map((d) => ({ value: d.id, label: d.name })),
    { value: "other", label: "Other", detail: "Type the department name" },
  ];
  const staleDept =
    !!ref &&
    !!f.departmentId &&
    f.departmentId !== "other" &&
    !deptOpts.some((o) => o.value === f.departmentId);
  // A restored draft may point at a department that was turned off or moved since.
  useEffect(() => {
    if (staleDept) setF((s) => ({ ...s, departmentId: "" }));
  }, [staleDept]);
  const pickLocation = (v: string) => set("locationId", v);
  const descLen = f.description.trim().length;

  // Draft kept in this browser while the report is being written; cleared on submit.
  const isBlank = (v: Form) => JSON.stringify(v) === JSON.stringify(EMPTY);
  const draft = useDraft(`report:${me.id}`, f, {
    isEmpty: isBlank,
    onRestore: (saved) => {
      const { policySectionId: _policy, ...v } = saved as Form & { policySectionId?: string };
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
      // Require a fresh category choice instead of preselecting it from a saved draft, except
      // "Other": its description was typed by hand and would be hidden until it is chosen again.
      const keepOther = v.categoryId === "other";
      setF({
        ...EMPTY,
        ...v,
        people: restoredPeople,
        categoryId: keepOther ? "other" : "",
        subcategory: "",
        subcategoryOther: "",
        termsAck: false,
      });
      toast(`Your draft was restored.${keepOther ? "" : " Choose a category to continue."}`, {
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
      incidentDateFrom: f.dateUnknown ? "" : f.incidentDateFrom,
      ...(f.dateUnknown ? { incidentDateUnknown: true } : {}),
      locationId: f.locationId,
      departmentId: f.departmentId,
      description: f.description.trim(),
      evidenceLinks: f.evidenceLinks.filter((link) => link.trim()).map((link) => link.trim()),
      termsAccepted: true,
      ...(f.categoryId === "other" ? { categoryOther: f.categoryOther.trim() } : {}),
      ...(f.subcategory === "Other" ? { subcategoryOther: f.subcategoryOther.trim() } : {}),
      ...(f.multiDay && !f.dateUnknown && f.incidentDateTo
        ? { incidentDateTo: f.incidentDateTo }
        : {}),
      ...(f.departmentId === "other" ? { departmentOther: f.departmentOther.trim() } : {}),
    };
    setBusy(true);
    try {
      const submittedVisibility = reporterVisibility;
      const r = await getApi().submitReport(input, files);
      let noticeError: string | null = null;
      try {
        await getApi().sendEmail({ kind: "reported", code: r.code });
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
        // Below xl both layouts stack the same way, so there is nothing to choose.
        actionsClassName="max-xl:hidden"
        actions={<LayoutToggle value={layout} onChange={(v) => void choose(v)} />}
        description={
          <span data-tour-feature="report" className="flex items-start gap-1.5">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
            <span>
              <span className="font-semibold text-foreground">
                {reporterVisibility === "shown" ? "Reporter visibility:" : "Confidential:"}
              </span>{" "}
              {visibilityNotice} HR and the approvers will see it. Fields marked * are required.
            </span>
          </span>
        }
      />
      <AlertDialog open={confirmSubmit} onOpenChange={setConfirmSubmit}>
        <ConfirmationContent
          title="Submit this report?"
          summary={`Your report will be sent to the company's approvers for review. ${visibilityNotice}`}
          confirmLabel="Submit report"
          onConfirm={sendReport}
        />
      </AlertDialog>
      <UnsavedGuard when={dirty && !busy} />
      {/* H-027: "onepage:" classes apply only in the One page layout on laptop screens (xl and up).
          There the form fits one screen in three columns (H-025) and long lists and the
          description scroll inside their own area. Otherwise the sections stack and grow. */}
      <Panel {...(layout === "onepage" && { className: "xl:p-5" })}>
        <form
          data-report-layout={layout}
          ref={formRef}
          onSubmit={submit}
          noValidate
          className="space-y-5 onepage:space-y-3"
        >
          {!session?.signature && (
            <p
              role="status"
              className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
            >
              Every report carries your eSignature.{" "}
              <Link to="/settings" hash="signature" className="font-semibold underline">
                Add your eSignature in Settings
              </Link>{" "}
              before you submit.
            </p>
          )}
          <FormError>{serverError}</FormError>
          {/* Columns: Who is involved | What happened | When and where + Evidence. "What happened"
              sets the height; the other two columns take no height of their own (h-0 +
              min-h-full), so their lists scroll inside instead of growing the page. */}
          <div className="space-y-5 onepage:grid onepage:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)] onepage:gap-6 onepage:space-y-0 [&>*]:min-w-0">
            <Section
              n={1}
              title="Who is involved"
              className="onepage:flex onepage:h-0 onepage:min-h-full onepage:flex-col onepage:overflow-y-auto onepage:overscroll-contain"
            >
              <Field
                label="Reported Person *"
                htmlFor="accused"
                error={errors.accusedId ?? null}
                hint="Search by name or employee ID."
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
                    }));
                  }}
                />
              </Field>
              <CasePeopleFields
                className="onepage:flex onepage:min-h-0 onepage:flex-1 onepage:flex-col"
                value={f.people}
                options={involvedOpts}
                showErrors={!!errors.people}
                onChange={(people) => {
                  set("people", people);
                  setF((s) => ({ ...s, people }));
                }}
              />
              {errors.people && (
                <p data-invalid className="text-xs text-destructive">
                  {errors.people}
                </p>
              )}
            </Section>

            <Section n={2} title="What happened">
              <div className="grid min-w-0 gap-5 sm:grid-cols-2 onepage:gap-3 [&>*]:min-w-0">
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
                      placeholder={category ? "Choose a subcategory" : "Pick a category first"}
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

              <div className="space-y-1.5">
                <label htmlFor="desc" className="block text-sm font-semibold">
                  Describe what happened *
                </label>
                <p id="desc-hint" className="text-xs text-muted-foreground">
                  Stick to facts: what you saw or heard, when, and who was there.
                </p>
                <textarea
                  id="desc"
                  rows={8}
                  maxLength={DESCRIPTION_MAX + 200}
                  value={f.description}
                  onChange={(e) => set("description", e.target.value)}
                  aria-invalid={!!errors.description || undefined}
                  aria-describedby={cn(
                    "desc-hint desc-count desc-minimum",
                    errors.description && "desc-error",
                  )}
                  className={cn(
                    inputClass,
                    "field-sizing-content h-auto min-h-[180px] resize-y py-2.5 leading-6",
                    "onepage:h-28 onepage:min-h-0 onepage:resize-none onepage:overflow-y-auto",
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
                    ? "HR and the approvers read this. Once the person you report gets a Notice to Explain, they can read it too, with your name."
                    : "HR and the approvers read this. Once the person you report gets a Notice to Explain, they can read it too, but not your name."}
                </PrivacyNote>
              </div>
            </Section>

            <div className="space-y-5 border-t border-border pt-6 onepage:flex onepage:h-0 onepage:min-h-full onepage:flex-col onepage:gap-3 onepage:space-y-0 onepage:overflow-y-auto onepage:overscroll-contain onepage:border-t-0 onepage:pt-0">
              <Section n={3} title="When and where" className="onepage:shrink-0">
                {/* On laptops the "more than one day" box sits beside the date label to save a row. */}
                <div className="relative space-y-5 onepage:space-y-0">
                  <div className="grid gap-5 sm:grid-cols-2 onepage:grid-cols-1 onepage:gap-3">
                    <Field
                      label={f.multiDay ? "First date *" : "Date it happened *"}
                      htmlFor="from"
                      error={errors.incidentDateFrom ?? null}
                    >
                      {f.dateUnknown ? (
                        <p
                          id="from"
                          className="rounded-xl border border-dashed border-border bg-muted px-3 py-2.5 text-sm text-muted-foreground"
                        >
                          Not remembered. HR will see the date you file this report.
                        </p>
                      ) : (
                        <DatePicker
                          id="from"
                          max={todayIso()}
                          invalid={!!errors.incidentDateFrom}
                          value={f.incidentDateFrom}
                          onChange={(value) => set("incidentDateFrom", value)}
                        />
                      )}
                      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-normal onepage:min-h-5">
                        <input
                          type="checkbox"
                          className="size-4 accent-[var(--primary)]"
                          checked={f.dateUnknown}
                          onChange={(e) =>
                            setF((s) => ({
                              ...s,
                              dateUnknown: e.target.checked,
                              incidentDateFrom: "",
                              multiDay: false,
                              incidentDateTo: "",
                            }))
                          }
                        />
                        I don&apos;t remember the date
                      </label>
                    </Field>
                    {f.multiDay && !f.dateUnknown && (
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
                  <label className="flex items-center gap-2 text-sm onepage:absolute onepage:right-0 onepage:top-0 onepage:h-5 onepage:text-xs">
                    <input
                      type="checkbox"
                      className="size-4 accent-[var(--primary)]"
                      checked={f.multiDay}
                      disabled={f.dateUnknown}
                      onChange={(e) =>
                        setF((s) => ({ ...s, multiDay: e.target.checked, incidentDateTo: "" }))
                      }
                    />
                    <span className="onepage:hidden">It happened over more than one day</span>
                    <span className="hidden onepage:inline">More than one day</span>
                  </label>
                </div>
                <div className="grid gap-5 sm:grid-cols-2 onepage:grid-cols-1 onepage:gap-3">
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
                        options={(ref?.locations ?? []).map((s) => ({
                          value: s.id,
                          label: s.name,
                        }))}
                      />
                    )}
                    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-normal onepage:min-h-5">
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
                    label={
                      f.locationId === "unknown"
                        ? "Department where it happened (if you know)"
                        : "Department where it happened *"
                    }
                    htmlFor="dep"
                    error={errors.departmentId ?? null}
                    hint={ref?.departments.length === 0 ? "No departments set up yet." : null}
                  >
                    <Combobox
                      id="dep"
                      invalid={!!errors.departmentId}
                      value={f.departmentId}
                      onChange={(v) => set("departmentId", v)}
                      placeholder="Choose a department"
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
                className="onepage:flex onepage:min-h-0 onepage:flex-1 onepage:flex-col"
                title="Evidence"
                hint={`Optional. Up to ${MAX_FILES} files and ${MAX_EVIDENCE_LINKS} links. Only HR and reviewers can open them.`}
              >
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
                    "flex flex-wrap items-center gap-2 rounded-xl border-2 border-dashed px-3 py-2.5 transition-colors onepage:px-2 onepage:py-1",
                    drag ? "border-brand bg-secondary" : "border-input bg-muted/60",
                  )}
                  data-invalid={!!errors.files || undefined}
                >
                  <Upload className="size-5 shrink-0 text-primary onepage:hidden" aria-hidden />
                  <span className="text-sm font-semibold onepage:hidden">
                    Drag photos, video, audio or PDF ({MAX_EVIDENCE_MB} MB each) here, or
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9"
                    onClick={() => fileInput.current?.click()}
                    disabled={files.length >= MAX_FILES}
                    title={`Or drag them here. Photos, video, audio or PDF, up to ${MAX_EVIDENCE_MB} MB each.`}
                  >
                    <Paperclip />
                    Choose files
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9"
                    disabled={f.evidenceLinks.length >= MAX_EVIDENCE_LINKS}
                    onClick={() => set("evidenceLinks", [...f.evidenceLinks, ""])}
                  >
                    <Link2 className="size-4" />
                    Add link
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
                {errors.files && (
                  <p className="text-xs font-medium text-destructive">{errors.files}</p>
                )}
                {(files.length > 0 || f.evidenceLinks.length > 0) && (
                  <div className="space-y-2 onepage:min-h-16 onepage:flex-1 onepage:overflow-y-auto onepage:overscroll-contain onepage:pr-1">
                    {files.length > 0 && (
                      <ul className="space-y-2">
                        {files.map((file, i) => {
                          const Icon = fileIcon(file.type);
                          return (
                            <li
                              key={`${file.name}-${i}`}
                              className="flex items-center gap-3 rounded-lg border border-border px-3 py-1.5"
                            >
                              <Icon className="size-5 shrink-0 text-primary" />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium">
                                  {file.name}
                                </span>
                                <span className="text-xs text-muted-foreground">
                                  {fileSize(file.size)}
                                </span>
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
                  </div>
                )}
                {errors.evidenceLinks && (
                  <p
                    id="evidence-links-error"
                    data-invalid
                    className="text-xs font-medium text-destructive"
                  >
                    {errors.evidenceLinks}
                  </p>
                )}
              </Section>
            </div>
          </div>

          <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-end sm:justify-between onepage:pt-3">
            <div className="space-y-1">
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
                <p
                  id="terms-ack-error"
                  data-invalid
                  className="text-xs font-medium text-destructive"
                >
                  {errors.termsAck}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-7 text-xs text-muted-foreground">
                <span>You'll get a case code. Follow your report under My cases.</span>
                <DraftStatus savedAt={draft.savedAt} dirty={dirty} />
              </div>
            </div>
            <Button
              type="submit"
              disabled={busy || !f.termsAck}
              className="h-11 shrink-0 rounded-xl px-6"
            >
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
          Thank you for speaking up. Follow your report under My cases; this case code identifies
          it.
        </p>
        <dl className="mt-6 space-y-3 text-left">
          {[{ k: "Case code", v: result.code }].map((r) => (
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
