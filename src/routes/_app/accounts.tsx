import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileUp,
  MailPlus,
  Pencil,
  Search,
} from "lucide-react";
import { ImportPeopleDialog } from "@/components/import-people";
import { ApproverBadge, ApproverPrivilegeButton } from "@/components/approver-privilege";
import { DepartmentName, DepartmentSelect } from "@/components/department-select";
import { ConfirmButton } from "@/components/confirm";
import { PageHeader, Panel } from "@/components/app-shell";
import { useRun } from "@/components/case/use-run";
import { Field, TextInput, inputClass } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { getApi, errorText, useHear, useSession } from "@/lib/hear";
import { fmtDate } from "@/lib/format";
import { validateAccountSearch, type AccountSearch } from "@/lib/search";
import {
  ROLE_LABEL,
  type AccountQuery,
  type Invitation,
  type Profile,
  type Role,
} from "@/lib/types";

export const Route = createFileRoute("/_app/accounts")({
  validateSearch: validateAccountSearch,
  head: () => ({ meta: [{ title: "Accounts — Hear" }] }),
  component: AccountsPage,
});

const PAGE_SIZE = 8;
const roleLabel = (p: Pick<Profile, "role">) => ROLE_LABEL[p.role];
/** Role filter values: the account types plus "approvers" for people with the privilege. */
type RoleFilter = Role | "all" | "approvers";

function AccountsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/accounts" });
  const { session } = useSession();
  const me = session!.user;
  const tab = search.tab ?? "accounts";
  const [inviteOpen, setInviteOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  if (me.role !== "admin" && me.role !== "hr")
    return (
      <>
        <PageHeader title="Accounts" />
        <Panel>
          <p className="text-sm text-muted-foreground">
            Only the System Admin and HR can manage accounts.
          </p>
        </Panel>
      </>
    );

  const setTab = (t: NonNullable<AccountSearch["tab"]>) =>
    void navigate({ search: (p: AccountSearch) => ({ ...p, tab: t }), replace: true });

  return (
    <>
      <PageHeader
        title="Accounts"
        description={
          me.role === "admin"
            ? "Invite HR officers and manage every account in the workplace."
            : "Invite employees and HR, manage their accounts and switch the Approver privilege."
        }
        actions={
          <>
            <Button
              variant="outline"
              className="h-10 rounded-xl"
              onClick={() => setImportOpen(true)}
            >
              <FileUp className="h-4 w-4" />
              Import CSV
            </Button>
            <Button
              data-tour-feature="accounts"
              className="h-10 rounded-xl"
              onClick={() => setInviteOpen(true)}
            >
              <MailPlus className="h-4 w-4" />
              {me.role === "admin" ? "Invite HR" : "Invite"}
            </Button>
          </>
        }
      />

      <div role="tablist" className="flex gap-1">
        {(["accounts", "invitations"] as const).map((t) => (
          <Button
            key={t}
            role="tab"
            aria-selected={tab === t}
            size="sm"
            variant={tab === t ? "default" : "secondary"}
            className="rounded-xl"
            onClick={() => setTab(t)}
          >
            {t === "accounts" ? "Accounts" : "Invitations"}
          </Button>
        ))}
      </div>

      {tab === "accounts" ? (
        <AccountsList
          key={search.q ?? ""}
          initialRole={search.role}
          initialQuery={search.q}
          me={me}
        />
      ) : (
        <InvitationsList />
      )}
      {importOpen && (
        <ImportPeopleDialog
          roles={["employee", "hr"]}
          onClose={() => setImportOpen(false)}
          onDone={() => setTab("invitations")}
        />
      )}
      {inviteOpen && (
        <InviteDialog
          me={me}
          onClose={() => setInviteOpen(false)}
          onSent={() => setTab("invitations")}
        />
      )}
    </>
  );
}

