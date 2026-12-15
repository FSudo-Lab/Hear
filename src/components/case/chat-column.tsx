import { useEffect, useRef, useState } from "react";
import { Lock, Send, UserMinus, UserPlus, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Combobox } from "@/components/combobox";
import { useRun } from "@/components/case/use-run";
import { cn } from "@/lib/utils";
import { getApi, useHear, useSession } from "@/lib/hear";
import { fmtDateTime, timeAgo } from "@/lib/format";
import { sendCaseInviteEmail } from "@/lib/invite-email";
import { CASE_INVITE_ROLE_LABEL, type CaseInviteResult, type CaseInviteRole, type CaseView, type Channel } from "@/lib/types";

/**
 * Two separate conversations: the private reporter–HR thread (only those two sides)
 * and the group chat (HR, approver and people HR adds). Keeping them apart means
 * adding the reported person to the group never exposes the reporter.
 */
export function ChatColumn({ c }: { c: CaseView }) {
  const p = c.permissions;
  const channels: Channel[] = [
    ...(p.viewPrivateChat ? (["private"] as const) : []),
    ...(p.viewGroupChat ? (["group"] as const) : []),
  ];
  const [ch, setCh] = useState<Channel | null>(channels[0] ?? null);
  useEffect(() => {
    if (ch && !channels.includes(ch)) setCh(channels[0] ?? null);
  }, [channels, ch]);
  const closed = c.status === "closed" || c.status === "rejected";

  if (!ch)
    return (
      <section aria-label="Chat" className="flex h-full flex-col">
        <h3 className="font-semibold">Chat</h3>
        <div className="mt-3 flex flex-1 flex-col items-center justify-center rounded-xl bg-muted/70 p-6 text-center text-sm text-muted-foreground">
          <Lock className="h-6 w-6" />
          <p className="mt-2">You are not part of a conversation on this case.</p>
        </div>
      </section>
    );

  const reporterSide = c.relation === "reporter";
  const label = (x: Channel) =>
    x === "private" ? (reporterSide ? "Private with HR" : "Private with reporter") : "Group chat";

  return (
    <section aria-label="Chat" className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2">
        <h3 className="mr-auto font-semibold">Chat</h3>
        {ch === "group" && <Participants c={c} />}
      </div>
      {channels.length > 1 && (
        <div
          role="tablist"
          aria-label="Conversation"
          className="mt-3 grid shrink-0 grid-cols-2 gap-1 rounded-xl bg-muted p-1"
        >
          {channels.map((x) => (
            <button
              key={x}
              role="tab"
              aria-selected={ch === x}
              type="button"
              onClick={() => setCh(x)}
              className={cn(
                "rounded-lg px-2 py-1.5 text-xs font-semibold transition",
                ch === x
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label(x)}
            </button>
          ))}
        </div>
      )}
      <p className="mt-2 flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
        <Lock className="h-3 w-3" />
        {ch === "private"
          ? reporterSide
            ? "Only you and HR can read this."
            : "Only HR and the reporter can read this."
          : c.reporterNameVisibility === "shown"
            ? "Visible to HR, the approvers and people HR added. Reporter names are visible to case viewers."
            : "Visible to HR, the approvers and people HR added. The reporter's name stays hidden from the reported employee."}
      </p>
      <Thread
        key={ch}
        c={c}
        ch={ch}
        canPost={!closed && (ch === "private" ? p.viewPrivateChat : p.postGroupChat)}
        closed={closed}
      />
    </section>
  );
}

function Thread({
  c,
  ch,
  canPost,
  closed,
}: {
  c: CaseView;
  ch: Channel;
  canPost: boolean;
  closed: boolean;
}) {
  const msgs = useHear(["messages", c.id, ch], (api) => api.listMessages(c.id, ch));
  const [text, setText] = useState("");
  const { run, busy } = useRun();
  const end = useRef<HTMLDivElement>(null);
  const list = msgs.data ?? [];
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [list.length]);

  async function send() {
    const body = text.trim();
    if (!body) return;
    if (await run(() => getApi().sendMessage(c.id, ch, body))) setText("");
  }

  return (
    <>
      {/* Message history scrolls on its own; the composer stays put. */}
      <div
        className="no-scrollbar mt-2 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain rounded-xl bg-muted/70 p-3"
        aria-live="polite"
      >
        {msgs.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : list.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No messages yet.</p>
        ) : (
          list.map((m) => (
            <div key={m.id} className={cn("flex flex-col", m.mine ? "items-end" : "items-start")}>
              <div
                className={cn(
                  "max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-6",
                  m.mine
                    ? "rounded-br-md bg-primary text-primary-foreground"
                    : "rounded-bl-md bg-card",
                )}
              >
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
              </div>
              <span className="mt-1 px-1 text-[11px] text-muted-foreground">
                {m.mine ? "You" : m.senderLabel} ·{" "}
                <time dateTime={m.createdAt} title={fmtDateTime(m.createdAt)}>
                  {timeAgo(m.createdAt)}
                </time>
              </span>
            </div>
          ))
        )}
        <div ref={end} />
      </div>
      {canPost ? (
        <form
          className="mt-2 flex shrink-0 items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label className="sr-only" htmlFor={`msg-${ch}`}>
            Message
          </label>
          <textarea
            id={`msg-${ch}`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={1}
            maxLength={2000}
            placeholder="Write a message…"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            className="max-h-28 min-h-11 flex-1 resize-none rounded-xl border border-input bg-card px-3 py-2.5 text-sm outline-none focus:border-brand focus:ring-3 focus:ring-brand/25"
          />
          <Button
            type="submit"
            size="icon"
            disabled={busy || !text.trim()}
            className="h-11 w-11 shrink-0 rounded-xl"
            aria-label="Send message"
          >
            <Send className="h-4 w-4" />
          </Button>
        </form>
      ) : (
        <p className="mt-2 shrink-0 rounded-xl bg-muted px-3 py-2 text-center text-xs text-muted-foreground">
          {closed
            ? "This case is closed. The conversation is kept for the record."
            : "You can read this conversation but not post."}
        </p>
      )}
    </>
  );
}

