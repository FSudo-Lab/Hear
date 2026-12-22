import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import {
  Building2,
  ChevronRight,
  Eraser,
  MapPin,
  PenLine,
  Redo2,
  Save,
  ShieldCheck,
  Trash2,
  Undo2,
  Upload,
} from "lucide-react";
import { PageHeader, Panel, roleTitle } from "@/components/app-shell";
import { useCardView } from "@/components/card-view";
import { ApproverBadge, ApproverPrivilegeButton } from "@/components/approver-privilege";
import { ConfirmButton } from "@/components/confirm";
import { DepartmentSelect } from "@/components/department-select";
import { TakeTourButton } from "@/components/onboarding";
import {
  SignaturePad,
  type SignaturePadHandle,
  type SignaturePadState,
} from "@/components/signature-pad";
import { useRun } from "@/components/case/use-run";
import { Field, PasswordInput, TextInput, inputClass } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { TermsSettings } from "@/components/terms-settings";
import { getApi, useHear, useSession } from "@/lib/hear";
import { ROLE_LABEL, type NotificationPrefs, type ReporterNameVisibility } from "@/lib/types";

export const Route = createFileRoute("/_app/settings")({
  head: () => ({ meta: [{ title: "Settings — Hear" }] }),
  component: SettingsPage,
});

function SettingsPage() {
  const { session } = useSession();
  const me = session!.user;
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id === "signature" || id === "approvers")
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  }, []);
  return (
    <>
      <PageHeader
        title="Settings"
        actions={<TakeTourButton />}
        description={`${me.email} · ${roleTitle(me)} · ${me.userCode}`}
      />
      <CompanyCard />
      <Profile />
      <TermsSettings />
      {(me.role === "hr" || me.role === "admin") && <HRSettings />}
      {me.role === "admin" && <AiSettings />}
      {me.role === "hr" && (
        <section id="approvers" className="scroll-mt-4">
          <ApproverPrivileges />
        </section>
      )}
      {me.role === "hr" && <LocationsLink />}
      <Signature />
      <Notifications />
      <Appearance />
      <Password />
    </>
  );
}

function ApproverPrivileges() {
  const list = useHear(["approver-privileges"], (api) => api.listApproverPrivileges());
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  return (
    <Panel title="Approvers">
      <p className="text-sm text-muted-foreground">
        Approver is a privilege on an Employee or HR account. Every report and notice goes to
        everyone with it, except people who are part of that case. System Admin accounts cannot be
        approvers.
      </p>
      <Field label="Find an employee or HR user" htmlFor="approver-search">
        <input
          id="approver-search"
          className={inputClass}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </Field>
      <ul className="mt-3 max-h-80 overflow-y-auto divide-y">
        {list.data
          ?.filter(({ person }) =>
            (person.name + " " + person.userCode).toLowerCase().includes(term),
          )
          .map(({ person, isApprover }) => (
            <li key={person.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2">
                  {person.name}
                  {isApprover && <ApproverBadge number={person.approverNumber ?? null} />}
                </span>
                <small className="block text-muted-foreground">
                  {person.userCode} · {ROLE_LABEL[person.role]}
                </small>
              </span>
              <ApproverPrivilegeButton person={person} isApprover={isApprover} />
            </li>
          ))}
      </ul>
    </Panel>
  );
}

function Profile() {
  const { session } = useSession();
  const me = session!.user;
  const ref = useHear(["ref"], (api) => api.getReferenceData());
  const [name, setName] = useState(me.name);
  const [position, setPosition] = useState(me.position);
  const [dep, setDep] = useState(me.departmentId ?? "");
  const { run, busy } = useRun();
  const changed =
    name.trim() !== me.name || position !== me.position || (dep || null) !== me.departmentId;
  const positions = ref.data?.positions.map((p) => p.name) ?? [];
  return (
    <Panel title="Profile">
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            () =>
              getApi().updateProfile({ name: name.trim(), position, departmentId: dep || null }),
            "Profile saved.",
          );
        }}
      >
        <TextInput
          label="Full name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
        />
        <TextInput
          label="Work email"
          value={me.email}
          disabled
          hint="Contact your System Admin to change it."
        />
        <Field label="Position" htmlFor="pos">
          <select
            id="pos"
            className={cn(inputClass, "hear-select")}
            value={position}
            onChange={(e) => setPosition(e.target.value)}
          >
            {[...new Set([position, ...positions])].filter(Boolean).map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
        <Field label="Department" htmlFor="dep">
          <DepartmentSelect id="dep" value={dep} onChange={setDep} />
        </Field>
        <div className="sm:col-span-2">
          <Button type="submit" className="rounded-xl" disabled={busy || !changed}>
            <Save className="h-4 w-4" />
            Save profile
          </Button>
        </div>
      </form>
    </Panel>
  );
}

