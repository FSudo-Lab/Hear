# Live updates (Supabase Realtime): design

Date: 2026-12-22. Approved in chat by the user ("sige tuloy mo").

## Why
On the live site nothing on screen changes when someone else acts, until the user switches tabs or
reloads. Two approvers can therefore decide the same report (revision #12), and the case chat does
not feel like a chat. The demo backend is already live (it polls its saved database every 2.5 s).

## Goals
- What others change shows up within about a second, without a reload: the case workspace
  (status, decision, timeline, documents, evidence, participants), both chats, My cases and the
  Cases list, the dashboard and notifications.
- After one approver decides, the other approvers' Approve / Reject buttons disappear by themselves.
- Nobody receives a change they could not already read: the same row-level security, so nothing
  crosses companies.

## Non-goals and anti-goals
- No new library, no new server. No typing indicators or presence.
- Must not make revision #6 (slow case loading with many users) worse: no refetch storm.

## Approaches
1. **Realtime `postgres_changes` on the case tables (picked).** Supabase checks each change
   against the subscriber's row-level security, so it is safe by construction. Enough for Hear's size.
2. Polling every few seconds: simple, but every open tab queries the database all the time.
3. Broadcast from database triggers: scales furthest, but needs triggers per table and private
   channel policies. Not needed at Hear's size; can replace 1 later behind the same `subscribe()`.

## Design
- Migration `20261229000000_realtime.sql`: create the `supabase_realtime` publication if it does
  not exist and add `cases`, `case_messages`, `case_log`, `case_documents`, `case_evidence`,
  `case_participants`, `case_invites`, `notifications`, `profiles` (each only once, so the file can
  run again).
- `src/lib/supabase/api.ts` `subscribe()`: one channel listening to those tables. Changes within
  300 ms are combined into one callback. When the channel reconnects after a drop, call back once
  so the screen catches up. Auth changes keep calling back as today.
- The callback says what changed: `"data"` (realtime) or `"session"` (auth, or the signed-in
  person's own profile). `HearProvider` refetches the queries on screen for both, and reloads the
  session only for `"session"`. Queries not on screen are only marked stale (TanStack Query's
  default), which keeps the load to what people are looking at. Reference data (`ref`, `terms`,
  `coc`, `coc-draft`, `company-settings`, `chat-file`) is not refetched on `"data"`.
- Demo backend: unchanged; its callback carries no kind and keeps today's behaviour.
- Tests: a database test that the migration adds exactly these tables to `supabase_realtime` and
  can run twice; a unit test of the 300 ms combining and the kinds; existing tests stay green.

## Left to the builder
- Exact channel name and how the debounce is written.
- After the merge, run the migration in the Supabase SQL Editor (noted in `supabase/README.md`).
