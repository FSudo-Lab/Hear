// @vitest-environment node
// Live updates: the case tables are in Supabase's `supabase_realtime` publication, so the app's
// Realtime channel hears their changes (each subscriber only the rows row-level security lets
// them read).
import { describe, expect, it } from "vitest";
import { openDb } from "./harness";

const TABLES = [
  "case_documents",
  "case_evidence",
  "case_invites",
  "case_log",
  "case_messages",
  "case_participants",
  "cases",
  "notifications",
  "profiles",
];

const published = (db: Awaited<ReturnType<typeof openDb>>) =>
  db
    .sql<{ tablename: string }>(
      `select tablename from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' order by 1`,
    )
    .then((rows) => rows.map((r) => r.tablename));

describe("realtime publication", () => {
  it("publishes exactly the case tables, and the migration can run again", async () => {
    const db = await openDb();
    expect(await published(db)).toEqual(TABLES);
    await db.migrate("20261229000000");
    expect(await published(db)).toEqual(TABLES);
  });
});
