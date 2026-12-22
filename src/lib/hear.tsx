import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { pullDemoDb } from "./demo-sync";
import { isReferenceQuery } from "./live-refresh";
import { createLocalApi } from "./mock/server";
import { createSupabaseApi } from "./supabase/api";
import { getSupabase } from "./supabase/client";
import type { HearApi, Session } from "./types";

/**
 * The one place screens get data from. With VITE_SUPABASE_URL and
 * VITE_SUPABASE_ANON_KEY set, the Supabase backend (src/lib/supabase);
 * otherwise the local demo backend (src/lib/mock). Both implement HearApi, so
 * screens do not change when one is swapped for the other.
 */
let instance: HearApi | null = null;
export function getApi(): HearApi {
  if (!instance) {
    const sb = getSupabase();
    instance = sb ? createSupabaseApi(sb) : createLocalApi();
  }
  return instance;
}

/** Turns any thrown value into a sentence a person can act on. */
export function errorText(e: unknown) {
  return e instanceof Error && e.message ? e.message : "Something went wrong. Try again.";
}

/** How often alerts caused by other people are checked while the page is visible. */
export const ALERT_REFRESH_MS = 20_000;

type SessionCtx = {
  session: Session | null;
  /** false until the browser has read the saved session (avoids SSR flashes). */
  ready: boolean;
  refresh: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<Session>;
  signOut: () => Promise<void>;
};
const Ctx = createContext<SessionCtx | null>(null);

export function HearProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [booted, setBooted] = useState(false);

  const refresh = useCallback(async () => {
    setSession(await getApi().getSession());
    setReady(true);
  }, []);

  useEffect(() => {
    let live = true;
    let unsub = () => {};
    void (async () => {
      await pullDemoDb();
      if (!live) return;
      await refresh();
      if (!live) return;
      setBooted(true);
      // Shared data changed (this tab or another): refetch everything on screen.
      // Only queries on screen refetch now; the rest are marked stale for later.
      unsub = getApi().subscribe((kind) => {
        if (kind === "data") {
          void qc.invalidateQueries({ predicate: (q) => !isReferenceQuery(q.queryKey) });
          return;
        }
        void qc.invalidateQueries();
        void getApi()
          .getSession()
          .then((s) => {
            if (live) setSession(s);
          });
      });
    })();
    return () => {
      live = false;
      unsub();
    };
  }, [qc, refresh]);

  useEffect(() => {
    if (!booted) return;
    const id = window.setInterval(() => {
      void pullDemoDb().then((changed) => {
        if (changed) void qc.invalidateQueries();
      });
    }, 4000);
    return () => window.clearInterval(id);
  }, [booted, qc]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const s = await getApi().signIn(email, password);
      qc.clear();
      setSession(s);
      return s;
    },
    [qc],
  );

  const signOut = useCallback(async () => {
    await getApi().signOut();
    qc.clear();
    setSession(null);
  }, [qc]);

  return (
    <Ctx.Provider value={{ session, ready, refresh, signIn, signOut }}>
      {booted ? (
        children
      ) : (
        <div className="flex min-h-dvh items-center justify-center bg-background" />
      )}
    </Ctx.Provider>
  );
}

export function useSession() {
  const c = useContext(Ctx);
  if (!c) throw new Error("HearProvider is required");
  return c;
}

/**
 * Read data through the API; refetches automatically when shared data changes.
 * `refreshMs` also refetches on a timer while the page is visible, for alerts that other
 * people's actions cause.
 */
export function useHear<T>(
  key: QueryKey,
  fn: (api: HearApi) => Promise<T>,
  enabled = true,
  refreshMs?: number,
) {
  const { session } = useSession();
  return useQuery({
    queryKey: [session?.user.id ?? "anon", ...key],
    queryFn: () => fn(getApi()),
    enabled,
    refetchInterval: refreshMs ?? false,
  });
}
