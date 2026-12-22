import { useEffect, useRef, useState } from "react";
import { FileText, Lock, Paperclip, Send, UserMinus, UserPlus, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Combobox } from "@/components/combobox";
import { useRun } from "@/components/case/use-run";
import { cn } from "@/lib/utils";
import { getApi, useHear, useSession } from "@/lib/hear";
import { fmtDateTime, timeAgo } from "@/lib/format";
import {
  CASE_INVITE_ROLE_LABEL,
  type CaseInviteResult,
  type CaseInviteRole,
  type CaseView,
  type Channel,
  type ChatAttachment,
  MAX_CHAT_FILE_MB,
} from "@/lib/types";

/**
 * The case chat for everyone in the case (HR, approvers, the reporter, the reported employee
 * once notified, the people named in the report from the NTE on, and people HR adds), and the
 * private chat between the reporter and the reported employee from the NTE on (call of Dec 21).
 * The reported employee sees the reporter as "Confidential reporter" when the company hides
 * reporters' names. The earlier reporter–HR chat stays readable when something was said there.
 */
export function ChatColumn({ c }: { c: CaseView }) {
  const p = c.permissions;
  const channels: Channel[] = [
    ...(p.viewPartiesChat ? (["parties"] as const) : []),
    ...(p.viewGroupChat ? (["group"] as const) : []),
    ...(p.viewPrivateChat ? (["private"] as const) : []),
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
    x === "parties" ? "Private chat" : x === "private" ? "Earlier with HR" : "Case chat";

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
          className={cn(
            "mt-3 grid shrink-0 gap-1 rounded-xl bg-muted p-1",
            channels.length > 2 ? "grid-cols-3" : "grid-cols-2",
          )}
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
        {ch === "parties"
          ? reporterSide
            ? "Only you and the reported employee can read this."
            : c.reporterNameVisibility === "shown"
              ? "Only you and the reporter can read this."
              : "Only you and the reporter can read this. The reporter's name stays hidden."
          : ch === "private"
            ? "Earlier messages between the reporter and HR. This chat has closed."
            : c.reporterNameVisibility === "shown"
              ? "Visible to HR, the approvers and people HR added. Reporter names are visible to case viewers."
              : "Visible to HR, the approvers and people HR added. The reporter's name stays hidden from the reported employee."}
      </p>
      <Thread
        key={ch}
        c={c}
        ch={ch}
        canPost={
          !closed &&
          (ch === "parties" ? p.viewPartiesChat : ch === "group" ? p.postGroupChat : false)
        }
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
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const { run, busy } = useRun();
  const end = useRef<HTMLDivElement>(null);
  const list = msgs.data ?? [];
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [list.length]);

  function choose(f: File | undefined) {
    setFileError(null);
    if (!f) return;
    if (!/^(image\/|video\/|audio\/|application\/pdf)/.test(f.type))
      return setFileError("Send pictures, videos, audio or PDF files.");
    if (f.size > MAX_CHAT_FILE_MB * 1024 * 1024)
      return setFileError(`Files sent in the chat must be ${MAX_CHAT_FILE_MB} MB or smaller.`);
    setFile(f);
  }

  async function send() {
    const body = text.trim();
    if (!body && !file) return;
    if (await run(() => getApi().sendMessage(c.id, ch, body, file))) {
      setText("");
      setFile(null);
    }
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
              {!m.mine && (
                <p className="mb-1 flex flex-wrap items-center gap-1.5 px-1 text-xs">
                  <span className="font-semibold text-foreground">{m.senderLabel}</span>
                  {m.senderRole && (
                    <span className="rounded-full bg-card px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {m.senderRole}
                    </span>
                  )}
                </p>
              )}
              <div
                className={cn(
                  "max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-6",
                  m.mine
                    ? "rounded-br-md bg-primary text-primary-foreground"
                    : "rounded-bl-md bg-card",
                )}
              >
                {m.attachment && <Attachment caseId={c.id} file={m.attachment} mine={m.mine} />}
                {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
              </div>
              <span className="mt-1 px-1 text-[11px] text-muted-foreground">
                {m.mine && "You · "}
                <time dateTime={m.createdAt} title={fmtDateTime(m.createdAt)}>
                  {timeAgo(m.createdAt)}
                </time>
              </span>
            </div>
          ))
        )}
        <div ref={end} />
      </div>
      {canPost && (file || fileError) && (
        <div className="mt-2 flex shrink-0 items-center gap-2 text-xs">
          {file ? (
            <span className="flex min-w-0 items-center gap-1.5 rounded-lg bg-muted px-2 py-1">
              <Paperclip className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{file.name}</span>
              <button
                type="button"
                aria-label="Remove file"
                className="rounded p-0.5 hover:bg-card"
                onClick={() => setFile(null)}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ) : (
            <span className="font-medium text-destructive">{fileError}</span>
          )}
        </div>
      )}
      {canPost ? (
        <form
          className="mt-2 flex shrink-0 items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <input
            ref={picker}
            type="file"
            accept="image/*,video/*,audio/*,application/pdf"
            className="hidden"
            onChange={(e) => {
              choose(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="h-11 w-11 shrink-0 rounded-xl"
            aria-label="Attach a picture or file"
            onClick={() => picker.current?.click()}
          >
            <Paperclip className="h-4 w-4" />
          </Button>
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
            disabled={busy || (!text.trim() && !file)}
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

/** A picture shows in the bubble; other files open in a new tab. */
function Attachment({
  caseId,
  file,
  mine,
}: {
  caseId: string;
  file: ChatAttachment;
  mine: boolean;
}) {
  const image = file.mime.startsWith("image/");
  const url = useHear(["chat-file", file.path], (api) => api.openChatFile(caseId, file), image);
  async function open() {
    try {
      const link = await getApi().openChatFile(caseId, file);
      window.open(link, "_blank", "noopener");
    } catch {
      // The link failed; the message stays readable.
    }
  }
  if (image && url.data)
    return (
      <button type="button" onClick={() => void open()} className="mb-1 block">
        <img
          src={url.data}
          alt={file.name}
          className="max-h-56 max-w-full rounded-lg object-contain"
          loading="lazy"
        />
      </button>
    );
  return (
    <button
      type="button"
      onClick={() => void open()}
      className={cn(
        "mb-1 flex max-w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-semibold underline-offset-2 hover:underline",
        mine ? "bg-primary-foreground/15" : "bg-muted",
      )}
    >
      <FileText className="h-4 w-4 shrink-0" />
      <span className="truncate">{file.name}</span>
    </button>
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
  const pendingIds = new Set(
    c.invites.filter((invite) => invite.status === "pending").map((invite) => invite.userId),
  );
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

  // HR adds people directly; there is no invitation to accept (call of Dec 21).
  async function addPerson(target: { userId?: string; email?: string }) {
    const sent = await run(async () => {
      const result: CaseInviteResult = await getApi().inviteToCase(c.id, { ...target, role });
      if (!result.sent) throw new Error(result.message ?? "The person was not added.");
    }, "Added to the case.");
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
          People named in the report join when the Notice to Explain is issued. People you add join
          at once.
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
                          () => getApi().sendEmail({ kind: "case", token: invite.token }),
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
                        void run(() => getApi().removeCaseInvite(invite.id), "Invitation removed.")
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
              placeholder="Add someone with an account"
              searchPlaceholder="Search name or ID…"
            />
            <label className="block space-y-1 text-xs text-muted-foreground">
              Or add by email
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
              onClick={() => void addPerson(pick ? { userId: pick } : { email: email.trim() })}
            >
              <UserPlus className="h-4 w-4" />
              Add to case
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
