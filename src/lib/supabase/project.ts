/**
 * The team's shared Supabase project (H-019.1). Every clone and the Lovable
 * build use it unless .env names another project. The publishable key is
 * meant for browsers; what each user may read or change is enforced by
 * row-level security in supabase/migrations. Never put the service_role
 * (secret) key in this file or anywhere in the app.
 */
export const SHARED_SUPABASE_URL = "https://qeaxlceivvlsttcdhtjl.supabase.co";
export const SHARED_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_vUqLbUWbNCSEYFpDA9bbZA_i0mdHKht";

/**
 * The live site on the shared project. Emails link here: recipients cannot open a
 * developer's localhost or a protected preview, and the data is the same.
 */
export const SHARED_APP_URL = "https://hear.fsudolab.com";