/** Everyone: which company this account belongs to (H-028.3). */
function CompanyCard() {
  const company = useHear(["my-company"], (api) => api.getMyCompany());
  return (
    <Panel title="Company">
      <div className="flex items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-info-soft text-primary">
          <Building2 className="h-5 w-5" />
        </span>
        {company.isError ? (
          <p className="text-sm text-muted-foreground">
            Your company could not be loaded. Refresh the page.
          </p>
        ) : !company.data ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <div className="min-w-0">
            <p className="truncate font-semibold">{company.data.name}</p>
            <p className="text-sm text-muted-foreground">Company code: {company.data.code}</p>
          </div>
        )}
      </div>
    </Panel>
  );
}

/** HR only: Locations & Departments has its own page so Settings stays short. */
function LocationsLink() {
  return (
    <Link
      to="/settings/locations"
      className="mb-4 flex items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm transition hover:border-brand/40 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand/25"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-info-soft text-primary">
        <MapPin className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">Locations &amp; Departments</span>
        <span className="block text-sm text-muted-foreground">
          Manage the locations and departments available on forms.
        </span>
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
    </Link>
  );
}

function HRSettings() {
  const settings = useHear(["company-settings"], (api) => api.getCompanySettings());
  const current = settings.data?.reporterNameVisibility ?? "hidden";
  const { run, busy } = useRun();

  function selectVisibility(next: ReporterNameVisibility) {
    if (next === current || busy) return;
    void run(
      () => getApi().updateCompanySettings({ reporterNameVisibility: next }),
      `Reporter name visibility set to ${next === "shown" ? "Shown" : "Hidden"} for new cases.`,
    );
  }

  return (
    <Panel title="Reporters Confidentiality">
      <div className="flex items-center justify-between gap-4 py-3">
        <label htmlFor="reporter-visibility" className="min-w-0">
          <span className="block text-sm font-medium">
            Reporter name visible to reported employee
          </span>
          <span className="block text-xs text-muted-foreground">
            When on, the reported employee sees the reporter&apos;s full name. When off, they see
            &quot;Confidential reporter&quot;. This is saved on each new case only. HR, approvers,
            and other roles always see the name.
          </span>
        </label>
        {settings.isLoading ? (
          <div className="h-5 w-9 shrink-0 animate-pulse rounded-full bg-muted" />
        ) : (
          <Switch
            id="reporter-visibility"
            checked={current === "shown"}
            disabled={busy}
            onCheckedChange={(on) => selectVisibility(on ? "shown" : "hidden")}
          />
        )}
      </div>
    </Panel>
  );
}

