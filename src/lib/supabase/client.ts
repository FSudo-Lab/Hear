import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { SHARED_SUPABASE_PUBLISHABLE_KEY, SHARED_SUPABASE_URL } from "./project";

/**
 * Supabase connection (H-019, H-019.1). Hear runs on the team's shared Supabase
 * project by default. .env can point it at another project with
 * VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, or switch to the local demo
 * backend with VITE_HEAR_BACKEND=demo. Unit tests always use the demo backend.
 * The key is the browser (publishable) key: what each user may read or change
 * is enforced by row-level security in supabase/migrations.
 */
function env(name: string) {
  const v = (import.meta.env as Record<string, unknown>)[name];
  return typeof v === "string" ? v.trim() : "";
}

function demoBackendRequested() {
  return env("VITE_HEAR_BACKEND").toLowerCase() === "demo" || import.meta.env.MODE === "test";
}

function supabaseUrl() {
  return env("VITE_SUPABASE_URL") || SHARED_SUPABASE_URL;
}

function supabaseKey() {
  return env("VITE_SUPABASE_ANON_KEY") || SHARED_SUPABASE_PUBLISHABLE_KEY;
}

export function isSupabaseConfigured() {
  return !demoBackendRequested() && !!supabaseUrl() && !!supabaseKey();
}

/** True when the app runs on the team's shared project, the one behind the live site. */
export function usesSharedProject() {
  return !demoBackendRequested() && supabaseUrl() === SHARED_SUPABASE_URL;
}

/**
 * A reset link signs the person in wherever it lands. If Supabase sends it to the Site URL
 * instead of /reset-password (address not in its Redirect URLs), open the reset form anyway,
 * so nobody ends up signed in without having set a new password.
 */
export function openResetPageOnRecovery(
  auth: { onAuthStateChange: (cb: (event: string) => void) => unknown },
  location: { href: string; replace: (url: string) => void },
) {
  const url = new URL(location.href);
  // Other open tabs hear the same event; only the one that opened the link has the code.
  if (!url.searchParams.has("code") || url.pathname === "/reset-password") return;
  auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") location.replace("/reset-password?token=email");
  });
}

let client: SupabaseClient | null = null;

/** The shared client, or null in demo mode. */
export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (client) return client;
  client = createClient(supabaseUrl(), supabaseKey(), {
    auth: {
      persistSession: typeof window !== "undefined",
      autoRefreshToken: typeof window !== "undefined",
      detectSessionInUrl: typeof window !== "undefined",
      flowType: "pkce",
    },
  });
  if (typeof window !== "undefined") openResetPageOnRecovery(client.auth, window.location);
  return client;
}