function Participants({ c }: { c: CaseView }) {
  const p = c.permissions;
  const { session } = useSession();
  const people = useHear(["people"], (api) => api.listPeople(), p.manageParticipants);
  const [pick, setPick] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<CaseInviteRole>("witness");
  const { run, busy } = useRun();
  const inChat = new Set(c.participants.map((x) => x.id));
  const pendingIds = new Set(c.invites.filter((invite) => invite.status === "pending").map((invite) => invite.userId));
  const pending = c.invites.filter((invite) => invite.status === "pending");
  const options = (people.data ?? [])
    .filter(
      (x) =>
        !inChat.has(x.id) &&
        !pendingIds.has(x.id) &&
        x.role !== "admin" &&
        x.id !== c.approver?.id &&
        x.id !== c.assignedHr?.id,
    )
    .map((x) => ({
      value: x.id,
      label:
        x.id === c.reporter?.id
          ? `${x.name} (reporter)`
          : x.id === c.accused.id
            ? `${x.name} (reported person)`
            : x.name,
      detail: `${x.userCode} · ${x.position}`,
    }));

  async function sendInvite(target: { userId?: string; email?: string }) {
    const box: { result?: CaseInviteResult } = {};
    const sent = await run(async () => {
      box.result = await getApi().inviteToCase(c.id, { ...target, role });
      const result = box.result;
      if (!result?.sent || !result.invite) {
        throw new Error(result?.message ?? "The invitation was not sent.");
      }
      await sendCaseInviteEmail({
        data: {
          to: result.invite.email,
          name: result.invite.name,
          invitedBy: session?.user.name ?? "HR",
          code: result.invite.code,
          role: result.invite.role,
          caseId: c.id,
          token: result.invite.token,
        },
      });
    }, "Invitation email sent.");
    if (sent) {
      setPick("");
      setEmail("");
    }
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="secondary" className="h-8 rounded-xl">
          <Users className="h-4 w-4" />
          {c.participants.length}
          <span className="sr-only"> people added</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(90vw,320px)] space-y-3">
        <p className="text-sm font-semibold">People in the group chat</p>
        <p className="text-xs text-muted-foreground">
          HR{c.assignedHr ? ` (${c.assignedHr.name})` : ""} and the approver can always read it.
          Invited people join only after they accept the email.
        </p>
        {c.participants.length === 0 ? (
          <p className="text-sm text-muted-foreground">No one added yet.</p>
        ) : (
          <ul className="space-y-1">
            {c.participants.map((x) => (
              <li key={x.id} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  {x.name}
                  {x.id === c.accused.id ? " · reported person" : ""}
                </span>
                {p.manageParticipants && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8"
                    disabled={busy}
                    aria-label={`Remove ${x.name}`}
                    onClick={() =>
                      void run(() => getApi().removeParticipant(c.id, x.id), `${x.name} removed.`)
                    }
                  >
                    <UserMinus className="h-4 w-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {pending.length > 0 && (
          <ul className="space-y-2 border-t border-border pt-3">
            {pending.map((invite) => (
              <li key={invite.id} className="space-y-1 text-sm">
                <p className="truncate">
                  {invite.name}
                  <span className="text-muted-foreground">
                    {" "}
                    · {CASE_INVITE_ROLE_LABEL[invite.role]} · Pending
                  </span>
                </p>
                {p.manageParticipants && (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      className="h-8 rounded-xl"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          () =>
                            sendCaseInviteEmail({
                              data: {
                                to: invite.email,
                                name: invite.name,
                                invitedBy: session?.user.name ?? "HR",
                                code: c.code,
                                role: invite.role,
                                caseId: c.id,
                                token: invite.token,
                              },
                            }),
                          "Invitation email sent.",
                        )
                      }
                    >
                      Resend
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 rounded-xl"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          () => getApi().removeCaseInvite(invite.id),
                          "Invitation removed.",
                        )
                      }
                    >
                      Remove
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {p.manageParticipants && (
          <div className="space-y-2 border-t border-border pt-3">
            <Combobox
              value={pick}
              onChange={setPick}
              options={options}
              placeholder="Invite someone with an account"
              searchPlaceholder="Search name or ID…"
            />
            <label className="block space-y-1 text-xs text-muted-foreground">
              Or invite by email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                className="h-9 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground"
              />
            </label>
            <label className="block space-y-1 text-xs text-muted-foreground">
              Role in this case
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as CaseInviteRole)}
                className="h-9 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground"
              >
                {Object.entries(CASE_INVITE_ROLE_LABEL).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {pick === c.reporter?.id && (
              <p className="text-xs text-muted-foreground">
                {c.reporterNameVisibility === "shown"
                  ? "Other chat participants can see the reporter's name."
                  : "The reported employee in this chat will see them as “Confidential reporter”. Other participants see their name."}
              </p>
            )}
            <Button
              size="sm"
              className="w-full rounded-xl"
              disabled={(!pick && !email.trim()) || busy}
              onClick={() => void sendInvite(pick ? { userId: pick } : { email: email.trim() })}
            >
              <UserPlus className="h-4 w-4" />
              Send invitation
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