function AccountsList({
  initialRole,
  initialQuery,
  me,
}: {
  initialRole: AccountSearch["role"];
  initialQuery?: string | undefined;
  me: Profile;
}) {
  const [q, setQ] = useState(initialQuery ?? "");
  const [term, setTerm] = useState(initialQuery ?? "");
  const [role, setRole] = useState<RoleFilter>(initialRole ?? "all");
  const [status, setStatus] = useState<"all" | "active" | "inactive">("all");
  const [sort, setSort] = useState<NonNullable<AccountQuery["sort"]>>("name");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Profile | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      setTerm(q.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    setRole(initialRole ?? "all");
    setPage(1);
  }, [initialRole]);

  const query: AccountQuery = {
    q: term,
    role: role === "approvers" ? "all" : role,
    approversOnly: role === "approvers",
    status,
    sort,
    page,
    pageSize: PAGE_SIZE,
  };
  const data = useHear(["accounts", query], (api) => api.listAccounts(query));
  const total = data.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rows = data.data?.rows ?? [];
  const canEdit = (p: Profile) =>
    me.role === "admin" || (me.role === "hr" && p.role === "employee");
  // HR can also open other HR accounts, but only to switch the Approver privilege.
  const canOpen = (p: Profile) => canEdit(p) || (me.role === "hr" && p.role === "hr" && p.active);
  const sel = cn(inputClass, "hear-select");

  return (
    <Panel>
      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search accounts"
            placeholder="Name, email or ID (e.g. EMP-0003)"
            className={cn(inputClass, "pl-9")}
          />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <select
            aria-label="Account type"
            className={sel}
            value={role}
            onChange={(e) => {
              setRole(e.target.value as RoleFilter);
              setPage(1);
            }}
          >
            <option value="all">All account types</option>
            {(["admin", "hr", "employee"] as Role[]).map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
            <option value="approvers">Approvers only</option>
          </select>
          <select
            aria-label="Status"
            className={sel}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as typeof status);
              setPage(1);
            }}
          >
            <option value="all">Active and inactive</option>
            <option value="active">Active only</option>
            <option value="inactive">Inactive only</option>
          </select>
          <select
            aria-label="Sort"
            className={sel}
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
          >
            <option value="name">Name A–Z</option>
            <option value="newest">Newest first</option>
            <option value="role">By account type</option>
          </select>
        </div>
      </div>

      <div className="mt-3 hidden grid-cols-[minmax(0,1.5fr)_minmax(0,1.5fr)_minmax(0,0.9fr)_minmax(0,1fr)_112px] gap-3 border-b border-border px-2 pb-2 text-xs font-semibold text-muted-foreground md:grid">
        <span>Name</span>
        <span>Email</span>
        <span>Account type</span>
        <span>Department</span>
        <span className="pr-10 text-right">Status</span>
      </div>
      {data.isLoading ? (
        <div className="mt-3 space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">No accounts match.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((p) => (
            <li
              key={p.id}
              className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 px-2 py-3 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1.5fr)_minmax(0,0.9fr)_minmax(0,1fr)_112px]"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {p.name}
                  {p.id === me.id && (
                    <span className="text-xs font-normal text-muted-foreground"> (you)</span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {p.userCode} · {p.position}
                </p>
              </div>
              <p className="col-span-2 truncate text-sm text-muted-foreground md:col-span-1 md:row-auto">
                {p.email}
              </p>
              <p className="flex flex-wrap items-center gap-1 text-sm">
                <span className="rounded-lg bg-secondary px-2 py-1 text-xs font-medium">
                  {roleLabel(p)}
                </span>
                {p.isApprover && <ApproverBadge number={p.approverNumber} />}
              </p>
              <p className="hidden truncate text-sm text-muted-foreground md:block">
                {p.departmentId ? <DepartmentName id={p.departmentId} /> : "—"}
              </p>
              <div className="col-start-2 row-start-1 flex items-center justify-end gap-1 md:col-start-auto md:row-start-auto">
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                    p.active ? "bg-success-soft text-success" : "bg-muted text-muted-foreground",
                  )}
                >
                  {p.active ? "Active" : "Inactive"}
                </span>
                {canOpen(p) ? (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 shrink-0"
                    aria-label={`Edit ${p.name}`}
                    onClick={() => setEditing(p)}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                ) : (
                  // Keeps the Status pills lined up whether or not a row can be edited.
                  <span aria-hidden className="h-8 w-8 shrink-0" />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3 text-sm">
        <span className="text-muted-foreground">
          {total} account{total === 1 ? "" : "s"}
        </span>
        <div className="flex items-center gap-2">
          <Button
            size="icon"
            variant="secondary"
            className="h-8 w-8 rounded-lg"
            disabled={page <= 1}
            onClick={() => setPage((x) => x - 1)}
            aria-label="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-xs text-muted-foreground">
            Page {page} of {pages}
          </span>
          <Button
            size="icon"
            variant="secondary"
            className="h-8 w-8 rounded-lg"
            disabled={page >= pages}
            onClick={() => setPage((x) => x + 1)}
            aria-label="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {editing && (
        <EditDialog
          p={editing}
          me={me}
          fieldsEditable={canEdit(editing)}
          onClose={() => setEditing(null)}
        />
      )}
    </Panel>
  );
}

