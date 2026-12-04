import type { SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

/** Accounts are optional: without these variables the app runs exactly as before, local only. */
export const authEnabled = Boolean(url && key);

let client: Promise<SupabaseClient> | null = null;

/** The Supabase library is a separate file, loaded after the page has displayed. */
export function getSupabase(): Promise<SupabaseClient> | null {
  if (!authEnabled) return null;
  client ??= import("@supabase/supabase-js").then(({ createClient }) =>
    createClient(url!, key!, {
      auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    }),
  );
  return client;
}
