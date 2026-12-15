/** Picks the demo database both browsers should share. Higher rev wins. */
export function chooseDemoDb(
  local: string | null,
  remote: string | null,
): { db: string | null; upload: boolean } {
  const localRev = revOf(local);
  const remoteRev = revOf(remote);
  if (remote && remoteRev >= localRev) return { db: remote, upload: false };
  if (local) return { db: local, upload: true };
  return { db: null, upload: false };
}

function revOf(raw: string | null): number {
  if (!raw) return -1;
  try {
    const rev = Number(JSON.parse(raw).rev);
    return Number.isFinite(rev) ? rev : -1;
  } catch {
    return -1;
  }
}

const DB_KEY = "hear.db.v1";

/** Loads the shared demo database into this browser before Hear reads it. */
export async function pullDemoDb(): Promise<boolean> {
  if (typeof localStorage === "undefined" || typeof fetch === "undefined") return false;
  try {
    const res = await fetch("/api/demo-db");
    if (!res.ok) return false;
    const data = (await res.json()) as { db?: string | null };
    const remote = typeof data.db === "string" && data.db ? data.db : null;
    const local = localStorage.getItem(DB_KEY);
    const chosen = chooseDemoDb(local, remote);
    const changed = Boolean(chosen.db && chosen.db !== local);
    if (changed && chosen.db) localStorage.setItem(DB_KEY, chosen.db);
    if (chosen.upload && chosen.db) {
      await fetch("/api/demo-db", {
        method: "POST",
        headers: { "content-type": "text/plain;charset=utf-8" },
        body: chosen.db,
      });
    }
    return changed;
  } catch {
    // This browser keeps its own copy when the dev server has no shared store.
    return false;
  }
}