function EditDialog({
  p,
  me,
  fieldsEditable,
  onClose,
}: {
  p: Profile;
  me: Profile;
  fieldsEditable: boolean;
  onClose: () => void;
}) {
  const ref = useHear(["ref"], (api) => api.getReferenceData());
  const [name, setName] = useState(p.name);
  const [position, setPosition] = useState(p.position);
  const [dep, setDep] = useState(p.departmentId ?? "");
  const { run, busy } = useRun();
  const qc = useQueryClient();
  const self = p.id === me.id;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="app-ui max-w-md rounded-2xl">
        <DialogTitle>{fieldsEditable ? `Edit ${p.name}` : p.name}</DialogTitle>
        <DialogDescription>
          {p.userCode} · {roleLabel(p)} · {p.email}
        </DialogDescription>
        {(p.role === "admin" || me.role === "admin") && (
          // Say why there is no Approver switch instead of showing nothing (revision #17).
          <p className="rounded-xl border border-border p-3 text-sm text-muted-foreground">
            {p.role === "admin"
              ? "System Admin accounts can't be approvers. Only HR and Employee accounts can have the Approver privilege."
              : "Only HR can give the Approver privilege. Ask an HR officer of this company to turn it on."}
          </p>
        )}
        {me.role === "hr" && p.role !== "admin" && p.active && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-medium">
                Approver privilege
                {p.isApprover && <ApproverBadge number={p.approverNumber} />}
              </p>
              <p className="text-xs text-muted-foreground">
                {p.isApprover
                  ? "Receives reports and notices to approve."
                  : "Lets reporters choose this person to approve their report."}
              </p>
            </div>
            <ApproverPrivilegeButton
              person={p}
              isApprover={p.isApprover}
              size="sm"
              onChanged={onClose}
            />
          </div>
        )}
        {fieldsEditable && (
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await run(
                  () =>
                    getApi().updateAccount(p.id, {
                      name: name.trim(),
                      position,
                      departmentId: dep || null,
                    }),
                  "Account saved.",
                )
              )
                onClose();
            }}
          >
            <TextInput label="Full name" value={name} onChange={(e) => setName(e.target.value)} />
            <Field label="Position" htmlFor="ed-pos">
              <select
                id="ed-pos"
                className={cn(inputClass, "hear-select")}
                value={position}
                onChange={(e) => setPosition(e.target.value)}
              >
                {[...new Set([position, ...(ref.data?.positions.map((x) => x.name) ?? [])])].map(
                  (x) => (
                    <option key={x}>{x}</option>
                  ),
                )}
              </select>
            </Field>
            <Field label="Department" htmlFor="ed-dep">
              <DepartmentSelect id="ed-dep" value={dep} onChange={setDep} />
            </Field>
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
              <Button type="submit" className="rounded-xl" disabled={busy}>
                Save
              </Button>
              {!self && (
                <ConfirmButton
                  title={p.active ? "Deactivate this account?" : "Reactivate this account?"}
                  summary={
                    p.active
                      ? `Deactivating this account stops ${p.name} from signing in.`
                      : `${p.name} will be able to sign in again.`
                  }
                  confirmLabel={p.active ? "Deactivate account" : "Reactivate account"}
                  tone={p.active ? "danger" : "default"}
                  type="button"
                  variant="ghost"
                  className={cn(
                    "ml-auto rounded-xl",
                    p.active && "text-destructive hover:bg-destructive/10 hover:text-destructive",
                  )}
                  disabled={busy}
                  onConfirm={async () => {
                    const was = p.active;
                    if (await run(() => getApi().updateAccount(p.id, { active: !was }))) {
                      onClose();
                      toast.success(
                        was ? `${p.name} can no longer sign in.` : `${p.name} can sign in again.`,
                        {
                          duration: 8000,
                          action: {
                            label: "Undo",
                            onClick: async () => {
                              await getApi().updateAccount(p.id, { active: was });
                              await qc.invalidateQueries();
                              toast(
                                was
                                  ? `${p.name} is active again.`
                                  : `${p.name} is deactivated again.`,
                              );
                            },
                          },
                        },
                      );
                    }
                  }}
                >
                  {p.active ? "Deactivate account" : "Reactivate account"}
                </ConfirmButton>
              )}
            </div>
            {p.active && !self && (
              <p className="text-xs text-muted-foreground">
                Deactivating keeps their cases and history; they just cannot sign in.
              </p>
            )}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CopyField({ value, label }: { value: string; label: string }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <input
        readOnly
        value={value}
        aria-label={label}
        onFocus={(e) => e.currentTarget.select()}
        className={cn(inputClass, "h-10 font-mono text-xs")}
      />
      <Button
        type="button"
        variant="secondary"
        className="h-10 shrink-0 rounded-xl"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
          } catch {
            /* text stays selectable */
          }
          setOk(true);
          setTimeout(() => setOk(false), 1500);
        }}
      >
        {ok ? (
          <>
            <Check className="h-4 w-4" />
            Copied
          </>
        ) : (
          <>
            <Copy className="h-4 w-4" />
            Copy
          </>
        )}
      </Button>
    </div>
  );
}

