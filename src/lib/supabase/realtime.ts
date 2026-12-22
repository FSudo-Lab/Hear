/**
 * Live updates (Supabase Realtime): one websocket channel listening to the tables that
 * supabase/migrations/20261229000000_realtime.sql publishes. Realtime applies the listener's
 * row-level security, so only changes to rows this person can read arrive.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChangeKind } from "../types";

export const REALTIME_TABLES = [
  "cases",
  "case_messages",
  "case_log",
  "case_documents",
  "case_evidence",
  "case_participants",
  "case_invites",
  "notifications",
  "profiles",
] as const;

type Row = { id?: unknown } | null | undefined;

/**
 * Calls `cb` after changes, combined over `waitMs` so that one action that writes several rows
 * refetches once. "session" when the signed-in person's own profile changed (role, approver
 * privilege), else "data". After a dropped connection comes back, calls back once to catch up.
 * Returns a function that stops listening.
 */
export function listenForChanges(
  sb: SupabaseClient,
  myId: () => string | undefined,
  cb: (kind: ChangeKind) => void,
  waitMs = 300,
): () => void {
  let pending: ChangeKind | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const queue = (kind: ChangeKind) => {
    if (stopped) return;
    pending = pending === "session" || kind === "session" ? "session" : "data";
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      const kind = pending;
      pending = null;
      if (kind && !stopped) cb(kind);
    }, waitMs);
  };

  const channel = sb.channel("hear-live");
  for (const table of REALTIME_TABLES) {
    channel.on(
      "postgres_changes" as never,
      { event: "*", schema: "public", table },
      (payload: { new?: Row; old?: Row }) => {
        const me = myId();
        const own =
          table === "profiles" &&
          !!me &&
          (payload.new?.id === me || payload.old?.id === me);
        queue(own ? "session" : "data");
      },
    );
  }

  let connectedBefore = false;
  let dropped = false;
  channel.subscribe((status: string) => {
    if (status === "SUBSCRIBED") {
      if (connectedBefore && dropped) queue("data");
      connectedBefore = true;
      dropped = false;
    } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
      dropped = true;
    }
  });

  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    void sb.removeChannel(channel);
  };
}
