// Live updates on the Supabase backend: one Realtime channel, changes combined over 300 ms.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { REALTIME_TABLES, listenForChanges } from "./realtime";

type Payload = { table: string; new?: Record<string, unknown>; old?: Record<string, unknown> };

function fakeClient() {
  const handlers: { filter: Record<string, string>; fn: (p: Payload) => void }[] = [];
  let status: (s: string) => void = () => {};
  const channel = {
    on(_type: string, filter: Record<string, string>, fn: (p: Payload) => void) {
      handlers.push({ filter, fn });
      return channel;
    },
    subscribe(cb: (s: string) => void) {
      status = cb;
      return channel;
    },
  };
  const removeChannel = vi.fn(async () => "ok");
  const sb = { channel: vi.fn(() => channel), removeChannel } as unknown as SupabaseClient;
  const emit = (p: Payload) =>
    handlers.filter((h) => h.filter["table"] === p.table).forEach((h) => h.fn(p));
  return { sb, handlers, removeChannel, emit, status: (s: string) => status(s) };
}

describe("listenForChanges", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("listens to every change on each published table, once", () => {
    const f = fakeClient();
    listenForChanges(f.sb, () => "me", vi.fn());
    expect(f.handlers.map((h) => h.filter)).toEqual(
      REALTIME_TABLES.map((table) => ({ event: "*", schema: "public", table })),
    );
  });

  it("combines a burst of changes into one call", () => {
    const f = fakeClient();
    const cb = vi.fn();
    listenForChanges(f.sb, () => "me", cb);
    f.emit({ table: "case_messages", new: { id: "m1" } });
    f.emit({ table: "case_log", new: { id: "l1" } });
    f.emit({ table: "notifications", new: { id: "n1" } });
    vi.advanceTimersByTime(299);
    expect(cb).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith("data");
  });

  it("reports the signed-in person's own profile as a session change", () => {
    const f = fakeClient();
    const cb = vi.fn();
    listenForChanges(f.sb, () => "me", cb);
    f.emit({ table: "profiles", new: { id: "someone-else" } });
    vi.advanceTimersByTime(300);
    expect(cb).toHaveBeenLastCalledWith("data");
    f.emit({ table: "cases", new: { id: "c1" } });
    f.emit({ table: "profiles", old: { id: "me" } });
    vi.advanceTimersByTime(300);
    expect(cb).toHaveBeenLastCalledWith("session");
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it("catches up once after a reconnect, not on the first connect", () => {
    const f = fakeClient();
    const cb = vi.fn();
    listenForChanges(f.sb, () => "me", cb);
    f.status("SUBSCRIBED");
    vi.advanceTimersByTime(300);
    expect(cb).not.toHaveBeenCalled();
    f.status("CHANNEL_ERROR");
    f.status("SUBSCRIBED");
    vi.advanceTimersByTime(300);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith("data");
  });

  it("stops: removes the channel and drops a pending call", () => {
    const f = fakeClient();
    const cb = vi.fn();
    const stop = listenForChanges(f.sb, () => "me", cb);
    f.emit({ table: "cases", new: { id: "c1" } });
    stop();
    vi.advanceTimersByTime(1000);
    expect(cb).not.toHaveBeenCalled();
    expect(f.removeChannel).toHaveBeenCalledTimes(1);
  });
});