function InviteDialog({
  me,
  onClose,
  onSent,
}: {
  me: Profile;
  onClose: () => void;
  onSent: () => void;
}) {
  // The System Admin and HR both invite Employees and HR (H-020.1).
  const roles: Role[] = me.role === "admin" ? ["hr", "employee"] : ["employee", "hr"];
  const [giveApprover, setGiveApprover] = useState(false);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>(roles[0]!);
  // The System Admin mostly invites HR, so their department starts on the company's own
  // Human Resources department when it has one. It used to start on the demo id "dep4", which
  // is not a department on Supabase, so every invite left on that default failed with
  // "The account could not be created".
  const ref = useHear(["ref", "all"], (api) => api.getReferenceData(true));
  const hrDep =
    me.role === "admin"
      ? (ref.data?.departments.find(
          (d) => d.active && /^(human resources|hr)$/i.test(d.name.trim()),
        )?.id ?? "")
      : "";
  const [picked, setDep] = useState<string | null>(null);
  const dep = picked ?? hrDep;
  const [sent, setSent] = useState<{
    email: string;
    name: string;
    role: Role;
    giveApprover: boolean;
    tempPassword: string;
  } | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const { run, busy } = useRun();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="app-ui max-w-md rounded-2xl">
        <DialogTitle>
          {sent
            ? emailError
              ? "Account created, email not sent"
              : "Temporary password sent"
            : me.role === "admin"
              ? "Invite an HR officer"
              : "Invite someone"}
        </DialogTitle>
        <DialogDescription>
          {sent
            ? emailError
              ? `${emailError} Copy the temporary password below and give it to them.`
              : `We emailed ${sent.email} a temporary password. They sign in with it, then choose a new password.`
            : "They get an email with their address and a temporary password. The first time they sign in, they enter their name and choose a new password."}
        </DialogDescription>
        {sent ? (
          <div className="space-y-4">
            <p className="text-sm">
              <b>{sent.email}</b> · {ROLE_LABEL[sent.role]}
              {sent.giveApprover && " · Approver privilege"}
            </p>
            <CopyField value={sent.tempPassword} label="Temporary password" />
            <Button
              className="w-full rounded-xl"
              onClick={() => {
                onSent();
                onClose();
              }}
            >
              Done
            </Button>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setEmailError(null);
              const box: { created?: { profile: Profile; tempPassword: string } | Invitation } = {};
              const ok = await run(async () => {
                // No name: the person enters their own at first sign-in (Hear revisions #15).
                box.created = await getApi().inviteUser({
                  name: "",
                  email,
                  role,
                  departmentId: dep || null,
                  ...(me.role === "hr" ? { giveApprover } : {}),
                });
              });
              const created = box.created;
              if (!ok || !created || !("tempPassword" in created)) return;
              try {
                await getApi().sendEmail({
                  kind: "account",
                  email: created.profile.email,
                  temporaryPassword: created.tempPassword,
                });
              } catch (err) {
                setEmailError(errorText(err));
              }
              setSent({
                email: created.profile.email,
                name: created.profile.name,
                role: created.profile.role,
                giveApprover: created.profile.isApprover,
                tempPassword: created.tempPassword,
              });
            }}
          >
            <TextInput
              label="Work email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            {roles.length > 1 && (
              <Field label="Account type" htmlFor="inv-role">
                <select
                  id="inv-role"
                  className={cn(inputClass, "hear-select")}
                  value={role}
                  onChange={(e) => setRole(e.target.value as Role)}
                >
                  {roles.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field
              label="Department"
              htmlFor="inv-dep"
              hint={
                ref.data && ref.data.departments.length === 0
                  ? "No departments yet. HR adds them in Settings → Locations & Departments. You can leave this as None for now."
                  : null
              }
            >
              <DepartmentSelect id="inv-dep" value={dep} onChange={setDep} />
            </Field>
            {me.role === "hr" && (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-primary"
                  checked={giveApprover}
                  onChange={(e) => setGiveApprover(e.target.checked)}
                />
                <span>
                  Give approver privilege
                  <small className="block text-muted-foreground">
                    They get the next approver number and receive reports and notices to approve.
                  </small>
                </span>
              </label>
            )}
            <Button type="submit" className="w-full rounded-xl" disabled={busy || !email.trim()}>
              <MailPlus className="h-4 w-4" />
              Create account
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function InvitationsList() {
  const inv = useHear(["invitations"], (api) => api.listInvitations());
  const rows = inv.data ?? [];
  return (
    <Panel title="Invitations">
      {inv.isLoading ? (
        <div className="h-16 animate-pulse rounded-xl bg-muted" />
      ) : rows.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">No invitations yet.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((i) => (
            <li key={i.id} className="space-y-2 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {i.name} · <span className="font-normal text-muted-foreground">{i.email}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {ROLE_LABEL[i.role]}
                    {i.giveApprover && " + Approver"} · invited by {i.invitedByLabel} ·{" "}
                    {fmtDate(i.createdAt)}
                  </span>
                </span>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                    i.acceptedAt ? "bg-success-soft text-success" : "bg-warn-soft text-warn",
                  )}
                >
                  {i.acceptedAt ? `Accepted ${fmtDate(i.acceptedAt)}` : "Pending"}
                </span>
              </div>
              {!i.acceptedAt && <ResendInvite invitation={i} />}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function ResendInvite({ invitation }: { invitation: Invitation }) {
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  async function resend() {
    setBusy(true);
    let created: { profile: Profile; tempPassword: string } | null = null;
    try {
      const result = await getApi().inviteUser({
        name: invitation.name,
        email: invitation.email,
        role: invitation.role,
        departmentId: null,
        ...(invitation.giveApprover ? { giveApprover: true } : {}),
      });
      if (!("tempPassword" in result)) {
        toast.success("Invitation created.");
        await qc.invalidateQueries();
        return;
      }
      created = result;
      await getApi().sendEmail({
        kind: "account",
        email: created.profile.email,
        temporaryPassword: created.tempPassword,
      });
      toast.success(`Temporary password sent to ${created.profile.email}.`);
      await qc.invalidateQueries();
    } catch (err) {
      toast.error(errorText(err));
      if (created) toast.message(`Temporary password: ${created.tempPassword}`);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void resend()}>
      {busy ? "Sending…" : "Email a temporary password"}
    </Button>
  );
}
