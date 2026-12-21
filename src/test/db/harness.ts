// H-028.1: a throwaway local Postgres (PGlite) with every Supabase migration applied.
// Tests use this instead of the shared Supabase project, which holds live data.
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../../..");
const MIGRATIONS = path.join(ROOT, "supabase/migrations");
const read = (p: string) => fs.readFileSync(p, "utf8");
const migrationFiles = () =>
  fs
    .readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort();

export interface TestDb {
  /** Runs as the database owner, like the SQL Editor: no signed-in user, row-level security skipped. */
  sql<T = Record<string, unknown>>(query: string, params?: unknown[]): Promise<T[]>;
  /** Runs as a signed-in user (role `authenticated`, `auth.uid()` = userId), so row-level security applies. */
  as<T = Record<string, unknown>>(userId: string, query: string, params?: unknown[]): Promise<T[]>;
  /** Runs as someone who is not signed in (role `anon`). */
  anon<T = Record<string, unknown>>(query: string, params?: unknown[]): Promise<T[]>;
  /** Runs the migrations from the file whose name starts with `fromName` onwards. */
  migrate(fromName: string, untilName?: string): Promise<void>;
  /** Runs supabase/seed/demo_accounts.sql. */
  seedAccounts(): Promise<void>;
  userId(email: string): Promise<string>;
}

async function runFiles(db: PGlite, files: string[]) {
  for (const f of files) {
    try {
      await db.exec(read(path.join(MIGRATIONS, f)));
    } catch (e) {
      throw new Error(`Migration ${f} failed: ${(e as Error).message}`);
    }
  }
}

/** A fresh database: Supabase stand-ins, migrations in name order up to `until` (all when omitted), reference seed. */
export async function openDb(opts: { until?: string } = {}): Promise<TestDb> {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(read(path.join(__dirname, "supabase-shim.sql")));
  const all = migrationFiles();
  const last = opts.until ? all.findIndex((f) => f.startsWith(opts.until!)) : all.length - 1;
  if (last < 0) throw new Error(`No migration starts with ${opts.until}`);
  await runFiles(db, all.slice(0, last + 1));
  await db.exec(read(path.join(ROOT, "supabase/seed/demo_reference.sql")));

  const sql: TestDb["sql"] = async (query, params) =>
    params
      ? ((await db.query(query, params)).rows as never)
      : (((await db.exec(query)).at(-1)?.rows ?? []) as never);

  return {
    sql,
    async as(userId, query, params) {
      return db.transaction(async (tx) => {
        await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
        await tx.exec("set local role authenticated");
        const rows = params
          ? (await tx.query(query, params)).rows
          : ((await tx.exec(query)).at(-1)?.rows ?? []);
        return rows as never;
      });
    },
    async anon(query, params) {
      return db.transaction(async (tx) => {
        await tx.exec("set local role anon");
        return (await tx.query(query, params ?? [])).rows as never;
      });
    },
    async migrate(fromName, untilName) {
      const from = all.findIndex((f) => f.startsWith(fromName));
      if (from < 0) throw new Error(`No migration starts with ${fromName}`);
      const to = untilName ? all.findIndex((f) => f.startsWith(untilName)) : all.length - 1;
      if (to < 0) throw new Error(`No migration starts with ${untilName}`);
      await runFiles(db, all.slice(from, to + 1));
    },
    async seedAccounts() {
      await db.exec(read(path.join(ROOT, "supabase/seed/demo_accounts.sql")));
    },
    async userId(email) {
      const rows = await sql<{ id: string }>("select id from public.profiles where email = $1", [
        email,
      ]);
      if (!rows[0]) throw new Error(`No profile for ${email}`);
      return rows[0].id;
    },
  };
}
