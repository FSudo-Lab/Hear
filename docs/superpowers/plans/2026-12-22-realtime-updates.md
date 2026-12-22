# Live updates (Supabase Realtime) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Screens on the live site show other people's changes within about a second, without a reload.

**Architecture:** A migration adds the case tables to the `supabase_realtime` publication. The Supabase backend's `subscribe()` opens one Realtime channel and calls back, combined over 300 ms, with `"data"` or `"session"`. `HearProvider` refetches the queries on screen (skipping reference data for `"data"`) and reloads the session only for `"session"`.

**Tech Stack:** Supabase Realtime (`@supabase/supabase-js` 2.120, already installed), TanStack Query, Vitest, PGlite.

**Spec:** `docs/superpowers/specs/2026-12-22-realtime-updates-design.md`

## Global Constraints
- Published tables, exactly: `cases`, `case_messages`, `case_log`, `case_documents`, `case_evidence`, `case_participants`, `case_invites`, `notifications`, `profiles`.
- Combining window: 300 ms.
- Not refetched on `"data"`: query keys starting `ref`, `terms`, `coc`, `coc-draft`, `company-settings`, `chat-file` (after the user-id prefix).
- No new dependency. Demo backend behaviour unchanged. AGENTS.md: a new feature works on both backends.

## Review Focus
- Migration run twice (SQL Editor re-run): no error, no duplicate. Test in Task 1.
- A burst of changes (a chat message writes `case_messages`, `case_log`, `notifications`): one callback. Test in Task 2.
- Channel drops and reconnects: one catch-up callback, none on the first connect. Test in Task 2.
- Another person's profile changes: `"data"`, not `"session"`. Test in Task 2.
- Sign-out while the channel is open: unsubscribe removes the channel and cancels a pending callback. Test in Task 2.

---

### Task 1: Migration

**Files:**
- Create: `supabase/migrations/20261229000000_realtime.sql`
- Create: `src/test/db/realtime.test.ts`
- Modify: `supabase/README.md` (one line: run this migration after merge; what it does)

- [ ] **Step 1: Test** `realtime.test.ts`: `openDb()`; `select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1` equals the nine tables sorted; then `db.migrate("20261229")` again does not throw and the list is unchanged.
- [ ] **Step 2:** Run `npx vitest run src/test/db/realtime.test.ts`; expect FAIL (no publication).
- [ ] **Step 3:** Migration: a `do $$` block that creates `supabase_realtime` if missing from `pg_publication`, then for each table adds it only if not in `pg_publication_tables`.
- [ ] **Step 4:** Rerun; expect PASS.
- [ ] **Step 5:** Commit.

### Task 2: Realtime listener and the callback kinds

**Files:**
- Create: `src/lib/supabase/realtime.ts`
- Create: `src/lib/supabase/realtime.test.ts`
- Modify: `src/lib/types.ts` (`export type ChangeKind = "data" | "session"`; `subscribe(cb: (kind?: ChangeKind) => void): () => void`)
- Modify: `src/lib/supabase/api.ts` `subscribe()`

**Interfaces:**
- Produces: `REALTIME_TABLES: readonly string[]`; `listenForChanges(sb: SupabaseClient, myId: () => string | undefined, cb: (kind: ChangeKind) => void, waitMs = 300): () => void`.

- [ ] **Step 1: Tests** with a fake client (`channel().on().subscribe(statusCb)`, `removeChannel`) and fake timers:
  - registers `postgres_changes` (`event: "*"`, `schema: "public"`) once per table in `REALTIME_TABLES`;
  - three events within 300 ms → `cb` once, with `"data"`;
  - an event on `profiles` whose `new.id` (or `old.id`) is `myId()` → `"session"`; another id → `"data"`; `"session"` wins when both fall in one window;
  - status `SUBSCRIBED` first time → no call; `CHANNEL_ERROR` then `SUBSCRIBED` → one `"data"`;
  - unsubscribe → `removeChannel` called and a pending call does not fire.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Implement `realtime.ts`. In `api.ts`, `subscribe(cb)` keeps the auth listener (calling `cb("session")`) and adds `listenForChanges(sb, () => current user id, cb)`; returns one function that stops both. Current user id: the id the auth callback last saw (`session?.user.id`).
- [ ] **Step 4:** Run; expect PASS. Run `src/test/supabase-api.test.ts`; the fake client there gains `channel`/`removeChannel` stubs if needed.
- [ ] **Step 5:** Commit.

### Task 3: Refetch on screen, reference data left alone

**Files:**
- Create: `src/lib/live-refresh.ts`, `src/lib/live-refresh.test.ts`
- Modify: `src/lib/hear.tsx` (the `subscribe` callback)

**Interfaces:**
- Produces: `isReferenceQuery(key: readonly unknown[]): boolean` (looks at `key[1]`, after the user-id prefix).

- [ ] **Step 1: Test:** `["u1","ref","all"]`, `["u1","terms"]`, `["u1","coc-draft"]`, `["u1","chat-file","p"]` → true; `["u1","case","c1"]`, `["u1","messages","c1","group"]`, `["u1","dashboard"]` → false.
- [ ] **Step 2:** Run; expect FAIL. **Step 3:** Implement.
- [ ] **Step 4:** In `hear.tsx`: kind `"data"` → `qc.invalidateQueries({ predicate: (q) => !isReferenceQuery(q.queryKey) })`; any other kind (including `undefined` from the demo backend) → today's behaviour (invalidate all, reload session).
- [ ] **Step 5:** Run the full suite, `tsc --noEmit`, lint; commit.