/** H-029: the company's AI assistant switch and monthly token limit, System Admin only. */
function AiSettings() {
  const settings = useHear(["company-settings"], (api) => api.getCompanySettings());
  const status = useHear(["ai-status"], (api) => api.getAiStatus());
  const enabled = settings.data?.aiEnabled ?? true;
  const savedLimit = settings.data?.aiMonthlyTokenLimit ?? null;
  const [limit, setLimit] = useState("");
  useEffect(() => setLimit(savedLimit === null ? "" : String(savedLimit)), [savedLimit]);
  const { run, busy } = useRun();
  const parsed = limit.trim() === "" ? null : Number(limit.replace(/[,\s]/g, ""));
  const limitOk = parsed === null || (Number.isInteger(parsed) && parsed >= 1);

  return (
    <Panel title="AI assistant">
      <div className="flex items-center justify-between gap-4 py-3">
        <label htmlFor="ai-enabled" className="min-w-0">
          <span className="block text-sm font-medium">Use AI in Hear Assist</span>
          <span className="block text-xs text-muted-foreground">
            When on, Hear Assist can send the case details a person can see to Google Gemini to
            answer questions and draft notices. When off, Hear Assist and every AI button are hidden
            for your company.
          </span>
        </label>
        {settings.isLoading ? (
          <div className="h-5 w-9 shrink-0 animate-pulse rounded-full bg-muted" />
        ) : (
          <Switch
            id="ai-enabled"
            checked={enabled}
            disabled={busy}
            onCheckedChange={(on) =>
              void run(
                () => getApi().updateAiSettings(on, savedLimit),
                on ? "The AI assistant is on." : "The AI assistant is off.",
              )
            }
          />
        )}
      </div>
      {enabled && status.data && !status.data.available && (
        <p className="pb-3 text-xs text-muted-foreground">
          No AI provider is set up yet, so Hear Assist answers from its built-in rules.
        </p>
      )}
      <form
        className="flex flex-wrap items-end gap-2 border-t border-border py-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!limitOk || busy) return;
          void run(
            () => getApi().updateAiSettings(enabled, parsed),
            parsed === null ? "The monthly AI limit is removed." : "The monthly AI limit is saved.",
          );
        }}
      >
        <div className="min-w-0 flex-1">
          <Field
            label="Monthly AI limit (tokens)"
            htmlFor="ai-limit"
            error={limitOk ? null : "Enter a whole number of at least 1, or leave it empty."}
          >
            <input
              id="ai-limit"
              inputMode="numeric"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              placeholder="No limit"
              className={inputClass}
              aria-describedby="ai-limit-help"
            />
          </Field>
        </div>
        <Button
          type="submit"
          variant="secondary"
          disabled={busy || !limitOk || parsed === savedLimit}
          className="h-11 rounded-xl"
        >
          Save limit
        </Button>
        <p id="ai-limit-help" className="w-full text-xs text-muted-foreground">
          {status.data?.usedPercent != null ? `${status.data.usedPercent}% used this month. ` : ""}
          When the limit is reached, Hear Assist answers from its built-in rules until next month.
          HR is told at 80%.
        </p>
      </form>
    </Panel>
  );
}

const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;
const SIGNATURE_UPLOAD_ERROR = "Please upload a PNG or JPG image under 2 MB.";

function isAllowedSignatureFile(file: File): boolean {
  const validType =
    file.type === "image/png" ||
    file.type === "image/jpeg" ||
    (!file.type && /\.(png|jpe?g)$/i.test(file.name));
  return validType && file.size > 0 && file.size <= MAX_SIGNATURE_BYTES;
}

