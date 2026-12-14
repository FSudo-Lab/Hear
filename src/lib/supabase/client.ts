import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase connection (H-019). Hear runs on Supabase only when both values are
 * set in .env; otherwise it stays on the local demo backend. The anon key is
 * meant for browsers: what each user may read or change is enforced by
 * row-level security in supabase/migrations.
 */
function env(name: "VITE_SUPABASE_URL" | "VITE_SUPABASE_ANON_KEY") {
  const v = (import.meta.env as Record<string, unknown>)[name];
  return typeof v === "string" ? v.trim() : "";
}

export function isSupabaseConfigured() {
  return !!env("VITE_SUPABASE_URL") && !!env("VITE_SUPABASE_ANON_KEY");
}

let client: SupabaseClient | null = null;

/** The shared client, or null in demo mode. */
export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  client ??= createClient(env("VITE_SUPABASE_URL"), env("VITE_SUPABASE_ANON_KEY"), {
    auth: {
      persistSession: typeof window !== "undefined",
      autoRefreshToken: typeof window !== "undefined",
      detectSessionInUrl: typeof window !== "undefined",
      flowType: "pkce",
    },
  });
  return client;
}