function Signature() {
  const { session } = useSession();
  const saved = session!.signature;
  const pad = useRef<SignaturePadHandle>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [{ empty, canUndo, canRedo }, setPadState] = useState<SignaturePadState>({
    empty: true,
    canUndo: false,
    canRedo: false,
  });
  const [mode, setMode] = useState<"draw" | "upload">("draw");
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [agree, setAgree] = useState(false);
  const [editing, setEditing] = useState(!saved);
  const { run, busy } = useRun();
  useEffect(() => {
    setEditing(!saved);
  }, [saved]);

  const hasPending = mode === "draw" ? !empty : Boolean(uploadedUrl);

  function clearUpload() {
    setUploadedUrl(null);
    setUploadError(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  function handleFile(file: File | undefined | null) {
    if (!file) return;
    if (!isAllowedSignatureFile(file)) {
      setUploadError(SIGNATURE_UPLOAD_ERROR);
      if (fileInput.current) fileInput.current.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : null;
      if (
        !result ||
        (!result.startsWith("data:image/png;base64,") &&
          !result.startsWith("data:image/jpeg;base64,"))
      ) {
        setUploadError(SIGNATURE_UPLOAD_ERROR);
        return;
      }
      setUploadError(null);
      setUploadedUrl(result);
    };
    reader.onerror = () => setUploadError(SIGNATURE_UPLOAD_ERROR);
    reader.readAsDataURL(file);
  }

  async function save() {
    const url = mode === "draw" ? pad.current?.toDataUrl() : uploadedUrl;
    if (!url || !agree) return;
    if (
      await run(() => getApi().saveSignature(url), "eSignature saved. You can now sign notices.")
    ) {
      setAgree(false);
      clearUpload();
      setEditing(false);
    }
  }

  return (
    <section id="signature" className="scroll-mt-4">
      <Panel title="eSignature">
        <p className="text-sm text-muted-foreground">
          Used when you sign a Notice to Explain, a written explanation or a Notice of Decision.
          Only you can apply it, and only when you tick “Sign” on a document.
        </p>
        {!editing && saved ? (
          <div className="mt-4 space-y-3">
            <div className="flex h-32 items-center justify-center rounded-xl border border-border bg-white p-3">
              <img
                src={saved}
                alt="Your saved signature"
                className="max-h-24 max-w-full object-contain"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" className="rounded-xl" onClick={() => setEditing(true)}>
                <PenLine className="h-4 w-4" />
                Replace
              </Button>
              <ConfirmButton
                title="Remove your saved eSignature?"
                summary="To sign future documents, you will need to save a signature again."
                confirmLabel="Remove signature"
                tone="danger"
                variant="ghost"
                className="rounded-xl text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={busy}
                onConfirm={() =>
                  void run(() => getApi().saveSignature(null), "eSignature removed.")
                }
              >
                <Trash2 className="h-4 w-4" />
                Remove
              </ConfirmButton>
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <Tabs
              value={mode}
              onValueChange={(v) => {
                setMode(v as "draw" | "upload");
                setUploadError(null);
              }}
            >
              <TabsList>
                <TabsTrigger value="draw">
                  <PenLine className="mr-1.5 h-3.5 w-3.5" />
                  Draw
                </TabsTrigger>
                <TabsTrigger value="upload">
                  <Upload className="mr-1.5 h-3.5 w-3.5" />
                  Upload
                </TabsTrigger>
              </TabsList>

              <TabsContent value="draw" className="mt-3 space-y-3">
                <SignaturePad ref={pad} onChange={setPadState} />
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-muted-foreground">
                  <span>Draw inside the box with a mouse, finger or stylus.</span>
                  <div className="flex items-center gap-3">
                    <PadAction
                      icon={Undo2}
                      label="Undo"
                      title="Undo last stroke (Ctrl+Z)"
                      disabled={!canUndo}
                      onClick={() => pad.current?.undo()}
                    />
                    <PadAction
                      icon={Redo2}
                      label="Redo"
                      title="Redo stroke (Ctrl+Y)"
                      disabled={!canRedo}
                      onClick={() => pad.current?.redo()}
                    />
                    <PadAction
                      icon={Eraser}
                      label="Clear"
                      title="Clear the whole signature"
                      disabled={empty}
                      onClick={() => pad.current?.clear()}
                    />
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="upload" className="mt-3 space-y-3">
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                  hidden
                  onChange={(e) => {
                    handleFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                {!uploadedUrl ? (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragging(false);
                      handleFile(e.dataTransfer.files?.[0]);
                    }}
                    className={cn(
                      "flex h-40 w-full flex-col items-center justify-center rounded-xl border-2 border-dashed bg-white px-4 text-center transition-colors",
                      dragging ? "border-primary bg-accent/40" : "border-input",
                    )}
                  >
                    <Upload className="h-5 w-5 text-primary" />
                    <p className="mt-1.5 text-sm font-medium">Drag a PNG or JPG image here, or</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-2 rounded-xl"
                      onClick={() => fileInput.current?.click()}
                    >
                      Choose image
                    </Button>
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      Max 2 MB · Transparent or white background recommended
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="flex h-40 items-center justify-center rounded-xl border border-border bg-white p-3">
                      <img
                        src={uploadedUrl}
                        alt="Uploaded signature preview"
                        className="max-h-32 max-w-full object-contain"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-muted-foreground">
                      <span>
                        A transparent or white background is recommended so your signature looks
                        clean on documents.
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="rounded-xl"
                          onClick={() => fileInput.current?.click()}
                        >
                          <Upload className="h-3.5 w-3.5" />
                          Replace
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="rounded-xl text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={clearUpload}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remove
                        </Button>
                      </div>
                    </div>
                  </>
                )}
                {uploadError && (
                  <p role="alert" className="text-xs font-medium text-destructive">
                    {uploadError}
                  </p>
                )}
              </TabsContent>
            </Tabs>
            <label className="flex items-start gap-2 rounded-xl bg-accent/50 p-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
                checked={agree}
                onChange={(e) => setAgree(e.target.checked)}
              />
              <span>
                <b className="font-semibold">I agree</b> that this electronic signature is mine and
                has the same effect as my handwritten signature on documents I choose to sign in
                Hear (RA 8792, E-Commerce Act).
              </span>
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                className="rounded-xl"
                disabled={busy || !hasPending || !agree}
                onClick={() => void save()}
              >
                <ShieldCheck className="h-4 w-4" />
                Save eSignature
              </Button>
              {saved && (
                <Button
                  variant="ghost"
                  className="rounded-xl"
                  onClick={() => {
                    setAgree(false);
                    clearUpload();
                    setEditing(false);
                  }}
                >
                  Cancel
                </Button>
              )}
            </div>
            {!agree && hasPending && (
              <p className="text-xs text-muted-foreground">Tick “I agree” to save.</p>
            )}
          </div>
        )}
      </Panel>
    </section>
  );
}

/** Small text button under the signature box (Undo / Redo / Clear). */
function PadAction({
  icon: Icon,
  label,
  title,
  disabled,
  onClick,
}: {
  icon: typeof Eraser;
  label: string;
  title: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex items-center gap-1 font-semibold text-primary hover:underline disabled:cursor-not-allowed disabled:text-muted-foreground/60 disabled:no-underline"
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}

const PREFS: { key: keyof NotificationPrefs; label: string; hint: string }[] = [
  { key: "newReports", label: "New reports", hint: "A report is filed or assigned to you" },
  { key: "statusChanges", label: "Status changes", hint: "A case you are part of moves forward" },
  {
    key: "approvals",
    label: "Approvals",
    hint: "Something waits for your approval, or was decided",
  },
  { key: "messages", label: "Messages", hint: "New chat messages on your cases" },
  { key: "email", label: "Also send by email", hint: "Demo only: no email is actually sent" },
];

function Notifications() {
  const { session } = useSession();
  const prefs = session!.user.notificationPrefs;
  const { run, busy } = useRun();
  return (
    <Panel title="Notifications">
      <ul className="divide-y divide-border">
        {PREFS.map((p) => (
          <li key={p.key} className="flex items-center justify-between gap-4 py-3">
            <label htmlFor={`pref-${p.key}`} className="min-w-0">
              <span className="block text-sm font-medium">{p.label}</span>
              <span className="block text-xs text-muted-foreground">{p.hint}</span>
            </label>
            <Switch
              id={`pref-${p.key}`}
              checked={prefs[p.key]}
              disabled={busy}
              onCheckedChange={(v) =>
                void run(() =>
                  getApi().updateProfile({ notificationPrefs: { ...prefs, [p.key]: v } }),
                )
              }
            />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Appearance() {
  const { cardView, setCardView } = useCardView();
  return (
    <Panel title="Appearance">
      <p className="-mt-2 mb-1 text-sm text-muted-foreground">
        Choose how your workspace navigation appears.
      </p>
      <div className="flex items-center justify-between gap-4 border-t border-border py-3">
        <label htmlFor="card-view" className="min-w-0">
          <span className="block text-sm font-medium">Card view</span>
          <span className="block text-xs text-muted-foreground">
            Show dashboard actions as cards instead of the sidebar
          </span>
        </label>
        <Switch id="card-view" checked={cardView} onCheckedChange={setCardView} />
      </div>
    </Panel>
  );
}

function Password() {
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const { run, busy } = useRun();
  return (
    <Panel title="Password">
      <form
        className="grid max-w-md gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr(null);
          if (next !== again) return setErr("The new passwords do not match.");
          if (await run(() => getApi().changePassword(cur, next), "Password changed.")) {
            setCur("");
            setNext("");
            setAgain("");
          }
        }}
      >
        <PasswordInput
          label="Current password"
          autoComplete="current-password"
          value={cur}
          onChange={(e) => setCur(e.target.value)}
        />
        <PasswordInput
          label="New password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          hint="At least 8 characters."
        />
        <PasswordInput
          label="Confirm new password"
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          error={err}
        />
        <div>
          <Button type="submit" className="rounded-xl" disabled={busy || !cur || !next}>
            Change password
          </Button>
        </div>
      </form>
    </Panel>
  );
}
